import {toast,decide,watchWorkspace,monitorMaintenance,acronym,workspace,routes,memberCards} from "/workspace.js";
const $ = selector => document.querySelector(selector);
const notice = $('[role="status"]');
let csrf;
let page = 1;
let accessMode = "closed";

async function request(path, body, background=false) {
    const headers = {"Content-Type":"application/json","X-NCAM-Request":"1"};
    if (background) headers["X-NCAM-Background"]="1";
    if (csrf) headers["X-NCAM-CSRF"] = csrf;
    const response = await fetch(path, {
        ...(path==="/auth/discord/start" ? {referrerPolicy:"same-origin",referrer:location.origin+"/"} : {}),
        method:body ? "POST" : "GET", headers, mode:"same-origin", redirect:"error",
        cache:"no-store", body:body ? JSON.stringify(body) : undefined
    });
    if (path === "/api/session") {
        accessMode = response.headers.get("X-NCAM-Access-Mode");
        const label = $("#owner-testing");
        label.hidden = !["owner_only","private"].includes(accessMode);
        label.textContent = accessMode === "private" ? "Private access · Owner only."
            : "Restricted testing · Only the owner can sign in.";
    }
    if (!response.ok && path==="/auth/discord/start") {
        const code=response.headers.get("X-NCAM-Start");
        const known=["marker","site","mode","destination","referrer","origin","missing-origin","opaque-origin",
            "access","method","limit","unavailable","payload","rejected"];
        throw {start:known.includes(code)?code:"http-"+response.status};
    }
    if (!response.ok) throw response.status;
    return response.json();
}

function run(task) {
    return async event => {
        event?.preventDefault();
        notice.textContent = "";
        try {
            await task();
        } catch (code) {
            if (code?.start) {
                notice.textContent=(code.start==="limit" ? "Too many requests. Try again in a minute." :
                    "Could not start Discord sign-in. Reopen NCAM in your browser and retry.")+" (start/"+code.start+")";
                return;
            }
            if (code === 401) { history.replaceState(null,"","/#signin-expired"); location.reload(); return; }
            notice.textContent = ({
                409:"Registration unavailable or record changed. Refresh and try again.",
                429:"Too many requests. Try again in a minute.",
                403:"Request blocked. Reopen NCAM in the same browser and sign in again. Allow first-party cookies."
            })[code] || "Service unavailable. Please try again later.";
        }
    };
}

function button(label, task) {
    const control = document.createElement("button");
    control.textContent = label;
    control.onclick = run(task);
    return control;
}

let filter = "";
let sequence = 0;
let timer;

function memberCard(user,modules) {
    const card = document.createElement("article");
    const name = document.createElement("strong");
    name.textContent = user.username;
    const badge = document.createElement("span");
    badge.className = user.status;
    badge.textContent = user.status;
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.setAttribute("aria-hidden","true");
    avatar.textContent = user.username.slice(0,2).toUpperCase();
    const identity = document.createElement("div");
    identity.className = "member";
    identity.append(avatar,name,badge);
    card.append(identity);
    const actions = document.createElement("div");
    actions.className = "actions";
    const update = async (action, changes = {}) => {
        $("#admin").inert = true;
        try {
            await request("/api/admin/" + action, {id:user.id, revision:user.revision, ...changes});
            toast("Member updated · "+user.username);
            await directory(modules);
        } finally {
            $("#admin").inert = false;
        }
    };
    if (user.status === "Approved") {
        const permissions = document.createElement("div");
        permissions.className = "permissions";
        for (const module of modules) {
            const label = document.createElement("label");
            label.textContent = acronym(module.id);
            label.title = module.name;
            const select = document.createElement("select");
            select.setAttribute("aria-label",user.username + " · " + module.name);
            select.add(new Option("No Access","No access"));
            for (const level of module.capabilities) select.add(new Option(level,level));
            const current = user.grants[module.id] || "No access";
            select.value = current;
            select.className = current === "No access" ? "" : current;
            select.onchange = run(async () => {
                const level = select.value;
                select.value = current;
                await update("permission", {module:module.id,level});
            });
            label.append(select);
            permissions.append(label);
        }
        card.append(permissions);
    }
    const options = user.status === "Pending" ? ["Approve","Reject"] : ["Revoke","Delete"];
    for (const action of options) {
        const control = button(action,async () => {
            if (action==="Approve" || await decide(action + " " + user.username + "?",action)) await update(action.toLowerCase());
        });
        control.className = action;
        actions.append(control);
    }
    card.append(actions);
    return card;
}

