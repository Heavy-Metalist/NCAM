import {check, cookie, digest, exact, flow, now, random, readCookie} from "./security.mjs";

export const gateCookie = "__Host-ncam-test";
const format = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();
const equal = (a,b) => crypto.subtle.timingSafeEqual(encoder.encode(a),encoder.encode(b));

export function configured(env) {
    const key = env.OWNER_TEST_SECRET;
    return typeof key === "string" && format.test(key) && !/^(.+)\1+$/.test(key)
        && ![env.IDENTITY_HMAC_SECRET,env.DISCORD_CLIENT_SECRET].some(other =>
            typeof other === "string" && format.test(other) && equal(key,other));
}

export async function unlock(env, access, body) {
    exact(body,"secret");
    check(typeof body.secret === "string" && format.test(body.secret)
        && equal(body.secret,env.OWNER_TEST_SECRET),403);
    const token = random();
    await env.DB.prepare("INSERT INTO states(digest,binding,expires) VALUES(?,?,?)")
        .bind(await digest("gate:" + token),access.scope,now()+flow).run();
    return Response.json({ok:true},{headers:{"Set-Cookie":cookie(gateCookie,token,flow)}});
}

// Spend the ticket once at start. The OAuth row carries the original deadline
// and requires the same browser ticket again when consuming the PKCE state.
export async function ticket(request) {
    const token = readCookie(request,gateCookie);
    check(token,403);
    return digest("gate:" + token);
}

export async function spend(request,db,access) {
    const key = await ticket(request);
    const row = await db.prepare("DELETE FROM states WHERE digest=? AND binding=? AND expires>? RETURNING expires")
        .bind(key,access.scope,now()).first();
    check(row,403);
    return {key,expires:row.expires};
}
