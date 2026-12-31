import test,{beforeEach,afterEach} from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {database,seedRoster} from "./db.mjs";
import {identityContext} from "../identity.mjs";
import {digest,random,now,origin,sessionCookie} from "../security.mjs";
import worker from "../worker.mjs";
import {adminPath,collectorPath,readPath,syncPath,dueSlot,processStaged} from "../collectors.mjs";
import {captureFixture,collectorRequest,signedSlot,redigest,fixtureVersion} from "./collector-fixture.mjs";

const ownerId="100000000000000001",memberId="100000000000000002";
const full=[...Array.from({length:20},(_,i)=>"Local_"+i),"Test_River","Test_Oak"];
const absent=full.filter(n=>n!=="Test_River");
let env,sql,identity,admin,member,clock,originalNow;
const secret=()=>randomBytes(32).toString("hex");
async function session(id) {
    const token=random(), key=await digest(token)+":public:"+env.NCAM_VERSION.id;
    sql.prepare("INSERT INTO sessions VALUES(?,?,?,?) ON CONFLICT(identity_key) DO UPDATE SET digest=excluded.digest,expires=excluded.expires,idle=excluded.idle")
        .run(key,await identity.derive(id),now()+43200,now()+1800);
    return {cookie:sessionCookie+"="+token,csrf:await digest("csrf:"+token)};
}
function browser(path,user=admin,body,extra={}) {
    return worker.fetch(new Request(origin+path,{method:body===undefined?"GET":"POST",
        headers:{Cookie:user?.cookie||"",Origin:origin,"X-NCAM-Request":"1","X-NCAM-CSRF":user?.csrf||"",
            "Content-Type":"application/json",...extra},body:body===undefined?undefined:JSON.stringify(body)}),env);
}
async function register(name) {
    const result=await browser(adminPath,admin,{action:"register",name});
    assert.equal(result.status,200);
    const data=await result.json(), once=data.created_credential;
    assert.ok(once.credential.startsWith("hc1."));
    return {token:once.credential,id:once.id,record:data.collectors.find(c=>c.id===once.id)};
}
async function mutate(c,action) {
    const state=await (await browser(adminPath)).json();
    const current=state.collectors.find(x=>x.id===c.id);
    return browser(adminPath,admin,{action,id:c.id,revision:current.revision});
}
const send=(c,b)=>worker.fetch(collectorRequest(c.token,b),env);
const latest=(token=env.HERALD_READ_SECRET)=>worker.fetch(new Request(origin+readPath,{headers:{Authorization:"Bearer "+token}}),env);
const processCapture=(id,slot=dueSlot(now()))=>worker.fetch(signedSlot(env.HERALD_SECRET,{capture_id:id,slot}),env);
const state=()=>sql.prepare("SELECT * FROM herald").get();
const count=table=>sql.prepare("SELECT count(*) AS n FROM "+table).get().n;
async function enableSync() {
    const res=await browser("/api/admin/herald",admin,{action:"enable",revision:state().revision});
    assert.equal(res.status,200);
}
async function advance(ms=43200000) {
    clock+=ms;
    admin=await session(ownerId);
    member=await session(memberId);
}
const capture=(names=full,ms=clock)=>captureFixture(names,ms);
async function stage(c,b=capture()) {
    const result=await send(c,b);
    assert.equal(result.status,201);
    return b.collector_verification.capture_id;
}
beforeEach(async()=>{
    // Synthetic server time at the Athens morning slot. Captures/slots are
    // independent and deterministic; no external calls or actual secrets.
    clock=Date.parse("2026-01-15T08:01:00Z");
    originalNow=Date.now;
    Date.now=()=>clock;
    env={DB:database(),NCAM_ACCESS_MODE:"public",NCAM_VERSION:{id:crypto.randomUUID()},
        IDENTITY_HMAC_SECRET:secret(),OWNER_DISCORD_ID:ownerId,DISCORD_CLIENT_ID:memberId,
        DISCORD_CLIENT_SECRET:"fixture-only",HERALD_SECRET:secret(),HERALD_READ_SECRET:secret(),
        HERALD_INGEST_ENABLED:"true",HERALD_READ_ENABLED:"true",HERALD_SCHEDULER_ENABLED:"true",
        HERALD_APPROVED_COLLECTOR_VERSION:fixtureVersion};
    sql=env.DB.sql;env.NCAM_VERSION.id=sql.prepare("SELECT release FROM maintenance").get().release;
    identity=await identityContext(env.IDENTITY_HMAC_SECRET,ownerId);
    await identity.verify(env.DB,true);
    admin=await session(ownerId);
    member=await session(memberId);
});
afterEach(()=>{ Date.now=originalNow; sql.close(); });