async function directory(modules,background=false) {
    clearTimeout(timer);
    const id = ++sequence;
    const search = $("#search").value.trim();
    const users = $("#users");
    if (!background) users.inert = true;
    if (!background) $("#prev").disabled = $("#next").disabled = true;
    if (!background) $("#page").textContent = "Loading…";
    if (/[^a-zA-Z0-9_]/.test(search)) {
        users.replaceChildren();
        $("#page").textContent = "Use letters, numbers or underscores.";
        return;
    }
    let data;
    try {
        data = await request("/api/admin/users",{page:String(page),search,status:filter},background);
    } catch (error) {
        if (sequence !== id || background) return;
        users.replaceChildren();
        $("#page").textContent = "Directory unavailable. Retry with a filter.";
        throw error;
    }
    if (sequence !== id || (background && users.contains(document.activeElement))) return;
    if (!data.users.length && page > 1) {
        page = Math.max(1,Math.ceil(data.matched/20));
        return directory(modules,background);
    }
    for (const key of ["registered","approved","pending"]) $("#"+key).textContent = data[key];
    $("#page").textContent = data.matched
        ? "Page " + page + " of " + Math.ceil(data.matched/20) + " · " + data.matched + " results"
        : "No matching members";
    $("#prev").disabled = page === 1;
    $("#next").disabled = !data.more;
    users.replaceChildren(...data.users.map(user => memberCard(user,modules)));
    users.inert = false;
}

let interactive=false;
$("#login").onclick = run(async () => {
    if (!$("#gate").hidden) {
        const input = $("#test-secret");
        const attempt = request("/auth/owner/gate",{secret:input.value});
        input.value = "";
        try { await attempt; }
        catch (code) {
            notice.textContent = code === 403 ? "Sign-in unavailable: testing secret rejected. Use the current window's secret."
                : code === 429 ? "Too many attempts. Try again in a minute."
                : "Sign-in unavailable. Please try again later.";
            return;
        }
    }
    const url = new URL((await request("/auth/discord/start", interactive?{interactive:true}:{})).authorize);
    if (url.origin !== "https://discord.com" || url.pathname !== "/oauth2/authorize") throw 400;
    location.assign(url.href);
});
$("form").onsubmit = run(async () => {
    await request("/api/register", {username:$("#username").value});
    location.replace("/");
});
$("#logout").onclick = run(async () => {
    await request("/api/logout",{});
    location.replace("/");
});
async function load() {
    const feedback={
        "#signin-failed":"Discord sign-in failed. The link may have expired. Start again in the same browser.",
        "#signin-expired":"Session expired or revoked. Sign in again.",
        "#signin-browser":"Sign-in cookie missing. Allow first-party cookies and open NCAM and Discord in the same browser.",
        "#signin-interaction":"Discord needs your attention or sign-in was cancelled. Select Connect again to continue with Discord."
    }[location.hash];
    if (typeof feedback==="string") {
        interactive=location.hash==="#signin-interaction";
        history.replaceState(null,"","/");
        notice.textContent=feedback;
    }
    const user = await request("/api/session");
    csrf = user.csrf;
    $("#account").hidden = false;
    const registered = user.owner || user.status !== "Unregistered";
    $("#account h1").textContent = user.owner ? "Member administration"
        : registered ? "Welcome, " + user.username + "." : "Registration";
    $("form").hidden = !$("#owner-testing").hidden || registered;
    if (registered) {
        $("header").hidden = true;
        $("#logout").hidden = true;
        workspace(user);
    }
    if(!registered)monitorMaintenance(user);
    if (registered && !user.owner) {
        document.body.classList.add("member-home");
        $("#greeting").hidden = false;
        if (user.status === "Pending") notice.textContent = "Awaiting confirmation by the admin.";
        memberCards(user,$("#modules"),module => run(async () => {
            await request("/api/modules/" + module.id);
            location.assign(routes.get(module.id));
        }));
    }
    if (user.owner) {
        document.body.classList.add("console");
        $("#admin").hidden = false;
        setupHerald();
        watchWorkspace(()=>{
            if (!$("#admin").inert && !$("#users").inert && !$("#users").contains(document.activeElement))
                return directory(user.modules,true);
        });
        $("#search").oninput = () => {
            clearTimeout(timer);
            sequence++;
            page = 1;
            $("#users").inert = true;
            $("#prev").disabled = $("#next").disabled = true;
            timer = setTimeout(run(() => directory(user.modules)),300);
        };
        for (const control of document.querySelectorAll("#filters button")) {
            control.onclick = run(() => {
                filter = control.dataset.status;
                page = 1;
                for (const item of control.parentElement.children)
                    item.setAttribute("aria-pressed",String(item === control));
                return directory(user.modules);
            });
        }
        $("#prev").onclick = run(() => { page--; return directory(user.modules); });
        $("#next").onclick = run(() => { page++; return directory(user.modules); });
        await directory(user.modules);
    }
}

