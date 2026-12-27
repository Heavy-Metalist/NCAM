import {effectiveLevel} from "../ncam/registry.mjs";
import {validIdentity} from "./identity.mjs";
import {modules} from "../ncam/modules.mjs";
import {check, exact, now, digest, valid, random, readCookie, cookie, sessionCookie, idle} from "./security.mjs";

export async function authenticate(request, db, identity, access, logout, renew = true) {
    const token = readCookie(request, sessionCookie);
    check(token, 401);
    await identity.verify(db);
    const hash = await digest(token);
    const time = now();
    const csrf = await digest("csrf:" + token);
    if (logout) {
        // Only logout accepts a legacy or retired digest. The hash is base64url,
        // so it contains no GLOB metacharacters. Never renew a retired session.
        const row = await db.prepare(`SELECT digest,identity_key FROM sessions
            WHERE (digest=? OR digest GLOB ?) AND idle>? AND expires>?`)
            .bind(hash,hash + ":*",time,time).first();
        check(row && validIdentity(row.identity_key),401);
        check(request.headers.get("X-NCAM-CSRF") === csrf,403);
        return {key:row.digest};
    }
    check(access.scope,503);
    const key = hash + ":" + access.scope;
    // Background market polling and subresources must not renew an idle session.
    const active = "WHERE digest=? AND idle>? AND expires>? AND (?='public' OR identity_key=?)";
    const params = [key,time,time,access.mode,identity.ownerKey];
    const session = renew
        ? await db.prepare(`UPDATE sessions SET idle=min(expires,?) ${active} RETURNING identity_key,expires`)
            .bind(time + idle,...params).first()
        : await db.prepare(`SELECT identity_key,expires FROM sessions ${active}`).bind(...params).first();
    check(session && validIdentity(session.identity_key), 401);
    if (request.method === "POST") check(request.headers.get("X-NCAM-CSRF") === csrf, 403);
    return {key, csrf, expires:session.expires, owner:session.identity_key === identity.ownerKey};
}

// Recheck the session when reading account state. A concurrent revocation removes it.
export async function account(db, session) {
    const row = await db.prepare(`SELECT u.username,u.status,
        (SELECT json_group_object(module,level) FROM grants WHERE user_id=u.id) AS permissions
        FROM sessions s LEFT JOIN users u ON u.identity_key=s.identity_key
        WHERE s.digest=? AND s.idle>?`).bind(session.key, now()).first();
    check(row, 401);
    return {owner:session.owner, status:session.owner ? "Approved" : row.status || "Unregistered",
        username:session.owner ? null : row.username, grants:JSON.parse(row.permissions)};
}

export function authorize(user, module, scope, required) {
    if (!module || module.id !== scope || !module.capabilities.includes(required)) return false;
    const level = effectiveLevel(user,module);
    return level === required || (required === "Viewer" && level === "Editor");
}

export function summary(user, csrf) {
    const available = modules.filter(m => authorize(user,m,m.id,"Viewer")).map(m => {
        const level = effectiveLevel(user,m);
        const capabilities = m.capabilities.filter(required => authorize(user,m,m.id,required));
        return {id:m.id, name:m.name, icon:m.icon, capabilities, level};
    });
    return Response.json({owner:user.owner, status:user.status, username:user.username, modules:available, csrf});
}

export async function register(db, session, body, access) {
    exact(body, "username");
    check(!session.owner, 403);
    check(typeof body.username === "string" && /^[A-Za-z0-9_]{3,16}$/.test(body.username));
    const revision = random();
    const token = random();
    const time = now();
    // Bound the account table even if all admitted requests use different Discord IDs.
    const [insert] = await db.batch([
        db.prepare(`INSERT INTO users(id,identity_key,username,revision,changed)
            SELECT ?,identity_key,?,?,? FROM sessions WHERE digest=? AND idle>?
            AND (SELECT count(*) FROM users)<5000 ON CONFLICT DO NOTHING`)
            .bind(random(), body.username, revision, time, session.key, time),
        db.prepare(`UPDATE sessions SET digest=? WHERE digest=? AND EXISTS
            (SELECT 1 FROM users WHERE users.identity_key=sessions.identity_key AND revision=?)`)
            .bind(await digest(token) + ":" + access.scope, session.key, revision)
    ]);
    check(insert.meta.changes === 1, 409);
    return Response.json({status:"Pending"}, {status:201, headers:{
        "Set-Cookie":cookie(sessionCookie, token, session.expires - time)
    }});
}

