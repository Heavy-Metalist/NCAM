import {check, snowflake} from "./security.mjs";

const encoder = new TextEncoder();
const canonicalHex = /^[0-9a-f]{64}$/;
export const validIdentity = value => typeof value === "string" && canonicalHex.test(value);

// One encoding for exactly 256 bits. Entropy depends on CSPRNG generation.
// Reject obvious repeated placeholders as well as invalid or truncated hex.
export async function identityContext(secret, ownerId) {
    check(typeof secret === "string" && canonicalHex.test(secret)
        && !/^(.+)\1+$/.test(secret) && snowflake(ownerId), 503);
    const raw = Uint8Array.from(secret.match(/../g), pair => parseInt(pair, 16));
    const key = await crypto.subtle.importKey("raw", raw,
        {name:"HMAC", hash:"SHA-256"}, false, ["sign"]);
    raw.fill(0);

    async function sign(message) {
        const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
        return Array.from(new Uint8Array(mac), byte => byte.toString(16).padStart(2,"0")).join("");
    }

    function derive(id) {
        check(snowflake(id));
        return sign("ncam:discord:v1:" + id);
    }

    // Separate domain, no user information. Never silently fork the identity
    // namespace when an operator installs a well-formed but different secret.
    async function verify(db, initialize = false) {
        const tag = await sign("ncam:identity-key-check:v1");
        if (initialize) {
            await db.prepare(`INSERT INTO identity_config(singleton,key_tag)
                SELECT 1,? WHERE NOT EXISTS (SELECT 1 FROM users)
                AND NOT EXISTS (SELECT 1 FROM sessions)
                ON CONFLICT(singleton) DO NOTHING`).bind(tag).run();
        }
        check(await db.prepare("SELECT 1 FROM identity_config WHERE singleton=1 AND key_tag=?")
            .bind(tag).first(), 503);
    }

    return {ownerKey:await derive(ownerId), derive, verify};
}
