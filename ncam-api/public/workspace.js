// The server supplies only authorized modules. Every destination checks its own grant.
export const acronym = id => id==="ncpa" ? "NCPE" : id.toUpperCase();
export const routes = new Map([["ncme","/market/"],["nctc","/trading/"],["ncpa","/plots/"]]);
const icons = {
    admin:"M3 20v-2a6 5 0 0 1 12 0v2M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0M16 4a3 3 0 0 1 0 6m1 3q4 1 4 6",
    menu:"M3 6h18M3 12h18M3 18h18",
    logout:"M10 3H4v18h6M9 12h12m-5-5 5 5-5 5",
    home:"M3 11 12 3l9 8v10h-6v-7H9v7H3Z"
};
function node(tag,parent,text="") {
    const item = document.createElement(tag);
    item.textContent = text;
    parent.append(item);
    return item;
}
function icon(parent,d) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    const path = document.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d",d);
    svg.append(path);
    parent.append(svg);
}
const moduleLogos = new Map([
    ["ncme","/market/assets/ncme-logo.png"],
    ["ncpa","/ncpe-logo.png"],
    ["nctc","/nctc-logo.webp"]
]);
function moduleIcon(parent,module,size) {
    const src = moduleLogos.get(module.id);
    if (!src) return icon(parent,module.icon);
    const image = node("img",parent);
    image.src = src;
    image.alt = "";
    image.width = image.height = size;
    image.className = module.id+"-logo";
}
function action(parent,label,d) {
    const button = node("button",parent);
    button.title = label;
    button.setAttribute("aria-label",label);
    icon(button,d);
    return button;
}

export function workspace(user) {
    monitorMaintenance(user);
    const body = document.body;
    body.classList.add("workspace");
    const shell = document.createElement("div");
    shell.id = "shell";
    body.prepend(shell);
    const bar = node("div",shell);
    bar.id = "bar";
    const toggle = action(bar,"Toggle navigation",icons.menu);
    toggle.id = "toggle";
    toggle.setAttribute("aria-controls","rail");
    const brand = node("a",bar);
    brand.href = "/";
    brand.textContent = "NCAM";
    const current = node("strong",bar);
    const rail = node("div",shell);
    rail.id = "rail";
    const logo = node("a",rail);
    logo.id = "identity";
    logo.href = "/";
    logo.setAttribute("aria-label","NCAM workspace");
    const mark = node("img",logo);
    mark.src = "/matrix.svg";
    mark.alt = "";
    node("b",logo,"NCAM");
    const links = node("nav",rail);
    links.setAttribute("aria-label","Workspace");
    function destination(path,title,d,module) {
        const link = node("a",links);
        link.href = path;
        link.title = title;
        link.setAttribute("aria-label",title);
        if (module) moduleIcon(link,module,28);
        else icon(link,d);
        const label = node("span",link,title);
        if (module) node("small",label,acronym(module.id)+" · "+module.level);
        if (location.pathname === path) {
            link.setAttribute("aria-current","page");
            current.textContent = title;
        }
    }
    destination("/",user.owner ? "Administration" : "My workspace",user.owner ? icons.admin : icons.home);
    if (user.modules.length) node("small",links,"Modules");
    for (const module of ordered(user)) {
        destination(routes.get(module.id),module.name,null,module);
    }
    if (user.owner) {
        const account = node("div",rail);
        account.id = "profile";
        const name = "Owner";
        account.title = name;
        node("b",account,name.slice(0,2).toUpperCase());
        const details = node("span",account,name);
        node("small",details,"Platform owner");
        const logout = action(rail,"Sign out",icons.logout);
        node("span",logout,"Sign out");
        logout.id = "signout";
        logout.onclick = () => accountAction(user,logout,current);
    } else {
        memberMenu(bar,user);
    }

    const mobile = matchMedia("(max-width: 800px)");
    const shade = node("div",shell);
    shade.id = "shade";
    let narrow = false;
    try { narrow = sessionStorage.getItem("compact-navigation") === "1"; } catch {}
    function render(open=false) {
        body.classList.toggle("compact",narrow && !mobile.matches);
        const drawer = mobile.matches && open;
        body.classList.toggle("drawer",drawer);
        rail.inert = mobile.matches && !drawer;
        for (const child of body.children) if (child !== shell) child.inert = drawer;
        toggle.setAttribute("aria-expanded",String(mobile.matches ? drawer : !narrow));
    }
    toggle.onclick = () => {
        if (mobile.matches) return render(!body.classList.contains("drawer"));
        narrow = !narrow;
        try { sessionStorage.setItem("compact-navigation",narrow ? "1" : "0"); } catch {}
        render();
    };
    shade.onclick = () => { render(); toggle.focus(); };
    mobile.onchange = () => render();
    shell.onkeydown = event => {
        if (event.key === "Escape" && mobile.matches) { render(); toggle.focus(); }
    };
    render();
}

