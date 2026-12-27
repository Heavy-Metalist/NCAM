export const origin = "https://ncam-api.espyros1997.workers.dev";
export const callback = origin + "/auth/discord/callback";
export const sessionCookie = "__Host-ncam";
export const stateCookie = "__Host-ncam-flow";
export const absolute = 12 * 3600;
export const idle = 30 * 60;
export const flow = 300;
export const now = () => Math.floor(Date.now() / 1000);
const bytes = new TextEncoder();
const encode = data => btoa(String.fromCharCode(...new Uint8Array(data)))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
export const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
export const digest = async text => encode(await crypto.subtle.digest("SHA-256", bytes.encode(text)));
export const valid = value => typeof value === "string" && /^[\w-]{43}$/.test(value);
export const snowflake = value => typeof value === "string" && /^[1-9]\d{16,19}$/.test(value)
    && BigInt(value) <= 18446744073709551615n;
export const cookie = (key, value, age) =>
    `${key}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;

export function readCookie(request, key) {
    const matches = (request.headers.get("cookie") || "").split(";")
        .map(part => part.trim()).filter(part => part.startsWith(key + "="));
    const value = matches[0]?.slice(key.length + 1);
    return matches.length === 1 && valid(value) ? value : null;
}

export class Failure extends Error {
    constructor(status) {
        super("Request denied");
        this.status = status;
    }
}
export function check(condition, status = 400) {
    if (!condition) throw new Failure(status);
}

export async function boundedBody(message, limit) {
    check(message.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json", 415);
    check(Number(message.headers.get("content-length")) <= limit && message.body, 413);
    const reader = message.body.getReader();
    const buffer = new Uint8Array(limit);
    let offset = 0;
    try {
        while (true) {
            const {done, value} = await reader.read();
            if (done) break;
            check(offset + value.length <= limit, 413);
            buffer.set(value, offset);
            offset += value.length;
        }
    } finally {
        reader.cancel().catch(() => {});
    }
    return buffer.subarray(0,offset);
}

export async function jsonBody(message, limit) {
    const bytes = await boundedBody(message,limit);
    try {
        const data = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(bytes));
        check(data && typeof data === "object" && !Array.isArray(data));
        return data;
    } catch {
        throw new Failure(400);
    }
}

export function exact(body, ...keys) {
    check(Object.keys(body).length === keys.length && keys.every(k => Object.hasOwn(body, k)));
}

// Fixed-window aggregate limit first. Only admitted requests can create per-source rows.
export async function limit(db, request, group, maximum, perSource, time) {
    const end = time - time % 60 + 60;
    const take = async (bucket, cap) => {
        const row = await db.prepare(`INSERT INTO limits(bucket,hits,expires,salt) VALUES(?,1,?,lower(hex(randomblob(16))))
            ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits < ? RETURNING salt`)
            .bind(bucket, end, cap).first();
        check(row, 429);
        return row.salt;
    };
    const bucket = group + ":" + end;
    const salt = await take(bucket, maximum);
    // Cloudflare sets CF-Connecting-IP. No raw address is written.
    const source = request.headers.get("CF-Connecting-IP") || "local";
    await take(await digest(salt + ":" + source), perSource);
}

// Public contact requests may prune expired counters without touching identity data.
export function expiredLimits(db, time) {
    return db.prepare("DELETE FROM limits WHERE rowid IN (SELECT rowid FROM limits WHERE expires <= ? LIMIT 32)")
        .bind(time);
}

export async function cleanup(db, time) {
    // All identifiers here are constants. Each deletion has a bounded batch size.
    const tasks = [
        ["states","expires",time], ["sessions","idle",time],
        ["audit","at",time - 30 * 86400]
    ].map(([table, column, cutoff]) => db.prepare(
        `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${column} <= ? LIMIT 32)`
    ).bind(cutoff));
    await db.batch([...tasks, expiredLimits(db,time)]);
}
