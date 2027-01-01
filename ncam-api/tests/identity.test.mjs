import {modules} from "../../ncam/modules.mjs";
import {test, beforeEach, afterEach} from "node:test";
import assert from "node:assert/strict";
import {createHmac, randomBytes} from "node:crypto";
import {identityContext} from "../identity.mjs";
import {readFileSync} from "node:fs";
import worker from "../worker.mjs";
import {callback, origin, digest, random, now, cleanup, Failure} from "../security.mjs";
import {authorize} from "../accounts.mjs";
import {database,seedRoster} from "./db.mjs";
import {receive as historicalReceiver,dashboard as historicalDashboard} from "./legacy-herald-reference.mjs";

const owner = "100000000000000001";
const alice = "100000000000000002";
const bob = "100000000000000003";
const auth = "/auth/discord/start";
const me = "/api/session";
const users = "/api/admin/users";
const realFetch = globalThis.fetch;
let env,sql,identity,exchangeError,requests;
beforeEach(() => {
    env = {NCAM_ACCESS_MODE:"public", NCAM_VERSION:{id:crypto.randomUUID()}, OWNER_TEST_SECRET:randomBytes(32).toString("hex"),
        IDENTITY_HMAC_SECRET:randomBytes(32).toString("hex"),
        DISCORD_CLIENT_ID:"100000000000000004",
        DISCORD_CLIENT_SECRET:"fixture-only", OWNER_DISCORD_ID:owner, DB:database()};
    sql = env.DB.sql;
    env.NCAM_VERSION.id=sql.prepare("SELECT release FROM maintenance").get().release;
    identity = alice;
    exchangeError = false;
    requests = [];
    globalThis.fetch = async (url, init) => {
        requests.push({url, init});
        if (url === "https://discord.com/api/oauth2/token") {
            if (exchangeError) return exchangeError;
            return Response.json({scope:"identify",token_type:"Bearer",access_token:"fixture-access",
                refresh_token:"fixture-refresh",expires_in:3600});
        }
        if (url === "https://discord.com/api/v10/users/@me")
            return Response.json({id:identity,username:"private-profile",email:"discard"});
        throw new Error("Untrusted outbound request");
    };
});
afterEach(() => { globalThis.fetch = realFetch; sql.close(); });

// Independent reference using only per-test random secrets and synthetic IDs.
function keyFor(id) {
    return createHmac("sha256", Buffer.from(env.IDENTITY_HMAC_SECRET,"hex"))
        .update("ncam:discord:v1:" + id).digest("hex");
}

test("OAuth start requires a custom marker and positive same-origin proof even with reduced headers",async()=>{
    const send=headers=>worker.fetch(new Request(origin+auth,{method:"POST",
        headers:{"Content-Type":"application/json","X-NCAM-Request":"1",...headers},body:"{}"}),env);
    for(const headers of [{Origin:origin},{Referer:origin+"/"},{"Sec-Fetch-Site":"same-origin"},
        {Origin:"null","Sec-Fetch-Site":"same-origin","Sec-Fetch-Mode":"cors","Sec-Fetch-Dest":"empty"}]) {
        const res=await send(headers);
        assert.equal(res.status,200);
        assert.match(res.headers.get("set-cookie"),/Max-Age=300; Secure; HttpOnly; SameSite=Lax/);
    }
    for(const [code,headers] of [["missing-origin",{}],["opaque-origin",{Origin:"null"}],
        ["marker",{Origin:origin,"X-NCAM-Request":""}],["site",{Origin:origin,"Sec-Fetch-Site":"same-site"}],
        ["site",{"Sec-Fetch-Site":"cross-site",Origin:"null"}],["mode",{Origin:origin,"Sec-Fetch-Mode":"navigate"}],
        ["destination",{Origin:origin,"Sec-Fetch-Dest":"iframe"}],["referrer",{Origin:origin,Referer:origin+".evil.invalid/?code=private"}],
        ["origin",{Origin:"https://bad.invalid",Referer:origin+"/"}]]) {
        const res=await send(headers);
        assert.equal(res.status,403);
        assert.equal(res.headers.get("X-NCAM-Start"),code);
        assert.equal(res.headers.has("set-cookie"),false);
        assert.deepEqual(await res.json(),{error:"Request unavailable"});
    }
    assert.equal((await call("/api/register",{}, {},{Origin:"null","Sec-Fetch-Site":"same-origin"})).status,403);
});

function call(path, session = {}, data, headers = {}) {
    const post = data !== undefined;
    const init = {method:post ? "POST" : "GET", headers:{
        cookie:session.cookie || "", Origin:origin, "X-NCAM-Request":"1",
        "Content-Type":"application/json","X-NCAM-CSRF":session.csrf || "",...headers
    }};
    if (post) init.body = JSON.stringify(data);
    return worker.fetch(new Request(origin + path,init),env);
}
const cookie = (r, key = "__Host-ncam") =>
    r.headers.getSetCookie().find(s => s.startsWith(key + "="))?.split(";")[0];
const gate = "/auth/owner/gate";
async function unlock() {
    const result = await call(gate,{}, {secret:env.OWNER_TEST_SECRET});
    assert.equal(result.status,200);
    return cookie(result,"__Host-ncam-test");
}
async function begin() {
    const permit = env.NCAM_ACCESS_MODE === "owner_only" ? await unlock() : "";
    const result = await call(auth,{cookie:permit}, {});
    assert.equal(result.status,200);
    const link = new URL((await result.json()).authorize);
    const path = "/auth/discord/callback?code=fixture-code&state=" + link.searchParams.get("state");
    return {link,path,cookie:[cookie(result,"__Host-ncam-flow"),permit].filter(Boolean).join("; ")};
}
async function session(response) {
    const value = cookie(response);
    assert.ok(value);
    const result = await call(me,{cookie:value});
    assert.equal(result.status,200);
    return {cookie:value,...await result.json()};
}
async function login(id = alice) {
    identity = id;
    const flow = await begin();
    return session(await call(flow.path,flow));
}
async function join() {
    const result = await call("/api/register",await login(),{username:"Test_Craft"});
    assert.equal(result.status,201);
    return session(result);
}
const mutate = (admin,action,user,extra) => call("/api/admin/" + action,admin,
    {id:user.id,revision:user.revision,...extra});
const first = async admin => (await (await call(users,admin)).json()).users[0];
async function grant(admin,level) {
    const result = await mutate(admin,"permission",await first(admin),{module:"ncme",level});
    assert.equal(result.status,200);
}

test("browser-bound S256 flow, fixed endpoints, opaque cookie and minimal retention",async () => {
    const flow = await begin();
    const params = flow.link.searchParams;
    assert.equal(flow.link.origin + flow.link.pathname,"https://discord.com/oauth2/authorize");
    assert.equal(params.get("scope"),"identify");
    assert.equal(params.get("redirect_uri"),callback);
    assert.equal(params.get("code_challenge_method"),"S256");
    const result = await call(flow.path + "&next=https://example.invalid",flow);
    assert.equal(result.status,303);
    assert.equal(result.headers.get("location"),origin + "/");
    assert.match(result.headers.getSetCookie()[1],/Path=\/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax/);
    const current = await session(result);
    assert.equal(current.status,"Unregistered");
    assert.equal(requests.length,2);
    assert.ok(requests.every(r => r.init.redirect === "manual" && r.init.signal));
    const body = requests[0].init.body;
    assert.equal(body.get("redirect_uri"),callback);
    assert.equal(await digest(body.get("code_verifier")),params.get("code_challenge"));
    assert.equal(requests[1].init.headers.Authorization,"Bearer fixture-access");
    const stored = sql.prepare("SELECT * FROM sessions").get();
    assert.equal(stored.identity_key,keyFor(alice));
    assert.equal(stored.digest,await digest(current.cookie.split("=")[1]) + ":public:" + env.NCAM_VERSION.id);
    assert.doesNotMatch(JSON.stringify([current,stored]), /fixture-|private-profile|discard/);
});

test("wrong browser, expired, missing, replayed and simultaneous OAuth state",async () => {
    const a = await begin();
    for (const flow of [{},{cookie:"__Host-ncam-flow=" + random()}])
        assert.equal(cookie(await call(a.path,flow)),undefined);
    assert.equal(cookie(await call(a.path + "&state=bad",a)),undefined);
    sql.exec("UPDATE states SET expires=0");
    assert.equal(cookie(await call(a.path,a)),undefined);
    assert.equal(requests.length,0);
    const b = await begin();
    const pair = await Promise.all([call(b.path,b),call(b.path,b)]);
    assert.equal(pair.filter(r => cookie(r)).length,1);
    assert.equal(cookie(await call(b.path,b)),undefined);
    assert.equal(requests.length,2);
});

test("exchange errors, redirects and invalid profile give clean failure with no leaks",async t => {
    const loggers = ["log","warn","error"].map(k => t.mock.method(console,k,() => {}));
    for (exchangeError of [new Response("fixture-secret",{status:400}), Response.redirect("https://example.invalid"),
        Response.json({scope:"identify email"}),Response.json({message:"x".repeat(17000)}),null]) {
        identity = 123;
        const f = await begin();
        const result = await call(f.path,f);
        assert.equal(cookie(result),undefined);
        assert.equal(result.headers.get("location"),origin + "/#signin-failed");
        assert.equal(await result.text(),"");
        assert.equal(result.headers.get("cache-control"),"no-store");
        assert.equal(result.headers.get("referrer-policy"),"no-referrer");
    }
    assert.ok(loggers.every(mock => !mock.mock.callCount()));
});

test("gate and malformed owner fail closed, health is minimal, errors stay generic",async () => {
    delete env.NCAM_ACCESS_MODE;
    assert.equal((await call(auth,{},{})).status,503);
    assert.deepEqual(await (await call("/health")).json(),{ok:true});
    env.NCAM_ACCESS_MODE = "public";
    for (env.OWNER_DISCORD_ID of ["",undefined,123,"18446744073709551616"]) {
        assert.equal((await call(auth,{},{})).status,503);
    }
    env.OWNER_DISCORD_ID = owner;
    env.DB = {prepare(){throw new Error("sensitive database failure");}};
    const r = await call(users);
    assert.equal(r.status,503);
    assert.deepEqual(await r.json(),{error:"Request unavailable"});
});

test("session rotation after login and registration, expiration and logout",async () => {
    const old = await login();
    const current = await login();
    assert.notEqual(current.cookie,old.cookie);
    assert.equal((await call(me,old)).status,401);
    const pending = await session(await call("/api/register",current,{username:"TestCraft"}));
    assert.notEqual(current.cookie,pending.cookie);
    assert.equal((await call(me,current)).status,401);
    sql.exec("UPDATE sessions SET idle=1");
    assert.equal((await call(me,pending)).status,401);
    const again = await login();
    sql.exec("UPDATE sessions SET idle=1,expires=1");
    assert.equal((await call(me,again)).status,401);
    const last = await login();
    assert.equal((await call("/api/logout",last,{})).status,200);
    assert.equal((await call(me,last)).status,401);
});