export async function list(db, ownerKey, params, body) {
    // Preserve GET pagination. Keep directory search terms out of URLs.
    if (body) exact(body,"page","search","status");
    const page = body ? body.page : params.get("page") ?? "1";
    const search = body ? body.search : "";
    const status = body ? body.status : "";
    check(typeof page === "string" && /^[1-9]\d{0,2}$/.test(page)
        && params.size <= 1 && (!params.size || params.has("page")));
    check(typeof search === "string" && /^[a-zA-Z0-9_]{0,16}$/.test(search)
        && ["","Approved","Pending"].includes(status));

    const match = "instr(lower(username),lower(?))>0 AND (?='' OR status=?)";
    const [stats,rows] = await db.batch([
        db.prepare(`SELECT count(*) registered, count(*) FILTER (WHERE status='Approved') approved,
            count(*) FILTER (WHERE ${match}) matched FROM users WHERE identity_key<>?`)
            .bind(search,status,status,ownerKey),
        db.prepare(`SELECT id,username,status,revision,
            (SELECT json_group_object(module,level) FROM grants WHERE user_id=users.id) AS permissions
            FROM users WHERE identity_key<>? AND ${match} ORDER BY username LIMIT 20 OFFSET ?`)
            .bind(ownerKey,search,status,status,(Number(page)-1)*20)
    ]);
    const {registered,approved,matched} = stats.results[0];
    return Response.json({registered,approved,pending:registered-approved,matched,
        more:matched > Number(page)*20, users:rows.results
        .map(({id, username, status, revision, permissions}) =>
            ({id, username, status, revision, grants:JSON.parse(permissions)}))});
}

// The first statement claims a unique revision. Only that winner can write grants,
// audit the mutation or delete the account inside this transactional D1 batch.
export async function administer(db, ownerKey, session, action, body) {
    check(session.owner, 403);
    const permission = action === "permission";
    exact(body, "id", "revision", ...(permission ? ["module","level"] : []));
    check(valid(body.id) && valid(body.revision));
    if (permission) {
        const module = modules.find(m => m.id === body.module);
        check(module && (body.level === "No access" || module.capabilities.includes(body.level)));
    }
    const before = {approve:"Pending", reject:"Pending", revoke:"Approved", permission:"Approved", delete:null};
    check(Object.hasOwn(before, action));
    const next = action === "approve" ? "Approved" : action === "revoke" ? "Pending" : null;
    const revision = random();
    const time = now();
    const statements = [
        db.prepare(`UPDATE users SET revision=?,status=coalesce(?,status),changed=?
            WHERE id=? AND revision=? AND identity_key<>? AND status=coalesce(?,status)
            AND EXISTS (SELECT 1 FROM sessions WHERE digest=? AND identity_key=? AND idle>?) RETURNING id`)
            .bind(revision,next,time,body.id,body.revision,ownerKey,before[action],
                session.key,ownerKey,time),
        db.prepare("INSERT INTO audit(event,at) SELECT ?,? FROM users WHERE id=? AND revision=?")
            .bind(action,time,body.id,revision)
    ];
    if (permission) {
        statements.push(db.prepare(`DELETE FROM grants WHERE module=? AND user_id IN
            (SELECT id FROM users WHERE id=? AND revision=?)`).bind(body.module,body.id,revision));
        if (body.level !== "No access") statements.push(db.prepare(
            "INSERT INTO grants SELECT id,?,? FROM users WHERE id=? AND revision=?")
            .bind(body.module,body.level,body.id,revision));
    }
    if (action === "reject" || action === "delete")
        statements.push(db.prepare("DELETE FROM users WHERE id=? AND revision=?").bind(body.id,revision));
    const [result] = await db.batch(statements);
    check(result.results.length === 1,409);
    return Response.json({ok:true});
}

export async function end(db, ownerKey, session, erase) {
    if (erase) {
        check(!session.owner,403);
        const [result] = await db.batch([
            db.prepare(`DELETE FROM users WHERE identity_key<>? AND identity_key IN
                (SELECT identity_key FROM sessions WHERE digest=? AND idle>?) RETURNING id`)
                .bind(ownerKey,session.key,now()),
            db.prepare("INSERT INTO audit(event,at) SELECT 'erase',? WHERE changes()=1").bind(now())
        ]);
        check(result.results.length === 1,409);
    } else await db.prepare("DELETE FROM sessions WHERE digest=?").bind(session.key).run();
    return Response.json({ok:true}, {headers:{"Set-Cookie":cookie(sessionCookie,"",0)}});
}
