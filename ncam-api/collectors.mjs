import {boundedBody, check, digest, exact, expiredLimits, limit, now, random, valid} from "./security.mjs";
import {validResident} from "./public/plots/land.js";

export const collectorPath="/api/herald/collect";
export const readPath="/api/herald/latest";
export const syncPath="/api/herald/sync";
export const adminPath="/api/admin/herald/collectors";
const approvedRelease="1.2.0"; // Reserved for separately reviewed release; never approve a review build.
const CAPTURE_LIMIT=100000;
const COLLECTOR_LIMIT=128;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hex64=/^[a-f0-9]{64}$/;
const servers=new Set(["play.settlers-mc.org","play.settlers-mc.org:25565","152.53.39.182","152.53.39.182:25565"]);
const ranks=new Set(["Guildmaster","Steward","Guildsmen"]);
const utf8=new TextEncoder();
const hashToken=token=>digest("ncam:collector:v1:"+token);
const integer=(value,min,max)=>Number.isSafeInteger(value) && value>=min && value<=max;
export const fresh=(ms,time)=>Number.isSafeInteger(ms) && ms>=(time-86400)*1000 && ms<=(time+300)*1000;
export const version=env=>env.HERALD_APPROVED_COLLECTOR_VERSION===approvedRelease ? approvedRelease : null;
const ingress=env=>env.HERALD_INGEST_ENABLED==="true" && version(env)!==null;
const readEnabled=env=>env.HERALD_READ_ENABLED==="true" && version(env)!==null;
export const syncEnabled=env=>env.HERALD_SCHEDULER_ENABLED==="true" && version(env)!==null;
const secretValid=value=>typeof value==="string" && hex64.test(value) && !/^(..)(?:\1)+$/.test(value);
export const serviceAllowed=(request,method)=>{
    check(request.method===method,405);
    check(!request.headers.has("Cookie") && !request.headers.has("Origin"),403);
};
function object(value,...keys) {
    check(value && typeof value==="object" && !Array.isArray(value));
    exact(value,...keys);
}
function decode(bytes) {
    let text,body;
    try {
        text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
        body=JSON.parse(text);
    } catch { check(false); }
    // A compact JSON encoding excludes duplicate keys and ambiguous numeric forms.
    check(JSON.stringify(body)===text && body && typeof body==="object" && !Array.isArray(body));
    return body;
}
function instant(value) {
    const match=typeof value==="string" && /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,9}))?Z$/.exec(value);
    check(match);
    const base=Date.parse(match[1]+"Z");
    check(Number.isSafeInteger(base) && new Date(base).toISOString().slice(0,19)===match[1]);
    return BigInt(base)*1000000n+BigInt((match[2]||"").padEnd(9,"0"));
}
async function sha256(text) {
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",utf8.encode(text))),
        b=>b.toString(16).padStart(2,"0")).join("");
}
export async function rosterDigest(body) {
    const p=body.collector_verification;
    const lines=["ncam-herald-collector-v2",body.guild,p.capture_id,body.collected_at,
        body.member_count,body.online_count];
    for (const m of body.members) lines.push(m.username,m.rank,m.online ? "1" : "0");
    return sha256(lines.join("\n")+"\n");
}
export async function validateCapture(bytes,time,release) {
    const b=decode(bytes);
    object(b,"guild","collected_at","member_count","tooltip_count","online_count","members","collector_verification");
    check(b.guild==="NewConstance" && integer(b.member_count,1,4096) &&
        b.tooltip_count===b.member_count && integer(b.online_count,0,b.member_count) &&
        Array.isArray(b.members) && b.members.length===b.member_count);
    const p=b.collector_verification;
    object(p,"schema_version","collector_version","status","capture_id","command","server",
        "capture_started_at","capture_completed_at","capture_elapsed_ms","server_member_count",
        "server_online_count","parsed_member_count","parsed_tooltip_count","parsed_online_count","roster_sha256");
    check(release===approvedRelease && p.schema_version===2 && p.collector_version===release &&
        p.status==="verified" && typeof p.capture_id==="string" && uuid.test(p.capture_id) &&
        ["g info","guild info"].includes(p.command) && servers.has(p.server) &&
        p.capture_completed_at===b.collected_at && integer(p.capture_elapsed_ms,0,10000) &&
        p.server_member_count===b.member_count && p.parsed_member_count===b.member_count &&
        p.parsed_tooltip_count===b.tooltip_count && p.server_online_count===b.online_count &&
        p.parsed_online_count===b.online_count && typeof p.roster_sha256==="string" && hex64.test(p.roster_sha256));
    const completed=instant(b.collected_at), started=instant(p.capture_started_at);
    const collected=Number(completed/1000000n);
    const elapsed=completed-started, mono=BigInt(p.capture_elapsed_ms)*1000000n;
    check(fresh(collected,time) && elapsed>=0n && elapsed<=11000000000n &&
        elapsed-mono<=1000000000n && mono-elapsed<=1000000000n);
    const names=new Set();
    let masters=0,online=0;
    for (const member of b.members) {
        object(member,"username","rank","online");
        check(validResident(member.username) && ranks.has(member.rank) && typeof member.online==="boolean");
        const key=member.username.toLowerCase();
        check(!names.has(key));
        names.add(key);
        masters+=Number(member.rank==="Guildmaster");
        online+=Number(member.online);
    }
    check(masters===1 && online===b.online_count && await rosterDigest(b)===p.roster_sha256);
    return {id:p.capture_id,release,collected,original:b.collected_at,count:b.member_count,online,
        roster:JSON.stringify(b.members.map(({username,rank})=>({username,rank}))),
        fingerprint:await digest(JSON.stringify(b))};
}