test("owner-only credential lifecycle, one-time secret, no secret at rest or on read",async()=>{
    assert.equal((await browser(adminPath,member)).status,403);
    assert.equal((await browser(adminPath,member,{action:"register",name:"Denied"})).status,403);
    assert.equal((await browser(adminPath,admin,{action:"register",name:"Denied"},{"X-NCAM-CSRF":"bad"})).status,403);
    const a=await register("Device A"),b=await register("Device B");
    assert.notEqual(a.token,b.token);
    const stored=sql.prepare("SELECT * FROM herald_collectors WHERE id=?").get(a.id);
    assert.notEqual(stored.credential_hash,a.token);
    assert.ok(!JSON.stringify(stored).includes(a.token));
    const list=await (await browser(adminPath)).json();
    assert.ok(!JSON.stringify(list).includes(a.token) && !JSON.stringify(list).includes(stored.credential_hash));
    assert.equal((await browser(adminPath,admin,{action:"register",name:"device a"})).status,409);
    assert.equal((await mutate(a,"disable")).status,200);
    assert.equal((await send(a,capture())).status,401);
    assert.equal((await mutate(a,"enable")).status,200);
    const rotated=await (await mutate(a,"rotate")).json();
    assert.notEqual(rotated.created_credential.credential,a.token);
    assert.equal((await send(a,capture())).status,401);
    const rotatedA={...a,token:rotated.created_credential.credential};
    await stage(rotatedA);
    assert.equal((await latest()).status,200);
    assert.equal((await mutate(rotatedA,"revoke")).status,200);
    assert.equal((await latest()).status,404);
    assert.equal((await send(rotatedA,capture())).status,401);
    assert.equal((await mutate(rotatedA,"enable")).status,409);
    assert.equal(sql.prepare("SELECT credential_hash FROM herald_collectors WHERE id=?").get(a.id).credential_hash,null);
});

test("production flags default closed; legacy/direct roster never reachable",async()=>{
    const a=await register("A");
    delete env.HERALD_INGEST_ENABLED;
    delete env.HERALD_READ_ENABLED;
    delete env.HERALD_SCHEDULER_ENABLED;
    assert.equal((await send(a,capture())).status,403);
    assert.equal((await latest()).status,403);
    assert.equal((await processCapture(crypto.randomUUID())).status,403);
    assert.equal((await worker.fetch(new Request(origin+"/api/herald/roster",{method:"POST",body:"{}"}),env)).status,410);
    assert.equal(count("herald_captures"),0);
    env.HERALD_INGEST_ENABLED="true";
    env.HERALD_APPROVED_COLLECTOR_VERSION="1.1.0-review";
    assert.equal((await send(a,capture())).status,403);
    assert.equal(count("herald_slots"),0);
});

