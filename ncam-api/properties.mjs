import {check,exact,now,random,valid} from "./security.mjs";
import {terrain} from "./public/plots/terrain.js";
import {size,inside} from "./public/plots/geometry.js";
import {kinds} from "./public/plots/land.js";

export const propertyPath = "/api/ncpa/properties";
export const propertyLimit = 65536;

function validate(body) {
    const {action,id,revision,name,kind,chunks} = body;
    check(["create","update","delete"].includes(action));
    const keys = ["action"];
    if (action !== "create") {
        keys.push("id","revision");
        check(valid(id) && Number.isSafeInteger(revision) && revision>0);
    }
    if (action !== "delete") {
        keys.push("name","kind","chunks");
        check(typeof name === "string" && name === name.trim() && name.length <= 64 &&
            /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'’&(),-]*$/u.test(name));
        check(typeof kind === "string" && Object.hasOwn(kinds,kind));
        if (Object.hasOwn(body,"occupied")) {
            keys.push("occupied");
            check(kind === "private" && typeof body.occupied === "boolean");
        }
        check(Array.isArray(chunks) && chunks.length && chunks.length <= terrain.width*terrain.height/(size*size));
        const seen = new Set();
        for (const pair of chunks) {
            check(Array.isArray(pair) && pair.length === 2 && pair.every(Number.isSafeInteger));
            check(inside(terrain,{x:pair[0]*size,z:pair[1]*size}) && !seen.has(pair.join()));
            seen.add(pair.join());
        }
    }
    exact(body,...keys);
}

export async function properties(db,session,body) {
    const {world} = terrain;
    if (!body) {
        const {results} = await db.prepare(`SELECT id,name,kind,occupied,revision,chunks
            FROM ncpa_properties WHERE world=? ORDER BY id`).bind(world).all();
        return Response.json(results.map(row => ({...row,chunks:JSON.parse(row.chunks)})));
    }
    validate(body);
    // Recheck at write time as well as in the Worker. Concurrent logout,
    // revocation or reassignment must not leave a writable stale session.
    const live = `EXISTS (SELECT 1 FROM sessions s WHERE s.digest=? AND s.idle>? AND s.expires>?
        AND (?=1 OR EXISTS (SELECT 1 FROM users u JOIN grants g ON u.id=g.user_id
            WHERE u.identity_key=s.identity_key AND u.status='Approved'
            AND g.module='ncpa' AND g.level='Editor')))`;
    const time = now();
    const guard = [session.key,time,time,Number(session.owner)];
    const {action,revision,kind,name,chunks} = body;
    const id = action === "create" ? random() : body.id;
    // Preserve the saved state on legacy private edits that omit the flag.
    const occupied = kind !== "private" ? 0 : body.occupied === undefined ? null : Number(body.occupied);
    let statement;
    if (action === "create") {
        statement = db.prepare(`INSERT INTO ncpa_properties(id,world,name,kind,occupied,chunks)
            SELECT ?,?,?,?,?,? WHERE ${live}`).bind(id,world,name,kind,occupied ?? 0,JSON.stringify(chunks),...guard);
    } else {
        const where = `WHERE world=? AND id=? AND revision=? AND reclamation_required=0 AND ${live}`;
        const args = [world,id,revision,...guard];
        statement = action === "delete"
            ? db.prepare("DELETE FROM ncpa_properties "+where).bind(...args)
            : db.prepare(`UPDATE ncpa_properties SET name=?,kind=?,occupied=coalesce(?,occupied),chunks=?,revision=revision+1 ${where}`)
                .bind(name,kind,occupied,JSON.stringify(chunks),...args);
    }
    try {
        const result = await statement.run();
        check(result.meta.changes>0,409);
    } catch (error) {
        if (String(error.message).includes("UNIQUE constraint failed: ncpa_chunks")) check(false,409);
        throw error;
    }
    return Response.json({id});
}
