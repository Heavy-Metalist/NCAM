// Offline historical receiver fixture; never imported by the Worker.
import {boundedBody, check, digest, expiredLimits, exact, limit, now} from "../security.mjs";
import {validResident} from "../public/plots/land.js";

export const servicePath="/api/herald/roster";
const encoder=new TextEncoder();
const read=db=>db.prepare("SELECT * FROM herald WHERE id=1").first();
const fresh=(ms,time)=>Number.isSafeInteger(ms) && ms>=(time-86400)*1000 && ms<=(time+300)*1000;

async function authenticate(request,env) {
    const secret=env.HERALD_SECRET;
    check(typeof secret==="string" && /^[a-f0-9]{64}$/.test(secret)
        && secret!==env.IDENTITY_HMAC_SECRET && !/^(..)(?:\1)+$/.test(secret),503);
    const stamp=request.headers.get("X-Herald-Time");
    const nonce=request.headers.get("X-Herald-Nonce");
    const signature=request.headers.get("X-Herald-Signature");
    check(/^\d{10}$/.test(stamp) && Math.abs(now()-Number(stamp))<=300 &&
        /^[a-f0-9]{32}$/.test(nonce) && /^[a-f0-9]{64}$/.test(signature),401);
    const bytes=await boundedBody(request,65536);
    const hex=s=>Uint8Array.from(s.match(/../g),pair=>parseInt(pair,16));
    const key=await crypto.subtle.importKey("raw",hex(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
    const prefix=encoder.encode(["v1","POST",servicePath,stamp,nonce,""].join("\n"));
    const signed=new Uint8Array(prefix.length+bytes.length);
    signed.set(prefix);
    signed.set(bytes,prefix.length);
    check(await crypto.subtle.verify("HMAC",key,hex(signature),signed) &&
        Math.abs(now()-Number(stamp))<=300,401);
    const db=env.DB;
    const [,used]=await db.batch([
        db.prepare("DELETE FROM herald_nonce WHERE expires<?").bind(now()),
        db.prepare("INSERT OR IGNORE INTO herald_nonce VALUES(?,?)").bind(nonce,Number(stamp)+300)
    ]);
    check(used.meta.changes>0,409);
    return bytes;
}

function parse(bytes,time) {
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    const body=JSON.parse(text);
    exact(body,"guild","collected_at","member_count","members","complete");
    // Compact JSON also rejects duplicate keys without accepting extra metadata.
    check(JSON.stringify(body)===text && body.guild==="NewConstance" && body.complete===true);
    check(fresh(body.collected_at,time) && Array.isArray(body.members) &&
        body.members.length>0 && body.members.length===body.member_count && body.members.every(validResident));
    const names=body.members.map(name=>name.toLowerCase()).sort();
    check(new Set(names).size===names.length);
    return {ms:body.collected_at,names};
}

function missing(previous,names) {
    const current=new Set(names);
    return previous.filter(name=>!current.has(name));
}

async function failure(db,reason,status) {
    await db.prepare("UPDATE herald SET failures=failures+1,failure=? WHERE id=1").bind(reason).run();
    check(false,status);
}

export async function receive(request,env) {
    check(request.method==="POST",405);
    check(!request.headers.has("Cookie") && !request.headers.has("Origin"),403);
    const db=env.DB;
    await limit(db,request,"herald",60,12,now());
    await expiredLimits(db,now()).run();
    const bytes=await authenticate(request,env);
    const time=now();
    const state=await db.prepare("UPDATE herald SET attempt=? WHERE id=1 RETURNING *").bind(time).first();
    check(state.enabled,403);
    let parsed;
    try { parsed=parse(bytes,time); }
    catch { return failure(db,"Invalid, incomplete or stale collection",400); }
    const {ms,names}=parsed;
    const roster=JSON.stringify(names);
    const hash=await digest(roster);
    if (ms===state.seen) {
        if (hash!==state.fingerprint) return failure(db,"Conflicting collection",409);
        return Response.json({status:state.decision});
    }
    if (ms<state.seen) return failure(db,"Out-of-order collection",409);
    const baseline=JSON.parse(state.roster);
    const anomaly=baseline.length && missing(baseline,names).length*10>=baseline.length;
    const decision=anomaly ? "quarantined" : "accepted";
    const update=anomaly ? "quarantine=?" : "quarantine=NULL,roster=?,collected=?,success=?";
    const args=anomaly ? [roster] : [roster,ms,time];
    const result=await db.prepare(`UPDATE herald SET seen=?,fingerprint=?,decision=?,revision=revision+1,
        ${update} WHERE id=1 AND enabled=1 AND revision=?`)
        .bind(ms,hash,decision,...args,state.revision).run();
    check(result.meta.changes>0,409);
    return Response.json({status:decision});
}

export async function dashboard(db,session,body) {
    check(session.owner,403);
    if (body) {
        exact(body,"action","revision");
        const {action,revision}=body;
        check(["enable","disable","approve","reject"].includes(action) && Number.isSafeInteger(revision));
        const time=now();
        const review=action==="approve" || action==="reject";
        const approve=action==="approve";
        const change=review ? (approve
            ? "roster=quarantine,collected=seen,success=?,quarantine=NULL,decision='accepted'"
            : "quarantine=NULL,decision='rejected'") : "enabled=?";
        const args=review ? (approve ? [time] : []) : [Number(action==="enable")];
        const clause=review ? " AND enabled=1 AND quarantine IS NOT NULL" : "";
        if (approve) check(fresh((await read(db)).seen,time),409);
        const result=await db.prepare(`UPDATE herald SET revision=revision+1,${change}
            WHERE id=1 AND revision=?${clause} AND EXISTS
            (SELECT 1 FROM sessions WHERE digest=? AND idle>? AND expires>?)`)
            .bind(...args,revision,session.key,time,time).run();
        check(result.meta.changes>0,409);
    }
    const s=await read(db);
    const names=JSON.parse(s.roster);
    const candidate=JSON.parse(s.quarantine);
    const {results}=await db.prepare(`SELECT username,property_name,occurred FROM ncpa_history
        WHERE source='herald' ORDER BY sequence DESC LIMIT 8`).all();
    const pending=await db.prepare("SELECT count(*) AS n FROM herald_pending").first();
    return Response.json({enabled:!!s.enabled,revision:s.revision,attempt:s.attempt,success:s.success,
        collected:s.collected,count:names.length,pending:pending.n,failures:s.failures,failure:s.failure,
        removals:results,review:candidate ? {time:s.seen,count:candidate.length,
            missing:missing(names,candidate),fresh:fresh(s.seen,now())} : null});
}