test("two collectors stage without property changes, private roster fields only",async()=>{
    const a=await register("A"),b=await register("B");
    const id=await stage(a);
    const first=await (await latest()).json();
    assert.equal(first.capture_id,id);
    assert.deepEqual(Object.keys(first.members[0]),["username","rank"]);
    assert.equal(state().collected,null);
    assert.equal(count("herald_slots"),0);
    await advance(1000);
    const next=await stage(b,capture(absent));
    const fetched=await (await latest()).json();
    assert.equal(fetched.capture_id,next);
    const adminView=await (await browser(adminPath)).json();
    assert.equal(adminView.latest.collector_name,"B");
    assert.ok(adminView.latest.eligible);
    assert.equal(adminView.collectors.find(c=>c.id===b.id).last_collected,clock);
    assert.equal(sql.prepare("SELECT roster FROM herald_captures WHERE capture_id=?").get(id).roster,null);
    assert.equal(count("herald_captures"),2);
    assert.equal(state().collected,null);
    assert.equal((await latest(a.token)).status,401);
    assert.equal((await send({token:env.HERALD_READ_SECRET},capture())).status,401);
    assert.equal((await worker.fetch(new Request(origin+readPath,{headers:{Authorization:"Bearer "+env.HERALD_READ_SECRET,Origin:origin}}),env)).status,403);
});

test("incomplete, review, malformed, digest, count and identity mismatches fail closed",async()=>{
    const a=await register("A");
    const bad=[
        b=>b.guild="Other",
        b=>b.collector_verification.status="candidate",
        b=>b.collector_verification.collector_version="1.1.0-review",
        b=>b.collector_verification.schema_version=1,
        b=>b.collector_verification.server_member_count++,
        b=>b.collector_verification.parsed_tooltip_count--,
        b=>b.tooltip_count--,
        b=>b.members[1].username=b.members[0].username.toUpperCase(),
        b=>b.members[1].rank="Guildmaster",
        b=>b.members[0].online=false,
        b=>b.members[0].username="bad name",
        b=>b.members[0].raw_tooltip="private",
        b=>b.collector_verification.roster_sha256="a".repeat(64),
        b=>b.collector_verification.capture_elapsed_ms=10001
    ];
    // Each credential has a bounded rate; advance one minute between cases.
    for (const change of bad) {
        const c=capture(); change(c);
        assert.equal((await send(a,c)).status,400);
        await advance(60000);
    }
    assert.equal((await send(a,capture([],clock))).status,400);
    assert.equal((await send(a,capture(full,clock-86401000))).status,400);
    assert.equal((await send(a,capture(full,clock+301000))).status,400);
    const text=JSON.stringify(capture()).replace('"guild":"NewConstance"','"guild":"NewConstance","guild":"NewConstance"');
    assert.equal((await send(a,text)).status,400);
    assert.equal(count("herald_captures"),0);
    assert.equal(state().collected,null);
});

test("exact duplicate is idempotent, conflicts and older observations rejected",async()=>{
    const a=await register("A"),b=await register("B"),first=capture();
    const id=await stage(a,first);
    assert.equal((await (await send(a,first)).json()).status,"duplicate");
    const altered=structuredClone(first); altered.members.reverse(); redigest(altered);
    assert.equal((await send(a,altered)).status,409);
    assert.equal((await send(b,first)).status,409);
    assert.equal((await send(b,capture(full,clock))).status,409);
    assert.equal((await send(b,capture(full,clock-1))).status,409);
    await advance(1000);
    await stage(b);
    assert.equal((await (await send(a,first)).json()).status,"duplicate");
    assert.equal(count("herald_captures"),2);
    assert.notEqual((await (await latest()).json()).capture_id,id);
});

test("concurrent staging keeps only latest and authenticates commit-time revision",async()=>{
    const a=await register("A"),b=await register("B");
    const newer=capture(full,clock+1),older=capture(absent,clock);
    const results=await Promise.all([send(a,older),send(b,newer)]);
    assert.equal(results[1].status,201);
    assert.ok([201,409].includes(results[0].status));
    assert.equal((await (await latest()).json()).capture_id,newer.collector_verification.capture_id);
    assert.equal(sql.prepare("SELECT count(*) AS n FROM herald_captures WHERE roster IS NOT NULL").get().n,1);
    // Staged captures become ineligible on rotation, even without any new submit.
    assert.equal((await mutate(b,"rotate")).status,200);
    assert.equal((await latest()).status,404);
});

