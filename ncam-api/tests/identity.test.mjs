import {test, beforeEach, afterEach} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import worker from "../worker.mjs";
import {callback, origin, digest, random, now, cleanup} from "../security.mjs";
import {authorize} from "../accounts.mjs";
import {database} from "./db.mjs";

const owner = "100000000000000001";
const alice = "100000000000000002";
const bob = "100000000000000003";
const auth = "/auth/discord/start";
const me = "/api/session";
const users = "/api/admin/users";
const realFetch = globalThis.fetch;
let env,sql,identity,exchangeError,requests;
beforeEach(() => {
    env = {NCAM_OPEN:"true", DISCORD_CLIENT_ID:"100000000000000004",
        DISCORD_CLIENT_SECRET:"fixture-only", OWNER_DISCORD_ID:owner, DB:database()};
    sql = env.DB.sql;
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
async function begin() {
    const result = await call(auth,{}, {});
    assert.equal(result.status,200);
    const link = new URL((await result.json()).authorize);
    const path = "/auth/discord/callback?code=fixture-code&state=" + link.searchParams.get("state");
    return {link,path,cookie:cookie(result,"__Host-ncam-flow")};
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
    assert.equal(stored.discord,alice);
    assert.equal(stored.digest,await digest(current.cookie.split("=")[1]));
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
    delete env.NCAM_OPEN;
    assert.equal((await call(auth,{},{})).status,503);
    assert.deepEqual(await (await call("/health")).json(),{ok:true});
    env.NCAM_OPEN = "true";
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
    sql.prepare("INSERT INTO users VALUES(?,?,?,'Approved',?,?)").run(target.id,owner,"Owner",target.revision,now());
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
            .run(random(), String(200000000000000000n+BigInt(i)), "Builder_"+i, random(), now());
    }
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
        sql.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(random(),alice,time+100,time-1);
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
