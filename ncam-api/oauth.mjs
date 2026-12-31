import {ticket} from "./gate.mjs";
import {origin, callback, flow, sessionCookie, stateCookie, absolute, idle, random, valid,
    digest, readCookie, cookie, check, jsonBody, now} from "./security.mjs";

export async function start(env, access, grant, interactive=false) {
    const state = random();
    const verifier = random();
    const challenge = await digest(verifier);
    await env.DB.prepare("INSERT INTO states(digest,binding,expires) VALUES(?,?,?)")
        .bind(await digest(state), challenge + ":" + access.scope + (grant ? ":" + grant.key : ""),
            grant?.expires ?? now() + flow).run();
    const url = new URL("https://discord.com/oauth2/authorize");
    url.search = new URLSearchParams({
        ...(!interactive ? {prompt:"none"} : {}),
        client_id: env.DISCORD_CLIENT_ID, response_type:"code", scope:"identify",
        redirect_uri:callback, state, code_challenge:challenge, code_challenge_method:"S256"
    });
    return Response.json({authorize:url.href}, {headers:{"Set-Cookie":cookie(stateCookie, verifier, flow)}});
}

async function discord(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
        const response = await fetch(url, {...options, redirect:"manual", signal:controller.signal});
        check(response.status === 200 && !response.redirected);
        return await jsonBody(response, 16384);
    } finally {
        clearTimeout(timer);
    }
}

async function identify(env, code, verifier, derive) {
    const token = await discord("https://discord.com/api/oauth2/token", {
        method:"POST",
        body:new URLSearchParams({client_id:env.DISCORD_CLIENT_ID, client_secret:env.DISCORD_CLIENT_SECRET,
            grant_type:"authorization_code", code, code_verifier:verifier, redirect_uri:callback})
    });
    check(token.token_type === "Bearer" && token.scope === "identify"
        && Number.isSafeInteger(token.expires_in) && token.expires_in > 0
        && typeof token.access_token === "string" && /^[A-Za-z0-9._~-]{1,2048}$/.test(token.access_token));
    const profile = await discord("https://discord.com/api/v10/users/@me", {
        headers:{Authorization:"Bearer " + token.access_token}
    });
    check(!profile.bot);
    // Only the derived key leaves this scope. Never pass the profile or tokens to D1.
    return derive(profile.id);
}

export function finish(success = false, reason="failed") {
    return new Response(null, {status:303, headers:{
        Location:origin + (success ? "/" : "/#signin-"+reason),
        "Set-Cookie":cookie(stateCookie, "", 0)
    }});
}

export async function exchange(request, env, url, identity, access) {
    const params = url.searchParams;
    const verifier = readCookie(request, stateCookie);
    const state = params.get("state");
    const code = params.get("code");
    if (!verifier && access.mode==="public") return finish(false,"browser");
    check(verifier && valid(state) && params.getAll("state").length === 1);
    const challenge = await digest(verifier);
    // Consume a browser-matched attempt once, even if its version has retired.
    const consumed = await env.DB.prepare(`DELETE FROM states
        WHERE digest=? AND substr(binding,1,43)=? AND expires>? RETURNING binding`)
        .bind(await digest(state), challenge, now()).first();
    const suffix = access.mode === "owner_only" ? ":" + await ticket(request) : "";
    check(consumed?.binding === challenge + ":" + access.scope + suffix);
    if (params.has("error") && !params.has("code") && params.getAll("error").length===1)
        return finish(false,"interaction");
    check(!params.has("error") && params.getAll("code").length === 1
        && /^[A-Za-z0-9._~-]{1,512}$/.test(code));
    const identityKey = await identify(env, code, verifier, identity.derive);
    // Do this before generating a token or passing the derived key to D1.
    check(access.mode === "public" || (["owner_only","private"].includes(access.mode) && identityKey === identity.ownerKey),403);
    const token = random();
    const time = now();
    const old = readCookie(request, sessionCookie);
    await env.DB.batch([
        env.DB.prepare("DELETE FROM sessions WHERE digest=? OR identity_key=?")
            .bind(old ? await digest(old) + ":" + access.scope : "", identityKey),
        env.DB.prepare("INSERT INTO sessions(digest,identity_key,expires,idle) VALUES(?,?,?,?)")
            .bind(await digest(token) + ":" + access.scope, identityKey, time + absolute, time + idle)
    ]);
    const result = finish(true);
    result.headers.append("Set-Cookie", cookie(sessionCookie, token, absolute));
    return result;
}