test("per-collector and aggregate limits bound submissions",async()=>{
    const a=await register("A");
    for(let i=0;i<6;i++) assert.equal((await send(a,capture(full,clock+i))).status,201);
    assert.equal((await send(a,capture(full,clock+6))).status,429);
    assert.equal(count("herald_captures"),6);
    // Aggregate budget is independent of per-collector and per-IP limits.
    sql.prepare("UPDATE limits SET hits=60 WHERE bucket LIKE 'herald-collect:%'").run();
    const b=await register("B");
    assert.equal((await send(b,capture(full,clock+7))).status,429);
});

test("read-only credential cannot process; one capture per Athens slot under races and retries",async()=>{
    const a=await register("A"),b=await register("B");
    const id=await stage(a);
    assert.equal((await processCapture(id)).status,403); // DB toggle defaults off
    await enableSync();
    assert.equal((await worker.fetch(signedSlot(env.HERALD_READ_SECRET,{capture_id:id,slot:dueSlot(now())}),env)).status,401);
    const request=signedSlot(env.HERALD_SECRET,{capture_id:id,slot:dueSlot(now())});
    const responses=await Promise.all([worker.fetch(request.clone(),env),processCapture(id)]);
    assert.deepEqual((await Promise.all(responses.map(r=>r.json()))).map(x=>x.status).sort(),["accepted","already_processed"]);
    assert.equal((await worker.fetch(request,env)).status,409); // nonce replay
    const newer=await stage(b,capture(absent,clock+1));
    assert.equal((await processCapture(newer)).status,409);
    assert.equal(count("herald_slots"),1);
    await advance();
    assert.equal((await processCapture(id)).status,409);
    assert.equal((await processCapture(newer)).status,200);
    assert.equal(count("herald_slots"),2);
    await advance();
    assert.equal((await processCapture(newer)).status,409);
    assert.equal(count("herald_slots"),2);
});

test("Athens slots respect winter/summer and pre-10 previous date",()=>{
    for (const [utc,slot] of [
        ["2026-01-01T07:59:59Z","2025-12-31T22:00"],
        ["2026-01-01T08:00:00Z","2026-01-01T10:00"],
        ["2026-01-01T20:00:00Z","2026-01-01T22:00"],
        ["2026-07-01T06:59:59Z","2026-06-30T22:00"],
        ["2026-07-01T07:00:00Z","2026-07-01T10:00"],
        ["2026-07-01T19:00:00Z","2026-07-01T22:00"],
        ["2026-03-29T07:00:00Z","2026-03-29T10:00"],
        ["2026-10-25T08:00:00Z","2026-10-25T10:00"]
    ]) assert.equal(dueSlot(Date.parse(utc)/1000),slot);
});

