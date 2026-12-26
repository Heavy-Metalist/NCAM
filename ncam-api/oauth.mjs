import {origin, callback, flow, sessionCookie, stateCookie, absolute, idle, random, valid,
    digest, readCookie, cookie, check, jsonBody, snowflake, now} from "./security.mjs";

export async function start(env) {
    const state = random();
    const verifier = random();
    const challenge = await digest(verifier);
    await env.DB.prepare("INSERT INTO states(digest,binding,expires) VALUES(?,?,?)")
        .bind(await digest(state), challenge, now() + flow).run();
    const url = new URL("https://discord.com/oauth2/authorize");
    url.search = new URLSearchParams({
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

async function identify(env, code, verifier) {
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
    check(snowflake(profile.id) && !profile.bot);
    return profile.id;
}

export function finish(success = false) {
    return new Response(null, {status:303, headers:{
        Location:origin + (success ? "/" : "/#signin-failed"),
        "Set-Cookie":cookie(stateCookie, "", 0)
    }});
}

export async function exchange(request, env, url) {
    const params = url.searchParams;
    const verifier = readCookie(request, stateCookie);
    const state = params.get("state");
    const code = params.get("code");
    check(verifier && valid(state) && params.getAll("state").length === 1);
    const consumed = await env.DB.prepare(`DELETE FROM states
        WHERE digest=? AND binding=? AND expires>? RETURNING expires`)
        .bind(await digest(state), await digest(verifier), now()).first();
    check(consumed && !params.has("error") && params.getAll("code").length === 1
        && /^[A-Za-z0-9._~-]{1,512}$/.test(code));
    const identity = await identify(env, code, verifier);
    const token = random();
    const time = now();
    const old = readCookie(request, sessionCookie);
    await env.DB.batch([
        env.DB.prepare("DELETE FROM sessions WHERE digest=? OR discord=?")
            .bind(old ? await digest(old) : "", identity),
        env.DB.prepare("INSERT INTO sessions(digest,discord,expires,idle) VALUES(?,?,?,?)")
            .bind(await digest(token), identity, time + absolute, time + idle)
    ]);
    const result = finish(true);
    result.headers.append("Set-Cookie", cookie(sessionCookie, token, absolute));
    return result;
}