window.onpageshow = event => { if (event.persisted) location.reload(); };
load().catch(code => {
    if (!csrf) {
        $("#welcome").hidden = false;
        $("#identity-note").hidden = false;
        $("#gate").hidden = accessMode !== "owner_only" || code !== 401;
        $("#login").disabled = code !== 401;
        if (code === 401) return;
    }
    notice.textContent = "Access is temporarily unavailable.";
});

function setupHerald() {
    const panel=$("#herald"), output=$("#sync-state");
    const toggle=$("#sync-toggle"), approve=$("#sync-approve"), reject=$("#sync-reject");
    const date=ms=>ms ? new Date(ms).toISOString().replace("T"," ").slice(0,19)+" UTC" : "None";
    const line=(title,value)=>{
        const row=document.createElement("div");
        const label=document.createElement("strong");
        label.textContent=title;
        row.append(label,document.createTextNode(String(value)));
        output.append(row);
    };
    let current,loading=false;
    const update=(action,background=false)=>run(async()=>{
        if (loading) return;
        loading=true;
        if (!background) panel.inert=true;
        try {
            current=await request("/api/admin/herald",action ? {action,revision:current.revision} : undefined,background);
            const s=current;
            $("#sync-now").disabled=!s.enabled || !s.scheduler_enabled || !!s.review || accessMode!=="public";
            if (action) toast(s.outcome ? "Herald · "+s.outcome : "Herald updated",s.outcome==="quarantined"?"warning":"success");
            output.replaceChildren();
            line("Synchronization",s.enabled ? "Enabled" : "Disabled");
            line("Last processing",date(s.attempt*1000));
            line("Last success",date(s.success*1000));
            const age=Math.floor((Date.now()-s.collected)/60000);
            line("Collection",s.collected ? date(s.collected)+" · "+Math.max(0,age)+" min ago" : "No baseline");
            line("Accepted members",s.count);
            line("Pending assignments",s.pending);
            line("Ownership reviews",s.reviews);
            line("Validation failures",s.failures+(s.failure ? " · "+s.failure : ""));
            line("Quarantine",s.review ? date(s.review.time)+" · "+s.review.count+" members" : "None");
            if (s.review) line(s.review.approvable ? "Missing from candidate" : "Ineligible · reject only",s.review.missing.join(", "));
            line("Historical automatic removals",s.removals.length ? s.removals.map(r=>
                r.username+" · "+r.property_name+" · "+date(r.occurred*1000)).join("\n") : "None");
            toggle.disabled=!s.enabled && !s.scheduler_enabled;
            toggle.textContent=s.enabled ? "Disable synchronization"
                : s.scheduler_enabled ? "Enable synchronization" : "Synchronization unavailable until approved";
            approve.hidden=reject.hidden=!s.review || !s.enabled;
            approve.disabled=!s.review?.approvable;
        } catch (error) {
            if (background) return;
            if (action==="sync" && error===409) {
                toast("No new eligible capture or status changed. Refresh and check the latest collection.","warning");
                return;
            }
            $("#sync-now").disabled=true;
            output.textContent="Status unavailable or changed. Refresh before deciding.";
            toggle.disabled=approve.hidden=reject.hidden=true;
            throw error;
        } finally {
            loading=false;
            panel.inert=false;
        }
    });
    const collectors=setupCollectors();
    $("#sync-now").onclick=update("sync");
    watchWorkspace(async()=>{
        if (panel.open && !loading && !panel.querySelector("input:focus,select:focus,textarea:focus")) {
            await update(null,true)();
            await collectors(true);
        }
    });
    panel.ontoggle=()=>{ if (panel.open) { update()(); collectors(); } };
    $("#sync-refresh").onclick=update();
    toggle.onclick=()=>update(current.enabled ? "disable" : "enable")();
    approve.onclick=async()=>{
        if (await decide("Accept this roster? Confirmed absences will open ownership reviews.","Accept"))
            update("approve")();
    };
    reject.onclick=update("reject");
}

