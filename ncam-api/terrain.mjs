import {check,exact,now,random,valid,jsonBody,limit,expiredLimits} from "./security.mjs";
import {rectangle,tileCount,tileShape,MAX_IMPORTS,MAX_LAYERS,MAX_WORKING,MAX_TILE} from "./public/plots/terrain-layout.js";
import {validatePNG} from "./public/plots/terrain-format.js";

export const terrainPath="/api/ncpa/terrain";
export const terrainAdminPath=terrainPath+"/admin";
export const tilePath=p=>/^\/api\/ncpa\/terrain\/tile\/([\w-]{43})\/([0-7])\/(0|[1-9]\d?)\/(0|[1-9]\d?)$/.exec(p);
const enabled=env=>env.NCPE_TERRAIN_ENABLED==="true"&&!!env.TERRAIN;
const live="EXISTS(SELECT 1 FROM sessions WHERE digest=? AND idle>? AND expires>?)";
const guard=session=>[session.key,now(),now()];
const changed=result=>check(result.meta.changes===1,409);
const key=(id,l,x,z,digest)=>`caeldun/v1/${id}/${l}/${x}/${z}/${digest}.png`;
const boxFields="id,x,z,width,height,created";
const state=db=>db.prepare("SELECT active,revision,working_revision FROM ncpa_terrain_state WHERE singleton=1").first();

export async function workingRegions(db) {
    return (await db.prepare("SELECT "+boxFields+" FROM ncpa_working_regions ORDER BY created,id").all()).results;
}
export async function terrainManifest(env) {
    const current=await env.DB.prepare(`SELECT s.active,s.revision,s.working_revision,
        (SELECT coalesce(json_group_array(json_object('id',r.id,'x',r.x,'z',r.z,
        'width',r.width,'height',r.height,'created',r.created) ORDER BY CAST(j.key AS INTEGER)),'[]')
        FROM json_each(v.layers) j JOIN ncpa_terrain_regions r ON r.id=j.value
        WHERE r.status='published') AS region_json
        FROM ncpa_terrain_state s JOIN ncpa_terrain_versions v ON v.id=s.active WHERE s.singleton=1`).first();
    const {region_json,...version}=current;
    return Response.json({world:"Caeldun",enabled:enabled(env),...version,working:await workingRegions(env.DB),
        regions:enabled(env)?JSON.parse(region_json):[]});
}
async function ownerInfo(env) {
    const db=env.DB;
    const versions=(await db.prepare("SELECT id,parent,region_id,created FROM ncpa_terrain_versions ORDER BY created DESC,id").all()).results;
    const imports=(await db.prepare(`SELECT r.*, (SELECT count(*) FROM ncpa_terrain_tiles t
        WHERE t.region_id=r.id AND t.ready=1) AS uploaded FROM ncpa_terrain_regions r ORDER BY created DESC,id`).all()).results;
    return Response.json({...await state(db),enabled:enabled(env),imports,versions,working:await workingRegions(db)});
}
function geometry(body,max=4096) {
    const {x,z,width,height}=body;const r={x,z,width,height};
    check(rectangle(r,max));return r;
}

export async function terrainAdmin(env,session,request) {
    check(session.owner,403);
    const db=env.DB;
    if(request.method==="GET") return ownerInfo(env);
    const body=await jsonBody(request,2048);
    const {action,id,revision}=body;
    check(Number.isSafeInteger(revision)&&revision>0);
    if(action==="expand") {
        exact(body,"action","revision","x","z","width","height");
        const r=geometry(body,65536);
        check(Object.values(r).every(n=>n%16===0));
        // Additive only: never shrink or invalidate existing parcels. Insert
        // and revision increment in the same serialized transaction.
        const newId=random();
        const results=await db.batch([
            db.prepare(`INSERT INTO ncpa_working_regions
                SELECT ?,?,?,?,?,? FROM ncpa_terrain_state WHERE singleton=1 AND working_revision=?
                AND (SELECT count(*) FROM ncpa_working_regions)<? AND ${live}`)
                .bind(newId,r.x,r.z,r.width,r.height,now(),revision,MAX_WORKING,...guard(session)),
            db.prepare(`UPDATE ncpa_terrain_state SET working_revision=working_revision+1
                WHERE singleton=1 AND changes()=1 AND working_revision=?`).bind(revision)
        ]);
        changed(results[0]);return ownerInfo(env);
    }
    check(enabled(env),503);
    if(action==="start") {
        exact(body,"action","revision","x","z","width","height");
        const r=geometry(body),expected=tileCount(r), newId=random();
        // Caps include abandoned imports: no unbounded orphan allocation.
        const result=await db.prepare(`INSERT INTO ncpa_terrain_regions
            SELECT ?,revision,?,?,?,?,?,?,'staging' FROM ncpa_terrain_state
            WHERE singleton=1 AND revision=? AND ${live}
            AND (SELECT count(*) FROM ncpa_terrain_regions)<?
            AND (SELECT count(*) FROM ncpa_terrain_regions WHERE status='staging')<4
            AND (SELECT json_array_length(layers) FROM ncpa_terrain_versions WHERE id=active)<?`)
            .bind(newId,r.x,r.z,r.width,r.height,expected,now(),revision,...guard(session),MAX_IMPORTS,MAX_LAYERS).run();
        changed(result);return Response.json({id:newId,expected},{status:201});
    }
    exact(body,"action","id","revision");
    check(valid(id)||id==="empty");
    if(action==="abandon") {
        changed(await db.prepare(`UPDATE ncpa_terrain_regions SET status='abandoned'
            WHERE id=? AND status='staging' AND ${live}
            AND (SELECT revision FROM ncpa_terrain_state WHERE singleton=1)=?`)
            .bind(id,...guard(session),revision).run());
    }else if(action==="activate") {
        check(valid(id));const version=random();
        // Single statement + trigger: the complete stage becomes the new
        // active version iff its base is still current and the session live.
        changed(await db.prepare(`INSERT INTO ncpa_terrain_versions
            SELECT ?,s.active,r.id,json_insert(v.layers,'$[#]',r.id),?
            FROM ncpa_terrain_state s JOIN ncpa_terrain_versions v ON v.id=s.active
            JOIN ncpa_terrain_regions r ON r.id=?
            WHERE s.singleton=1 AND s.revision=? AND r.base_revision=s.revision
            AND r.status='staging' AND json_array_length(v.layers)<?
            AND (SELECT count(*) FROM ncpa_terrain_tiles t WHERE t.region_id=r.id AND ready=1)=r.expected
            AND ${live}`).bind(version,now(),id,revision,MAX_LAYERS,...guard(session)).run());
    }else if(action==="rollback"){
        changed(await db.prepare(`UPDATE ncpa_terrain_state SET active=?,revision=revision+1
            WHERE singleton=1 AND revision=? AND active<>?
            AND EXISTS(SELECT 1 FROM ncpa_terrain_versions v WHERE v.id=?
                AND (v.id='empty' OR json_array_length(v.layers)>0)
                AND NOT EXISTS(SELECT 1 FROM json_each(v.layers) j
                    LEFT JOIN ncpa_terrain_regions r ON r.id=j.value
                    WHERE r.id IS NULL OR r.status<>'published' OR r.expected<>(
                        SELECT count(*) FROM ncpa_terrain_tiles t WHERE t.region_id=r.id AND t.ready=1)))
            AND ${live}`)
            .bind(id,revision,id,id,...guard(session)).run());
    }else check(false);
    return ownerInfo(env);
}

