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
        event.preventDefault();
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

async function directory(modules) {
    const data = await request("/api/admin/users?page=" + page);
    $("#page").textContent = "Page " + page;
    $("#prev").disabled = page === 1;
    $("#next").disabled = !data.more;
    $("#users").replaceChildren(...data.users.map(user => {
        const card = document.createElement("article");
        card.textContent = user.username + " · " + user.status;
        const actions = document.createElement("div");
        actions.className = "actions";
        const update = async (action, changes = {}) => {
            await request("/api/admin/" + action, {id:user.id, revision:user.revision, ...changes});
            await directory(modules);
        };
        if (user.status === "Approved") {
            for (const module of modules) {
                const label = document.createElement("label");
                label.textContent = module.id.toUpperCase();
                const select = document.createElement("select");
                for (const level of ["No access", ...module.capabilities]) select.add(new Option(level,level));
                const current = user.grants[module.id] || "No access";
                select.value = current;
                select.onchange = run(async () => {
                    const level = select.value;
                    select.value = current;
                    await update("permission", {module:module.id,level});
                });
                label.append(select);
                actions.append(label);
            }
        }
        const options = user.status === "Pending" ? ["Approve","Reject"] : ["Revoke","Delete"];
        for (const action of options) actions.append(button(action, async () => {
            if (confirm(action + " " + user.username + "?")) await update(action.toLowerCase());
        }));
        card.append(actions);
        return card;
    }));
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
$("#erase").onclick = run(async () => {
    if (!confirm("Permanently delete your registration and permissions?")) return;
    await request("/api/delete",{});
    location.replace("/");
});

async function load() {
    const failed = location.hash === "#signin-failed";
    if (failed) history.replaceState(null,"","/");
    notice.textContent = failed ? "Discord sign-in failed. Please try again." : "";
    const user = await request("/api/session");
    csrf = user.csrf;
    $("#account").hidden = false;
    $("#account h1").textContent = user.owner ? "Owner workspace"
        : user.status === "Pending" ? "Awaiting confirmation by the admin."
        : user.status === "Unregistered" ? "Registration" : user.username;
    $("form").hidden = !$("#owner-testing").hidden || user.status !== "Unregistered";
    $("#erase").hidden = user.owner || user.status === "Unregistered";
    for (const module of user.modules) {
        $("#modules").append(button(module.name + " · " + module.level, async () => {
            await request("/api/modules/" + module.id);
            notice.textContent = module.name + " access confirmed. Workspace coming in a later phase.";
        }));
    }
    if (user.owner) {
        $("#admin").hidden = false;
        $("#prev").onclick = run(() => { page--; return directory(user.modules); });
        $("#next").onclick = run(() => { page++; return directory(user.modules); });
        await directory(user.modules);
    } else if (user.status === "Approved" && !user.modules.length) {
        notice.textContent = "Approved. No module access assigned.";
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
