import {modules} from "../ncam/modules.mjs";
import {check, exact, now, digest, valid, random, readCookie, cookie, sessionCookie, idle} from "./security.mjs";

export async function authenticate(request, env) {
    const token = readCookie(request, sessionCookie);
    check(token, 401);
    const key = await digest(token);
    const time = now();
    const session = await env.DB.prepare(`UPDATE sessions SET idle=min(expires,?)
        WHERE digest=? AND idle>? AND expires>? RETURNING discord,expires`)
        .bind(time + idle, key, time, time).first();
    check(session, 401);
    const csrf = await digest("csrf:" + token);
    if (request.method === "POST") check(request.headers.get("X-NCAM-CSRF") === csrf, 403);
    return {key, csrf, expires:session.expires, owner:session.discord === env.OWNER_DISCORD_ID};
}

// Recheck the session when reading account state. A concurrent revocation removes it.
export async function account(db, session) {
    const row = await db.prepare(`SELECT u.username,u.status,
        (SELECT json_group_object(module,level) FROM grants WHERE user_id=u.id) AS permissions
        FROM sessions s LEFT JOIN users u ON u.discord=s.discord
        WHERE s.digest=? AND s.idle>?`).bind(session.key, now()).first();
    check(row, 401);
    return {owner:session.owner, status:session.owner ? "Approved" : row.status || "Unregistered",
        username:session.owner ? null : row.username, grants:JSON.parse(row.permissions)};
}

export function authorize(user, module, scope, required) {
    if (!module || module.id !== scope || !module.capabilities.includes(required)) return false;
    if (user.owner) return true;
    const grant = user.grants[module.id];
    return user.status === "Approved" && module.capabilities.includes(grant)
        && (grant === "Editor" || grant === required);
}

export function summary(user, csrf) {
    const available = modules.filter(m => authorize(user, m, m.id, "Viewer"))
        .map(m => ({id:m.id, name:m.name, capabilities:m.capabilities,
            level:user.owner ? m.capabilities.at(-1) : user.grants[m.id]}));
    return Response.json({owner:user.owner, status:user.status, username:user.username, modules:available, csrf});
}

export async function register(db, session, body) {
    exact(body, "username");
    check(!session.owner, 403);
    check(typeof body.username === "string" && /^[A-Za-z0-9_]{3,16}$/.test(body.username));
    const revision = random();
    const token = random();
    const time = now();
    // Bound the account table even if all admitted requests use different Discord IDs.
    const [insert] = await db.batch([
        db.prepare(`INSERT INTO users(id,discord,username,revision,changed)
            SELECT ?,discord,?,?,? FROM sessions WHERE digest=? AND idle>?
            AND (SELECT count(*) FROM users)<5000 ON CONFLICT DO NOTHING`)
            .bind(random(), body.username, revision, time, session.key, time),
        db.prepare(`UPDATE sessions SET digest=? WHERE digest=? AND EXISTS
            (SELECT 1 FROM users WHERE discord=sessions.discord AND revision=?)`)
            .bind(await digest(token), session.key, revision)
    ]);
    check(insert.meta.changes === 1, 409);
    return Response.json({status:"Pending"}, {status:201, headers:{
        "Set-Cookie":cookie(sessionCookie, token, session.expires - time)
    }});
}

export async function list(env, params) {
    const page = params.get("page") ?? "1";
    check(/^[1-9]\d{0,2}$/.test(page) && params.size <= 1 && (!params.size || params.has("page")));
    const rows = await env.DB.prepare(`SELECT id,username,status,revision,
        (SELECT json_group_object(module,level) FROM grants WHERE user_id=users.id) AS permissions
        FROM users WHERE discord<>? ORDER BY username LIMIT 21 OFFSET ?`)
        .bind(env.OWNER_DISCORD_ID, (Number(page)-1)*20).all();
    return Response.json({more:rows.results.length > 20, users:rows.results.slice(0,20)
        .map(({permissions,...user}) => ({...user, grants:JSON.parse(permissions)}))});
}

// The first statement claims a unique revision. Only that winner can write grants,
// audit the mutation or delete the account inside this transactional D1 batch.
export async function administer(env, session, action, body) {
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
    const db = env.DB;
    const revision = random();
    const time = now();
    const statements = [
        db.prepare(`UPDATE users SET revision=?,status=coalesce(?,status),changed=?
            WHERE id=? AND revision=? AND discord<>? AND status=coalesce(?,status)
            AND EXISTS (SELECT 1 FROM sessions WHERE digest=? AND discord=? AND idle>?) RETURNING id`)
            .bind(revision,next,time,body.id,body.revision,env.OWNER_DISCORD_ID,before[action],
                session.key,env.OWNER_DISCORD_ID,time),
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

export async function end(env, session, erase) {
    const db = env.DB;
    if (erase) {
        check(!session.owner,403);
        const [result] = await db.batch([
            db.prepare(`DELETE FROM users WHERE discord<>? AND discord IN
                (SELECT discord FROM sessions WHERE digest=? AND idle>?) RETURNING id`)
                .bind(env.OWNER_DISCORD_ID,session.key,now()),
            db.prepare("INSERT INTO audit(event,at) SELECT 'erase',? WHERE changes()=1").bind(now())
        ]);
        check(result.results.length === 1,409);
    } else await db.prepare("DELETE FROM sessions WHERE digest=?").bind(session.key).run();
    return Response.json({ok:true}, {headers:{"Set-Cookie":cookie(sessionCookie,"",0)}});
}