function credential(request) {
    const match=/^Bearer (hc1\.([A-Za-z0-9_-]{43})\.[A-Za-z0-9_-]{43})$/.exec(request.headers.get("Authorization")||"");
    check(match,401);
    return {token:match[1],id:match[2]};
}
async function activeCollector(db,id,hash) {
    const c=await db.prepare("SELECT id,revision FROM herald_collectors WHERE id=? AND credential_hash=? AND status='active'").bind(id,hash).first();
    check(c,401);
    return c;
}
async function collectorLimit(db,id,time) {
    const end=time-time%60+60;
    const hit=await db.prepare(`INSERT INTO limits(bucket,hits,expires,salt) VALUES(?,1,?,'')
        ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<6 RETURNING hits`)
        .bind("collector:"+id+":"+end,end).first();
    check(hit,429);
}
export async function collect(request,env,time=now()) {
    serviceAllowed(request,"POST");
    check(ingress(env),403);
    const db=env.DB;
    await limit(db,request,"herald-collect",60,20,time);
    await expiredLimits(db,time).run();
    const {token,id}=credential(request), hash=await hashToken(token);
    const c=await activeCollector(db,id,hash);
    await collectorLimit(db,id,time);
    let capture;
    try {
        capture=await validateCapture(await boundedBody(request,524288),time,version(env));
        time=now();
        check(fresh(capture.collected,time));
    } catch (error) {
        // Preserve the administration failure diagnostic without retaining any
        // request content. Only a still-authorized collector can increment it.
        await db.prepare(`UPDATE herald SET failures=failures+1,failure='Invalid staged collection'
            WHERE id=1 AND EXISTS(SELECT 1 FROM herald_collectors WHERE id=?
            AND credential_hash=? AND revision=? AND status='active')`)
            .bind(id,hash,c.revision).run();
        throw error;
    }
    // The final authorization, monotonic timestamp, capacity and unique capture
    // are all checked inside the INSERT. The trigger publishes the latest and
    // updates the collector in that same transaction.
    const result=await db.prepare(`INSERT INTO herald_captures
        (capture_id,collector_id,credential_revision,version,collected,collected_at,received,fingerprint,member_count,online_count,roster)
        SELECT ?,id,revision,?,?,?,?,?,?,?,? FROM herald_collectors
        WHERE id=? AND credential_hash=? AND status='active' AND revision=?
        AND NOT EXISTS(SELECT 1 FROM herald_captures WHERE collected>=?)
        AND ? > coalesce((SELECT seen FROM herald WHERE id=1),-1)
        AND (SELECT count(*) FROM herald_captures)<?
        ON CONFLICT DO NOTHING`)
        .bind(capture.id,capture.release,capture.collected,capture.original,time,capture.fingerprint,
            capture.count,capture.online,capture.roster,id,hash,c.revision,capture.collected,capture.collected,CAPTURE_LIMIT).run();
    if (result.meta.changes===1) return Response.json({status:"staged",capture_id:capture.id},{status:201});
    await activeCollector(db,id,hash);
    const previous=await db.prepare("SELECT collector_id,credential_revision,fingerprint FROM herald_captures WHERE capture_id=?").bind(capture.id).first();
    if (previous?.collector_id===id && previous.credential_revision===c.revision && previous.fingerprint===capture.fingerprint)
        return Response.json({status:"duplicate",capture_id:capture.id});
    const count=await db.prepare("SELECT count(*) AS n FROM herald_captures").first();
    check(count.n<CAPTURE_LIMIT,503);
    check(false,409);
}