// The Worker already checks the document and every protected resource.
// Only a definite session or grant denial should navigate away from this page.
async function initializeWorkspace(scope) {
    if (scope === "ncme") {
        // Use the grant checked for this document, without a second redirect decision.
        const encoded = document.body.dataset.session;
        delete document.body.dataset.session;
        const user = JSON.parse(decodeURIComponent(encoded));
        if (!user.modules.some(m => m.id === scope)) throw Error();
        workspace(user);
        return;
    }
    for (let attempt=0;attempt<2;attempt++) {
        let response;
        try {
            response = await fetch("/api/session",{
                mode:"same-origin",credentials:"same-origin",redirect:"error",cache:"no-store",
                headers:{"X-NCAM-Request":"1"},signal:AbortSignal.timeout(8000)
            });
        } catch { /* Retry a transient transport failure once. */ }
        if (response?.status === 401 || response?.status === 403) return location.replace("/");
        if (response?.ok) {
            const user = await response.json();
            if (!Array.isArray(user.modules)) throw Error();
            if (!user.modules.some(m => m.id === scope)) return location.replace("/");
            workspace(user);
            return;
        }
        if (attempt || (response && response.status < 500)) throw Error();
        await new Promise(resolve => setTimeout(resolve,350));
    }
}

if (document.body.dataset.workspace) {
    initializeWorkspace(document.body.dataset.workspace).catch(() => {
        // Do not turn a failed shell initialization into a misleading sign-out.
        const message = document.createElement("div");
        message.id = "workspace-failure";
        message.setAttribute("role","alert");
        node("p",message,"Unable to load the workspace. Try again in a moment.");
        node("button",message,"Retry").onclick = () => location.reload();
        node("a",message,"Back to workspace").href = "/";
        document.body.replaceChildren(message);
    });
    window.addEventListener("pageshow",event => { if (event.persisted) location.reload(); });
}

const descriptions = {
    ncme:"Compare commodity prices, explore trading trends and calculate trade values.",
    nctc:"Visit the Trading Company for a preview of the upcoming workspace.",
    ncpa:"Explore municipal plots, residents and ownership history."
};

// Iterate the route registry, never the order in which the user received grants.
function ordered(user) {
    const grants = new Map(user.modules.map(module => [module.id,module]));
    return Array.from(routes.keys(),id => grants.get(id)).filter(Boolean);
}
export function memberCards(user,container,navigate) {
    for (const module of ordered(user)) {
        const card = node("button",container);
        card.dataset.module = module.id;
        card.onclick = navigate(module);
        const top = node("span",card);
        moduleIcon(top,module,56);
        node("b",top,acronym(module.id));
        node("small",top,module.level);
        node("strong",card,"New Constance "+module.name);
        node("span",card,descriptions[module.id]);
        const link = node("span",card,"Open workspace");
        icon(link,"M4 12h16m-6-6 6 6-6 6");
    }
}

async function accountAction(user,button,error,erase=false) {
    if (button.disabled) return;
    button.disabled = true;
    try {
        const result = await fetch(erase ? "/api/delete" : "/api/logout",{
            method:"POST",mode:"same-origin",redirect:"error",body:"{}",
            headers:{"Content-Type":"application/json","X-NCAM-Request":"1","X-NCAM-CSRF":user.csrf}
        });
        if (result.ok || result.status === 401) return location.replace("/");
    } catch { /* Allow retry after a transient failure. */ }
    button.disabled = false;
    error.textContent = erase ? "Deletion failed. Retry." : "Sign out failed. Retry.";
}

