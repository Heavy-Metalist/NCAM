import {propertyPath,propertyLimit} from "../properties.mjs";
// Test-only adapter. No Worker entry point imports this file.
import {loadTerrain} from "./private-terrain.mjs";
import {createServer} from "node:http";
import {createHash,randomBytes} from "node:crypto";
import {existsSync,readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {localBucket,seedTerrain} from "./terrain-store.mjs";
import {MAX_TILE} from "../public/plots/terrain-layout.js";
import {join} from "node:path";
import {database} from "./db.mjs";
import {members} from "./members.mjs";
import {identityContext} from "../identity.mjs";
import {origin, random, readCookie, sessionCookie, now} from "../security.mjs";
import {buildMarket} from "../build-market.mjs";
import worker from "../worker.mjs";
import {adminPath,processStaged,dueSlot} from "../collectors.mjs";
import {captureFixture,collectorRequest,redigest,fixtureVersion} from "./collector-fixture.mjs";

const temp = process.argv[2];
const storage=process.env.NCAM_PREVIEW_STATE||temp;
mkdirSync(storage,{recursive:true,mode:0o700});
const identityFile=join(storage,"preview-identity");
if(!existsSync(identityFile))writeFileSync(identityFile,randomBytes(32).toString("hex"),{mode:0o600,flag:"wx"});
let terrain;
if (process.argv[3]) {
    try { terrain = loadTerrain(process.argv[3]); }
    catch (error) {
        console.error("Terrain unavailable.",error.code ? "Check the external file path." : error.message);
        process.exit(1);
    }
}
const published = join(temp,"data","published.json");
const live = existsSync(published);
const snapshot = readFileSync(live ? published : join(temp,"data","market.json"));
const market = buildMarket(join(temp,"market"));
const localCookie = "ncam_preview_"+randomBytes(8).toString("hex");
const accounts = ["Owner", ...members.map(([name]) => name), "New member"];
const fakeId = index => String(100000000000000000n+BigInt(index));
const env = {
    HERALD_SECRET:randomBytes(32).toString("hex"),
    HERALD_READ_SECRET:randomBytes(32).toString("hex"),HERALD_APPROVED_COLLECTOR_VERSION:fixtureVersion,
    HERALD_INGEST_ENABLED:"true",HERALD_READ_ENABLED:"true",HERALD_SCHEDULER_ENABLED:"true",
    NCAM_ACCESS_MODE:"public", NCAM_VERSION:{id:crypto.randomUUID()}, DB:database(join(storage,"preview.sqlite")),
    NCPE_TERRAIN_ENABLED:"true",TERRAIN:localBucket(join(storage,"private-tiles")),
    DISCORD_CLIENT_ID:fakeId(100), DISCORD_CLIENT_SECRET:"fixture",
    OWNER_DISCORD_ID:fakeId(0), IDENTITY_HMAC_SECRET:readFileSync(identityFile,"utf8"),
    PRIVACY_CONTACT_EMAIL:"preview@example.invalid", ASSETS:{fetch:asset}
};
import {seedRoster} from "./db.mjs";
const initial=env.DB.sql.prepare("SELECT phase,release FROM maintenance_status").get();
env.NCAM_VERSION.id=initial.release;
if(initial.phase==="normal" && !env.DB.sql.prepare("SELECT collected FROM herald").get().collected)
    seedRoster(env.DB.sql,[...Array.from({length:20},(_,i)=>"Local_"+i),"Test_Oak","Test_River"]);
const identity = await identityContext(env.IDENTITY_HMAC_SECRET,env.OWNER_DISCORD_ID);
await identity.verify(env.DB,initial.phase==="normal");
if (initial.phase==="normal" && terrain && env.DB.sql.prepare("SELECT active FROM ncpa_terrain_state").get().active==="empty") await seedTerrain(env,terrain,-2624,14048);
if (initial.phase==="normal" && !env.DB.sql.prepare("SELECT count(*) AS n FROM users").get().n) for (const [i,[name,levels]] of members.entries()) {
    const id = random();
    env.DB.sql.prepare("INSERT INTO users VALUES(?,?,?,?,?,?)")
        .run(id,await identity.derive(fakeId(i+1)),name,levels ? "Approved" : "Pending",random(),now());
    levels?.forEach((level,j) => {
        if (level) env.DB.sql.prepare("INSERT INTO grants VALUES(?,?,?)").run(id,["ncme","nctc","ncpa"][j],level);
    });
}

// Never delegate to network fetch. Even the authorization code is a fixture.
globalThis.fetch = async (url,options) => {
    if (url === "https://heavy-metalist.github.io/NCAM/data/market.json")
        return new Response(snapshot,{headers:{"Content-Type":"application/json"}});
    if (url === "https://discord.com/api/oauth2/token")
        return Response.json({scope:"identify",token_type:"Bearer",access_token:options.body.get("code"),expires_in:60});
    if (url === "https://discord.com/api/v10/users/@me") {
        const id = options.headers.Authorization.slice(7);
        if (accounts.some((_,i) => fakeId(i) === id)) return Response.json({id});
    }
    throw Error("Offline preview");
};

const types = {webp:"image/webp",html:"text/html",css:"text/css",js:"text/javascript",svg:"image/svg+xml",png:"image/png"};
function asset(request) {
    // Only the Worker's exact asset allowlists can reach this binding.
    const path = new URL(request.url).pathname;
    if (path === "/plots/terrain.png") return terrain
        ? new Response(terrain,{headers:{"Content-Type":"image/png"}})
        : new Response(null,{status:404});
    const name = path.endsWith("/") ? path+"index.html" : path === "/privacy" ? "/privacy.html" : path;
    const file = name.startsWith("/market/") ? join(market,name.slice(8)) : new URL("../public"+name,import.meta.url);
    let body = readFileSync(file);
    // Only the distant synthetic camera is specific to the loopback adapter.
    if (path === "/plots/") {
        const extents=[
            {id:"preview-distant",label:"Distant · 51 × 51 chunks",x:-12032,z:-8048,width:816,height:816}
        ];
        body=body.toString().replace('id="terrain-region"',`id="terrain-region" data-extents='${JSON.stringify(extents)}'`);
    }
    if (path === "/market/") {
        const label = live ? "Live · published snapshot" : "Synthetic preview";
        body = body.toString().replace(/(<div id="market-status" role="status">)([^<]+)<\/div>/,
            '$1<strong>'+label+'</strong><br><span id="preview-state">$2</span></div>');
    }
    if (path === "/market/app.js") {
        body = body.toString().replace('document.getElementById("market-status")',
            'document.getElementById("preview-state")');
    }
    if (path === "/") {
        const choices = accounts.map((name,i) => `<option value="${i}">${name}</option>`).join("");
        body = body.toString().replace('<section id="welcome" hidden>',
            '<p>Local preview · Synthetic accounts only</p><section id="welcome" hidden>')
            .replace('<button id="login"',`<p><label>Preview account <select id="persona">${choices}</select></label></p><button id="login"`)
            .replace("Connect with Discord","Connect locally")
            .replace(/<p id="identity-note".*<\/p>/,'<p id="identity-note" hidden>No Discord connection. Use fictional usernames only.</p>');
    }
    if (path === "/") {
        body=body.replace("</details>",`<div class="actions">
            <strong>Local scenarios</strong>
            <button data-demo="all">Full roster</button>
            <button data-demo="absent">Omit Test_River</button>
            <button data-demo="loss">Population drop</button>
            <button data-demo="invalid">Incomplete</button>
            <button data-demo="stage-a">Stage collector A</button>
            <button data-demo="stage-b">Stage collector B</button>
            <button data-demo="duplicate">Duplicate capture</button>
            <button data-demo="conflict">Conflicting capture</button>
            <button data-demo="older">Older capture</button>
            <button data-demo="concurrent">Concurrent captures</button>
            <button data-demo="revoked">Revoke A and submit</button>
            <button data-demo="sync">Simulate next scheduled slot</button>
            <button data-demo="repeat">Repeat scheduled slot</button>
            <p id="demo-result" aria-live="polite"></p>
        </div></details>`);
    }
    if (path === "/workspace.css") {
        body += `
#profile small::after,#account-options small::after { content:" · Local preview"; color:#d9b76e }
`;
    }
    if (path === "/app.js") {
        // Append a local handler in the same module. The HTTP adapter also blocks /auth/.
        body += `
for (const button of document.querySelectorAll("[data-demo]")) button.onclick=run(async()=>{
    try {
        const result=await request("/preview/herald",{scenario:button.dataset.demo});
        $("#demo-result").textContent=result.summary;
    } finally { $("#sync-refresh").click(); $("#collector-refresh").click(); }
});
$("#login").onclick = run(async () => {
    await request("/preview/login",{account:$("#persona").value});
    location.replace("/");
});`;
    }
    return new Response(body,{headers:{"Content-Type":types[name.split(".").at(-1)] || "text/plain"}});
}

async function login(headers,body) {
    const index = JSON.parse(body).account;
    if (!accounts.some((_,i) => String(i) === index)) return new Response(null,{status:400});
    const start = await worker.fetch(new Request(origin+"/auth/discord/start",{method:"POST",headers,body:"{}"}),env);
    if (!start.ok) return start;
    const state = new URL((await start.json()).authorize).searchParams.get("state");
    const stateCookie = start.headers.get("set-cookie").split(";")[0];
    headers.set("Cookie",[headers.get("Cookie"),stateCookie].filter(Boolean).join("; "));
    const callback = origin+"/auth/discord/callback?code="+fakeId(index)+"&state="+state;
    const result = await worker.fetch(new Request(callback,{headers}),env);
    const cookie = result.headers.getSetCookie().find(c => c.startsWith(sessionCookie+"="));
    return cookie ? Response.json({ok:true},{headers:{"Set-Cookie":cookie}}) : new Response(null,{status:403});
}

const server = createServer(async (req,res) => {
    // Fixed labels only. Never print raw URLs, request headers or session data.
    if (req.url.startsWith("/market/")) res.once("finish",() => {
        const label = req.url === "/market/" ? "page" : req.url === "/market/data/market.json" ? "snapshot" : "asset";
        if (label !== "asset" || res.statusCode >= 400)
            console.error("NCME preview",label,res.statusCode);
    });
    const reject = status => { res.writeHead(status); res.end(); };
    try {
        const post = req.method === "POST";
        if (req.headers.host !== site.host || (!post && req.method !== "GET") ||
            !req.url.startsWith("/") || req.url.startsWith("//") || new URL(origin+req.url).pathname.startsWith("/auth/") ||
            (req.headers.origin && req.headers.origin !== site.origin) ||
            (post && (req.headers.origin !== site.origin || req.headers["x-ncam-request"] !== "1")))
            return reject(403);
        const headers = new Headers();
        for (const name of ["x-ncam-population","x-ncam-background","content-type","x-ncam-request","x-ncam-csrf"])
            if (req.headers[name]) headers.set(name,req.headers[name]);
        if (headers.get("referer")?.startsWith(site.origin+"/")) headers.set("referer",origin+"/");
        if (post) headers.set("Origin",origin);
        const token = readCookie({headers:new Headers({cookie:req.headers.cookie || ""})},localCookie);
        if (token) {
            headers.set("Cookie",sessionCookie+"="+token);
            // Simulate independent clients in the loopback preview. Never trust a forwarded IP.
            headers.set("CF-Connecting-IP",createHash("sha256").update(token).digest("hex"));
        }
        let body;
        if (post) {
            const chunks = [];
            let length = 0;
            for await (const chunk of req) {
                if ((length += chunk.length)>(req.url === propertyPath ? propertyLimit : req.url.startsWith("/api/ncpa/terrain/tile/") ? MAX_TILE : req.url==="/api/ncpa/terrain/admin" ? 2048 : 1024)) return reject(413);
                chunks.push(chunk);
            }
            body = Buffer.concat(chunks);
        }
        const result = post && req.url === "/preview/login" ? await login(headers,body)
            : post && req.url==="/preview/herald" ? await simulate(headers,body)
            : await worker.fetch(new Request(origin+req.url,{method:req.method,headers,body}),env);
        const outgoing = new Headers(result.headers);
        outgoing.delete("location");
        outgoing.delete("set-cookie");
        outgoing.set("Cache-Control","no-store");
        for (const cookie of result.headers.getSetCookie())
            if (cookie.startsWith(sessionCookie+"="))
                outgoing.set("Set-Cookie",cookie.replace(sessionCookie,localCookie).replace("; Secure;",";").replace("SameSite=Lax","SameSite=Strict"));
        res.writeHead(result.status,Object.fromEntries(outgoing));
        res.end(Buffer.from(await result.arrayBuffer()));
    } catch { reject(400); }
});
await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
const site = new URL("http://127.0.0.1:"+server.address().port);
console.log(site.href);

// These credentials and advancing slot labels are ephemeral, synthetic and
// accessible only inside the loopback adapter. All submissions exercise the
// actual Worker route; only simulated slot advancement uses the shared core.
const demoCollectors=new Map();
let lastDemo, lastSlot, lastProcessed, slotNumber=0;
async function demoCollector(headers,label) {
    if (demoCollectors.has(label)) return demoCollectors.get(label);
    const response=await worker.fetch(new Request(origin+adminPath,{method:"POST",headers,
        body:JSON.stringify({action:"register",name:"Synthetic collector "+label})}),env);
    if (!response.ok) throw Error("Local collector registration failed");
    const result=await response.json(), c=result.created_credential;
    demoCollectors.set(label,c);
    return c;
}
async function stage(headers,label,payload) {
    const c=await demoCollector(headers,label);
    return worker.fetch(collectorRequest(c.credential,payload),env);
}
async function describe(response) {
    let result={};
    try { result=await response.json(); } catch {}
    return "HTTP "+response.status+(result.status?" · "+result.status:"");
}
async function simulatedSlot(captureId,repeat=false) {
    if (!captureId) return new Response(null,{status:409});
    if (!repeat) {
        // Distinct Athens slots without advancing real browser/session time.
        lastSlot=dueSlot(Math.floor(Date.UTC(2035,0,1,8)/1000)+slotNumber++*43200);
        lastProcessed=captureId;
    }
    try { return await processStaged(env,captureId,lastSlot); }
    catch (error) { return new Response(null,{status:error.status||503}); }
}
async function simulate(headers,body) {
    const response=await worker.fetch(new Request(origin+"/api/session",{headers}),env);
    if (!response.ok) return response;
    const user=await response.json();
    if (!user.owner || user.csrf!==headers.get("X-NCAM-CSRF")) return new Response(null,{status:403});
    const {scenario}=JSON.parse(body);
    const allowed=["all","absent","loss","invalid","stage-a","stage-b","duplicate","conflict","older","concurrent","revoked","sync","repeat"];
    if (!allowed.includes(scenario)) return new Response(null,{status:400});
    const names=Array.from({length:20},(_,i)=>"Local_"+i);
    for (const {username} of env.DB.sql.prepare("SELECT DISTINCT username FROM ncpa_residents").all()) {
        if (!names.some(n=>n.toLowerCase()===username.toLowerCase()) &&
            !(scenario==="absent" && username.toLowerCase()==="test_river")) names.push(username);
    }
    if (scenario==="loss") names.splice(0,6);
    const newest=env.DB.sql.prepare("SELECT capture_id,collected FROM herald_captures ORDER BY collected DESC LIMIT 1").get();
    const ms=Math.max((now()+1)*1000,(newest?.collected||0)+1);
    const reply=summary=>Response.json({summary});
    if (scenario==="sync" || scenario==="repeat")
        return reply(await describe(await simulatedSlot(scenario==="repeat"?lastProcessed:newest?.capture_id,scenario==="repeat")));
    if (scenario==="duplicate" || scenario==="conflict") {
        if (!lastDemo) return reply("Stage a synthetic capture first.");
        const payload=structuredClone(lastDemo.payload);
        if (scenario==="conflict") { payload.members.reverse(); redigest(payload); }
        return reply(await describe(await stage(headers,lastDemo.label,payload)));
    }
    if (scenario==="revoked") {
        const c=await demoCollector(headers,"A");
        const current=(await (await worker.fetch(new Request(origin+adminPath,{headers}),env)).json()).collectors.find(x=>x.id===c.id);
        // Browser headers include Origin for POST; GET is owner-authenticated.
        const revoked=await worker.fetch(new Request(origin+adminPath,{method:"POST",headers,
            body:JSON.stringify({action:"revoke",id:c.id,revision:current.revision})}),env);
        if (!revoked.ok) return reply(await describe(revoked));
        return reply(await describe(await stage(headers,"A",captureFixture(names,ms))));
    }
    if (scenario==="concurrent") {
        const older=captureFixture(names,ms), newer=captureFixture(names,ms+1);
        const results=await Promise.all([stage(headers,"A",older),stage(headers,"B",newer)]);
        lastDemo={label:"B",payload:newer};
        return reply((await Promise.all(results.map(describe))).join(" / "));
    }
    const label=scenario==="stage-b"?"B":scenario==="stage-a"||scenario==="older"||scenario==="invalid"?"A":(slotNumber%2?"B":"A");
    const payload=captureFixture(names,scenario==="older"&&newest?newest.collected-1:ms);
    if (scenario==="invalid") payload.collector_verification.parsed_tooltip_count--;
    const result=await stage(headers,label,payload);
    if (!result.ok) return reply(await describe(result));
    lastDemo={label,payload};
    if (["all","absent","loss"].includes(scenario))
        return reply(await describe(await simulatedSlot(payload.collector_verification.capture_id)));
    return reply(await describe(result));
}