test("origin, CSRF, POST, bounded body and strict JSON",async () => {
    const u = await login();
    for (const headers of [{Origin:"null"},{Origin:"https://example.invalid"},{"X-NCAM-CSRF":""},{"X-NCAM-Request":""}])
        assert.equal((await call("/api/logout",u,{},headers)).status,403);
    assert.equal((await call("/api/logout",u)).status,405);
    assert.equal((await call(auth,{}, {x:"a".repeat(1025)})).status,413);
    assert.equal((await call(auth,{}, {},{"content-type":"text/plain"})).status,415);
    assert.equal((await call(me,u)).headers.get("access-control-allow-origin"),null);
});

test("registration rejects forged identities, SQL input, duplicate accounts and names",async () => {
    assert.equal((await call("/api/register",{}, {username:"Example"})).status,401);
    const u = await login();
    for (const data of [{username:"x'; DROP TABLE users;--"},{username:"Example",discord:owner,status:"Approved"}])
        assert.equal((await call("/api/register",u,data)).status,400);
    const a = await session(await call("/api/register",u,{username:"Example"}));
    assert.equal((await call("/api/register",a,{username:"Other"})).status,409);
    assert.equal((await call("/api/register",await login(bob),{username:"exAMPLE"})).status,409);
    assert.equal(sql.prepare("SELECT count(*) n FROM users").get().n,1);
});

test("pending, viewer, editor, unknown and cross-module boundaries, immediate revocation",async () => {
    const pending = await join();
    const admin = await login(owner);
    const path = "/api/modules/ncme";
    assert.equal((await call(path,pending)).status,403);
    assert.equal((await call(users,pending)).status,403);
    assert.equal((await mutate(admin,"approve",await first(admin))).status,200);
    assert.equal((await call(me,pending)).status,401);
    assert.deepEqual((await login()).modules,[]);
    await grant(admin,"Viewer");
    const viewer = await login();
    assert.equal((await call(path,viewer)).status,200);
    assert.equal((await call(path+"/edit-check",viewer,{module:"ncme"})).status,403);
    await grant(admin,"Editor");
    assert.equal((await call(me,viewer)).status,401);
    const editor = await login();
    assert.equal((await call(users,editor)).status,403);
    assert.equal((await mutate(editor,"delete",await first(admin))).status,403);
    assert.equal((await call(path+"/edit-check",editor,{module:"ncme"})).status,200);
    assert.equal((await call(path+"/edit-check",editor,{module:"ncpa"})).status,403);
    assert.equal((await call("/api/modules/ncpa",editor)).status,403);
    assert.equal((await call("/api/modules/unknown",admin)).status,404);
    assert.equal((await mutate(admin,"permission",await first(admin),{module:"unknown",level:"Editor"})).status,400);
    assert.equal((await mutate(admin,"revoke",await first(admin))).status,200);
    assert.equal((await call(path,editor)).status,401);
    assert.equal((await login()).status,"Pending");
    assert.equal(sql.prepare("SELECT count(*) n FROM grants").get().n,0);
});

test("owner is configuration-only and bypasses grants within declared capabilities",async () => {
    const admin = await login(owner);
    const future = {id:"future",capabilities:["Viewer"]};
    assert.ok(authorize(admin,future,"future","Viewer"));
    assert.ok(!authorize(admin,future,"future","Editor"));
    assert.ok(!authorize({...admin,owner:false,grants:{}},future,"future","Viewer"));
    assert.ok(!authorize({...admin,owner:false,grants:{future:"Editor"}},future,"future","Viewer"));
    assert.equal((await call("/api/delete",admin,{})).status,403);
    assert.equal((await call("/api/register",admin,{username:"Test"})).status,403);
    const target = {id:random(),revision:random()};
    sql.prepare("INSERT INTO users VALUES(?,?,?,'Approved',?,?)").run(target.id,keyFor(owner),"Owner",target.revision,now());
    assert.equal(await first(admin),undefined);
    for (const action of ["approve","reject","revoke","delete","permission"])
        assert.equal((await mutate(admin,action,target,action==="permission"?{module:"ncme",level:"Viewer"}:{})).status,409);
    assert.equal(sql.prepare("SELECT status FROM users").get().status,"Approved");
});