function memberMenu(bar,user) {
    const account = node("div",bar);
    account.id = "member-account";
    const trigger = action(account,user.username+", account","M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M5 21v-2a7 6 0 0 1 14 0v2");
    node("span",trigger,user.username);
    icon(trigger,"M6 9l6 6 6-6");
    const panel = node("div",account);
    panel.id = "account-options";
    trigger.setAttribute("aria-controls",panel.id);
    node("strong",panel,user.username);
    node("small",panel,"Account status · "+user.status);
    const erase = action(panel,"Delete my profile","M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7");
    erase.id = "erase";
    node("span",erase,"Delete my profile");
    node("hr",panel);
    const logout = action(panel,"Sign out",icons.logout);
    logout.id = "signout";
    node("span",logout,"Sign out");
    const error = node("div",panel);
    error.setAttribute("role","alert");
    logout.onclick = () => accountAction(user,logout,error);
    erase.onclick = () => {
        show(false);
        deletionDialog(user,trigger);
    };
    function show(open) {
        panel.hidden = !open;
        trigger.setAttribute("aria-expanded",String(open));
    }
    show(false);
    trigger.onclick = () => show(panel.hidden);
    account.onkeydown = event => {
        if (event.key === "Escape" && !panel.hidden) {
            event.stopPropagation();
            show(false);
            trigger.focus();
        }
        if (["ArrowDown","ArrowUp"].includes(event.key)) {
            event.preventDefault();
            show(true);
            const first = event.target === trigger ? event.key === "ArrowDown" : event.target === logout;
            (first ? erase : logout).focus();
        }
    };
    document.addEventListener("click",event => { if (!account.contains(event.target)) show(false); });
    document.addEventListener("focusin",event => { if (!account.contains(event.target)) show(false); });
}

function deletionDialog(user,trigger) {
    const dialog = node("dialog",document.body);
    dialog.id = "delete-profile";
    dialog.setAttribute("aria-labelledby","delete-title");
    dialog.setAttribute("aria-describedby","delete-description");
    node("h2",dialog,"Permanently delete your profile?").id = "delete-title";
    const text = node("div",dialog);
    text.id = "delete-description";
    node("p",text,"This action is intended for members who wish to leave NCAM and remove their account information from the platform.");
    node("p",text,"Your registration and assigned module permissions will be permanently deleted.");
    node("p",text,"If you simply wish to end your current session, please use Sign out instead.");
    const label = node("label",dialog);
    const consent = node("input",label);
    consent.type = "checkbox";
    node("span",label,"I understand that this permanently deletes my profile and is not the same as signing out.");
    const error = node("div",dialog);
    error.setAttribute("role","alert");
    const actions = node("div",dialog);
    const cancel = node("button",actions,"Cancel");
    const remove = node("button",actions,"Delete my profile");
    remove.disabled = true;
    consent.onchange = () => { remove.disabled = !consent.checked; };
    cancel.onclick = () => dialog.close();
    dialog.oncancel = event => { if (consent.disabled) event.preventDefault(); };
    dialog.onclose = () => {
        dialog.remove();
        trigger.focus();
    };
    remove.onclick = async () => {
        if (consent.disabled || !consent.checked || remove.disabled) return;
        consent.disabled = cancel.disabled = true;
        await accountAction(user,remove,error,true);
        if (!remove.disabled) {
            consent.disabled = cancel.disabled = false;
            cancel.focus();
        }
    };
    // showModal makes the background inert. Cycle Tab within enabled controls.
    dialog.onkeydown = event => {
        if (event.key === "Escape") {
            event.preventDefault();
            if (!consent.disabled) dialog.close();
            return;
        }
        if (event.key !== "Tab") return;
        const enabled = [consent,cancel,remove].filter(item => !item.disabled);
        event.preventDefault();
        if (!enabled.length) return;
        const next = enabled.indexOf(document.activeElement)+(event.shiftKey ? -1 : 1);
        enabled[(next+enabled.length)%enabled.length].focus();
    };
    dialog.showModal();
    cancel.focus();
}

