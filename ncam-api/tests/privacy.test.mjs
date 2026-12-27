import {test, beforeEach, afterEach} from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {readFileSync, readdirSync} from "node:fs";
import worker from "../worker.mjs";
import {origin, now} from "../security.mjs";
import {database} from "./db.mjs";

const contact = "/api/privacy/contact";
const mailbox = "requests+test@example.invalid";
const asset = path => readFileSync(new URL("../public/" + path,import.meta.url),"utf8");
let env,sql;
beforeEach(() => {
    env = {NCAM_ACCESS_MODE:"closed", DB:database(), PRIVACY_CONTACT_EMAIL:mailbox, ASSETS:{
        fetch(request) {
            const path = new URL(request.url).pathname;
            const name = path === "/" ? "index.html" : path === "/privacy" ? "privacy.html" : path.slice(1);
            return new Response(asset(name));
        }
    }};
    sql = env.DB.sql;
});
afterEach(() => sql.close());

async function call(path, init = {}) {
    const response = await worker.fetch(new Request(origin + path,init),env);
    assert.equal(response.headers.get("cache-control"),"no-store");
    assert.equal(response.headers.get("referrer-policy"),"no-referrer");
    assert.match(response.headers.get("content-security-policy"),/connect-src 'self'; frame-ancestors 'none'/);
    assert.equal(response.headers.has("access-control-allow-origin"),false);
    assert.equal(response.headers.has("set-cookie"),false);
    return response;
}
function reveal(headers = {}, body = "{}", path = contact) {
    return call(path,{method:"POST",body,headers:{
        "Content-Type":"application/json","X-NCAM-Request":"1",Origin:origin,...headers
    }});
}

test("closed notice is a stand-alone public page even without D1, OAuth or the contact binding",async () => {
    env = {NCAM_ACCESS_MODE:"closed",ASSETS:env.ASSETS};
    assert.match(await (await call("/")).text(),/href="\/privacy">Privacy notice<\/a>/);
    const page = await call("/privacy");
    assert.equal(page.status,200);
    const text = await page.text();
    assert.match(text,/<h1>Privacy notice<\/h1>/);
    assert.match(text,/Show privacy contact/);
    assert.match(text,/pseudonymous personal data/);
    assert.doesNotMatch(text,/\/app\.js|<form|checkbox/);
    assert.equal((await call("/privacy.js")).status,200);
    assert.equal((await call("/privacy/unknown")).status,404);
    assert.equal((await call("/privacy",{method:"POST"})).status,404);
    assert.equal((await call("/PRIVACY.md")).status,404);
});

