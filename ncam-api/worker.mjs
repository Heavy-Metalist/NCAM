import {controlPath,statusPath,status as maintenanceStatus,writable} from "./maintenance.mjs";
import {terrainPath,terrainAdminPath,tilePath,terrainManifest,terrainAdmin,terrainTile} from "./terrain.mjs";
import {dashboard} from "./herald.mjs";
import {adminPath,collectorPath,readPath,syncPath,collect,latest,synchronize,collectorAdmin} from "./collectors.mjs";
import {archive,history,properties,propertyPath,propertyLimit} from "./properties.mjs";
import {marketPath,marketResponse} from "./market.mjs";
import {configured, unlock, spend, gateCookie} from "./gate.mjs";
import {cookie} from "./security.mjs";
import {accessPolicy} from "./access.mjs";
import {modules} from "../ncam/modules.mjs";
import {origin, check, Failure, jsonBody, exact, now, snowflake, limit, expiredLimits, cleanup} from "./security.mjs";
import {identityContext} from "./identity.mjs";
import {start, exchange, finish} from "./oauth.mjs";
import {authenticate, account, authorize, summary, register, administer, list, end} from "./accounts.mjs";

const callbackPath = "/auth/discord/callback";
const gate = "/auth/owner/gate";
const signIn = "/auth/discord/start";
const files = ["/nctc-logo.webp","/workspace.js","/workspace.css","/","/app.js","/style.css","/matrix.svg","/privacy","/privacy.js"];
const plotFiles = new Set(["/ncpe-logo.png","/plots/land.js","/plots/labels.js","/plots/","/plots/map.css","/plots/map.js","/plots/geometry.js","/plots/terrain.js","/plots/terrain.png","/plots/terrain-layout.js","/plots/terrain-format.js","/plots/terrain-render.js","/plots/terrain-import.js"]);
const contact = "/api/privacy/contact";
const mutations = [gate,signIn,"/api/register","/api/logout","/api/delete"];
const actions = ["approve","reject","revoke","delete","permission"];

// This bootstrap has no session CSRF token. Keep the non-simple header and
// require positive browser evidence even if the referrer policy hid Origin.
function signInPost({headers}) {
    function deny(code) {
        throw Object.assign(new Failure(403),{signInCode:code});
    }
    if (headers.get("X-NCAM-Request")!=="1") deny("marker");
    const site=headers.get("Sec-Fetch-Site"), mode=headers.get("Sec-Fetch-Mode");
    if (site!==null && site!=="same-origin") deny("site");
    if (mode!==null && !["same-origin","cors"].includes(mode)) deny("mode");
    if (headers.has("Sec-Fetch-Dest") && headers.get("Sec-Fetch-Dest")!=="empty") deny("destination");
    const source=headers.get("Origin"), ref=headers.get("Referer");
    if (ref!==null && !ref.startsWith(origin+"/")) deny("referrer");
    if (source===origin) return;
    if (source!==null && source!=="null") deny("origin");
    if (site!=="same-origin" && !ref) deny(source===null ? "missing-origin" : "opaque-origin");
}

function sameOriginPost(request) {
    check(request.headers.get("Origin") === origin
        && request.headers.get("X-NCAM-Request") === "1",403);
}