test("concurrent approvals and stale permission changes commit once with their audit",async () => {
    await join();
    const admin = await login(owner);
    const target = await first(admin);
    const approve = () => mutate(admin,"approve",target);
    const results = await Promise.all([approve(),approve()]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const updated = await first(admin);
    const change = level => mutate(admin,"permission",updated,{module:"ncme",level});
    const pair = await Promise.all([change("Editor"),change("Viewer")]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
    assert.equal(sql.prepare("SELECT count(*) n FROM audit").get().n,2);
    assert.equal(sql.prepare("SELECT count(*) n FROM grants").get().n,1);
    sql.exec("CREATE TRIGGER broken BEFORE DELETE ON grants BEGIN SELECT RAISE(ABORT,'private'); END;");
    const before = await first(admin);
    assert.equal((await mutate(admin,"permission",before,{module:"ncme",level:"No access"})).status,503);
    assert.deepEqual(await first(admin),before);
});

test("rejection, owner deletion and self-erasure remove accounts and sessions",async () => {
    const admin = await login(owner);
    for (const action of ["reject","delete","erase"]) {
        const u = await join();
        const result = action === "erase" ? await call("/api/delete",u,{}) : await mutate(admin,action,await first(admin));
        assert.equal(result.status,200);
        assert.equal((await call(me,u)).status,401);
        assert.equal(await first(admin),undefined);
    }
});

test("rate limits and bounded expiry cleanup",async t => {
    t.mock.timers.enable({apis:["Date"], now:Date.UTC(2026,0,1)});
    for (let i=0;i<20;i++) assert.equal((await call(auth,{},{})).status,200);
    assert.equal((await call(auth,{},{})).status,429);
    sql.exec("UPDATE states SET expires=1");
    await cleanup(env.DB,now());
    assert.equal(sql.prepare("SELECT count(*) n FROM states").get().n,0);
});

test("same-origin shell excludes preview controls and external scripts",async () => {
    env.ASSETS = {fetch:() => new Response(readFileSync(new URL("../public/index.html",import.meta.url)))};
    const res = await call("/");
    assert.match(res.headers.get("content-security-policy"),/connect-src 'self'/);
    assert.doesNotMatch(await res.text(),/preview|https?:|localStorage|sessionStorage/i);
    assert.equal((await call("/preview.mjs")).status,404);
});

test("owner pagination discloses only necessary fields and rejects malformed pages", async () => {
    const admin = await login(owner);
    for (let i=0; i<21; i++) {
        sql.prepare("INSERT INTO users VALUES(?,?,?,'Pending',?,?)")
            .run(random(), keyFor(String(200000000000000000n+BigInt(i))), "Builder_"+i, random(), now());
    }
    const query = {page:"1",search:"BUILDER_9",status:"Pending"};
    assert.equal((await call(users,await login(),query)).status,403);
    assert.equal((await call(users,admin,query,{"X-NCAM-CSRF":""})).status,403);
    for (const invalid of [{search:"%"},{search:"a".repeat(17)},{page:1},{status:"Owner"},{extra:true}])
        assert.equal((await call(users,admin,{...query,...invalid})).status,400);
    const results = await (await call(users,admin,query)).json();
    assert.deepEqual(results.users.map(u => u.username),["Builder_9"]);
    assert.deepEqual([results.registered,results.pending,results.approved,results.matched],[21,21,0,1]);
    const empty = await (await call(users,admin,{...query,status:"Approved"})).json();
    assert.equal(empty.matched,0);
    const a = await (await call(users,admin)).json();
    const b = await (await call(users+"?page=2",admin)).json();
    assert.equal(a.more,true);
    assert.equal(b.more,false);
    assert.equal(a.users.length,20);
    assert.equal(b.users.length,1);
    assert.equal(new Set([...a.users,...b.users].map(u => u.id)).size,21);
    assert.deepEqual(Object.keys(a.users[0]).sort(),["grants","id","revision","status","username"]);
    for (const suffix of ["?page=0","?page=-1","?page=1&page=2","?page=1%20OR%201"])
        assert.equal((await call(users+suffix,admin)).status,400);
});

test("expiry cleanup respects the batch limit and 30-day audit window", async () => {
    const time = now();
    for(let i=0;i<35;i++) {
        sql.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(random(),keyFor(String(300000000000000000n+BigInt(i))),time+100,time-1);
        sql.prepare("INSERT INTO audit VALUES('approve',?)").run(time-31*86400);
    }
    sql.prepare("INSERT INTO audit VALUES('delete',?)").run(time-29*86400);
    await cleanup(env.DB,time);
    assert.equal(sql.prepare("SELECT count(*) n FROM sessions").get().n,3);
    assert.equal(sql.prepare("SELECT count(*) n FROM audit").get().n,4);
    await cleanup(env.DB,time);
    assert.equal(sql.prepare("SELECT event FROM audit").get().event,"delete");
});

test("fixed origin, no client identity override and no raw network identifiers", async () => {
    const user = await login();
    const other = await worker.fetch(new Request("https://example.invalid/api/session"),env);
    assert.equal(other.status,404);
    const headers = {"CF-Connecting-IP":"192.0.2.14","X-Discord-ID":owner};
    const result = await call(me,user,undefined,headers);
    assert.equal((await result.json()).owner,false);
    assert.doesNotMatch(JSON.stringify(sql.prepare("SELECT * FROM limits").all()),/192\.0\.2\.14/);
    const forged = await call("/api/register",user,{username:"Owner",owner:true,grants:{ncme:"Editor"}});
    assert.equal(forged.status,400);
    const ordinary = await session(await call("/api/register",user,{username:"Owner"}));
    assert.equal(ordinary.owner,false);
    assert.equal(ordinary.status,"Pending");
});

test("native HMAC matches an independent reference, preserves snowflake precision and separates keys", async () => {
    const context = await identityContext(env.IDENTITY_HMAC_SECRET,owner);
    const fresh = await identityContext(env.IDENTITY_HMAC_SECRET,owner);
    const other = await identityContext(randomBytes(32).toString("hex"),owner);
    assert.equal(context.ownerKey,keyFor(owner));
    assert.equal(await context.derive(alice),keyFor(alice));
    assert.equal(await fresh.derive(alice),await context.derive(alice));
    assert.notEqual(await other.derive(alice),await context.derive(alice));
    // These neighboring IDs collide if converted to JS Numbers.
    assert.equal(Number(alice),Number(bob));
    assert.notEqual(await context.derive(alice),await context.derive(bob));
    for (const id of [Number(alice),"0"+alice,alice+" ","18446744073709551616",keyFor(owner)])
        assert.throws(() => context.derive(id));
});

test("missing, malformed and placeholder secrets close OAuth, registration and existing sessions", async () => {
    const user = await login();
    const admin = await login(owner);
    const flow = await begin();
    const outbound = requests.length;
    const secret = env.IDENTITY_HMAC_SECRET;
    for (env.IDENTITY_HMAC_SECRET of [undefined,null,123,"","password",secret.slice(2),secret+"00",
        "z".repeat(64),"00".repeat(32),"abcd".repeat(16),secret+"\n"]) {
        for (const response of [await call(auth,{},{}),await call(me,user),await call(users,admin),
            await call("/api/register",user,{username:"Sample"})]) {
            assert.equal(response.status,503);
            assert.deepEqual(await response.json(),{error:"Request unavailable"});
        }
        const failed = await call(flow.path,flow);
        assert.equal(failed.headers.get("location"),origin + "/#signin-failed");
        assert.equal(cookie(failed),undefined);
    }
    assert.equal(requests.length,outbound);
    assert.equal(sql.prepare("SELECT count(*) n FROM users").get().n,0);
});

test("a replacement secret cannot silently create a parallel identity or authorize an old session", async () => {
    const original = env.IDENTITY_HMAC_SECRET;
    const pending = await join();
    const admin = await login(owner);
    const target = await first(admin);
    const flow = await begin();
    const outbound = requests.length;
    env.IDENTITY_HMAC_SECRET = randomBytes(32).toString("hex");
    assert.equal((await call(auth,{},{})).status,503);
    assert.equal(cookie(await call(flow.path,flow)),undefined);
    assert.equal(requests.length,outbound);
    assert.equal((await call(me,pending)).status,503);
    assert.equal((await mutate(admin,"approve",target)).status,503);
    env.IDENTITY_HMAC_SECRET = original;
    const restored = await login();
    assert.equal(restored.username,"Test_Craft");
    assert.equal(restored.status,"Pending");
    assert.equal(sql.prepare("SELECT count(*) n FROM users").get().n,1);
    sql.exec("DELETE FROM identity_config");
    assert.equal((await call(auth,{},{})).status,503);
    assert.equal((await call(users,admin)).status,503);
});

test("registration and permissions survive new logins while deletion unlinks all grants and sessions", async () => {
    await join();
    const admin = await login(owner);
    const account = await first(admin);
    assert.equal((await mutate(admin,"approve",account)).status,200);
    await grant(admin,"Viewer");
    const a = await login();
    assert.equal((await call("/api/logout",a,{})).status,200);
    const b = await login();
    assert.equal(b.username,"Test_Craft");
    assert.equal(b.status,"Approved");
    assert.equal(b.modules[0].level,"Viewer");
    assert.equal((await first(admin)).id,account.id);
    assert.equal((await login(bob)).status,"Unregistered");
    assert.equal((await call("/api/delete",b,{})).status,200);
    assert.equal((await call(me,b)).status,401);
    assert.equal(sql.prepare("SELECT count(*) n FROM grants").get().n,0);
    assert.equal(sql.prepare("SELECT count(*) n FROM sessions WHERE identity_key=?").get(keyFor(alice)).n,0);
    assert.equal((await login()).status,"Unregistered");
});

test("D1 rejects raw snowflakes and malformed identity keys in users and sessions", () => {
    for (const bad of [alice,"",null,"G".repeat(64),"a".repeat(63),"a".repeat(64)+"\0",Buffer.alloc(64,97)]) {
        assert.throws(() => sql.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(random(),bad,2,1));
        assert.throws(() => sql.prepare("INSERT INTO users VALUES(?,?,?,'Pending',?,?)")
            .run(random(),bad,"Craft",random(),now()));
    }
});

test("verified identities stay out of SQL parameters, persisted data, logs and public API payloads",async t => {
    const loggers = ["log","warn","error","info","debug"].map(k => t.mock.method(console,k,() => {}));
    const forbidden = [owner,alice,bob,env.IDENTITY_HMAC_SECRET,env.DISCORD_CLIENT_SECRET,
        "fixture-access","fixture-refresh","private-profile","discard","fixture-code"];
    const bindings = [];
    const prepare = env.DB.prepare;
    env.DB.prepare = query => {
        const statement = prepare(query);
        const bind = statement.bind;
        statement.bind = (...values) => {
            bindings.push([query,...values]);
            return bind.call(statement,...values);
        };
        return statement;
    };
    const responses = [];
    const fetch = worker.fetch;
    t.mock.method(worker,"fetch",async (...args) => {
        const response = await fetch.call(worker,...args);
        responses.push([[...response.headers],await response.clone().text()]);
        return response;
    });
    const ordinary = await join();
    const admin = await login(owner);
    assert.equal(admin.owner,true);
    assert.equal(ordinary.owner,false);
    const target = await first(admin);
    assert.equal((await mutate(admin,"approve",target)).status,200);
    await grant(admin,"Editor");
    const editor = await login();
    assert.equal((await call("/api/modules/ncme",editor)).status,200);
    const other = await login(bob);
    assert.equal((await call("/api/register",other,{username:"Imposter",identity_key:keyFor(owner)})).status,400);
    assert.equal((await call(users,other,undefined,{"X-Identity-Key":keyFor(owner)})).status,403);
    assert.equal((await mutate(editor,"delete",target)).status,403);
    await begin(); // retain an unconsumed OAuth state for the storage check
    const tables = sql.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all();
    const rows = tables.flatMap(({name}) => sql.prepare("SELECT * FROM " + name).all());
    for (const item of forbidden) {
        assert.ok(!JSON.stringify(bindings).includes(item),"sensitive SQL parameter");
        assert.ok(!JSON.stringify(rows).includes(item),"sensitive database row");
    }
    const keys = [owner,alice,bob].map(keyFor);
    for (const key of keys) assert.ok(rows.some(row => row.identity_key === key));
    const tag = sql.prepare("SELECT key_tag FROM identity_config").get().key_tag;
    for (const value of [...forbidden,...keys,tag,"identity_key","key_tag"])
        assert.ok(!JSON.stringify(responses).includes(value),"private field in response");
    assert.ok(loggers.every(mock => !mock.mock.callCount()));
});

// A binding change creates a new immutable Cloudflare Worker version.
function release(mode) {
    env.NCAM_VERSION = {id:crypto.randomUUID()};
    sql.prepare("UPDATE maintenance SET release=?").run(env.NCAM_VERSION.id);
    env.NCAM_ACCESS_MODE = mode;
    if(mode==="owner_only") sql.prepare("INSERT OR REPLACE INTO owner_window VALUES(1,?,600,unixepoch()+600)").run(env.NCAM_VERSION.id);
}

test("persistent private Owner login stages Herald without a gate or owner window",async()=>{
    const ordinary=await login(alice);
    release("private");
    delete env.OWNER_TEST_SECRET;
    Object.assign(env,{HERALD_INGEST_ENABLED:"true", HERALD_READ_ENABLED:"false",
        HERALD_SCHEDULER_ENABLED:"false", HERALD_APPROVED_COLLECTOR_VERSION:"1.2.0"});
    assert.equal((await call(me)).headers.get("X-NCAM-Access-Mode"),"private");
    assert.equal((await call(gate,{}, {secret:"unused"})).status,403);
    const denied=await begin();
    assert.equal(cookie(await call(denied.path,denied)),undefined);
    assert.equal((await call(me,ordinary)).status,401);
    // Even a forged current-scope digest for another identity cannot establish access.
    sql.prepare("UPDATE sessions SET digest=? WHERE identity_key=?")
        .run(await digest(ordinary.cookie.split("=")[1])+":private:"+env.NCAM_VERSION.id,keyFor(alice));
    assert.equal((await call(me,ordinary)).status,401);
    const admin=await login(owner);
    assert.equal(admin.owner,true);
    assert.equal((await call("/api/register",admin,{username:"Imposter"})).status,403);
    assert.equal((await call("/api/modules/ncpa",admin)).status,200);
    assert.equal(sql.prepare("SELECT count(*) n FROM owner_window").get().n,0);
    const {captureFixture,collectorRequest}=await import("./collector-fixture.mjs");
    const path="/api/admin/herald/collectors";
    const registered=await (await call(path,admin,{action:"register",name:"Test workstation"})).json();
    const capture=captureFixture(["Test_Master","Test_Member"]);
    assert.equal((await worker.fetch(collectorRequest(registered.created_credential.credential,capture),env)).status,201);
    const latest=(await (await call(path,admin)).json()).latest;
    assert.equal(latest.count,2);
    assert.equal(latest.online_count,1);
    assert.equal(latest.capture_id,capture.collector_verification.capture_id);
    assert.equal(latest.eligible,true);
    const sync=await (await call("/api/admin/herald",admin)).json();
    assert.equal(sync.scheduler_enabled,false);
    assert.equal((await call("/api/admin/herald",admin,{action:"enable",revision:sync.revision})).status,409);
    assert.equal((await call("/api/logout",admin,{})).status,200);
    assert.equal((await call(me)).status,401); // still private, not closed after sign-out
    const again=await login(owner);
    const pending=await begin();
    sql.exec("UPDATE maintenance SET phase='failed'");
    assert.equal((await call(me,again)).status,503);
    assert.equal(cookie(await call(pending.path,pending)),undefined);
    assert.equal((await call(auth,{},{})).status,503);
    release("private");
    sql.exec("UPDATE maintenance SET phase='normal'");
    assert.equal((await call(me,again)).status,401);
    assert.equal((await login(owner)).owner,true);
});

test("missing, ambiguous, conflicting and legacy configuration can only close access",async () => {
    const version = env.NCAM_VERSION;
    for (const settings of [
        {},{NCAM_OPEN:"false"},{NCAM_OPEN:"true"},
        ...["closed","",null,true,"PUBLIC","public ","owner_only,public","open",["public"]]
            .map(NCAM_ACCESS_MODE => ({NCAM_ACCESS_MODE})),
        ...["false","true","",false,null].flatMap(NCAM_OPEN =>
            ["public","owner_only"].map(NCAM_ACCESS_MODE => ({NCAM_OPEN,NCAM_ACCESS_MODE}))),
        ...[undefined,{},null,{id:"invalid"}].map(NCAM_VERSION => ({NCAM_ACCESS_MODE:"public",NCAM_VERSION}))
    ]) {
        delete env.NCAM_ACCESS_MODE;
        delete env.NCAM_OPEN;
        Object.assign(env,{NCAM_VERSION:version},settings);
        const result = await call(me);
        assert.equal(result.status,503);
        assert.equal(result.headers.get("X-NCAM-Access-Mode"),"closed");
        assert.equal((await call(auth,{},{})).status,503);
    }
    assert.equal(sql.prepare("SELECT count(*) n FROM identity_config").get().n,0);
    assert.equal(requests.length,0);
});

test("restricted OAuth consumes a non-owner attempt without a session, account or identity write",async t => {
    release("owner_only");
    const logs = ["log","info","warn","error","debug"].map(k => t.mock.method(console,k,() => {}));
    const bindings = [];
    const prepare = env.DB.prepare;
    env.DB.prepare = query => {
        const statement = prepare(query);
        const bind = statement.bind;
        statement.bind = (...values) => { bindings.push(values); return bind.call(statement,...values); };
        return statement;
    };
    const signedOut = await call(me);
    assert.equal(signedOut.status,401);
    assert.equal(signedOut.headers.get("X-NCAM-Access-Mode"),"owner_only");
    const f = await begin();
    const denied = await call(f.path,f,undefined,{"X-Discord-ID":owner});
    assert.equal(requests.length,2);
    assert.equal(denied.status,303);
    assert.equal(denied.headers.get("Location"),origin + "/#signin-failed");
    assert.equal(cookie(denied),undefined);
    assert.match(denied.headers.get("Set-Cookie"),/^__Host-ncam-flow=; .*Max-Age=0; Secure; HttpOnly; SameSite=Lax/);
    assert.equal(denied.headers.get("Referrer-Policy"),"no-referrer");
    assert.equal(denied.headers.get("Cache-Control"),"no-store");
    assert.equal(await denied.text(),"");
    identity = owner;
    assert.equal(cookie(await call(f.path,f)),undefined);
    assert.equal(requests.length,2);
    assert.equal((await call("/api/register",{}, {username:"Test_Craft"})).status,401);
    assert.equal((await call(users)).status,401);
    for (const table of ["users","sessions","states","grants","audit"])
        assert.equal(sql.prepare("SELECT count(*) n FROM " + table).get().n,0);
    const rows = ["identity_config","limits"].flatMap(table => sql.prepare("SELECT * FROM " + table).all());
    for (const secret of [keyFor(alice),alice,owner,"private-profile","fixture-access","fixture-refresh","fixture-code"])
        assert.ok(!JSON.stringify([bindings,rows,[...denied.headers]]).includes(secret));
    assert.ok(logs.every(mock => !mock.mock.callCount()));
});

test("owner testing permits verified administration and module access with existing CSRF checks",async () => {
    await join();
    release("owner_only");
    const admin = await login(owner);
    assert.equal(admin.owner,true);
    assert.equal((await call("/api/register",admin,{username:"Imposter"})).status,403);
    assert.equal((await call("/api/delete",admin,{})).status,403);
    const target = await first(admin);
    assert.equal((await mutate({...admin,csrf:""}, "approve",target)).status,403);
    assert.equal((await mutate(admin,"approve",target)).status,200);
    await grant(admin,"Viewer");
    assert.equal((await first(admin)).grants.ncme,"Viewer");
    assert.equal((await call("/api/modules/ncme/edit-check",admin,{module:"ncme"})).status,200);
    assert.equal((await call("/api/modules/ncme/edit-check",admin,{module:"ncpa"})).status,403);
    assert.equal((await call("/api/logout",admin,{})).status,200);
    assert.equal((await call(me,admin)).status,401);
});

test("owner-only checks identity even for a current-scope non-owner cookie",async () => {
    const ordinary = await login();
    release("owner_only");
    const hash = await digest(ordinary.cookie.split("=")[1]);
    sql.prepare("UPDATE sessions SET digest=?").run(hash + ":owner_only:" + env.NCAM_VERSION.id);
    for (const [path,body] of [[me],[users],["/api/register",{username:"Claim"}],
        ["/api/modules/ncme"],["/api/delete",{}],["/api/admin/approve",{}]]) {
        assert.equal((await call(path,ordinary,body,{"X-Discord-ID":owner})).status,401);
    }
    assert.equal(sql.prepare("SELECT count(*) n FROM users").get().n,0);
});

test("retired and legacy cookies cannot gain access across restrictions or a quiet round trip",async () => {
    const pending = await join();
    const admin = await login(owner);
    const target = await first(admin);
    const legacy = await login(bob);
    sql.prepare("UPDATE sessions SET digest=? WHERE identity_key=?")
        .run(await digest(legacy.cookie.split("=")[1]),keyFor(bob));
    assert.equal((await call(me,legacy)).status,401);
    release("owner_only");
    for (const [path,body] of [[me],[users],["/api/register",{username:"Other"}],
        ["/api/admin/delete",target],["/api/delete",{}],["/api/modules/ncme"],["/api/modules/ncme/edit-check",{module:"ncme"}]])
        assert.equal((await call(path,pending,body)).status,401);
    assert.equal((await call(users,admin)).status,401);
    const freshOwner = await login(owner);
    release("closed");
    assert.equal((await call(users,freshOwner)).status,503);
    assert.equal((await call(me,pending)).status,503);
    assert.equal((await call("/api/modules/ncme",freshOwner)).status,503);
    assert.equal((await call("/api/register",pending,{})).status,503);
    release("public");
    for (const stale of [freshOwner,pending,legacy])
        assert.equal((await call(me,stale)).status,401);
    const restored = await login();
    assert.equal(restored.status,"Pending");
    assert.equal((await call("/api/modules/ncme",restored)).status,403);
    release("closed");
    release("public"); // no request at all while closed
    assert.equal((await call(me,restored)).status,401);
});

test("closed logout still requires origin, session and CSRF and removes only that session",async () => {
    const ordinary = await login();
    await login(owner);
    release("closed");
    for (const headers of [{Origin:"https://other.invalid"},{"X-NCAM-CSRF":"bad"},{"X-NCAM-Request":""}])
        assert.equal((await call("/api/logout",ordinary,{},headers)).status,403);
    const out = await call("/api/logout",ordinary,{});
    assert.equal(out.status,200);
    assert.match(out.headers.get("Set-Cookie"),/^__Host-ncam=; .*Max-Age=0/);
    assert.equal((await call("/api/logout",ordinary,{})).status,401);
    assert.equal(sql.prepare("SELECT count(*) n FROM sessions").get().n,1);
});

test("OAuth attempts cannot cross a version or mode boundary in either direction",async () => {
    identity = owner;
    for (const [from,to] of [["public","owner_only"],["owner_only","public"],
        ["public","closed"],["owner_only","closed"],["public","public"]]) {
        release(from);
        const f = await begin();
        release(to);
        const failure = await call(f.path,f);
        assert.equal(failure.headers.get("location"),origin + "/#signin-failed");
        assert.match(failure.headers.get("set-cookie"),/Max-Age=0/);
        assert.equal(cookie(failure),undefined);
        release(from);
        assert.equal(cookie(await call(f.path,f)),undefined);
    }
    const f = await begin();
    sql.prepare("INSERT OR REPLACE INTO owner_window VALUES(1,?,600,unixepoch()+600)").run(env.NCAM_VERSION.id);
    env.NCAM_ACCESS_MODE = "owner_only"; // even a reused version ID cannot cross modes
    assert.equal(cookie(await call(f.path,f)),undefined);
    assert.equal(requests.length,0);
    assert.equal(sql.prepare("SELECT count(*) n FROM sessions").get().n,0);
    assert.equal(sql.prepare("SELECT count(*) n FROM states").get().n,0);
});

test("owner gate fails closed for missing, invalid and reused keys without affecting public or closed",async () => {
    release("owner_only");
    for (env.OWNER_TEST_SECRET of [undefined,"","0".repeat(64),"bad",env.IDENTITY_HMAC_SECRET]) {
        assert.equal((await call(me)).status,503);
        assert.equal((await call(auth,{},{})).status,503);
        assert.equal((await call(gate,{}, {secret:"bad"})).status,403);
    }
    delete env.OWNER_TEST_SECRET;
    release("closed");
    assert.equal((await call(auth,{},{})).status,503);
    release("public");
    assert.equal((await call(gate,{},{})).status,403);
    assert.equal((await login()).status,"Unregistered");
});

test("gate requires same-origin POST, resists direct start and limits guesses",async () => {
    release("owner_only");
    const body = {secret:env.OWNER_TEST_SECRET};
    assert.equal((await call(gate)).status,405);
    assert.equal((await call(gate+"?secret=fixture",{},body)).status,400);
    for (const headers of [{Origin:"https://other.invalid"},{"X-NCAM-Request":""}])
        assert.equal((await call(gate,{},body,headers)).status,403);
    assert.equal((await call(auth,{},{})).status,403);
    assert.equal((await call(auth,{},body)).status,400);
    for (let i=0;i<6;i++) {
        const denied = await call(gate,{}, {secret:randomBytes(32).toString("hex")});
        assert.equal(denied.status,403);
        assert.equal(denied.headers.has("Set-Cookie"),false);
        assert.deepEqual(await denied.json(),{error:"Request unavailable"});
    }
    assert.equal((await call(gate,{},body)).status,429);
    assert.equal(sql.prepare("SELECT count(*) n FROM states").get().n,0);
    assert.equal(sql.prepare("SELECT count(*) n FROM identity_config").get().n,0);
});

test("ticket expires server-side, is version scoped and admits one concurrent start",async t => {
    t.mock.timers.enable({apis:["Date"],now:Date.UTC(2026,0,1)});
    release("owner_only");
    const result = await call(gate,{}, {secret:env.OWNER_TEST_SECRET});
    assert.match(result.headers.get("Set-Cookie"),/^__Host-ncam-test=[\w-]{43}; Path=\/; Max-Age=300; Secure; HttpOnly; SameSite=Lax/);
    const permit = cookie(result,"__Host-ncam-test");
    const stored = JSON.stringify(sql.prepare("SELECT * FROM states").all());
    assert.ok(!stored.includes(env.OWNER_TEST_SECRET) && !stored.includes(permit.split("=")[1]));
    t.mock.timers.tick(300000);
    assert.equal((await call(auth,{cookie:permit},{})).status,403);
    const old = await unlock();
    release("owner_only");
    assert.equal((await call(auth,{cookie:old},{})).status,403);
    const fresh = await unlock();
    const results = await Promise.all([1,2].map(() => call(auth,{cookie:fresh},{})));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
    assert.ok(!JSON.stringify(await results.find(r=>r.ok).json()).includes(env.OWNER_TEST_SECRET));
});

test("callback requires original ticket and deadline and consumes state on bypass",async t => {
    t.mock.timers.enable({apis:["Date"],now:Date.UTC(2026,0,1)});
    release("owner_only");
    identity = owner;
    for (const substitute of ["",await unlock()]) {
        const f = await begin();
        const bad = {cookie:[f.cookie.split(";")[0],substitute].filter(Boolean).join("; ")};
        const denied = await call(f.path,bad);
        assert.equal(denied.headers.get("location"),origin+"/#signin-failed");
        assert.ok(denied.headers.getSetCookie().some(c=>c.startsWith("__Host-ncam-test=;") && c.includes("Max-Age=0")));
        assert.equal(cookie(await call(f.path,f)),undefined);
    }
    const permit = await unlock();
    t.mock.timers.tick(290000);
    const start = await call(auth,{cookie:permit},{});
    const state = new URL((await start.json()).authorize).searchParams.get("state");
    t.mock.timers.tick(11000);
    const callback = await call("/auth/discord/callback?code=fixture&state="+state,
        {cookie:permit+"; "+cookie(start,"__Host-ncam-flow")});
    assert.equal(cookie(callback),undefined);
    assert.equal(requests.length,0);
});

for (const target of modules) test("module access matrix and session revocation: " + target.id, async () => {
    const path = "/api/modules/" + target.id;
    const edit = (session,id=target.id) => call(path+"/edit-check",session,{module:id});
    const ownerSession = await login(owner);
    assert.equal((await call(path)).status,401);
    assert.equal((await call(path,ownerSession)).status,200);
    assert.equal((await edit(ownerSession)).status,target.capabilities.includes("Editor") ? 200 : 403);
    assert.deepEqual(ownerSession.modules.map(m => m.id),modules.map(m => m.id));

    async function verify(member,level) {
        const visible = level ? [target.id] : [];
        assert.deepEqual(member.modules.map(m => m.id),visible);
        if (level) {
            assert.equal(member.modules[0].level,level);
            assert.deepEqual(member.modules[0].capabilities,level === "Viewer" ? ["Viewer"] : ["Viewer","Editor"]);
        }
        assert.equal((await call(users,member)).status,403);
        assert.equal((await mutate(member,"approve",{id:random(),revision:random()})).status,403);
        for (const {id} of modules) {
            const route = "/api/modules/" + id;
            assert.equal((await call(route,member)).status,id === target.id && level ? 200 : 403);
            assert.equal((await call(route+"/edit-check",member,{module:id})).status,
                id === target.id && level === "Editor" ? 200 : 403);
            if (id !== target.id) assert.equal((await edit(member,id)).status,403);
        }
    }

    await verify(await login());
    const pending = await join();
    await verify(pending);
    assert.equal((await mutate(ownerSession,"approve",await first(ownerSession))).status,200);
    let member = await login();
    await verify(member);
    for (const level of [...target.capabilities,"No access"]) {
        const second = await login();
        const result = await mutate(ownerSession,"permission",await first(ownerSession),{module:target.id,level});
        assert.equal(result.status,200);
        for (const stale of [member,second]) {
            assert.equal((await call(path,stale)).status,401);
            assert.equal((await edit(stale)).status,401);
        }
        member = await login();
        await verify(member,level === "No access" ? undefined : level);
    }
});

test("NCME protects the document, assets and published snapshot independently of navigation",async () => {
    const paths = ["/market/","/market/app.js?v=5","/market/assets/items.svg","/market/data/market.json"];
    const member = await join();
    const admin = await login(owner);
    const original = globalThis.fetch;
    let reads = 0;
    env.ASSETS = {fetch(request) {
        assert.equal(request.headers.get("cookie"),null);
        reads++;
        return new Response(new URL(request.url).pathname === "/market/"
            ? '<body data-workspace="ncme">' : "static");
    }};
    globalThis.fetch = async (url,options) => {
        if (url !== "https://heavy-metalist.github.io/NCAM/data/market.json") return original(url,options);
        assert.equal(options.redirect,"manual");
        assert.equal(options.cache,"no-store");
        assert.ok(!options.headers);
        reads++;
        return Response.json({fixture:true});
    };
    async function verify(session,status) {
        const expected = status === 200 ? await (await call("/api/session",session)).json() : null;
        const before = reads;
        for (const path of paths) {
            const response = await call(path,session);
            assert.equal(response.status,status,path);
            const html = await response.text();
            if (path === "/market/" && expected) {
                const encoded = html.match(/data-session="([^"]+)"/)[1];
                assert.deepEqual(JSON.parse(decodeURIComponent(encoded)),expected);
            } else assert.ok(!html.includes("data-session="));
            assert.equal(response.headers.get("cache-control"),"no-store");
        }
        assert.equal(reads-before,status === 200 ? paths.length : 0);
    }
    await verify({},401);
    await verify(member,403);
    await verify(admin,200);
    await mutate(admin,"approve",await first(admin));
    await mutate(admin,"permission",await first(admin),{module:"ncpa",level:"Editor"});
    await verify(await login(),403);
    for (const level of ["Viewer","Editor"]) {
        await grant(admin,level);
        const session = await login();
        await verify(session,200);
        assert.equal((await call(paths[3],session,{})).status,405);
        assert.equal((await call(paths[3]+"?url=other",session)).status,400);
        assert.equal((await call("/market/index.html",session)).status,404);
        await grant(admin,"No access");
        await verify(session,401);
    }
    env.NCAM_ACCESS_MODE = "closed";
    await verify(admin,503);
});

test("NCME Workers fetch never follows or accepts redirected snapshots",async () => {
    const admin = await login(owner);
    const feed = "https://heavy-metalist.github.io/NCAM/data/market.json";
    const path = "/market/data/market.json";
    const fixture = '{"fixture": true}\n';
    for (const kind of ["direct",301,302,303,307,308,"followed","wrong-origin"]) {
        const calls = [];
        globalThis.fetch = async (url,options) => {
            calls.push([url,options.redirect]);
            if (options.redirect === "error") throw new TypeError("Unsupported Workers redirect mode");
            if (typeof kind === "number") return Response.redirect("https://example.invalid/",kind);
            const response = new Response(fixture,{headers:{"Content-Type":"application/json; charset=utf-8"}});
            Object.defineProperties(response,{
                url:{value:kind === "wrong-origin" ? "https://example.invalid/" : feed},
                redirected:{value:kind === "followed"}
            });
            return response;
        };
        const result = await call(path,admin);
        assert.deepEqual(calls,[[feed,"manual"]]);
        assert.equal(result.status,kind === "direct" ? 200 : 503);
        if (kind === "direct") assert.equal(await result.text(),fixture);
    }
});

test("NCME polling preserves idle expiry, bounds downloads and rejects upstream failures",async () => {
    const admin = await login(owner);
    const path = "/market/data/market.json";
    const expiry = now()+60;
    sql.prepare("UPDATE sessions SET idle=?").run(expiry);
    globalThis.fetch = async () => Response.json({fixture:true});
    assert.deepEqual(await (await call(path,admin)).json(),{fixture:true});
    assert.equal(sql.prepare("SELECT idle FROM sessions").get().idle,expiry);
    for (const response of [new Response(null,{status:302}),new Response("html"),
        new Response(new Uint8Array(4194305),{headers:{"Content-Type":"application/json"}})]) {
        globalThis.fetch = async () => response;
        assert.equal((await call(path,admin)).status,503);
    }
});

test("NCPA routes require their own grant and draft checks require Editor", async () => {
    let reads = 0;
    env.ASSETS = {fetch(request) {
        assert.equal(request.headers.get("cookie"),null);
        reads++;
        return new Response("fixture");
    }};
    const paths = ["/ncpe-logo.png","/plots/land.js","/plots/labels.js","/plots/","/plots/map.css","/plots/map.js","/plots/geometry.js","/plots/terrain.js","/plots/terrain.png"];
    async function verify(session,status) {
        const before = reads;
        for (const path of paths) {
            const response = await call(path,session);
            assert.equal(response.status,status,path);
            assert.equal(response.headers.get("cache-control"),"no-store");
        }
        assert.equal(reads-before,status === 200 ? paths.length : 0);
    }
    const edit = session => call("/api/modules/ncpa/edit-check",session,{module:"ncpa"});
    await verify({},401);
    await verify(await join(),403);
    const admin = await login(owner);
    await verify(admin,200);
    await mutate(admin,"approve",await first(admin));
    await grant(admin,"Editor");
    await verify(await login(),403);
    for (const level of ["Viewer","Editor"]) {
        await mutate(admin,"permission",await first(admin),{module:"ncpa",level});
        const member = await login();
        await verify(member,200);
        assert.equal((await edit(member)).status,level === "Editor" ? 200 : 403);
        assert.equal((await edit({...member,csrf:""})).status,403);
        assert.equal((await call("/plots/",member,{})).status,405);
        await mutate(admin,"permission",await first(admin),{module:"ncpa",level:"No access"});
        await verify(member,401);
        assert.equal((await edit(member)).status,401);
    }
    env.NCAM_ACCESS_MODE = "closed";
    await verify(admin,503);
});

test("Trading Company workspace requires a live NCTC grant or owner",async () => {
    let count = 0;
    env.ASSETS = {fetch(request) {
        count++;
        assert.equal(request.headers.get("cookie"),null);
        return new Response("fixture");
    }};
    const page = "/trading/";
    assert.equal((await call(page)).status,401);
    assert.equal((await call(page,await join())).status,403);
    const admin = await login(owner);
    assert.equal((await call(page,admin)).status,200);
    await mutate(admin,"approve",await first(admin));
    await grant(admin,"Editor");
    assert.equal((await call(page,await login())).status,403);
    for (const level of ["Viewer","Editor"]) {
        await mutate(admin,"permission",await first(admin),{module:"nctc",level});
        const member = await login();
        assert.equal((await call(page,member)).status,200);
        assert.equal((await call(page,member,{})).status,405);
        await mutate(admin,"permission",await first(admin),{module:"nctc",level:"No access"});
        assert.equal((await call(page,member)).status,401);
    }
    env.NCAM_ACCESS_MODE = "closed";
    assert.equal((await call(page,admin)).status,503);
    assert.equal(count,3);
});

test("municipal edits require live Editor access, CSRF, valid bounds and atomic revisions",async () => {
    const path = "/api/ncpa/properties";
    const draft = {action:"create",name:"North Park",kind:"landmark",chunks:[[-164,878],[-163,878],[-163,879]]};
    assert.equal((await call(path)).status,401);
    const pending = await join();
    assert.equal((await call(path,pending,draft)).status,403);
    const admin = await login(owner);
    await mutate(admin,"approve",await first(admin));
    const set = async level => mutate(admin,"permission",await first(admin),{module:"ncpa",level});
    await set("Viewer");
    const viewer = await login();
    assert.deepEqual(await (await call(path,viewer)).json(),[]);
    assert.equal((await call(path,viewer,draft)).status,403);
    await set("Editor");
    const editor = await login();
    assert.equal((await call(path,{...editor,csrf:""},draft)).status,403);
    assert.equal((await call(path,editor,draft,{Origin:"https://example.invalid"})).status,403);
    for (const patch of [{chunks:[]},{chunks:[[0,878]]},{chunks:[[-114,929]]},{chunks:[[-115.5,900]]},
        {chunks:[[-114,928],[-114,928]]},{chunks:[null]},{kind:"occupied"},{color:"red"},{occupied:true},
        {name:""},{name:"<svg>"},{name:"a".repeat(65)},{kind:"__proto__"}]) {
        assert.equal((await call(path,editor,{...draft,...patch})).status,400);
    }
    assert.ok(!(await call(path,editor,{...draft,name:"a".repeat(66000)})).ok);
    const result = await call(path,editor,draft);
    assert.equal(result.status,200);
    const {id} = await result.json();
    const update = {...draft,action:"update",id,revision:1,name:"West Park",kind:"government"};
    const other = {...draft,chunks:[[-114,928]]};
    assert.equal((await call(path,admin,other)).status,200);
    const read = async () => (await (await call(path,admin)).json()).find(p => p.id===id);
    assert.equal((await call(path,editor,{...update,chunks:[[-115,928],[-114,928]]})).status,409);
    assert.deepEqual((await read()).chunks,draft.chunks);
    assert.equal((await call(path,admin,draft)).status,409);
    const replies = await Promise.all([call(path,editor,update),call(path,admin,update)]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(await read(),{id,reviews:[],name:update.name,kind:"government",occupied:0,reclamation_required:0,residents:[],chunks:draft.chunks,revision:2});
    const remove = {action:"delete",id,revision:2};
    assert.equal((await call(path,editor,{...remove,revision:1})).status,409);
    await set("Viewer");
    assert.equal((await call(path,editor,remove)).status,401);
    assert.equal((await call(path,await login(),remove)).status,403);
    assert.equal((await call(path,admin,remove)).status,200);
    assert.equal((await call(path,admin,draft)).status,200);
});

// Seed a pre-existing, vacant parcel without exposing that state on creation.
function legacyParcel({name,chunks}) {
    const id=random();
    sql.prepare("INSERT INTO ncpa_properties(id,world,name,kind,chunks) VALUES(?,'Caeldun',?,'private',?)")
        .run(id,name,JSON.stringify(chunks));
    return id;
}

test("Occupied private creation and conversion require residents, preserve names and reject stale edits",async()=>{
    const path="/api/ncpa/properties", admin=await login(owner);
    const draft={action:"create",name:"West House",kind:"private",chunks:[[-161,880]]};
    for (const patch of [{},{occupied:false},{occupied:true},{occupied:1},{occupied:"false"},{occupied:null},
        {kind:"taken"},{resident:"Nobody"},{reclamation_required:0}])
        assert.equal((await call(path,admin,{...draft,...patch})).status,400);
    const {id}=await (await call(path,admin,{...draft,kind:"public"})).json();
    const edit={...draft,action:"update",revision:1,id};
    for(const patch of [{},{occupied:true},{occupied:false}])
        assert.equal((await call(path,admin,{...edit,...patch})).status,409);
    seedRoster(sql,["Oak","Test_River"]);
    const convert={action:"update",id,revision:1,kind:"private",chunks:draft.chunks,occupied:true,residents:["Oak","Test_River"]};
    for(const residents of [[],["a"],["Oak","oak"]])
        assert.equal((await call(path,admin,{...convert,residents})).status,400);
    const read=async()=>(await (await call(path,admin)).json())[0];
    assert.equal((await read()).kind,"public");
    assert.equal((await call(path,admin,convert)).status,200);
    assert.equal((await call(path,admin,{...convert,residents:["Unexpected"]})).status,409);
    assert.deepEqual(await read(),{id,reviews:[],name:draft.name,kind:"private",occupied:1,reclamation_required:0,
        residents:convert.residents,chunks:draft.chunks,revision:4});
    assert.equal(sql.prepare("SELECT last_number FROM ncpa_residence_sequence").get().last_number,0);
    assert.equal(sql.prepare("SELECT count(*) n FROM ncpa_history").get().n,2);
});

test("Existing private markers survive edits and holds block manual overrides",async()=>{
    const admin=await login(owner),path="/api/ncpa/properties";
    const draft={name:"West House",kind:"private",chunks:[[-161,880]]};
    const id=legacyParcel(draft);
    const edit={...draft,action:"update",revision:1,id};
    assert.equal((await call(path,admin,{...edit,occupied:true})).status,409);
    sql.prepare("UPDATE ncpa_properties SET occupied=1 WHERE id=?").run(id);
    assert.equal((await call(path,admin,{...edit,occupied:false})).status,409);
    assert.equal((await call(path,admin,edit)).status,200);
    assert.equal(sql.prepare("SELECT occupied FROM ncpa_properties").get().occupied,1);
    sql.prepare("UPDATE ncpa_properties SET occupied=0,reclamation_required=1 WHERE id=?").run(id);
    for(const patch of [{...edit,occupied:true},{...edit,kind:"public"},{action:"delete",id}])
        assert.equal((await call(path,admin,{...patch,revision:2})).status,409);
});

test("Public names are optional, editable and removable on the same parcel",async()=>{
    const session=await login(owner), path="/api/ncpa/properties",chunks=[[-150,890]];
    const send=body=>call(path,session,{kind:"public",chunks,...body});
    const {id}=await (await send({action:"create"})).json();
    assert.ok(id);
    for(const [i,name] of ["","Park",""].entries()) {
        if(i) assert.equal((await send({action:"update",id,revision:i,name})).status,200);
        const [p]=await (await call(path,session)).json();
        assert.equal(p.id,id);
        assert.equal(p.name,name);
        assert.deepEqual(p.chunks,chunks);
        assert.equal(p.revision,i+1);
    }
    for(const kind of ["private","industrial","landmark","government","harbor"])
        assert.equal((await send({action:"update",name:"",kind,id,revision:3})).status,400);
    assert.throws(()=>sql.prepare("UPDATE ncpa_properties SET kind='industrial' WHERE id=?").run(id));
});

test("NCPA stores punctuated names literally and rejects markup and controls",async()=>{
    const session = await login(owner), path = "/api/ncpa/properties";
    const name = "King's_House/West;".padEnd(64,"x");
    const draft = {action:"create",name,kind:"public",chunks:[[-150,890]]};
    for (const invalid of ["A\nB","A\u0000B","A\tB","<b>Hall</b>",name+"!","A".repeat(65)])
        assert.equal((await call(path,session,{...draft,name:invalid})).status,400);
    const {id} = await (await call(path,session,draft)).json();
    const read = async () => (await (await call(path,session)).json())[0].name;
    assert.equal(await read(),name);
    const renamed = "_Market/Hall; O’Brien's";
    assert.equal((await call(path,session,{...draft,id,revision:1,action:"update",name:renamed})).status,200);
    assert.equal(await read(),renamed);
});

test("Resident changes are authorized, atomic and retained after parcel deletion",async () => {
    await join();
    const admin=await login(owner);
    await mutate(admin,"approve",await first(admin));
    const set=async level=>mutate(admin,"permission",await first(admin),{module:"ncpa",level});
    const path="/api/ncpa/properties";
    const draft={action:"create",name:"West House",kind:"private",chunks:[[-150,890]]};
    const id=legacyParcel(draft);
    const timeline="/api/ncpa/history/"+id;
    const read=async ()=>(await (await call(path,admin)).json())[0];
    seedRoster(sql,["MiX_User","Birch"]);
    const add={action:"assign",username:"MiX_User",revision:1,id};
    assert.equal((await call(timeline)).status,401);
    await set("Viewer");
    const viewer=await login();
    assert.equal((await call(timeline,viewer)).status,200);
    assert.equal((await call(path,viewer,add)).status,403);
    await set("Editor");
    const editor=await login();
    assert.equal((await call(path,{...editor,csrf:""},add)).status,403);
    for(const username of ["ab","A".repeat(17),"A.B","Æon","A B","ABC\n",null])
        assert.equal((await call(path,editor,{...add,username})).status,400);
    assert.equal((await call(path,editor,{...add,source:"herald"})).status,400);
    assert.equal((await call(path,editor,add)).status,200);
    assert.equal((await call(path,editor,{...add,revision:2,username:"mix_USER"})).status,409);
    const second={...add,username:"Birch",revision:2};
    const responses=await Promise.all([call(path,editor,second),call(path,admin,second)]);
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual((await read()).residents,["Birch","MiX_User"]);
    const rename={...draft,id,revision:3,action:"update",name:"East House"};
    for(const cmd of [{...rename,occupied:false},{...rename,kind:"landmark"},{action:"delete",id,revision:3}])
        assert.equal((await call(path,admin,cmd)).status,409);
    assert.equal((await call(path,admin,rename)).status,200);
    const remove={...add,action:"remove",username:"mix_user",revision:4};
    await set("Viewer");
    assert.equal((await call(path,editor,remove)).status,401);
    assert.equal((await call(path,admin,remove)).status,200);
    assert.deepEqual((await read()).residents,["Birch"]);
    assert.equal((await read()).occupied,1);
    assert.equal((await call(path,admin,{...remove,username:"Birch",revision:5})).status,200);
    assert.equal((await read()).occupied,0);
    assert.equal((await call(path,admin,{action:"delete",id,revision:6})).status,200);
    const {events}=await (await call(timeline,admin)).json();
    assert.deepEqual(events.map(e=>e.username),["Birch","MiX_User","Birch","MiX_User"]);
    assert.deepEqual(events.map(e=>e.event),["remove","remove","assign","assign"]);
    assert.equal(events[3].actor,"Editor");
    assert.equal(events[3].property_name,"West House");
    assert.equal(events[0].property_name,"East House");
    assert.ok(events.every(e=>e.source==="manual" && e.occurred>0 && !("actor_ref" in e)));
});

test("Archive discovery, literal search, cursor pages and module authorization",async()=>{
    const path="/api/ncpa/properties", list="/api/ncpa/archive";
    const page=(session,query="",before=null)=>call(list,session,{query,before});
    assert.equal((await page({})).status,401);
    const pending=await join(), admin=await login(owner);
    assert.equal((await page(pending)).status,403);
    await mutate(admin,"approve",await first(admin));
    assert.equal((await page(await login())).status,403);
    const grant=async level=>mutate(admin,"permission",await first(admin),{module:"ncpa",level});
    await grant("Viewer");
    const viewer=await login();
    seedRoster(sql,["River_01"]);
    const ids=[];
    for (let i=0;i<13;i++) {
        const draft={action:"create",name:"House "+i,kind:"private",chunks:[[-150,890]]};
        const id=legacyParcel(draft);
        ids.push(id);
        const change={id,action:"assign",revision:1,username:"River_01"};
        if (i!==0) {
            assert.equal((await call(path,admin,change)).status,200);
            if (i===12) break; // Active property must not appear
            assert.equal((await call(path,admin,{...change,action:"remove",revision:2})).status,200);
        }
        if(i===11) assert.equal((await call(path,admin,{...draft,id,revision:3,action:"update",name:"Final_House"})).status,200);
        assert.equal((await call(path,admin,{id,action:"delete",revision:i===0?1:i===11?4:3})).status,200);
    }
    const response=await page(viewer);
    assert.equal(response.status,200);
    assert.equal(response.headers.get("cache-control"),"no-store");
    const {items,next}=await response.json();
    assert.equal(items.length,10);
    assert.deepEqual(items[0],{id:ids[11],name:"Final_House"});
    const tail=await (await page(viewer,"",next)).json();
    assert.deepEqual(tail,{items:[{id:ids[1],name:"House 1"}],next:null});
    assert.deepEqual(items.map(p=>p.id),ids.slice(2,12).reverse());
    for (const q of ["FINAL_HOUSE",ids[11]])
        assert.deepEqual((await (await page(viewer,q)).json()).items,[items[0]]);
    assert.equal((await (await page(viewer,"%")).json()).items.length,0);
    assert.equal((await (await page(viewer,"River_01")).json()).items.length,0);
    const timeline=await (await call("/api/ncpa/history/"+ids[11],viewer)).json();
    assert.equal(timeline.events.length,2);
    assert.equal((await page(viewer,"",0)).status,400);
    assert.equal((await page(viewer,"x".repeat(65))).status,400);
    assert.equal((await page({...viewer,csrf:""})).status,403);
    await grant("Editor");
    assert.equal((await page(viewer)).status,401);
    assert.equal((await page(await login())).status,200);
    assert.equal((await page(admin)).status,200);
});

test("Archive migration recovers the latest recorded name and keeps timeline cursor pages",async()=>{
    // Reproduce a pre-0005 database in the disposable in-memory fixture.
    seedRoster(sql,["Blue_Fox"]);
    sql.exec("DROP TRIGGER ncpa_archive_deleted; DROP TABLE ncpa_archive;");
    const admin=await login(owner), path="/api/ncpa/properties";
    const draft={action:"create",name:"Original",kind:"private",chunks:[[-150,890]]};
    const id=legacyParcel(draft);
    const event=sql.prepare(`INSERT INTO ncpa_history
        (property_id,world,property_name,username,event,occurred,actor_ref,source)
        SELECT id,world,name,'Blue_Fox',?,?, 'owner','manual' FROM ncpa_properties WHERE id=?`);
    for(let i=0;i<52;i++) {
        if(i===50) sql.prepare("UPDATE ncpa_properties SET name=? WHERE id=?").run("Renamed",id);
        event.run(i%2 ? "remove" : "assign",now(),id);
    }
    assert.equal((await call(path,admin,{action:"delete",id,revision:53})).status,200);
    sql.exec(readFileSync(new URL("../migrations/0005_property_archive.sql",import.meta.url),"utf8"));
    const list=await call("/api/ncpa/archive",admin,{query:"",before:null});
    assert.deepEqual(await list.json(),{items:[{id,name:"Renamed"}],next:null});
    const url="/api/ncpa/history/"+id;
    const firstPage=await (await call(url,admin)).json();
    assert.equal(firstPage.events.length,50);
    const lastPage=await (await call(url+"/"+firstPage.next,admin)).json();
    assert.equal(lastPage.events.length,2);
    assert.equal(lastPage.next,null);
    assert.ok(lastPage.events[0].sequence<firstPage.events.at(-1).sequence);
});

test("Numbered residences atomically include every assignment and never recycle names",async()=>{
    const path="/api/ncpa/properties", admin=await login(owner);
    seedRoster(sql,["Oak_1","Birch","Pine","Maple"]);
    const create={action:"create",kind:"private",occupied:true,residents:["Oak_1","Birch"],chunks:[[-150,890]]};
    const read=async()=> (await call(path,admin)).json();
    for (const patch of [{name:"Residence #99"},{residents:[]},{residents:["Abc","ABC"]},
        {residents:["a b"]},{residents:["A"]},{residents:[7]},{kind:"public"},{occupied:false}])
        assert.equal((await call(path,admin,{...create,...patch})).status,400);
    assert.equal((await call(path,{...admin,csrf:""},create)).status,403);
    sql.exec(`CREATE TRIGGER reject_second BEFORE INSERT ON ncpa_history WHEN NEW.username='Birch'
        BEGIN SELECT RAISE(ABORT,'fixture failure'); END;`);
    assert.ok(!(await call(path,admin,create)).ok);
    for(const table of ["ncpa_properties","ncpa_chunks","ncpa_history","ncpa_residents"])
        assert.equal(sql.prepare("SELECT count(*) AS n FROM "+table).get().n,0);
    sql.exec("DROP TRIGGER reject_second");
    const replies=await Promise.all([create,{...create,residents:["Maple"],chunks:[[-151,890]]}].map(d=>call(path,admin,d)));
    assert.deepEqual(replies.map(r=>r.status),[200,200]);
    const rows=await read();
    assert.deepEqual(rows.map(p=>p.name).sort(),["Residence #1","Residence #2"]);
    // Either concurrent writer may allocate the first number.
    const created=await replies[0].json();
    const first=rows.find(p=>p.id===created.id);
    const second=rows.find(p=>p.id!==created.id);
    assert.deepEqual(second.residents,["Maple"]);
    assert.deepEqual(first.residents,["Birch","Oak_1"]);
    assert.equal(first.occupied,1);
    const {id,revision,kind,chunks}=first;
    const history=async()=> (await (await call("/api/ncpa/history/"+id,admin)).json()).events;
    assert.deepEqual((await history()).map(e=>[e.username,e.property_name,e.actor]),
        [["Birch",first.name,"Owner"],["Oak_1",first.name,"Owner"]]);
    assert.equal((await call(path,admin,create)).status,409);
    const edit={action:"update",id,revision,kind,chunks,name:first.name};
    assert.equal((await call(path,admin,{...edit,name:second.name})).status,409);
    assert.equal((await call(path,admin,edit)).status,200);
    for(const [i,username] of first.residents.entries())
        assert.equal((await call(path,admin,{action:"remove",id,revision:revision+i+1,username})).status,200);
    const vacant=(await read()).find(p=>p.id===id);
    assert.equal(vacant.name,first.name);
    assert.equal(vacant.occupied,0);
    assert.equal((await call(path,admin,{...edit,revision:vacant.revision,name:"West House"})).status,200);
    assert.equal((await call(path,admin,{action:"delete",id,revision:vacant.revision+1})).status,200);
    assert.equal((await history()).length,4);
    assert.equal((await call(path,admin,{...create,chunks,residents:["Pine"]})).status,200);
    assert.deepEqual((await read()).map(p=>p.name).sort(),[second.name,"Residence #3"]);
});

test("Only a current Editor or Owner can create a household",async()=>{
    await join();
    const admin=await login(owner),path="/api/ncpa/properties";
    await mutate(admin,"approve",await first(admin));
    const set=async level=>mutate(admin,"permission",await first(admin),{module:"ncpa",level});
    seedRoster(sql,["Oak_1"]);
    const draft={action:"create",kind:"private",occupied:true,residents:["Oak_1"],chunks:[[-150,890]]};
    await set("Viewer");
    assert.equal((await call(path,await login(),draft)).status,403);
    await set("Editor");
    const editor=await login();
    const response=await call(path,editor,draft);
    assert.equal(response.status,200);
    const {id}=await response.json();
    const {events}=await (await call("/api/ncpa/history/"+id,admin)).json();
    assert.equal(events[0].actor,"Editor");
    assert.equal(events[0].property_name,"Residence #1");
    await set("Viewer");
    assert.equal((await call(path,editor,{...draft,chunks:[[-151,890]]})).status,401);
    assert.equal((await (await call(path,admin)).json()).length,1);
});

const panel="/api/admin/herald", service="/api/herald/roster", parcels="/api/ncpa/properties";
const guild=Array.from({length:18},(_,i)=>"Local_"+i);
const full=[...guild,"River_01","Oak"];
function signed(members,ms,patch={},stamp=now()) {
    const body=JSON.stringify({guild:"NewConstance",complete:true,collected_at:ms,
        member_count:members.length,members,...patch});
    const nonce=randomBytes(16).toString("hex");
    const mac=createHmac("sha256",Buffer.from(env.HERALD_SECRET,"hex"))
        .update(["v1","POST",service,stamp,nonce,body].join("\n")).digest("hex");
    return new Request(origin+service,{method:"POST",body,headers:{
        "Content-Type":"application/json","X-Herald-Time":String(stamp),
        "X-Herald-Nonce":nonce,"X-Herald-Signature":mac}});
}
// Retain the old receiver regression vectors in an offline-only reference.
const reference=async request=>{
    try { return await historicalReceiver(request,env); }
    catch (error) { return Response.json({}, {status:error instanceof Failure ? error.status : 503}); }
};
const sendRoster=(...args)=>reference(signed(...args));
const statusOf=async admin=>(await call(panel,admin)).json();
const control=async(admin,action)=>{
    const data={action,revision:(await statusOf(admin)).revision};
    if (action==="approve") {
        // Only the historical receiver reference uses its former approval rule.
        const token=admin.cookie.split("=")[1];
        const key=await digest(token)+":public:"+env.NCAM_VERSION.id;
        return historicalDashboard(env.DB,{owner:admin.owner,key},data);
    }
    return call(panel,admin,data);
};
async function heraldFixture() {
    env.HERALD_SECRET=randomBytes(32).toString("hex");
    const admin=await login(owner);
    assert.equal((await control(admin,"enable")).status,200);
    const add=async(x,residents)=>(await (await call(parcels,admin,{
        action:"create",kind:"private",occupied:true,residents,chunks:[[x,890]]
    })).json()).id;
    seedRoster(sql,full);
    const id=await add(-150,["River_01","Oak"]);
    const single=await add(-151,["River_01"]);
    sql.exec("UPDATE herald SET collected=NULL,roster='[]'");
    const read=async key=>(await (await call(parcels,admin)).json()).find(p=>p.id===key);
    const start=(now()+2)*1000;
    const push=(i,names,extra)=>sendRoster(names,start+i*1000,extra);
    const accept=async(i,names)=>{
        const res=await push(i,names);
        assert.equal(res.status,200);
        assert.equal((await res.json()).status,"accepted");
    };
    return {admin,id,single,read,push,accept,start};
}

test("Herald service is independent, default off and protected against replay",async()=>{
    env.HERALD_SECRET=randomBytes(32).toString("hex");
    const t=now()*1000;
    assert.equal((await sendRoster(full,t)).status,403);
    const admin=await login(owner);
    assert.equal((await call(panel)).status,401);
    const ordinary=await join();
    assert.equal((await call(panel,ordinary)).status,403);
    assert.equal((await call(panel,ordinary,{action:"enable",revision:0})).status,403);
    assert.equal((await call(panel,{...admin,csrf:""},{action:"enable",revision:0})).status,403);
    assert.equal((await call(service,admin,{})).status,410);
    await control(admin,"enable");
    const forged=signed(full,t);
    forged.headers.set("X-Herald-Signature","f".repeat(64));
    assert.equal((await reference(forged)).status,401);
    assert.equal((await sendRoster(full,t,{},now()-301)).status,401);
    assert.equal((await sendRoster(full,t,{extra:"a".repeat(65536)})).status,413);
    const request=signed(full,t), copy=request.clone();
    assert.equal((await reference(request)).status,200);
    assert.equal((await reference(copy)).status,409);
    assert.equal((await sendRoster(full,t)).status,200);
    assert.equal((await sendRoster(guild,t)).status,409);
    await control(admin,"disable");
    assert.equal((await sendRoster(full,t+1)).status,403);
    assert.equal((await statusOf(admin)).collected,t);
    const unavailable=signed(full,t); delete env.HERALD_SECRET;
    assert.equal((await reference(unavailable)).status,503);
});

test("Rejected rosters do not advance baseline or observations",async()=>{
    const {admin,start,accept,push}=await heraldFixture();
    await accept(0,full);
    for(const patch of [{member_count:22},{complete:false},{guild:"Elsewhere"},
        {online_count:0},{collected_at:start-90000000},{collected_at:start+400000}])
        assert.equal((await push(1,guild,patch)).status,400);
    for(const names of [[],["River_01","river_01"],["Bad-name"]])
        assert.equal((await push(1,names)).status,400);
    assert.equal((await push(-1,full)).status,409);
    const s=await statusOf(admin);
    assert.equal(s.collected,start);
    assert.equal(s.failures,10);
    assert.equal(s.pending,0);
});

test("Baseline, reappearance, duplicate collection, shared occupancy and competing review decisions",async()=>{
    const {admin,id,single,read,accept}=await heraldFixture();
    const absent=[...guild,"Oak"];
    await accept(0,absent);
    assert.equal((await statusOf(admin)).pending,0);
    await accept(1,absent);
    await accept(1,absent);
    assert.equal((await statusOf(admin)).pending,2);
    await accept(2,[...absent,"rIVER_01"]);
    assert.equal((await statusOf(admin)).pending,0);
    await accept(3,absent);
    await accept(4,absent);
    const shared=await read(id), vacant=await read(single);
    assert.deepEqual(shared.reviews,["River_01"]);
    assert.equal(shared.residents.length,2);
    assert.deepEqual(vacant.reviews,["River_01"]);
    assert.equal(vacant.occupied,1);
    assert.equal(vacant.name,"Residence #2");
    assert.deepEqual(vacant.chunks,[[-151,890]]);
    const resolve={id:single,username:"river_01",action:"dismiss",revision:vacant.revision};
    assert.equal((await call(parcels,admin,{...resolve,action:"remove"})).status,409);
    const race=await Promise.all([call(parcels,admin,resolve),call(parcels,admin,{...resolve,action:"restore"})]);
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
    assert.equal((await read(single)).reviews.length,0);
    assert.equal(sql.prepare("SELECT count(*) n FROM ncpa_decisions").get().n,1);
    assert.equal((await statusOf(admin)).removals.length,0);
});

test("Exactly ten percent missing despite equal headcount needs revision-bound review",async()=>{
    const {admin,id,read,push,accept}=await heraldFixture();
    await accept(0,full);
    const changed=[...guild,"Extra_1","Extra_2"];
    const res=await push(1,changed);
    assert.equal((await res.json()).status,"quarantined");
    const s=await statusOf(admin);
    assert.deepEqual(s.review.missing,["oak","river_01"]);
    assert.equal(s.pending,0);
    assert.equal((await control(admin,"reject")).status,200);
    assert.equal((await (await push(1,changed)).json()).status,"rejected");
    await push(2,changed);
    assert.equal((await call(panel,admin,{action:"approve",revision:s.revision})).status,409);
    assert.equal((await control(admin,"approve")).status,200);
    assert.equal((await statusOf(admin)).pending,3);
    await accept(2,changed);
    assert.equal((await read(id)).residents.length,2);
    await accept(3,changed);
    assert.equal((await read(id)).reviews.length,2);
});

test("Reassignment clears prior absence and a failed reconciliation rolls back every parcel",async()=>{
    const {admin,id,single,read,accept,push,start}=await heraldFixture();
    await accept(0,full);
    const absent=[...guild,"Oak"];
    await accept(1,absent);
    const remove={action:"remove",id,username:"river_01",revision:3};
    assert.equal((await call(parcels,admin,remove)).status,200);
    assert.equal((await call(parcels,admin,{...remove,action:"assign",revision:4})).status,409);
    sql.exec("CREATE TRIGGER broken AFTER INSERT ON ncpa_review BEGIN SELECT RAISE(ABORT,'rollback'); END");
    assert.equal((await push(2,absent)).status,503);
    assert.equal((await statusOf(admin)).collected,start+1000);
    assert.equal((await read(single)).occupied,1);
    assert.equal((await statusOf(admin)).removals.length,0);
    sql.exec("DROP TRIGGER broken");
    await accept(2,absent);
    assert.equal((await read(id)).residents.length,1);
    assert.equal((await read(single)).reviews.length,1);
    await accept(3,absent);
    assert.deepEqual((await read(id)).reviews,[]);
});

test("Herald serializes a concurrent rename with confirmation and rejects stale edits",async()=>{
    const {admin,id,read,accept}=await heraldFixture();
    const absent=[...guild,"Oak"];
    await accept(0,full);
    await accept(1,absent);
    const edit={action:"update",id,revision:3,kind:"private",name:"West House",chunks:[[-150,890]]};
    const [,result]=await Promise.all([accept(2,absent),call(parcels,admin,edit)]);
    assert.ok([200,409].includes(result.status));
    const property=await read(id);
    assert.deepEqual(property.reviews,["River_01"]);
    assert.equal(property.name,result.ok?"West House":"Residence #1");
    assert.equal(property.revision,result.ok?5:4);
    assert.equal((await call(parcels,admin,edit)).status,409);
});

import {writable} from "../maintenance.mjs";
test("owner warning, cancellation, deadline fence and stale operations across recovery",async()=>{
    const admin=await login(owner),member=await join(),path="/api/admin/maintenance";
    const schedule={action:"schedule",revision:1};
    assert.equal((await call(path,member,schedule)).status,403);
    assert.equal((await call(path,admin,schedule,{"X-NCAM-CSRF":"bad"})).status,403);
    const warning=await (await call(path,admin,schedule)).json();
    assert.equal(warning.phase,"scheduled");
    assert.ok([299,300].includes(warning.deadline-warning.clock));
    assert.equal((await call(path,admin,schedule)).status,409);
    assert.equal((await call(path,admin,{action:"cancel",revision:2})).status,200);
    assert.equal((await call(path,admin,{...schedule,revision:3})).status,200);
    await begin();
    const old=await writable(env);
    sql.exec("UPDATE maintenance SET deadline=unixepoch()");
    assert.equal((await (await call("/api/maintenance",member)).json()).phase,"active");
    assert.equal((await call(path,admin,{action:"cancel",revision:4})).status,409);
    assert.throws(()=>sql.exec("UPDATE herald SET enabled=1"),/maintenance/);
    for(const url of [auth,"/api/delete","/api/admin/permission","/api/ncpa/properties","/api/ncpa/terrain/admin","/api/herald/collect","/api/herald/sync","/api/modules/nctc/edit-check"])
        assert.equal((await call(url,admin,{})).status,503,url);
    for(const phase of ["failed","verifying"]){
        sql.prepare("UPDATE maintenance SET phase=?,deadline=NULL").run(phase);
        await assert.rejects(writable(env));
    }
    sql.exec("UPDATE maintenance SET phase='normal',epoch=epoch+1");
    assert.equal((await call(me,admin)).status,401);
    await assert.rejects(old.DB.prepare("UPDATE herald SET enabled=1").run(),/maintenance/);
    assert.equal(sql.prepare("SELECT enabled FROM herald").get().enabled,0);
    await begin();
    for(const mode of ["closed","owner_only","public"]){
        env.NCAM_ACCESS_MODE=mode;
        await assert.rejects(writable({...env,NCAM_RECOVERY_LOCK:"1"}));
        await assert.rejects(writable({...env,NCAM_VERSION:{id:crypto.randomUUID()}}));
    }
    sql.exec("UPDATE maintenance SET phase='scheduled',deadline=unixepoch()+600");
    await assert.rejects(writable(env));
    sql.exec("DELETE FROM maintenance");
    await assert.rejects(writable(env));
});

test("owner window expires remotely, including existing sessions, callbacks and delayed writes",async()=>{
    release("owner_only");
    const admin=await login(owner);
    const pending=await begin();
    const stale=await writable(env);
    const end=sql.prepare("SELECT expires FROM owner_window").get().expires;
    for(const table of ["sessions","states"])
        assert.ok(sql.prepare("SELECT max(expires) AS t FROM "+table).get().t<=end);
    sql.exec("UPDATE owner_window SET expires=unixepoch()");
    assert.equal((await call(me,admin)).status,503);
    assert.equal((await call(gate,{}, {secret:env.OWNER_TEST_SECRET})).status,403);
    assert.equal(cookie(await call(pending.path,pending)),undefined);
    await assert.rejects(stale.DB.prepare("UPDATE herald SET enabled=1").run(),/maintenance/);
    sql.exec("DELETE FROM owner_window");
    assert.equal((await call(me,admin)).headers.get("X-NCAM-Access-Mode"),"closed");
});

test("mobile OAuth uses silent prompt and only an explicit fresh retry after interaction",async()=>{
    const mobile={"User-Agent":"Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1"};
    const r=await call(auth,{}, {},mobile);
    const url=new URL((await r.json()).authorize);
    assert.equal(url.searchParams.get("prompt"),"none");
    const path="/auth/discord/callback?error=interaction_required&state="+url.searchParams.get("state");
    const flow={cookie:cookie(r,"__Host-ncam-flow")};
    assert.match(r.headers.get("set-cookie"),/Secure; HttpOnly; SameSite=Lax/);
    assert.equal((await call(path)).headers.get("location"),origin+"/#signin-browser");
    assert.equal((await call(path,flow)).headers.get("location"),origin+"/#signin-interaction");
    assert.equal((await call(path,flow)).headers.get("location"),origin+"/#signin-failed");
    const retry=await call(auth,{}, {interactive:true},mobile);
    const next=new URL((await retry.json()).authorize);
    assert.equal(next.searchParams.has("prompt"),false);
    assert.notEqual(next.searchParams.get("state"),url.searchParams.get("state"));
    assert.equal((await call(auth,{}, {},{...mobile,Origin:"null"})).status,403);
    assert.equal(requests.length,0);
});

test("Open creates a numbered vacancy without identity events or a way to clear occupants",async()=>{
    const path="/api/ncpa/properties", admin=await login(owner);
    const open={action:"create",kind:"private",occupied:false,chunks:[[-150,890]]};
    const read=async()=> (await call(path,admin)).json();
    const sequence=()=>sql.prepare("SELECT last_number FROM ncpa_residence_sequence").get().last_number;
    const count=table=>sql.prepare("SELECT count(*) n FROM "+table).get().n;
    assert.equal((await call(path,{...admin,csrf:""},open)).status,403);
    for(const residents of [[],["Open"],["Oak"]])
        assert.equal((await call(path,admin,{...open,residents})).status,400);
    sql.exec("CREATE TRIGGER blocked BEFORE UPDATE ON ncpa_residence_sequence BEGIN SELECT RAISE(ABORT,'fixture'); END");
    assert.ok(!(await call(path,admin,open)).ok);
    assert.equal(count("ncpa_properties"),0);
    assert.equal(count("ncpa_chunks"),0);
    sql.exec("DROP TRIGGER blocked");
    const {id}=await (await call(path,admin,open)).json();
    const [parcel]=await read();
    assert.deepEqual(parcel,{id,name:"Residence #1",revision:1,kind:"private",occupied:0,
        residents:[],reviews:[],reclamation_required:0,chunks:open.chunks});
    assert.equal((await call(path,admin,open)).status,409);
    assert.equal(sequence(),1);
    for(const table of ["ncpa_history","ncpa_residents","herald_pending","ncpa_review"]) assert.equal(count(table),0);
    seedRoster(sql,["Oak"]);
    assert.equal((await call(path,admin,{action:"assign",id,revision:1,username:"oAk"})).status,200);
    assert.equal((await call(path,admin,{...open,action:"update",id,revision:2})).status,409);
    assert.deepEqual((await read())[0].residents,["Oak"]);
    assert.equal(count("ncpa_history"),1);
    assert.equal(count("ncpa_decisions"),0);
    const replies=await Promise.all([
        call(path,admin,{...open,chunks:[[-151,890]]}),
        call(path,admin,{...open,chunks:[[-152,890]],occupied:true,residents:["Oak"]})
    ]);
    assert.ok(replies.every(r=>r.ok));
    assert.deepEqual((await read()).map(p=>p.name).sort(),["Residence #1","Residence #2","Residence #3"]);
    assert.equal(sequence(),3);
    const chunks=[[-153,890]];
    const {id:other}=await (await call(path,admin,{action:"create",name:"North",kind:"public",chunks})).json();
    const convert={...open,action:"update",chunks,id:other,revision:1};
    assert.equal((await call(path,admin,{...convert,revision:2})).status,409);
    assert.equal((await call(path,admin,convert)).status,200);
    const converted=(await read()).find(p=>p.id===other);
    assert.deepEqual([converted.kind,converted.occupied,converted.name],["private",0,"North"]);
    assert.equal(sequence(),3);
    assert.equal(count("ncpa_history"),2);
});