function safeCollector(c) {
    return {id:c.id,name:c.name,status:c.status,revision:c.revision,created:c.created,
        changed:c.changed,last_success:c.last_success,last_collected:c.last_collected};
}
const sessionClause="EXISTS(SELECT 1 FROM sessions WHERE digest=? AND idle>? AND expires>?)";
export async function collectorAdmin(env,session,body) {
    check(session.owner,403);
    const db=env.DB;
    const time=now();
    let credentialOnce;
    if (body) {
        check(typeof body.action==="string");
        if (body.action==="register") {
            object(body,"action","name");
            check(typeof body.name==="string" && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/.test(body.name) && body.name.trim()===body.name);
            const id=random(), revision=random();
            const token="hc1."+id+"."+random();
            const result=await db.prepare(`INSERT INTO herald_collectors(id,name,credential_hash,status,revision,created,changed)
                SELECT ?,?,?,'active',?,?,? WHERE ${sessionClause}
                AND (SELECT count(*) FROM herald_collectors)<? ON CONFLICT DO NOTHING`)
                .bind(id,body.name,await hashToken(token),revision,time,time,session.key,time,time,COLLECTOR_LIMIT).run();
            check(result.meta.changes===1,409);
            credentialOnce={id,credential:token};
        } else {
            object(body,"action","id","revision");
            check(["disable","enable","rotate","revoke"].includes(body.action) && valid(body.id) && valid(body.revision));
            const rev=random(), rotate=body.action==="rotate";
            const token=rotate ? "hc1."+body.id+"."+random() : null;
            const status=body.action==="revoke" ? "revoked" : body.action==="disable" ? "disabled" :
                body.action==="enable" ? "active" : null;
            const change=rotate ? "credential_hash=?" : status==="revoked" ? "status='revoked',credential_hash=NULL" : "status=?";
            const args=rotate ? [await hashToken(token)] : status==="revoked" ? [] : [status];
            const result=await db.prepare(`UPDATE herald_collectors SET ${change},revision=?,changed=?
                WHERE id=? AND revision=? AND status<>'revoked' AND ${sessionClause}`)
                .bind(...args,rev,time,body.id,body.revision,session.key,time,time).run();
            check(result.meta.changes===1,409);
            if (rotate) credentialOnce={id:body.id,credential:token};
        }
    }
    const {results}=await db.prepare("SELECT id,name,status,revision,created,changed,last_success,last_collected FROM herald_collectors ORDER BY name COLLATE NOCASE").all();
    const latest=await db.prepare(`SELECT h.capture_id,h.collected,h.received,h.member_count,h.online_count,h.version,c.id,c.name,c.status,c.revision,h.credential_revision
        FROM herald_captures h JOIN herald_collectors c ON c.id=h.collector_id ORDER BY h.collected DESC LIMIT 1`).first();
    const view=latest ? {capture_id:latest.capture_id,collector_id:latest.id,collector_name:latest.name,collected:latest.collected,
        received:latest.received,count:latest.member_count,online_count:latest.online_count,eligible:latest.status==="active" &&
            latest.revision===latest.credential_revision && latest.version===version(env) && fresh(latest.collected,time)} : null;
    return Response.json({collectors:results.map(safeCollector),latest:view,
        ingestion_enabled:ingress(env),read_enabled:readEnabled(env),scheduler_enabled:syncEnabled(env),
        ...(credentialOnce ? {created_credential:credentialOnce} : {})});
}