// Only a single plain mailbox, excluding display names, URL parameters and controls.
function validContact(value) {
    if (typeof value !== "string" || value.length > 254) return false;
    const [local, domain, extra] = value.split("@");
    if (!domain || extra !== undefined || local.length > 64) return false;
    return /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*$/i.test(local)
        && /\.[a-z]{2,63}$/i.test(domain)
        && domain.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

// Public even while closed. Never read a cookie, a session or an identity binding.
async function privacyContact(request, env) {
    check(request.method === "POST",405);
    sameOriginPost(request);
    exact(await jsonBody(request,1024));
    const email = env.PRIVACY_CONTACT_EMAIL;
    check(env.DB && validContact(email),503);
    const time = now();
    await limit(env.DB,request,"privacy",120,10,time);
    await expiredLimits(env.DB,time).run();
    return Response.json({email});
}

async function route(request, env, url, access) {
    const path = url.pathname;
    check(url.origin === origin, 404);
    check(request.url.length <= 2048, 414);
    if (path === "/health" && request.method === "GET") return Response.json({ok:true},{headers:{
        "X-NCAM-Version":env.NCAM_VERSION?.id||"unknown",
        "X-NCAM-Policy":env.NCAM_ACCESS_MODE==="owner_only" && !configured(env)?"unavailable":"1"
    }});
    if (files.includes(path) && request.method === "GET") return env.ASSETS.fetch(request);
    if (files.includes(path)) check(false,404);
    if (path === contact) {
        check(!url.search);
        return privacyContact(request,env);
    }
    // The legacy direct-roster API cannot bypass staging or the slot ledger.
    if (path==="/api/herald/roster") check(false,410);
    const control=path===controlPath,notice=path===statusPath;
    // Default deny every mutation including future modules. Privacy contact
    // and logout are independent. GET OAuth callbacks also create sessions.
    if ((request.method!=="GET" && !control && path!=="/api/logout" &&
            path!=="/api/admin/users" && path!=="/api/ncpa/archive") || path===callbackPath)
        env=await writable(env);
    if ([collectorPath,readPath,syncPath].includes(path)) {
        check(!url.search && access.mode!=="closed" && env.DB,403);
        return path===collectorPath ? collect(request,env) :
            path===readPath ? latest(request,env) : synchronize(request,env);
    }
    const tile=tilePath(path);
    const terrainRoute=path===terrainPath||path===terrainAdminPath||!!tile;
    if (terrainRoute) {
        check(!url.search && (request.method==="GET" || (request.method==="POST" && path!==terrainPath)),405);
        check(access.mode!=="closed" && env.DB && snowflake(env.DISCORD_CLIENT_ID) &&
            typeof env.DISCORD_CLIENT_SECRET==="string" && env.DISCORD_CLIENT_SECRET.trim(),503);
        if(request.method==="POST") sameOriginPost(request);
        const identity=await identityContext(env.IDENTITY_HMAC_SECRET,env.OWNER_DISCORD_ID);
        const time=now();
        await limit(env.DB,request,tile?"terrain-tile":"terrain-meta",tile?1200:240,tile?360:90,time);
        await expiredLimits(env.DB,time).run();
        const session=await authenticate(request,env.DB,identity,access,false,request.method==="POST"||!tile);
        const user=await account(env.DB,session);
        const module=modules.find(m=>m.id==="ncpa");
        check(authorize(user,module,"ncpa","Viewer"),403);
        if(path===terrainAdminPath||request.method==="POST") check(session.owner,403);
        if(tile) return terrainTile(env,session,request,tile);
        if(path===terrainAdminPath) return terrainAdmin(env,session,request);
        return terrainManifest(env);
    }
    const collectors = path===adminPath;
    const herald = path==="/api/admin/herald";
    const callback = path === callbackPath;
    const action = actions.find(a => path === "/api/admin/" + a);
    const market = marketPath(path);
    const timeline = /^\/api\/ncpa\/history\/([\w-]{43})(?:\/([1-9]\d{0,15}))?$/.exec(path);
    const archiveRead = path === "/api/ncpa/archive";
    const parcels = archiveRead || path === propertyPath || !!timeline;
    const plots = plotFiles.has(path);
    const trading = path === "/trading/";
    const moduleRoute = /^\/api\/modules\/([a-z0-9-]+)(\/edit-check)?$/.exec(path);
    const admin = control || collectors || herald || path === "/api/admin/users" || action;
    const search = path === "/api/admin/users" && request.method === "POST";
    const post = control || ((herald || collectors) && request.method==="POST") || archiveRead || (path === propertyPath && request.method === "POST") || search || mutations.includes(path) || action || moduleRoute?.[2];
    check(notice || parcels || post || callback || admin || market || plots || trading || moduleRoute || path === "/api/session",404);
    check(request.method === (post ? "POST" : "GET"),405);
    const versioned = ["/market/app.js","/market/style.css"].includes(path) && /^\?v=\d+$/.test(url.search);
    check(callback || versioned || (!search && path === "/api/admin/users") || !url.search);
    if (path === gate) check(access.mode === "owner_only",403);
    const logout = path === "/api/logout";
    check(access.mode !== "closed" || logout,503);
    check(snowflake(env.DISCORD_CLIENT_ID)
        && typeof env.DISCORD_CLIENT_SECRET === "string" && env.DISCORD_CLIENT_SECRET.trim()
        && env.DB,503);
    if (path===signIn) signInPost(request);
    else if (post) sameOriginPost(request);
    const identity = await identityContext(env.IDENTITY_HMAC_SECRET,env.OWNER_DISCORD_ID);
    const time = now();
    const policy = path === gate ? ["gate",60,6]
        : callback || path === signIn ? ["auth",120,20]
        : path === "/api/register" ? ["registration",60,6]
        : admin ? ["admin",240,90] : ["session",600,120];
    await limit(env.DB,request,...policy,time);
    await cleanup(env.DB,time);
    if (callback) {
        await identity.verify(env.DB);
        return exchange(request,env,url,identity,access);
    }
    const body = post ? await jsonBody(request,path === propertyPath ? propertyLimit : 1024) : null;
    if (path === gate) return unlock(env,access,body);
    if (path === signIn) {
        const interactive=body?.interactive===true;
        if (interactive) exact(body,"interactive");
        else exact(body);
        const grant = access.mode === "owner_only" ? await spend(request,env.DB,access) : null;
        await identity.verify(env.DB,true);
        return start(env,access,grant,interactive);
    }
    const session = await authenticate(request,env.DB,identity,access,logout,request.headers.get("X-NCAM-Background")!=="1" && !notice && ((!market && !plots) || path === "/market/" || path === "/plots/"));
    if (notice || control) {
        check(!control || (session.owner && env.NCAM_RECOVERY_LOCK===undefined),403);
        return maintenanceStatus(env,session,body);
    }
    if (logout) {
        exact(body);
        return end(env.DB,identity.ownerKey,session,false);
    }
    if (admin) {
        check(session.owner,403);
        if (collectors) return collectorAdmin(env,session,body);
        if (herald) return dashboard(env,session,body);
        return action ? administer(env.DB,identity.ownerKey,session,action,body)
            : list(env.DB,identity.ownerKey,url.searchParams,body);
    }
    if (path === "/api/register") {
        check(access.mode === "public",403);
        return register(env.DB,session,body,access);
    }
    if (path === "/api/delete") {
        exact(body);
        return end(env.DB,identity.ownerKey,session,true);
    }
    const user = await account(env.DB,session);
    if (parcels || market || plots || trading || moduleRoute) {
        const scope = market ? "ncme" : (plots || parcels) ? "ncpa" : trading ? "nctc" : moduleRoute[1];
        const module = modules.find(m => m.id === scope);
        check(module,404);
        if (post && !parcels) exact(body,"module");
        // The accepted roster is privileged even on a read-only request.
        const population = path === propertyPath && !post && request.headers.get("X-NCAM-Population") === "1";
        const required = population || (post && !archiveRead) ? "Editor" : "Viewer";
        check(authorize(user,module,post && !parcels ? body.module : module.id,required),403);
        if (archiveRead) return archive(env.DB,body);
        if (timeline) return history(env.DB,timeline[1],timeline[2]);
        if (parcels) return properties(env.DB,session,body,population);
        if (plots || trading) return env.ASSETS.fetch(new Request(origin+path));
        if (market) return marketResponse(env,path,path === "/market/" ? summary(user,session.csrf) : null);
        // Capability check only. No domain data or editor mutations.
        return Response.json({module:module.id, permission:required});
    }
    return summary(user,session.csrf);
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const access = await accessPolicy(env);
        let result;
        try {
            result = await route(request,env,url,access);
        } catch (error) {
            const status = error instanceof Failure ? error.status : 503;
            result = url.origin === origin && url.pathname === callbackPath
                ? finish() : Response.json({error:"Request unavailable"}, {status});
            if (url.origin===origin && url.pathname===signIn) {
                const code=error instanceof Failure && error.signInCode;
                result.headers.set("X-NCAM-Start",code || ({
                    400:"payload",403:"access",405:"method",429:"limit",503:"unavailable"
                })[status] || "rejected");
            }
        }
        const response = new Response(result.body, result);
        if (url.origin === origin && url.pathname === callbackPath && access.mode === "owner_only")
            response.headers.append("Set-Cookie",cookie(gateCookie,"",0));
        // The signed-out shell needs the testing label on a 401 as well.
        if (url.origin === origin && url.pathname === "/api/session" && request.method === "GET")
            response.headers.set("X-NCAM-Access-Mode",access.mode);
        if (([contact,collectorPath,readPath,syncPath,terrainPath,terrainAdminPath].includes(url.pathname)||tilePath(url.pathname)) && response.status === 429)
            response.headers.set("Retry-After","60");
        response.headers.set("Cache-Control","no-store");
        response.headers.set("Referrer-Policy","no-referrer");
        response.headers.set("X-Content-Type-Options","nosniff");
        response.headers.set("Content-Security-Policy",
            "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        return response;
    }
};
