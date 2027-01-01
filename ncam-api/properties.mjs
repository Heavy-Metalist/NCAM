import {check,exact,now,random,valid} from "./security.mjs";
import {terrain} from "./public/plots/terrain.js";
import {size,inside} from "./public/plots/geometry.js";
import {workingRegions} from "./terrain.mjs";
import {kinds,validPropertyName,generatedResidence,validResident} from "./public/plots/land.js";

export const propertyPath = "/api/ncpa/properties";
export const propertyLimit = 65536;

// Read-only POST keeps search terms out of URLs. Never return resident or actor data.
export async function archive(db,body) {
    exact(body,"query","before");
    const {query,before}=body;
    check(typeof query==="string" && query.length<=64 && !/[\x00-\x1f\x7f]/.test(query));
    check(before===null || (Number.isSafeInteger(before) && before>0));
    const term=query.trim();
    const {results}=await db.prepare(`SELECT sequence,property_id AS id,property_name AS name
        FROM ncpa_archive a WHERE world=? AND sequence<?
        AND (instr(lower(property_name),lower(?)) OR instr(property_id,?))
        AND EXISTS (SELECT 1 FROM ncpa_history h WHERE h.world=a.world AND h.property_id=a.property_id)
        AND NOT EXISTS (SELECT 1 FROM ncpa_properties p WHERE p.id=a.property_id)
        ORDER BY sequence DESC LIMIT 11`)
        .bind(terrain.world,before ?? Number.MAX_SAFE_INTEGER,term,term).all();
    return Response.json({items:results.slice(0,10).map(({id,name})=>({id,name})),
        next:results.length>10 ? results[9].sequence : null});
}

export async function history(db,id,before) {
    const cursor = before ? Number(before) : Number.MAX_SAFE_INTEGER;
    check(Number.isSafeInteger(cursor) && cursor>0);
    const {results} = await db.prepare(`SELECT sequence,property_name,username,event,occurred,source,
        CASE WHEN source='herald' THEN 'System' WHEN actor_ref='owner' THEN 'Owner' ELSE 'Editor' END AS actor
        FROM ncpa_history WHERE world=? AND property_id=? AND sequence<?
        ORDER BY sequence DESC LIMIT 51`).bind(terrain.world,id,cursor).all();
    return Response.json({events:results.slice(0,50),next:results.length>50 ? results[49].sequence : null});
}

// An explicit vacancy has no username, household or editable name payload.
// Existing private plots must use the individual removal/review actions.
function opening(body) {
    return body.kind==="private" && body.occupied===false && !Object.hasOwn(body,"name");
}

async function validate(db,body) {
    if (body.kind==="public" && !Object.hasOwn(body,"name")) body.name="";
    const {action,id,revision,name,kind,chunks} = body;
    if (["assign","remove","restore","dismiss"].includes(action)) {
        exact(body,"action","id","revision","username");
        check(valid(id) && Number.isSafeInteger(revision) && revision>0);
        check(validResident(body.username));
        return;
    }
    check(["create","update","delete","reclaim"].includes(action));
    const keys = ["action"];
    if (action !== "create") {
        keys.push("id","revision");
        check(valid(id) && Number.isSafeInteger(revision) && revision>0);
    }
    if (action !== "delete" && action !== "reclaim") {
        keys.push("kind","chunks");
        if (Object.hasOwn(body,"residents")) {
            check(kind==="private" && body.occupied===true);
            keys.push("residents");
            const names=body.residents;
            check(Array.isArray(names) && names.length>0 && names.every(validResident));
            check(new Set(names.map(n=>n.toLowerCase())).size===names.length);
        } else if (!opening(body)) {
            check(action!=="create" || kind!=="private");
            keys.push("name");
            check(validPropertyName(name,kind) || (action==="update" && generatedResidence(name)));
        }
        check(typeof kind === "string" && Object.hasOwn(kinds,kind));
        if (Object.hasOwn(body,"occupied")) {
            keys.push("occupied");
            check(kind === "private" && typeof body.occupied === "boolean");
        }
        check(Array.isArray(chunks) && chunks.length && chunks.length <= 4096);
        const regions=await workingRegions(db);
        const seen = new Set();
        for (const pair of chunks) {
            check(Array.isArray(pair) && pair.length === 2 && pair.every(Number.isSafeInteger));
            check(regions.some(region=>inside(region,{x:pair[0]*size,z:pair[1]*size})) && !seen.has(pair.join()));
            seen.add(pair.join());
        }
    }
    exact(body,...keys);
}