test("staged scheduler preserves baseline, two observations, anomaly and protected review",async()=>{
    const a=await register("A"),b=await register("B");
    const parcels="/api/ncpa/properties";
    const create=async(x,residents)=>{
        const r=await browser(parcels,admin,{action:"create",kind:"private",occupied:true,residents,chunks:[[x,890]]});
        assert.equal(r.status,200); return (await r.json()).id;
    };
    seedRoster(sql,full);
    const shared=await create(-150,["Test_River","Test_Oak"]),single=await create(-151,["Test_River"]);
    await enableSync();
    await advance(2000);
    assert.equal((await (await processCapture(await stage(a))).json()).status,"accepted");
    assert.equal(count("herald_pending"),0);
    await advance();
    const firstAbsence=await stage(b,capture(absent));
    assert.equal(count("herald_pending"),0);
    assert.equal((await (await processCapture(firstAbsence)).json()).status,"accepted");
    assert.equal(count("herald_pending"),2);
    assert.equal((await (await processCapture(firstAbsence)).json()).status,"already_processed");
    assert.equal(count("herald_pending"),2);
    await advance();
    // A population anomaly is quarantined and cannot cause automatic departure.
    const anomaly=await stage(a,capture(absent.slice(4)));
    assert.equal((await (await processCapture(anomaly)).json()).status,"quarantined");
    assert.equal(count("herald_pending"),2);
    assert.equal((await mutate(a,"revoke")).status,200);
    const dashboard=await (await browser("/api/admin/herald")).json();
    assert.equal((await browser("/api/admin/herald",admin,{action:"approve",revision:dashboard.revision})).status,409);
    assert.equal((await browser("/api/admin/herald",admin,{action:"reject",revision:dashboard.revision})).status,200);
    await advance();
    const second=await stage(b,capture(absent));
    assert.equal((await (await processCapture(second)).json()).status,"accepted");
    const all=await (await browser(parcels)).json();
    const first=all.find(p=>p.id===shared), last=all.find(p=>p.id===single);
    assert.deepEqual(first.residents,["Test_Oak","Test_River"]);
    assert.deepEqual(first.reviews,["Test_River"]);
    const resolve=(p,action,user=admin)=>browser(parcels,user,{id:p.id,action,revision:p.revision,username:"test_RIVER"});
    assert.equal((await resolve(last,"dismiss",member)).status,403);
    assert.equal((await resolve(last,"dismiss")).status,200);
    assert.equal((await resolve(last,"restore")).status,409);
    assert.equal((await resolve(first,"restore")).status,200);
    const vacant=(await (await browser(parcels)).json()).find(p=>p.id===single);
    assert.equal(vacant.reclamation_required,0);
    assert.equal(vacant.occupied,0);
    const events=(await (await browser("/api/ncpa/history/"+single)).json()).events;
    assert.equal(events[0].source,"manual");
    assert.equal(events[0].event,"remove");
    for (let i=0;i<2;i++) {
        await advance();
        await processCapture(await stage(b,capture(absent)));
    }
    assert.equal(count("herald_pending"),0);
    assert.equal(sql.prepare("SELECT protected FROM ncpa_review").get().protected,1);
});

test("slot transaction rolls back reservation and property updates on reconciliation error",async()=>{
    const a=await register("A");
    await enableSync();
    seedRoster(sql,full);
    const r=await browser("/api/ncpa/properties",admin,{action:"create",kind:"private",occupied:true,residents:["Test_River"],chunks:[[-150,890]]});
    assert.equal(r.status,200);
    await advance(2000);
    await processCapture(await stage(a));
    await advance();
    await processCapture(await stage(a,capture(absent)));
    assert.equal(count("herald_pending"),1);
    await advance();
    const id=await stage(a,capture(absent));
    sql.exec("CREATE TRIGGER broken AFTER INSERT ON ncpa_review BEGIN SELECT RAISE(ABORT,'rollback'); END");
    assert.equal((await processCapture(id)).status,503);
    assert.equal(count("herald_slots"),2);
    assert.equal(count("herald_pending"),1);
    sql.exec("DROP TRIGGER broken");
    assert.equal((await processCapture(id)).status,200);
    assert.equal(count("herald_slots"),3);
});

test("owner approves only current eligible quarantine; approval is one observation",async()=>{
    const a=await register("A");
    await enableSync();
    await stage(a);
    await processCapture((await (await latest()).json()).capture_id);
    await advance();
    const id=await stage(a,capture(full.slice(5)));
    assert.equal((await (await processCapture(id)).json()).status,"quarantined");
    const revision=state().revision;
    assert.equal((await browser("/api/admin/herald",member,{action:"approve",revision})).status,403);
    assert.equal((await browser("/api/admin/herald",admin,{action:"approve",revision})).status,200);
    assert.equal(state().decision,"accepted");
    assert.equal((await browser("/api/admin/herald",admin,{action:"approve",revision})).status,409);
    assert.equal((await (await processCapture(id)).json()).status,"already_processed");
    assert.equal(count("herald_slots"),2);
});

