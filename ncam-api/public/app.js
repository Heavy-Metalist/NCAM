import {acronym,workspace,routes,memberCards} from "/workspace.js";
const $ = selector => document.querySelector(selector);
const notice = $('[role="status"]');
let csrf;
let page = 1;

async function request(path, body) {
    const headers = {"Content-Type":"application/json","X-NCAM-Request":"1"};
    if (csrf) headers["X-NCAM-CSRF"] = csrf;
    const response = await fetch(path, {
        method:body ? "POST" : "GET", headers, mode:"same-origin", redirect:"error",
        cache:"no-store", body:body ? JSON.stringify(body) : undefined
    });
    if (path === "/api/session")
        $("#owner-testing").hidden = response.headers.get("X-NCAM-Access-Mode") !== "owner_only";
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
            if (code === 401) return location.replace("/");
            notice.textContent = ({
                409:"Registration unavailable or record changed. Refresh and try again.",
                429:"Too many requests. Try again in a minute.",
                403:"Access denied. Refresh your session."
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
            if (confirm(action + " " + user.username + "?")) await update(action.toLowerCase());
        });
        control.className = action;
        actions.append(control);
    }
    card.append(actions);
    return card;
}

async function directory(modules) {
    clearTimeout(timer);
    const id = ++sequence;
    const search = $("#search").value.trim();
    const users = $("#users");
    users.inert = true;
    $("#prev").disabled = $("#next").disabled = true;
    $("#page").textContent = "Loading…";
    if (/[^a-zA-Z0-9_]/.test(search)) {
        users.replaceChildren();
        $("#page").textContent = "Use letters, numbers or underscores.";
        return;
    }
    let data;
    try {
        data = await request("/api/admin/users",{page:String(page),search,status:filter});
    } catch (error) {
        if (sequence !== id) return;
        users.replaceChildren();
        $("#page").textContent = "Directory unavailable. Retry with a filter.";
        throw error;
    }
    if (sequence !== id) return;
    if (!data.users.length && page > 1) {
        page = Math.max(1,Math.ceil(data.matched/20));
        return directory(modules);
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

$("#login").onclick = run(async () => {
    if (!$("#gate").hidden) {
        const input = $("#test-secret");
        const attempt = request("/auth/owner/gate",{secret:input.value});
        input.value = "";
        try { await attempt; }
        catch { notice.textContent = "Sign-in unavailable. Please try again later."; return; }
    }
    const url = new URL((await request("/auth/discord/start", {})).authorize);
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
    const failed = location.hash === "#signin-failed";
    if (failed) history.replaceState(null,"","/");
    notice.textContent = failed ? "Discord sign-in failed. Please try again." : "";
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
        $("#gate").hidden = $("#owner-testing").hidden || code !== 401;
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
    const update=action=>run(async()=>{
        if (loading) return;
        loading=true;
        panel.inert=true;
        try {
            current=await request("/api/admin/herald",action ? {action,revision:current.revision} : undefined);
            const s=current;
            output.replaceChildren();
            line("Synchronization",s.enabled ? "Enabled" : "Disabled");
            line("Last signed attempt",date(s.attempt*1000));
            line("Last success",date(s.success*1000));
            const age=Math.floor((Date.now()-s.collected)/60000);
            line("Collection",s.collected ? date(s.collected)+" · "+Math.max(0,age)+" min ago" : "No baseline");
            line("Accepted members",s.count);
            line("Pending assignments",s.pending);
            line("Validation failures",s.failures+(s.failure ? " · "+s.failure : ""));
            line("Quarantine",s.review ? date(s.review.time)+" · "+s.review.count+" members" : "None");
            if (s.review) line(s.review.fresh ? "Missing from candidate" : "Expired · reject only",s.review.missing.join(", "));
            line("Recent automatic removals",s.removals.length ? s.removals.map(r=>
                r.username+" · "+r.property_name+" · "+date(r.occurred*1000)).join("\n") : "None");
            toggle.disabled=false;
            toggle.textContent=s.enabled ? "Disable synchronization" : "Enable synchronization";
            approve.hidden=reject.hidden=!s.review || !s.enabled;
            approve.disabled=!s.review?.fresh;
        } catch (error) {
            output.textContent="Status unavailable or changed. Refresh before deciding.";
            toggle.disabled=approve.hidden=reject.hidden=true;
            throw error;
        } finally {
            loading=false;
            panel.inert=false;
        }
    });
    panel.ontoggle=()=>{ if (panel.open) update()(); };
    $("#sync-refresh").onclick=update();
    toggle.onclick=()=>update(current.enabled ? "disable" : "enable")();
    approve.onclick=()=>{
        if (confirm("Accept this roster? A second confirmed absence can remove an assignment."))
            update("approve")();
    };
    reject.onclick=update("reject");
}