// The server owns the deadline. Nothing about the user's draft is serialized.
// Polling is read-only and never extends session idle time.
export function monitorMaintenance(user) {
    const warning=node("div",document.body);
    warning.id="maintenance-warning";
    warning.hidden=true;
    warning.setAttribute("role","status");
    const panel=user.owner && document.querySelector("#maintenance");
    const control=panel && panel.querySelector("button");
    const output=panel && panel.querySelector("span");
    let state,until,pending=false,locked=false,notice;
    function draw(){
        if(!state)return;
        const seconds=Math.max(0,Math.ceil((until-performance.now())/1000));
        const scheduled=state.phase==="scheduled" && seconds>0;
        const normal=state.phase==="normal";
        if(panel){
            panel.hidden=false;
            control.disabled=locked||pending||state.managed||(!normal&&!scheduled);
            control.textContent=scheduled?"Cancel warning":"Schedule maintenance";
            output.textContent=state.managed?"Operator deployment":normal?"Normal operation":scheduled?"Scheduled":"Writes paused";
        }
        warning.hidden=!scheduled || locked;
        if(scheduled && !locked){
            const text="Maintenance in "+Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0")+". Finish and save your work.";
            if(warning.textContent!==text)warning.textContent=text;
            return;
        }
        if(normal && !locked)return;
        if(!locked){
            locked=true;
            const dialog=node("dialog",document.body);
            dialog.id="maintenance-lock";
            dialog.setAttribute("aria-label","NCAM maintenance");
            node("h2",dialog,"NCAM maintenance");
            notice=node("p",dialog);
            node("p",dialog,"Unsaved work may remain in this tab. Nothing will be resubmitted automatically.");
            const link=node("a",dialog,"Open NCAM in a new tab");
            link.href="/";link.target="_blank";link.rel="noopener";
            dialog.oncancel=e=>e.preventDefault();
            dialog.showModal();
        }
        const text=normal?"Maintenance complete. Start a fresh session to continue.":
            state.phase==="verifying"?"Verification in progress. Writes remain paused.":
            state.phase==="failed"?"Recovery required. Writes remain paused.":
            state.phase==="expired"?"Your session ended. Check NCAM in a new tab.":
            "Maintenance is active. Writes are paused.";
        if(notice.textContent!==text)notice.textContent=text;
    }
    async function poll(action){
        if(pending)return;
        pending=true;
        const start=performance.now();
        if(control)control.disabled=true;
        try{
            const response=await fetch(action?"/api/admin/maintenance":"/api/maintenance",{
                method:action?"POST":"GET",cache:"no-store",mode:"same-origin",redirect:"error",
                signal:AbortSignal.timeout(8000),
                headers:{"X-NCAM-Request":"1",...(action?{"X-NCAM-CSRF":user.csrf,"Content-Type":"application/json"}:{})},
                body:action?JSON.stringify({action,revision:state.revision}):undefined
            });
            if(response.status===401 || response.status===403) {
                if(locked || state?.phase==="scheduled")state={phase:"expired"};
                return;
            }
            if(!action && response.status===503){state={phase:"failed"};return;}
            if(!response.ok)throw Error();
            state=await response.json();
            until=start+(state.deadline-state.clock)*1000;
        }catch{
            if(action && output)output.textContent="Change unconfirmed. Checking again…";
            if(action)setTimeout(()=>poll(),1500);
        }finally{pending=false;draw();}
    }
    if(control)control.onclick=async()=>{
        if(state?.phase==="scheduled")return poll("cancel");
        if(await decide("Pause application writes in five minutes? Reopening requires the operator verification utility."))poll("schedule");
    };
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)poll();});
    setInterval(()=>{if(!document.hidden)poll();},15000);
    setInterval(draw,1000);
    poll();
}

// Poll only visible workspaces. An explicit refresh or mutation owns its UI.
export function watchWorkspace(refresh, allowDialog=false) {
    let running=false;
    const poll=async()=>{
        if (document.hidden || running || (!allowDialog && document.querySelector("dialog[open]"))) return;
        running=true;
        try { await refresh(); }
        catch { /* Retain the last good view, retry on the next visible tick. */ }
        finally { running=false; }
    };
    document.addEventListener("visibilitychange",poll);
    setInterval(poll,60000);
}

export function toast(message,tone="success") {
    document.querySelector(".ncam-toast")?.remove();
    const item=document.createElement("div");
    item.className="ncam-toast "+tone;
    item.setAttribute("role",tone==="error"?"alert":"status");
    item.textContent=message;
    (document.querySelector("dialog[open]") || document.body).append(item);
    setTimeout(()=>item.remove(),4500);
}

export function decide(message,label="Confirm") {
    return new Promise(resolve=>{
        const dialog=document.createElement("dialog");
        dialog.className="ncam-decision";
        dialog.setAttribute("aria-label",message);
        const description=document.createElement("p");
        description.textContent=message;
        const cancel=document.createElement("button"), accept=document.createElement("button");
        cancel.textContent="Cancel";
        accept.textContent=label;
        cancel.onclick=()=>dialog.close();
        accept.onclick=()=>dialog.close("yes");
        dialog.onclose=()=>{ dialog.remove(); resolve(dialog.returnValue==="yes"); };
        dialog.append(description,cancel,accept);
        document.body.append(dialog);
        dialog.showModal();
    });
}