function setupCollectors() {
    const list=$("#collector-list"), state=$("#collector-state"), name=$("#collector-name");
    const dialog=$("#collector-credential"), secret=$("#collector-secret"), copyStatus=$("#collector-copy-status");
    const register=$("#collector-register"), refresh=$("#collector-refresh");
    let busy=false;
    const age=ms=>{
        if (!ms) return "Never";
        const mins=Math.max(0,Math.floor((Date.now()-ms)/60000));
        return new Date(ms).toISOString().slice(0,19).replace("T"," ")+" UTC · "+mins+" min ago";
    };
    const close=()=>{ secret.value=""; copyStatus.textContent=""; if (dialog.open) dialog.close(); };
    $("#collector-close").onclick=close;
    dialog.onclose=()=>{ secret.value=""; copyStatus.textContent=""; };
    dialog.oncancel=close;
    window.addEventListener("pagehide",close);
    $("#collector-copy").onclick=async()=>{
        try { await navigator.clipboard.writeText(secret.value); copyStatus.textContent="Copied. Keep it private."; }
        catch { secret.select(); copyStatus.textContent="Copy the selected credential manually."; }
    };
    const update=(body,background=false)=>run(async()=>{
        if (busy) return;
        busy=true;
        if (!background) close();
        if (!background) {
            register.disabled=refresh.disabled=true;
            list.inert=true;
        }
        try {
            const result=await request("/api/admin/herald/collectors",body,background);
            if (background && list.contains(document.activeElement)) return;
            state.textContent="Ingestion: "+(result.ingestion_enabled?"Enabled":"Disabled")+
                " · Scheduler read: "+(result.read_enabled?"Enabled":"Disabled")+
                " · Scheduled processing: "+(result.scheduler_enabled?"Enabled":"Disabled")+
                (result.latest ? " · Latest: "+result.latest.collector_name+" · "+age(result.latest.collected)+
                    " · "+result.latest.count+" members · "+result.latest.online_count+" online"+
                    (result.latest.eligible?" · Eligible":" · Ineligible")+
                    " · Capture ID: "+result.latest.capture_id : " · No staged capture");
            list.replaceChildren();
            if (!result.collectors.length) list.textContent="No collectors registered.";
            for (const c of result.collectors) {
                const card=document.createElement("article");
                card.className="collector-card";
                const info=document.createElement("div");
                const title=document.createElement("strong");
                title.textContent=c.name+" · "+c.status;
                const detail=document.createElement("p");
                detail.textContent="Last successful collection: "+age(c.last_collected);
                info.append(title,detail);
                card.append(info);
                const actions=document.createElement("div");
                actions.className="actions";
                if (c.status!=="revoked") for (const action of ["rotate",c.status==="active"?"disable":"enable","revoke"]) {
                    const control=document.createElement("button");
                    control.textContent=action[0].toUpperCase()+action.slice(1);
                    control.onclick=async()=>{
                        if (["rotate","revoke"].includes(action) &&
                            !await decide(action==="revoke"?"Permanently revoke this collector credential?":"Rotate this credential? The old credential stops working.")) return;
                        update({action,id:c.id,revision:c.revision})();
                    };
                    actions.append(control);
                }
                card.append(actions);
                list.append(card);
            }
            if (body?.action==="register") name.value="";
            if (result.created_credential) {
                secret.value=result.created_credential.credential;
                dialog.showModal();
                secret.select();
            }
        } catch (error) {
            if (background) return;
            state.textContent="Collector status unavailable. Refresh before deciding.";
            list.replaceChildren();
            throw error;
        } finally {
            busy=false;
            register.disabled=refresh.disabled=false;
            list.inert=false;
        }
    });
    register.onclick=()=>{
        if (!name.value.trim()) { name.focus(); return; }
        update({action:"register",name:name.value.trim()})();
    };
    refresh.onclick=update();
    return (background=false)=>update(undefined,background)();
}