export async function properties(db,session,body,includePopulation=false) {
    const {world} = terrain;
    if (!body) {
        const parcels = db.prepare(`SELECT id,name,kind,occupied,revision,chunks,reclamation_required,
            (SELECT json_group_array(coalesce(s.username,r.username) ORDER BY r.username_key)
                FROM ncpa_review v JOIN ncpa_residents r USING(property_id,username_key)
                LEFT JOIN herald_spelling s ON s.username_key=r.username_key
                WHERE v.property_id=p.id AND protected=0) reviews,
            (SELECT json_group_array(coalesce(s.username,r.username) ORDER BY r.username_key)
                FROM ncpa_residents r LEFT JOIN herald_spelling s ON s.username_key=r.username_key
                WHERE r.property_id=p.id) AS residents
            FROM ncpa_properties p WHERE world=? ORDER BY id`).bind(world);
        const queries=[parcels];
        if (includePopulation) queries.push(db.prepare(`SELECT collected IS NOT NULL AS ready,
            (SELECT json_group_array(username ORDER BY username_key) FROM guild_members) AS roster
            FROM herald WHERE id=1`));
        const [{results},population]=await db.batch(queries);
        const list=results.map(row => ({...row,reviews:JSON.parse(row.reviews),
            chunks:JSON.parse(row.chunks),residents:JSON.parse(row.residents)}));
        if (!population) return Response.json(list);
        const {roster,ready}=population.results[0];
        return Response.json({list,population:{ready:!!ready,names:JSON.parse(roster)}});
    }
    await validate(db,body);
    // Resolve only exact normalized matches. The INSERT trigger rechecks
    // eligibility and the per-property key still prevents duplicates.
    if (body.action==="assign" || body.residents) {
        const {results}=await db.prepare("SELECT username_key,username FROM guild_members").all();
        const roster=new Map(results.map(m=>[m.username_key,m.username]));
        const resolve=name=>{
            const canonical=roster.get(name.toLowerCase());
            check(canonical,409);
            return canonical;
        };
        if (body.residents) body.residents=body.residents.map(resolve);
        else body.username=resolve(body.username);
    }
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
    let statement,followUp;
    if (action==="restore" || action==="dismiss") {
        statement=db.prepare(`INSERT INTO ncpa_decisions(property_id,username,action,occurred,actor_ref,confirmed)
            SELECT p.id,r.username,?,?,CASE WHEN ?=1 THEN 'owner' ELSE
              (SELECT u.id FROM sessions s JOIN users u ON u.identity_key=s.identity_key WHERE s.digest=?) END,v.confirmed
            FROM ncpa_review v JOIN ncpa_residents r USING(property_id,username_key)
            JOIN ncpa_properties p ON p.id=v.property_id
            WHERE v.protected=0 AND v.username_key=lower(?) AND p.id=? AND p.world=? AND p.revision=?
              AND p.kind='private' AND p.reclamation_required=0 AND ${live}`)
            .bind(action,time,Number(session.owner),session.key,body.username,id,world,revision,...guard);
    } else if (action==="reclaim") {
        statement=db.prepare(`UPDATE ncpa_properties SET reclamation_required=0,revision=revision+1
            WHERE id=? AND world=? AND revision=? AND kind='private' AND occupied=0 AND reclamation_required=1
            AND NOT EXISTS(SELECT 1 FROM ncpa_residents WHERE property_id=ncpa_properties.id)
            AND ${live}`).bind(id,world,revision,...guard);
    } else if (action==="assign" || action==="remove") {
        // Removal snapshots the original spelling, even if the request changed case.
        // Actor is the owner role or internal random account ID, never a Discord ID.
        statement = db.prepare(`INSERT INTO ncpa_history
            (property_id,world,property_name,username,event,occurred,actor_ref,source)
            SELECT p.id,p.world,p.name,coalesce(r.username,?),?,?,
                CASE WHEN ?=1 THEN 'owner' ELSE
                    (SELECT u.id FROM sessions s JOIN users u ON u.identity_key=s.identity_key WHERE s.digest=?)
                END,'manual'
            FROM ncpa_properties p LEFT JOIN ncpa_residents r
                ON r.property_id=p.id AND r.username_key=lower(?)
            WHERE p.id=? AND p.world=? AND p.revision=? AND p.kind='private'
              AND p.reclamation_required=0 AND NOT EXISTS(SELECT 1 FROM ncpa_review WHERE property_id=p.id AND protected=0
                AND (r.username IS NULL OR username_key=r.username_key))
              AND (r.username IS NULL)=? AND ${live}`)
            .bind(body.username,action,time,Number(session.owner),session.key,body.username,
                id,world,revision,Number(action==="assign"),...guard);
    } else if (body.residents || opening(body)) {
        // The batch is serialized. Conversion keeps the stored name and does
        // not touch the residence counter. Only a successful write can assign.
        statement = action==="update" ? db.prepare(`UPDATE ncpa_properties
            SET kind='private',occupied=?,chunks=?,revision=revision+1
            WHERE id=? AND world=? AND revision=? AND kind<>'private' AND name<>''
            AND reclamation_required=0 AND ${live}`)
            .bind(occupied,JSON.stringify(chunks),id,world,revision,...guard)
            : db.prepare(`INSERT INTO ncpa_properties(id,world,name,kind,occupied,chunks)
            SELECT ?,?,'Residence #' || (last_number+1),'private',?,?
            FROM ncpa_residence_sequence WHERE singleton=1 AND ${live}`)
            .bind(id,world,occupied,JSON.stringify(chunks),...guard);
        // Migration 0006 advances the sequence for occupied inserts only.
        // Consume a number for an Open insert in the same serialized batch.
        if (opening(body) && action==="create") {
            followUp=db.prepare(`UPDATE ncpa_residence_sequence SET last_number=last_number+1
                WHERE singleton=1 AND changes()=1 AND EXISTS(
                    SELECT 1 FROM ncpa_properties WHERE id=? AND name='Residence #' || (last_number+1))`).bind(id);
        }
        if (body.residents) followUp = db.prepare(`INSERT INTO ncpa_history
            (property_id,world,property_name,username,event,occurred,actor_ref,source)
            SELECT p.id,p.world,p.name,r.value,'assign',?,
                CASE WHEN ?=1 THEN 'owner' ELSE
                    (SELECT u.id FROM sessions s JOIN users u ON u.identity_key=s.identity_key WHERE s.digest=?)
                END,'manual'
            FROM ncpa_properties p,json_each(?) r
            WHERE p.id=? AND p.world=? AND p.revision=? AND changes()=1 ORDER BY r.key`)
            .bind(time,Number(session.owner),session.key,JSON.stringify(body.residents),id,world,(revision??0)+1);
    } else if (action === "create") {
        statement = db.prepare(`INSERT INTO ncpa_properties(id,world,name,kind,occupied,chunks)
            SELECT ?,?,?,?,?,? WHERE ${live}`).bind(id,world,name,kind,occupied ?? 0,JSON.stringify(chunks),...guard);
    } else {
        const where = `WHERE world=? AND id=? AND revision=? AND reclamation_required=0 AND ${live}`
            + (generatedResidence(name) ? " AND name=?" : "");
        const args = [world,id,revision,...guard];
        if (generatedResidence(name)) args.push(name);
        const vacant = "NOT EXISTS (SELECT 1 FROM ncpa_residents WHERE property_id=ncpa_properties.id)";
        statement = action === "delete"
            ? db.prepare("DELETE FROM ncpa_properties "+where+" AND "+vacant).bind(...args)
            : db.prepare(`UPDATE ncpa_properties SET name=?,kind=?,occupied=coalesce(?,occupied),chunks=?,revision=revision+1 ${where}
                AND (?<>'private' OR (kind='private' AND coalesce(?,occupied)=occupied))
                AND ((${vacant}) OR (?='private' AND coalesce(?,occupied)=1))`)
                .bind(name,kind,occupied,JSON.stringify(chunks),...args,kind,occupied,kind,occupied);
    }
    try {
        const result = followUp ? (await db.batch([statement,followUp]))[0] : await statement.run();
        check(result.meta.changes>0,409);
    } catch (error) {
        if (/resident unavailable|UNIQUE constraint failed: ncpa_chunks/.test(String(error.message))) check(false,409);
        throw error;
    }
    return Response.json({id});
}
