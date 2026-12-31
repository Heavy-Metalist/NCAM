import {check, exact, now} from "./security.mjs";
import {fresh,version,syncEnabled,processStaged} from "./collectors.mjs";
const read=db=>db.prepare("SELECT * FROM herald WHERE id=1").first();
function missing(previous,names) {
    const current=new Set(names);
    return previous.filter(name=>!current.has(name));
}

export async function dashboard(env,session,body) {
    const db=env.DB;
    check(session.owner,403);
    let outcome;
    if (body?.action==="sync") {
        exact(body,"action","revision");
        check(env.NCAM_ACCESS_MODE==="public" && Number.isSafeInteger(body.revision),403);
        const response=await processStaged(env,null,null,now(),{revision:body.revision,key:session.key});
        outcome=(await response.json()).status;
    } else if (body) {
        exact(body,"action","revision");
        const {action,revision}=body;
        check(["enable","disable","approve","reject"].includes(action) && Number.isSafeInteger(revision));
        // Private access is for genuine staging, not property reconciliation.
        if (env.NCAM_ACCESS_MODE==="private" && action==="enable") check(syncEnabled(env),409);
        const time=now();
        const review=action==="approve" || action==="reject";
        const approve=action==="approve";
        const change=review ? (approve
            ? "roster=quarantine,collected=seen,success=?,quarantine=NULL,decision='accepted'"
            : "quarantine=NULL,decision='rejected'") : "enabled=?";
        const args=review ? (approve ? [time] : []) : [Number(action==="enable")];
        const clause=review ? " AND enabled=1 AND quarantine IS NOT NULL" : "";
        // A staged candidate may only be approved while its source credential
        // is still active and unchanged. Migration clears legacy quarantine.
        const sourceClause=approve ? ` AND EXISTS(
            SELECT 1 FROM herald_slots l JOIN herald_captures h ON h.capture_id=l.capture_id
            JOIN herald_collectors c ON c.id=h.collector_id
            WHERE h.collected=herald.seen AND h.collected=(SELECT max(collected) FROM herald_captures)
            AND c.status='active' AND c.revision=h.credential_revision AND h.version=?)` : "";
        if (approve) {
            check(syncEnabled(env) && fresh((await read(db)).seen,time),409);
        }
        const result=await db.prepare(`UPDATE herald SET revision=revision+1,${change}
            WHERE id=1 AND revision=?${clause}${sourceClause} AND EXISTS
            (SELECT 1 FROM sessions WHERE digest=? AND idle>? AND expires>?)`)
            .bind(...args,revision,...(approve?[version(env)]:[]),session.key,time,time).run();
        check(result.meta.changes>0,409);
    }
    const s=await read(db);
    const names=JSON.parse(s.roster);
    const candidate=JSON.parse(s.quarantine);
    const {results}=await db.prepare(`SELECT username,property_name,occurred FROM ncpa_history
        WHERE source='herald' ORDER BY sequence DESC LIMIT 8`).all();
    const pending=await db.prepare("SELECT count(*) AS n FROM herald_pending").first();
    const eligible=candidate && syncEnabled(env) && fresh(s.seen,now()) &&
        await db.prepare(`SELECT 1 FROM herald_slots l JOIN herald_captures h ON h.capture_id=l.capture_id
            JOIN herald_collectors c ON c.id=h.collector_id WHERE h.collected=?
            AND h.collected=(SELECT max(collected) FROM herald_captures)
            AND h.version=? AND c.status='active' AND c.revision=h.credential_revision`)
            .bind(s.seen,version(env)).first();
    return Response.json({outcome,enabled:!!s.enabled,scheduler_enabled:syncEnabled(env),revision:s.revision,attempt:s.attempt,success:s.success,
        collected:s.collected,count:names.length,reviews:(await db.prepare("SELECT count(*) n FROM ncpa_review WHERE protected=0").first()).n,pending:pending.n,failures:s.failures,failure:s.failure,
        removals:results,review:candidate ? {time:s.seen,count:candidate.length,
            missing:missing(names,candidate),fresh:fresh(s.seen,now()),approvable:!!eligible} : null});
}