test("no mailbox or contact binding in any public asset",() => {
    for (const path of readdirSync(new URL("../public/",import.meta.url),{recursive:true,withFileTypes:true})) {
        if (path.isFile()) {
            const body = readFileSync(path.parentPath + "/" + path.name,"utf8");
            assert.ok(!/[\w.+-]+@[\w.-]+\.[a-z]{2,}|PRIVACY_CONTACT_EMAIL|mailto:[^"'\s]/i.test(body),path.name);
        }
    }
});

test("contact ignores cookies and returns only the binding without reading identity data",async () => {
    const queries = [];
    const prepare = env.DB.prepare;
    env.DB.prepare = query => { queries.push(query); return prepare(query); };
    for (const headers of [{},{Cookie:"__Host-ncam=fixture","CF-Connecting-IP":"192.0.2.15"}]) {
        const response = await reveal(headers);
        assert.equal(response.status,200);
        assert.deepEqual(await response.json(),{email:mailbox});
    }
    assert.ok(queries.length > 0);
    for (const query of queries) {
        assert.match(query,/\blimits\b/);
        assert.doesNotMatch(query,/\b(users|grants|identity_config|states|sessions|audit)\b/);
    }
    const rows = JSON.stringify(sql.prepare("SELECT * FROM limits").all());
    assert.doesNotMatch(rows,/192\.0\.2\.15|fixture|example\.invalid/);
});

test("public exception leaves OAuth, administration, deletion and modules locked",async () => {
    Object.assign(env,{DISCORD_CLIENT_ID:"100000000000000003",DISCORD_CLIENT_SECRET:"fixture",
        OWNER_DISCORD_ID:"100000000000000004",IDENTITY_HMAC_SECRET:randomBytes(32).toString("hex")});
    assert.equal((await reveal()).status,200);
    for (const path of ["/api/session","/api/modules/ncme","/api/admin/users"])
        assert.equal((await call(path)).status,503);
    for (const path of ["/auth/discord/start","/api/register","/api/delete","/api/admin/approve"])
        assert.equal((await reveal({},"{}",path)).status,503);
    assert.equal(sql.prepare("SELECT count(*) n FROM identity_config").get().n,0);
    assert.equal(sql.prepare("SELECT count(*) n FROM states").get().n,0);
});

test("request shape, method, origin, custom header and size enforced before counters",async () => {
    for (const method of ["GET","HEAD","OPTIONS","PUT"])
        assert.equal((await call(contact,{method})).status,405);
    for (const headers of [{Origin:"https://other.invalid"},{Origin:"null"},{"X-NCAM-Request":""}])
        assert.equal((await reveal(headers)).status,403);
    assert.equal((await reveal({"Content-Type":"text/plain"})).status,415);
    assert.equal((await reveal({}," ".repeat(1025))).status,413);
    assert.equal((await reveal({},"{}",contact+"?user=test")).status,400);
    for (const body of ["{","[]","null",'{"user":"test"}'])
        assert.equal((await reveal({},body)).status,400);
    assert.equal(sql.prepare("SELECT count(*) n FROM limits").get().n,0);
});

test("missing or unsafe configuration and storage failures are generic and retryable",async () => {
    for (const value of [undefined,null,12,"","malformed","a..b@example.invalid","test@-bad.example",
        "name <"+mailbox+">",mailbox+"?cc=other",mailbox+"\r\nBcc: other","x".repeat(65)+"@example.invalid"]) {
        env.PRIVACY_CONTACT_EMAIL = value;
        const response = await reveal();
        assert.equal(response.status,503);
        assert.deepEqual(await response.json(),{error:"Request unavailable"});
    }
    env.PRIVACY_CONTACT_EMAIL = mailbox;
    for (const db of [undefined,{prepare(){ throw new Error("storage detail"); }}]) {
        env.DB = db;
        const response = await reveal();
        assert.equal(response.status,503);
        assert.deepEqual(await response.json(),{error:"Request unavailable"});
        assert.equal((await call("/privacy")).status,200);
    }
});

test("per-address and aggregate caps, minute reset and bounded counter-only cleanup",async t => {
    t.mock.timers.enable({apis:["Date"], now:Date.UTC(2026,0,1)});
    const insert = sql.prepare("INSERT INTO limits(bucket,hits,expires,salt) VALUES(?,1,1,'test')");
    for (let i=0; i<35; i++) insert.run(String(i));
    sql.exec("INSERT INTO audit VALUES('erase',1)");
    for (let i=0; i<10; i++) {
        assert.equal((await reveal()).status,200);
        if (!i) assert.equal(sql.prepare("SELECT count(*) n FROM limits WHERE expires=1").get().n,3);
    }
    const denied = await reveal();
    assert.equal(denied.status,429);
    assert.equal(denied.headers.get("retry-after"),"60");
    assert.deepEqual(await denied.json(),{error:"Request unavailable"});
    for (let i=1; i<=109; i++)
        assert.equal((await reveal({"CF-Connecting-IP":"192.0.2."+i})).status,200);
    assert.equal((await reveal({"CF-Connecting-IP":"192.0.2.200"})).status,429);
    assert.equal((await call("/privacy")).status,200);
    const previous = sql.prepare("SELECT count(*) n FROM limits").get().n;
    t.mock.timers.tick(60_000);
    assert.equal((await reveal()).status,200);
    assert.equal(sql.prepare("SELECT count(*) n FROM limits WHERE expires<=?").get(now()).n,previous-32);
    assert.equal(sql.prepare("SELECT count(*) n FROM audit").get().n,1);
});

test("every mode keeps landing, privacy, contact and health public with security headers",async () => {
    for (const mode of ["closed","owner_only","public"]) {
        env.NCAM_ACCESS_MODE = mode;
        env.NCAM_VERSION = {id:crypto.randomUUID()};
        assert.equal((await call("/")).status,200);
        const notice = await (await call("/privacy")).text();
        assert.match(notice,/Show privacy contact/);
        assert.match(notice,/raw source IP address/);
        assert.match(notice,/Cloudflare may still process or retain query parameters/);
        assert.match(notice,/exact retention period is unknown/);
        assert.match(notice,/Network Error Logging.*Report-To/);
        assert.deepEqual(await (await reveal()).json(),{email:mailbox});
        assert.deepEqual(await (await call("/health")).json(),{ok:true});
    }
});

test("the reviewed Wrangler template defaults closed with logging controls explicit",() => {
    const config = readFileSync(new URL("../wrangler.example.toml",import.meta.url),"utf8");
    const top = config.split(/^\[/m)[0];
    assert.match(top,/^logpush = false$/m);
    assert.match(top,/^tail_consumers = \[\]$/m);
    assert.match(top,/^preview_urls = false$/m);
    for (const section of ["observability","observability.logs","observability.traces"])
        assert.ok(config.includes("[" + section + "]\nenabled = false\n"));
    assert.match(config,/\[vars\]\nNCAM_ACCESS_MODE = "closed"/);
    assert.match(config,/\[version_metadata\]\nbinding = "NCAM_VERSION"/);
    assert.doesNotMatch(config,/^\s*NCAM_OPEN\s*=/m);
});
