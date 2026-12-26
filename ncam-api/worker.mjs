import {modules} from "../ncam/modules.mjs";
import {origin, check, Failure, jsonBody, exact, now, snowflake, limit, cleanup} from "./security.mjs";
import {identityContext} from "./identity.mjs";
import {start, exchange, finish} from "./oauth.mjs";
import {authenticate, account, authorize, summary, register, administer, list, end} from "./accounts.mjs";

const callbackPath = "/auth/discord/callback";
const signIn = "/auth/discord/start";
const files = ["/","/app.js","/style.css","/matrix.svg"];
const mutations = [signIn,"/api/register","/api/logout","/api/delete"];
const actions = ["approve","reject","revoke","delete","permission"];

async function route(request, env, url) {
    const path = url.pathname;
    check(url.origin === origin, 404);
    check(request.url.length <= 2048, 414);
    if (path === "/health" && request.method === "GET") return Response.json({ok:true});
    if (files.includes(path) && request.method === "GET") return env.ASSETS.fetch(request);
    const callback = path === callbackPath;
    const action = actions.find(a => path === "/api/admin/" + a);
    const moduleRoute = /^\/api\/modules\/([a-z0-9-]+)(\/edit-check)?$/.exec(path);
    const admin = path === "/api/admin/users" || action;
    const post = mutations.includes(path) || action || moduleRoute?.[2];
    check(post || callback || admin || moduleRoute || path === "/api/session",404);
    check(request.method === (post ? "POST" : "GET"),405);
    check(callback || path === "/api/admin/users" || !url.search);
    check(snowflake(env.DISCORD_CLIENT_ID)
        && typeof env.DISCORD_CLIENT_SECRET === "string" && env.DISCORD_CLIENT_SECRET.trim()
        && env.DB && (env.NCAM_OPEN === "true" || path === "/api/logout"),503);
    if (post) check(request.headers.get("Origin") === origin
        && request.headers.get("X-NCAM-Request") === "1",403);
    const identity = await identityContext(env.IDENTITY_HMAC_SECRET,env.OWNER_DISCORD_ID);
    const time = now();
    const policy = callback || path === signIn ? ["auth",120,20]
        : path === "/api/register" ? ["registration",60,6]
        : admin ? ["admin",240,90] : ["session",600,120];
    await limit(env.DB,request,...policy,time);
    await cleanup(env.DB,time);
    if (callback) {
        await identity.verify(env.DB);
        return exchange(request,env,url,identity.derive);
    }
    const body = post ? await jsonBody(request,1024) : null;
    if (path === signIn) {
        exact(body);
        await identity.verify(env.DB,true);
        return start(env);
    }
    const session = await authenticate(request,env.DB,identity);
    if (admin) {
        check(session.owner,403);
        return action ? administer(env.DB,identity.ownerKey,session,action,body)
            : list(env.DB,identity.ownerKey,url.searchParams);
    }
    if (path === "/api/register") return register(env.DB,session,body);
    if (path === "/api/logout" || path === "/api/delete") {
        exact(body);
        return end(env.DB,identity.ownerKey,session,path === "/api/delete");
    }
    const user = await account(env.DB,session);
    if (moduleRoute) {
        const module = modules.find(m => m.id === moduleRoute[1]);
        check(module,404);
        if (post) exact(body,"module");
        const required = post ? "Editor" : "Viewer";
        check(authorize(user,module,post ? body.module : module.id,required),403);
        // Capability check only. Phase 2 has no domain data or editor mutations.
        return Response.json({module:module.id, permission:required});
    }
    return summary(user,session.csrf);
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        let result;
        try {
            result = await route(request,env,url);
        } catch (error) {
            const status = error instanceof Failure ? error.status : 503;
            result = url.origin === origin && url.pathname === callbackPath
                ? finish() : Response.json({error:"Request unavailable"}, {status});
        }
        const response = new Response(result.body, result);
        response.headers.set("Cache-Control","no-store");
        response.headers.set("Referrer-Policy","no-referrer");
        response.headers.set("X-Content-Type-Options","nosniff");
        response.headers.set("Content-Security-Policy",
            "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        return response;
    }
};
