import {propertyPath,propertyLimit} from "../properties.mjs";
// Test-only adapter. No Worker entry point imports this file.
import {loadTerrain} from "./private-terrain.mjs";
import {createServer} from "node:http";
import {createHmac,createHash,randomBytes} from "node:crypto";
import {existsSync,readFileSync} from "node:fs";
import {join} from "node:path";
import {database} from "./db.mjs";
import {members} from "./members.mjs";
import {identityContext} from "../identity.mjs";
import {origin, random, readCookie, sessionCookie, now} from "../security.mjs";
import {buildMarket} from "../build-market.mjs";
import worker from "../worker.mjs";

const temp = process.argv[2];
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
    NCAM_ACCESS_MODE:"public", NCAM_VERSION:{id:crypto.randomUUID()}, DB:database(),
    DISCORD_CLIENT_ID:fakeId(100), DISCORD_CLIENT_SECRET:"fixture",
    OWNER_DISCORD_ID:fakeId(0), IDENTITY_HMAC_SECRET:randomBytes(32).toString("hex"),
    PRIVACY_CONTACT_EMAIL:"preview@example.invalid", ASSETS:{fetch:asset}
};
const identity = await identityContext(env.IDENTITY_HMAC_SECRET,env.OWNER_DISCORD_ID);
await identity.verify(env.DB,true);
for (const [i,[name,levels]] of members.entries()) {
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
    try { await request("/preview/herald",{scenario:button.dataset.demo}); }
    finally { $("#sync-refresh").click(); }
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
        for (const name of ["content-type","x-ncam-request","x-ncam-csrf"])
            if (req.headers[name]) headers.set(name,req.headers[name]);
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
                if ((length += chunk.length)>(req.url === propertyPath ? propertyLimit : 1024)) return reject(413);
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

// Only in this loopback adapter. Never pass the browser's headers to the service.
async function simulate(headers,body) {
    const response=await worker.fetch(new Request(origin+"/api/session",{headers}),env);
    if (!response.ok) return response;
    const user=await response.json();
    if (!user.owner || user.csrf!==headers.get("X-NCAM-CSRF")) return new Response(null,{status:403});
    const {scenario}=JSON.parse(body);
    const members=Array.from({length:20},(_,i)=>"Local_"+i);
    for (const {username} of env.DB.sql.prepare("SELECT DISTINCT username FROM ncpa_residents").all()) {
        if (!members.some(n=>n.toLowerCase()===username.toLowerCase()) &&
            !(scenario==="absent" && username.toLowerCase()==="test_river")) members.push(username);
    }
    if (scenario==="loss") members.splice(0,6);
    const last=env.DB.sql.prepare("SELECT seen FROM herald").get().seen;
    const stamp=now(), nonce=randomBytes(16).toString("hex");
    const payload=JSON.stringify({guild:"NewConstance",complete:scenario!=="invalid",
        collected_at:Math.max((stamp+1)*1000,last+1),member_count:members.length,members});
    const path="/api/herald/roster";
    const signature=createHmac("sha256",Buffer.from(env.HERALD_SECRET,"hex"))
        .update(["v1","POST",path,stamp,nonce,payload].join("\n")).digest("hex");
    return worker.fetch(new Request(origin+path,{method:"POST",body:payload,headers:{
        "Content-Type":"application/json","X-Herald-Time":String(stamp),
        "X-Herald-Nonce":nonce,"X-Herald-Signature":signature}}),env);
}
