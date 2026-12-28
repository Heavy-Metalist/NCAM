import test,{beforeEach,afterEach} from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {crc32,deflateRawSync} from "node:zlib";
import {database} from "./db.mjs";
import {identityContext} from "../identity.mjs";
import {digest,random,now,origin,sessionCookie} from "../security.mjs";
import worker from "../worker.mjs";
import {memoryBucket,localBucket,rgbPNG,seedTerrain,prepareTerrain} from "./terrain-store.mjs";
import {mkdtempSync,rmSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {rectangle,tileCount,tilePlan,tileShape,viewportTiles,filenameCoordinates,MAX_TILE} from "../public/plots/terrain-layout.js";
import {validatePNG,unzipPNG} from "../public/plots/terrain-format.js";
import {terrainPath,terrainAdminPath,terrainManifest} from "../terrain.mjs";

const ownerId="100000000000000001",viewerId="100000000000000002",editorId="100000000000000003";
let env,sql,identity,owner,viewer,editor;
async function session(id,permission) {
    const identity_key=await identity.derive(id);
    if(permission){const uid=random();sql.prepare("INSERT INTO users VALUES(?,?,?,?,?,?)").run(uid,identity_key,"Synthetic"+permission,"Approved",random(),now());
        sql.prepare("INSERT INTO grants VALUES(?,?,?)").run(uid,"ncpa",permission);}
    const token=random(),key=await digest(token)+":public:"+env.NCAM_VERSION.id;
    sql.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(key,identity_key,now()+43200,now()+1800);
    return {cookie:sessionCookie+"="+token,csrf:await digest("csrf:"+token)};
}
function browser(path,user=owner,body,extra={}) {
    const binary=body instanceof Uint8Array;
    return worker.fetch(new Request(origin+path,{method:body===undefined?"GET":"POST",
        headers:{Cookie:user?.cookie||"",Origin:origin,"X-NCAM-Request":"1","X-NCAM-CSRF":user?.csrf||"",
            "Content-Type":binary?"image/png":"application/json",...extra},
        body:body===undefined?undefined:binary?body:JSON.stringify(body)}),env);
}
const current=()=>sql.prepare("SELECT * FROM ncpa_terrain_state").get();
const manifest=async()=>await (await browser(terrainPath)).json();
const small={x:-2623,z:14049,width:17,height:19};
async function start(region=small){
    const res=await browser(terrainAdminPath,owner,{action:"start",revision:current().revision,...region});
    assert.equal(res.status,201);return (await res.json()).id;
}
const path=(id,t)=>terrainPath+"/tile/"+id+"/"+t.level+"/"+t.tx+"/"+t.tz;
const png=t=>rgbPNG(t.pw,t.ph,()=>[20,40,60]);
async function fill(id,region=small){
    for(const t of tilePlan(region))assert.equal((await browser(path(id,t),owner,png(t))).status,200);
}
const act=(action,id,revision=current().revision)=>browser(terrainAdminPath,owner,{action,id,revision});
const props=()=>sql.prepare("SELECT * FROM ncpa_properties ORDER BY id").all();
beforeEach(async()=>{
    env={DB:database(),TERRAIN:memoryBucket(),NCPE_TERRAIN_ENABLED:"true",NCAM_ACCESS_MODE:"public",
        NCAM_VERSION:{id:crypto.randomUUID()},IDENTITY_HMAC_SECRET:randomBytes(32).toString("hex"),
        OWNER_DISCORD_ID:ownerId,DISCORD_CLIENT_ID:viewerId,DISCORD_CLIENT_SECRET:"fixture"};
    sql=env.DB.sql;identity=await identityContext(env.IDENTITY_HMAC_SECRET,ownerId);await identity.verify(env.DB,true);
    owner=await session(ownerId);viewer=await session(viewerId,"Viewer");editor=await session(editorId,"Editor");
});
afterEach(()=>sql.close());

test("world-coordinate sparse pyramids, signed origins, 51/100 chunk and 4096 regions",()=>{
    for(const r of [{x:-2624,z:14048,width:816,height:816},{x:-12345,z:-54321,width:1600,height:1600},
        {x:29990000,z:-29999999,width:4096,height:4096}]){
        assert.ok(rectangle(r));const tiles=[...tilePlan(r)];assert.equal(tileCount(r),tiles.length);
        assert.ok(tiles.length<=512);
        for(let l=0;l<8;l++){
            const layer=tiles.filter(t=>t.level===l);
            assert.equal(layer.reduce((sum,t)=>sum+t.width*t.height,0),r.width*r.height);
            assert.ok(layer.every(t=>t.pw<=256&&t.ph<=256));
        }
        const visible=viewportTiles(r,{x:r.x+128,z:r.z+128,scale:2},512,512);
        assert.ok(visible.length<=4);assert.equal(visible[0].x,r.x);assert.equal(visible[0].z,r.z);
        assert.equal(viewportTiles(r,{x:0,z:0,scale:1},200,200).length,0);
    }
    const edge=tileShape({x:-10,z:-10,width:817,height:815},1,1,1);
    assert.deepEqual(edge,{x:502,z:502,width:305,height:303,pw:153,ph:152});
    assert.equal(tileShape(small,0,1,0),null);
    assert.equal(rectangle({x:-30000001,z:0,width:1,height:1}),false);
    assert.deepEqual(filenameCoordinates("Xaero_map_x-2624_z14048.png"),{x:-2624,z:14048});
    assert.equal(filenameCoordinates("no-coordinates.png"),null);
});
test("private read, Owner-only staging/working regions, CSRF, disabled feature",async()=>{
    assert.equal((await browser(terrainPath,null)).status,401);
    assert.equal((await browser(terrainPath,viewer)).status,200);
    assert.equal((await browser(terrainAdminPath,viewer)).status,403);
    for(const user of [viewer,editor])assert.equal((await browser(terrainAdminPath,user,{action:"start",revision:1,...small})).status,403);
    assert.equal((await browser(terrainAdminPath,owner,{action:"start",revision:1,...small},{"X-NCAM-CSRF":"bad"})).status,403);
    assert.equal((await browser(terrainAdminPath,owner,{action:"start",revision:1,...small},{Origin:"https://example.invalid"})).status,403);
    delete env.NCPE_TERRAIN_ENABLED;
    assert.equal((await manifest()).enabled,false);
    assert.equal((await browser(terrainAdminPath,owner,{action:"start",revision:1,...small})).status,503);
    assert.equal((await manifest()).working[0].width,816);
});
test("interrupted tile reservation, invalid/oversized PNG, mismatched digest, idempotent retry",async()=>{
    const id=await start(),t=[...tilePlan(small)][0],url=path(id,t);
    assert.equal((await act("activate",id)).status,409);
    assert.equal((await browser(url,viewer)).status,404);
    assert.equal((await browser(url,editor,png(t))).status,403);
    assert.equal((await browser(url,owner,Buffer.from("not PNG"))).status,400);
    assert.equal((await browser(url,owner,new Uint8Array(MAX_TILE+1))).status,413);
    assert.equal((await browser(url,owner,rgbPNG(3,3,()=>[1,2,3]))).status,400);
    const original=env.TERRAIN.put;env.TERRAIN.put=async()=>{throw Error("synthetic outage");};
    assert.equal((await browser(url,owner,png(t))).status,503);
    assert.equal(sql.prepare("SELECT ready FROM ncpa_terrain_tiles").get().ready,0);
    assert.equal((await act("activate",id)).status,409);
    env.TERRAIN.put=original;
    assert.equal((await browser(url,owner,rgbPNG(t.pw,t.ph,()=>[33,44,55]))).status,409);
    assert.equal((await browser(url,owner,png(t))).status,200);
    assert.equal((await browser(url,owner,png(t))).status,200);
    await fill(id);
    assert.equal((await act("activate",id)).status,200);
    const image=await browser(url,viewer);
    assert.equal(image.status,200);assert.equal(image.headers.get("cache-control"),"no-store");
    assert.deepEqual(Buffer.from(await image.arrayBuffer()),png(t));
    assert.equal((await browser(url,null)).status,401);
    assert.equal((await browser(url,owner,png(t))).status,409);
});
test("overlap, distant region, rollback and property history remain absolute",async()=>{
    const created=await browser("/api/ncpa/properties",editor,{action:"create",kind:"private",occupied:true,residents:["Test_River"],chunks:[[-164,878],[-163,878]]});
    assert.equal(created.status,200);
    const snapshot=JSON.stringify({p:props(),c:sql.prepare("SELECT * FROM ncpa_chunks").all(),
        h:sql.prepare("SELECT * FROM ncpa_history").all(),r:sql.prepare("SELECT * FROM ncpa_residents").all(),
        seq:sql.prepare("SELECT * FROM ncpa_residence_sequence").all()});
    const a=await start();await fill(a);assert.equal((await act("activate",a)).status,200);
    const version=current().active;
    const overlap={x:small.x+8,z:small.z+4,width:30,height:30};
    const b=await start(overlap);await fill(b,overlap);assert.equal((await act("activate",b)).status,200);
    assert.deepEqual((await manifest()).regions.map(r=>r.id),[a,b]);
    const distant={x:-12032,z:-8048,width:16,height:16};
    const c=await start(distant);await fill(c,distant);assert.equal((await act("activate",c)).status,200);
    assert.deepEqual((await manifest()).regions.map(r=>r.id),[a,b,c]);
    assert.equal((await browser("/api/ncpa/properties",editor,{action:"create",kind:"public",name:"Distant",chunks:[[-752,-503]]})).status,400);
    assert.equal((await act("rollback",version)).status,200);
    assert.deepEqual((await manifest()).regions.map(r=>r.id),[a]);
    assert.equal((await browser(path(c,[...tilePlan(distant)][0]),viewer)).status,404);
    assert.equal(JSON.stringify({p:props(),c:sql.prepare("SELECT * FROM ncpa_chunks").all(),
        h:sql.prepare("SELECT * FROM ncpa_history").all(),r:sql.prepare("SELECT * FROM ncpa_residents").all(),
        seq:sql.prepare("SELECT * FROM ncpa_residence_sequence").all()}),snapshot);
    assert.equal((await browser(terrainAdminPath,editor,{action:"expand",revision:1,...distant})).status,403);
    assert.equal((await browser(terrainAdminPath,owner,{action:"expand",revision:1,...distant})).status,200);
    assert.equal((await browser(terrainAdminPath,owner,{action:"expand",revision:1,...distant})).status,409);
    assert.equal((await browser("/api/ncpa/properties",editor,{action:"create",kind:"public",name:"Distant",chunks:[[-752,-503]]})).status,200);
    assert.equal((await act("rollback","empty")).status,200);
    assert.equal((await manifest()).working.length,2);
    assert.equal(props().length,2);
});
test("concurrent complete imports cannot both replace current revision; abandoned tiles invisible",async()=>{
    const a=await start(),b=await start();await fill(a);await fill(b);
    const at=current().revision;
    const result=await Promise.all([act("activate",a,at),act("activate",b,at)]);
    assert.deepEqual(result.map(r=>r.status).sort(),[200,409]);
    const winner=(await manifest()).regions[0].id,loser=winner===a?b:a;
    assert.equal((await act("abandon",loser)).status,200);
    assert.equal((await browser(path(loser,[...tilePlan(small)][0]),viewer)).status,404);
    assert.equal((await act("activate",loser)).status,409);
    assert.equal((await act("rollback","empty",at)).status,409);
});
function zip(name,bytes,method=8){
    const n=Buffer.from(name),payload=method===8?deflateRawSync(bytes):bytes;
    const local=Buffer.alloc(30+n.length);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(method,8);
    local.writeUInt32LE(crc32(bytes),14);local.writeUInt32LE(payload.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(n.length,26);n.copy(local,30);
    const central=Buffer.alloc(46+n.length);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(method,10);central.writeUInt32LE(crc32(bytes),16);
    central.writeUInt32LE(payload.length,20);central.writeUInt32LE(bytes.length,24);central.writeUInt16LE(n.length,28);n.copy(central,46);
    const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
    end.writeUInt32LE(central.length,12);end.writeUInt32LE(local.length+payload.length,16);return Buffer.concat([local,payload,central,end]);
}
test("PNG signature/dimensions/CRC and strict bounded ZIP entry validation",async()=>{
    const bytes=rgbPNG(257,23,()=>[10,20,30]);
    assert.equal((await validatePNG(bytes)).width,257);
    await assert.rejects(validatePNG(bytes,256));
    const broken=Buffer.from(bytes);broken[30]^=1;await assert.rejects(validatePNG(broken));
    for(const method of [0,8]){
        const data=await unzipPNG(zip("region_x-1_z-16.png",bytes,method));
        assert.deepEqual(Buffer.from(data.png),bytes);
    }
    for(const name of ["../map.png","folder/map.png","folder\\map.png","C:map.png","map.exe"])
        await assert.rejects(unzipPNG(zip(name,bytes)));
    const bomb=zip("large.png",bytes);bomb.writeUInt32LE(0xffffffff,22);await assert.rejects(unzipPNG(bomb));
});

test("local private tiles and active SQLite metadata survive a restart",async()=>{
    const directory=mkdtempSync(join(tmpdir(),"terrain-state-"));
    let db;
    try{
        const file=join(directory,"preview.sqlite"),bucket=join(directory,"tiles");
        db=database(file);let local={DB:db,TERRAIN:localBucket(bucket),NCPE_TERRAIN_ENABLED:"true"};
        const id=await seedTerrain(local,rgbPNG(17,19,()=>[1,2,3]),-17,-19);
        const first=await (await terrainManifest(local)).json();
        const row=db.sql.prepare("SELECT * FROM ncpa_terrain_tiles WHERE region_id=? AND level=0").get(id);
        db.sql.close();db=database(file);local={DB:db,TERRAIN:localBucket(bucket),NCPE_TERRAIN_ENABLED:"true"};
        assert.deepEqual(await (await terrainManifest(local)).json(),first);
        const tile=await local.TERRAIN.get(`caeldun/v1/${id}/0/0/0/${row.digest}.png`);
        assert.equal(tile.size,row.bytes);
    }finally{db?.sql.close();rmSync(directory,{recursive:true,force:true});}
});

test("rollback rejects incomplete receipts and keeps the active version",async()=>{
    const a=await start();await fill(a);await act("activate",a);
    const previous=current().active;
    const b=await start();await fill(b);await act("activate",b);
    const active=current();
    sql.prepare("DELETE FROM ncpa_terrain_tiles WHERE region_id=? AND level=0").run(a);
    assert.equal((await act("rollback",previous)).status,409);
    assert.deepEqual(current(),active);
});

test("persistent preview repairs missing original tiles without publishing or replacing overlays",async()=>{
    const directory=mkdtempSync(join(tmpdir(),"terrain-repair-"));
    const file=join(directory,"preview.sqlite"),bucket=join(directory,"tiles");
    const local={DB:database(file),TERRAIN:localBucket(bucket),NCPE_TERRAIN_ENABLED:"true"};
    try{
        const source=rgbPNG(816,816,(x,z)=>[x%256,z%256,123]);
        const id=await prepareTerrain(local,source,-2624,14048);
        const first=await (await terrainManifest(local)).json();
        const digest=local.DB.sql.prepare("SELECT digest FROM ncpa_terrain_tiles WHERE region_id=? AND level=0 AND tx=0 AND tz=0").get(id).digest;
        const key=`caeldun/v1/${id}/0/0/0/${digest}.png`;
        const original=(await local.TERRAIN.get(key)).body;
        await seedTerrain(local,rgbPNG(512,512,()=>[1,2,3]),-2624,14048);
        const second=await (await terrainManifest(local)).json();
        local.DB.sql.close();unlinkSync(join(bucket,key));
        local.DB=database(file);
        await prepareTerrain(local,rgbPNG(816,816,()=>[2,3,4]),-2624,14048);
        assert.equal(await local.TERRAIN.get(key),null);
        await prepareTerrain(local,source,-2624,14048);
        assert.deepEqual(await (await terrainManifest(local)).json(),second);
        local.DB.sql.prepare("UPDATE ncpa_terrain_state SET active=?,revision=revision+1").run(first.active);
        local.DB.sql.close();local.DB=database(file);
        assert.deepEqual(await (await terrainManifest(local)).json(),{...first,revision:second.revision+1});
        assert.deepEqual((await local.TERRAIN.get(key)).body,original);
    }finally{local.DB.sql.close();rmSync(directory,{recursive:true,force:true});}
});