test("reappearance, reassignment, old collections and first baseline cannot remove residents",async()=>{
    const a=await register("A");
    await enableSync();
    const parcels="/api/ncpa/properties";
    seedRoster(sql,full);
    const result=await browser(parcels,admin,{action:"create",kind:"private",occupied:true,residents:["Test_River","Test_Oak"],chunks:[[-150,890]]});
    assert.equal(result.status,200);
    const {id}=await result.json();
    const read=async()=> (await (await browser(parcels)).json()).find(p=>p.id===id);
    sql.exec("UPDATE herald SET collected=NULL,roster='[]'");
    // Initial absence never starts a departure, even though the roster is valid.
    await advance(2000);
    await processCapture(await stage(a,capture(absent)));
    assert.equal(count("herald_pending"),0);
    await advance();
    await processCapture(await stage(a,capture(absent)));
    assert.equal(count("herald_pending"),1);
    await advance();
    await processCapture(await stage(a,capture(full)));
    assert.equal(count("herald_pending"),0);
    await advance();
    await processCapture(await stage(a,capture(absent)));
    assert.equal(count("herald_pending"),1);
    const p=await read();
    assert.equal((await browser(parcels,admin,{action:"remove",id,username:"Test_River",revision:p.revision})).status,200);
    await advance();
    await processCapture(await stage(a,capture(full)));
    assert.equal((await browser(parcels,admin,{action:"assign",id,username:"Test_River",revision:p.revision+1})).status,200);
    assert.equal(count("herald_pending"),0);
    // This capture was made before the new assignment; it cannot start absence.
    const reassignTime=clock;
    await advance();
    await processCapture(await stage(a,capture(absent,reassignTime+1)));
    assert.equal(count("herald_pending"),0);
    assert.equal((await read()).residents.length,2);
    await advance();
    await processCapture(await stage(a,capture(absent)));
    assert.equal(count("herald_pending"),1);
    await advance();
    await processCapture(await stage(a,capture(absent)));
    assert.deepEqual((await read()).reviews,["Test_River"]);
});

test("snapshot is bound to original nanosecond timestamp and superseded material is cleared",async()=>{
    const a=await register("A");
    const b=capture();
    b.collected_at=b.collected_at.replace("000Z","000000123Z");
    b.collector_verification.capture_completed_at=b.collected_at;
    redigest(b);
    const id=await stage(a,b);
    assert.equal((await (await latest()).json()).collected_at,b.collected_at);
    await advance(1000);
    await stage(a);
    const old=sql.prepare("SELECT roster,collected_at,member_count,online_count FROM herald_captures WHERE capture_id=?").get(id);
    assert.deepEqual({...old},{roster:null,collected_at:null,member_count:null,online_count:null});
});

test("owner manual reconciliation uses one eligible observation, leaving Athens slots free",async()=>{
    const a=await register("Manual");
    await enableSync();
    const id=await stage(a);
    const path="/api/admin/herald", body={action:"sync",revision:state().revision};
    assert.equal((await browser(path,member,body)).status,403);
    assert.equal((await browser(path,admin,body,{"X-NCAM-CSRF":"bad"})).status,403);
    assert.equal((await (await browser(path,admin,body)).json()).outcome,"accepted");
    assert.equal((await browser(path,admin,body)).status,409);
    assert.equal((await processCapture(id)).status,409);
    await advance(2000);
    assert.equal((await processCapture(await stage(a))).status,200);
    assert.equal(count("herald_slots"),2);
    const roster=await (await browser("/api/ncpa/properties",admin,undefined,{"X-NCAM-Population":"1"})).json();
    assert.ok(roster.population.names.includes("Test_River"));
    assert.deepEqual(roster.population.names,full.slice().sort((x,y)=>x.toLowerCase().localeCompare(y.toLowerCase())));
});

