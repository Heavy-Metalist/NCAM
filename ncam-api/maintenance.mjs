import {check,exact} from "./security.mjs";

export const statusPath="/api/maintenance";
export const controlPath="/api/admin/maintenance";

export async function state(env){
    const row=await env.DB.prepare("SELECT * FROM maintenance_status").first();
    check(row && env.NCAM_RECOVERY_LOCK===undefined &&
        /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.release),503);
    return row;
}

export async function status(env,session,body){
    if(body){
        check(session.owner,403);
        exact(body,"action","revision");
        const {action,revision}=body;
        check(["schedule","cancel"].includes(action)&&Number.isSafeInteger(revision));
        const schedule=action==="schedule";
        const result=await env.DB.prepare(`UPDATE maintenance SET phase=?,
            deadline=CASE WHEN ?=1 THEN unixepoch()+300 ELSE NULL END,revision=revision+1
            WHERE singleton=1 AND job='' AND revision=? AND release=?
            AND EXISTS(SELECT 1 FROM maintenance_status WHERE phase=?)
            AND (?=0 OR EXISTS(SELECT 1 FROM owner_access WHERE version=release))
            AND EXISTS(SELECT 1 FROM sessions WHERE digest=? AND idle>unixepoch() AND expires>unixepoch())`)
            .bind(schedule?"scheduled":"normal",Number(schedule),revision,env.NCAM_VERSION.id,
                schedule?"normal":"scheduled",Number(env.NCAM_ACCESS_MODE==="owner_only"),session.key).run();
        check(result.meta.changes===1,409);
    }
    const s=await state(env);
    const phase=s.release!==env.NCAM_VERSION.id && ["normal","scheduled"].includes(s.phase)?"failed":s.phase;
    return Response.json({phase,clock:s.clock,deadline:s.deadline,
        ...(session.owner?{revision:s.revision,managed:!!s.job}:{})});
}

// Every D1 mutation from an admitted request shares a transaction with a
// fresh version/epoch/deadline check. Keep existing batches intact (including
// SQL changes() dependencies), and leave pure reads and native bindings alone.
export async function writable(env){
    const db=env.DB;
    const s=await state(env);
    check(["normal","scheduled"].includes(s.phase)&&s.release===env.NCAM_VERSION?.id,503);
    const native=new WeakMap();
    async function batch(statements){
        const ticket=env.NCAM_ACCESS_MODE==="owner_only"
            ? db.prepare("INSERT INTO maintenance_ticket(release,epoch) VALUES((SELECT version FROM owner_access WHERE version=?),?)")
                .bind(s.release,s.epoch)
            : db.prepare("INSERT INTO maintenance_ticket(release,epoch) VALUES(?,?)").bind(s.release,s.epoch);
        const [, ...results]=await db.batch([ticket,...statements.map(stmt=>native.get(stmt))]);
        return results;
    }
    function wrap(stmt,read){
        const run=async()=>(await batch([api]))[0];
        const api={
            bind:(...values)=>wrap(stmt.bind(...values),read),
            run,all:read?()=>stmt.all():run,
            first:read?()=>stmt.first():async()=>(await run()).results[0]??null
        };
        native.set(api,stmt);
        return api;
    }
    return {...env,DB:{batch,prepare:sql=>wrap(db.prepare(sql),/^\s*SELECT\b/i.test(sql))}};
}