async function tileBytes(request) {
    check(request.headers.get("content-type")==="image/png",415);
    check(request.body&&Number(request.headers.get("content-length"))<=MAX_TILE,413);
    const buffer=new Uint8Array(MAX_TILE);let offset=0;
    const reader=request.body.getReader();
    try {
        for(;;) {
            const {done,value}=await reader.read();if(done)break;
            check(offset+value.length<=MAX_TILE,413); buffer.set(value,offset);offset+=value.length;
        }
    }finally{reader.cancel().catch(()=>{});}
    return buffer.subarray(0,offset);
}

export async function terrainTile(env,session,request,match) {
    check(enabled(env),503);
    const db=env.DB, [,id,...indices]=match,[l,x,z]=indices.map(Number);
    const r=await db.prepare("SELECT * FROM ncpa_terrain_regions WHERE id=?").bind(id).first();
    check(r,404);
    const shape=tileShape(r,l,x,z);check(shape,404);
    if(request.method==="GET") {
        // Old/unpublished/abandoned objects are not addressable by a Viewer.
        const row=await db.prepare(`SELECT t.digest,t.bytes FROM ncpa_terrain_tiles t
            JOIN ncpa_terrain_state s ON s.singleton=1 JOIN ncpa_terrain_versions v ON v.id=s.active
            JOIN json_each(v.layers) j ON j.value=t.region_id
            WHERE t.region_id=? AND t.level=? AND t.tx=? AND t.tz=? AND t.ready=1`)
            .bind(id,l,x,z).first();check(row,404);
        const object=await env.TERRAIN.get(key(id,l,x,z,row.digest));check(object&&object.size===row.bytes,503);
        return new Response(object.body,{headers:{"Content-Type":"image/png","Content-Length":String(row.bytes)}});
    }
    check(session.owner,403);
    check(r.status==="staging",409);
    const bytes=await tileBytes(request);
    let png;try{png=await validatePNG(bytes,256,MAX_TILE);}catch{check(false);}
    check(png.width===shape.pw&&png.height===shape.ph);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
    // Reserve exactly one content-addressed object per tile BEFORE writing R2.
    // Interrupted upload can retry identical bytes; differing content conflicts.
    await db.prepare(`INSERT INTO ncpa_terrain_tiles(region_id,level,tx,tz,digest,bytes)
        SELECT r.id,?,?,?,?,? FROM ncpa_terrain_regions r JOIN ncpa_terrain_state s ON s.singleton=1
        WHERE r.id=? AND r.status='staging' AND r.base_revision=s.revision AND ${live}
        ON CONFLICT(region_id,level,tx,tz) DO NOTHING`)
        .bind(l,x,z,digest,bytes.length,id,...guard(session)).run();
    const reservation=await db.prepare(`SELECT t.digest,t.ready FROM ncpa_terrain_tiles t
        JOIN ncpa_terrain_regions r ON r.id=t.region_id JOIN ncpa_terrain_state s ON s.singleton=1
        WHERE t.region_id=? AND t.level=? AND t.tx=? AND t.tz=? AND r.status='staging'
        AND r.base_revision=s.revision AND ${live}`).bind(id,l,x,z,...guard(session)).first();
    check(reservation?.digest===digest,409);
    if(reservation.ready) return Response.json({status:"stored"});
    await env.TERRAIN.put(key(id,l,x,z,digest),bytes,{httpMetadata:{contentType:"image/png"}});
    changed(await db.prepare(`UPDATE ncpa_terrain_tiles SET ready=1
        WHERE region_id=? AND level=? AND tx=? AND tz=? AND digest=?
        AND EXISTS(SELECT 1 FROM ncpa_terrain_regions r JOIN ncpa_terrain_state s ON s.singleton=1
        WHERE r.id=region_id AND r.status='staging' AND r.base_revision=s.revision) AND ${live}`)
        .bind(id,l,x,z,digest,...guard(session)).run());
    return Response.json({status:"stored"});
}