test("concurrent claims on different properties, canonical names and per-property uniqueness",async()=>{
    const a=await register("Roster");
    await enableSync();
    await processCapture(await stage(a));
    const path="/api/ncpa/properties";
    const create=(x,name)=>browser(path,admin,{action:"create",kind:"private",occupied:true,residents:[name],chunks:[[x,890]]});
    for (const n of ["TestRiver","River_Test","test_river2"]) assert.equal((await create(-150,n)).status,409);
    const responses=await Promise.all([create(-150,"tEST_RiVER"),create(-151,"Test_River")]);
    assert.deepEqual(responses.map(r=>r.status),[200,200]);
    const [parcel,other]=await (await browser(path)).json();
    for (const p of [parcel,other]) assert.deepEqual(p.residents,["Test_River"]);
    const resident={id:parcel.id,revision:parcel.revision,username:"test_river"};
    assert.equal((await browser(path,admin,{action:"assign",...resident})).status,409);
    assert.equal((await browser(path,admin,{action:"remove",...resident})).status,200);
    assert.equal(count("ncpa_residents"),1);
    assert.equal(count("ncpa_history"),3);
    assert.equal((await create(-152,"test_River")).status,200);
});

test("NCPE roster and review rights follow the plot grant, manual synchronization stays Owner-only",async()=>{
    const parcels="/api/ncpa/properties", herald="/api/admin/herald";
    const population={"X-NCAM-Population":"1","X-NCAM-Background":"1"};
    const device=await register("Permissions");
    await enableSync();
    await stage(device);
    async function approved(id,level) {
        const user=random();
        sql.prepare("INSERT INTO users VALUES(?,?,?,'Approved',?,?)")
            .run(user,await identity.derive(id),level+"User",random(),now());
        sql.prepare("INSERT INTO grants VALUES(?,?,?)").run(user,"ncpa",level);
        return session(id);
    }
    const reader=await approved(memberId,"Viewer");
    const editor=await approved("100000000000000003","Editor");
    const sync={action:"sync",revision:state().revision};
    for (const user of [reader,editor]) {
        assert.equal((await browser(herald,user)).status,403);
        assert.equal((await browser(herald,user,sync)).status,403);
    }
    assert.equal(count("herald_slots"),0);
    assert.equal((await (await browser(herald,admin,sync)).json()).outcome,"accepted");
    for (const user of [admin,editor]) {
        const result=await browser(parcels,user,undefined,population);
        assert.equal(result.status,200);
        assert.ok((await result.json()).population.names.includes("Local_0"));
    }
    const created=await browser(parcels,editor,{action:"create",kind:"private",occupied:true,
        residents:["test_river"],chunks:[[-150,890]]});
    assert.equal(created.status,200);
    const {id}=await created.json();
    sql.prepare("INSERT INTO ncpa_review(property_id,username_key,confirmed) VALUES(?,?,?)")
        .run(id,"test_river",clock);
    const forbidden=await browser(parcels,reader,undefined,population);
    assert.equal(forbidden.status,403);
    assert.doesNotMatch(await forbidden.text(),/Local_0|Test_Oak/i);
    const list=await (await browser(parcels,reader)).json();
    assert.ok(Array.isArray(list));
    assert.doesNotMatch(JSON.stringify(list),/population|Local_0|Test_Oak/i);
    assert.deepEqual(list[0].residents,["Test_River"]);
    assert.deepEqual(list[0].reviews,["Test_River"]);
    assert.equal((await browser("/api/ncpa/history/"+id,reader)).status,200);
    const decision={id,revision:list[0].revision,username:"Test_River"};
    for (const action of ["restore","dismiss"])
        assert.equal((await browser(parcels,reader,{...decision,action})).status,403);
    assert.equal((await browser(parcels,editor,{...decision,action:"restore"})).status,200);
});