async function latestEligible(db,release,time) {
    // No fallback to a superseded observation if the newest credential is revoked.
    return db.prepare(`SELECT h.* FROM herald_captures h JOIN herald_collectors c ON c.id=h.collector_id
        WHERE h.collected=(SELECT max(collected) FROM herald_captures)
          AND h.roster IS NOT NULL AND h.version=? AND h.collected BETWEEN ? AND ?
          AND c.status='active' AND c.revision=h.credential_revision`)
        .bind(release,(time-86400)*1000,(time+300)*1000).first();
}

export function dueSlot(time) {
    const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",
        month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"}).formatToParts(new Date(time*1000)).map(p=>[p.type,p.value]));
    const day=parts.year+"-"+parts.month+"-"+parts.day;
    const hour=Number(parts.hour);
    if (hour>=22) return day+"T22:00";
    if (hour>=10) return day+"T10:00";
    return new Date(Date.parse(day+"T00:00:00Z")-86400000).toISOString().slice(0,10)+"T22:00";
}
export async function latest(request,env,time=now()) {
    serviceAllowed(request,"GET");
    check(readEnabled(env),403);
    const secret=env.HERALD_READ_SECRET;
    check(secretValid(secret) && secret!==env.HERALD_SECRET && secret!==env.IDENTITY_HMAC_SECRET && secret!==env.OWNER_TEST_SECRET,503);
    await limit(env.DB,request,"herald-read",60,12,time);
    await expiredLimits(env.DB,time).run();
    const supplied=/^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization")||"");
    check(supplied && crypto.subtle.timingSafeEqual(utf8.encode(secret),utf8.encode(supplied[1])),401);
    const row=await latestEligible(env.DB,version(env),time);
    check(row,404);
    return Response.json({guild:"NewConstance",capture_id:row.capture_id,collected_at:row.collected_at,
        member_count:row.member_count,online_count:row.online_count,members:JSON.parse(row.roster),slot:dueSlot(time)});
}
export async function schedulerAuth(request,env,time) {
    const secret=env.HERALD_SECRET;
    check(secretValid(secret) && secret!==env.IDENTITY_HMAC_SECRET && secret!==env.HERALD_READ_SECRET && secret!==env.OWNER_TEST_SECRET,503);
    const stamp=request.headers.get("X-Herald-Time"),nonce=request.headers.get("X-Herald-Nonce"),signature=request.headers.get("X-Herald-Signature");
    check(/^\d{10}$/.test(stamp) && Math.abs(time-Number(stamp))<=300 &&
        /^[a-f0-9]{32}$/.test(nonce) && /^[a-f0-9]{64}$/.test(signature),401);
    const bytes=await boundedBody(request,1024);
    const hex=s=>Uint8Array.from(s.match(/../g),pair=>parseInt(pair,16));
    const key=await crypto.subtle.importKey("raw",hex(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
    const prefix=utf8.encode(["v1","POST",syncPath,stamp,nonce,""].join("\n"));
    const signed=new Uint8Array(prefix.length+bytes.length);
    signed.set(prefix); signed.set(bytes,prefix.length);
    check(await crypto.subtle.verify("HMAC",key,hex(signature),signed) && Math.abs(now()-Number(stamp))<=300,401);
    const [,used]=await env.DB.batch([
        env.DB.prepare("DELETE FROM herald_nonce WHERE expires<?").bind(time),
        env.DB.prepare("INSERT OR IGNORE INTO herald_nonce VALUES(?,?)").bind(nonce,Number(stamp)+300)
    ]);
    check(used.meta.changes===1,409);
    return decode(bytes);
}

// This function is also used by the local-only scenario adapter with synthetic
// slot labels. The actual HTTP route validates the server's currently due slot.
export async function processStaged(env,captureId,slot,time=now(),manual=null) {
    check(syncEnabled(env),403);
    const db=env.DB;
    const state=await db.prepare("SELECT * FROM herald WHERE id=1").first();
    check(state.enabled,403);
    if (manual) {
        check(manual.revision===state.revision && !state.quarantine,409);
        const latest=await latestEligible(db,version(env),time);
        check(latest,409);
        captureId=latest.capture_id;
        // A disjoint receipt namespace shares capture uniqueness, not scheduled times.
        slot="manual:"+captureId;
    }
    const previous=await db.prepare("SELECT capture_id,decision FROM herald_slots WHERE slot=?").bind(slot).first();
    if (previous) {
        check(previous.capture_id===captureId,409);
        return Response.json({status:"already_processed",decision:previous.decision});
    }
    const row=await latestEligible(db,version(env),time);
    check(row && row.capture_id===captureId && row.collected>(state.seen??-1),409);
    const names=new Set(JSON.parse(row.roster).map(m=>m.username.toLowerCase()));
    const baseline=JSON.parse(state.roster);
    const anomaly=baseline.length && baseline.filter(n=>!names.has(n)).length*10>=baseline.length;
    const decision=anomaly ? "quarantined" : "accepted";
    // Recheck the latest snapshot, freshness, collector revision and accepted
    // state in the same statement that reserves the slot. Trigger performs
    // reconciliation; any failure rolls back the reservation and all changes.
    const result=await db.prepare(`INSERT INTO herald_slots(slot,capture_id,processed,decision)
        SELECT ?,h.capture_id,?,? FROM herald_captures h
        JOIN herald_collectors c ON c.id=h.collector_id JOIN herald s ON s.id=1
        WHERE h.capture_id=? AND h.roster IS NOT NULL AND h.version=?
          AND h.collected=(SELECT max(collected) FROM herald_captures)
          AND h.collected BETWEEN ? AND ? AND h.collected>coalesce(s.seen,-1)
          AND c.status='active' AND c.revision=h.credential_revision
          AND s.enabled=1 AND s.revision=?
          AND (? IS NULL OR EXISTS(SELECT 1 FROM sessions WHERE digest=? AND idle>? AND expires>?))
        ON CONFLICT DO NOTHING`)
        .bind(slot,time,decision,captureId,version(env),(time-86400)*1000,(time+300)*1000,state.revision,manual?.key??null,manual?.key??null,time,time).run();
    if (result.meta.changes!==1) {
        const existing=await db.prepare("SELECT capture_id,decision FROM herald_slots WHERE slot=?").bind(slot).first();
        if (existing?.capture_id===captureId) return Response.json({status:"already_processed",decision:existing.decision});
        check(false,409);
    }
    return Response.json({status:decision});
}
export async function synchronize(request,env,time=now()) {
    serviceAllowed(request,"POST");
    check(syncEnabled(env),403);
    await limit(env.DB,request,"herald-sync",60,12,time);
    await expiredLimits(env.DB,time).run();
    const body=await schedulerAuth(request,env,time);
    object(body,"slot","capture_id");
    check(typeof body.capture_id==="string" && uuid.test(body.capture_id) && body.slot===dueSlot(time),409);
    check(dueSlot(now())===body.slot,409);
    return processStaged(env,body.capture_id,body.slot,time);
}
