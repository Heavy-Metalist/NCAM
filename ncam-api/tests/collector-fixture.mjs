// Synthetic fixtures only. Independent digest implementation using Node crypto.
import {createHash,createHmac,randomUUID,randomBytes} from "node:crypto";
import {origin,now} from "../security.mjs";
import {collectorPath,syncPath} from "../collectors.mjs";
export const fixtureVersion="1.2.0";
export function captureFixture(names,ms=Date.now(),id=randomUUID()) {
    const members=names.map((username,i)=>({username,rank:i===0?"Guildmaster":i===1?"Steward":"Guildsmen",online:i===0}));
    const stamp=new Date(ms).toISOString();
    const result={guild:"NewConstance",collected_at:stamp,member_count:members.length,tooltip_count:members.length,
        online_count:members.length ? 1 : 0,members,collector_verification:{
            schema_version:2,collector_version:fixtureVersion,status:"verified",capture_id:id,
            command:"g info",server:"play.settlers-mc.org",capture_started_at:new Date(ms-2).toISOString(),
            capture_completed_at:stamp,capture_elapsed_ms:2,server_member_count:members.length,
            server_online_count:members.length?1:0,parsed_member_count:members.length,parsed_tooltip_count:members.length,
            parsed_online_count:members.length?1:0,roster_sha256:""
        }};
    return redigest(result);
}
export function redigest(body) {
    const lines=["ncam-herald-collector-v2",body.guild,body.collector_verification.capture_id,body.collected_at,body.member_count,body.online_count];
    for (const m of body.members) lines.push(m.username,m.rank,m.online?"1":"0");
    body.collector_verification.roster_sha256=createHash("sha256").update(lines.join("\n")+"\n").digest("hex");
    return body;
}
export function collectorRequest(token,body) {
    return new Request(origin+collectorPath,{method:"POST",headers:{Authorization:"Bearer "+token,
        "Content-Type":"application/json"},body:typeof body==="string"?body:JSON.stringify(body)});
}
export function signedSlot(secret,body,stamp=now(),nonce=randomBytes(16).toString("hex")) {
    const payload=JSON.stringify(body);
    const signature=createHmac("sha256",Buffer.from(secret,"hex"))
        .update(["v1","POST",syncPath,stamp,nonce,payload].join("\n")).digest("hex");
    return new Request(origin+syncPath,{method:"POST",body:payload,headers:{"Content-Type":"application/json",
        "X-Herald-Time":String(stamp),"X-Herald-Nonce":nonce,"X-Herald-Signature":signature}});
}
