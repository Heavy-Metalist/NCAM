// The server supplies only authorized modules. Every destination checks its own grant.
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
function moduleIcon(parent,module,size) {
    if (module.id !== "nctc") return icon(parent,module.icon);
    const image = node("img",parent);
    image.src = "/nctc-logo.webp";
    image.alt = "";
    image.width = image.height = size;
    image.className = "nctc-logo";
}
function action(parent,label,d) {
    const button = node("button",parent);
    button.title = label;
    button.setAttribute("aria-label",label);
    icon(button,d);
    return button;
}

export function workspace(user) {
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
        if (module) node("small",label,module.id.toUpperCase()+" · "+module.level);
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

if (document.body.dataset.workspace) {
    fetch("/api/session",{mode:"same-origin",redirect:"error",cache:"no-store"})
        .then(response => response.json()).then(user => {
            if (!user.modules.some(m => m.id === document.body.dataset.workspace)) throw Error();
            workspace(user);
        }).catch(() => location.replace("/"));
    window.addEventListener("pageshow",event => { if (event.persisted) location.reload(); });
}

const descriptions = {
    ncme:"Compare commodity prices, explore trading trends and calculate trade values.",
    nctc:"Visit the Trading Centre for a preview of the upcoming workspace.",
    ncpa:"Explore the municipal map, inspect chunks and review territory boundaries."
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
        node("b",top,module.id.toUpperCase());
        node("small",top,module.level);
        node("strong",card,"New Constance "+module.name);
        node("span",card,descriptions[module.id]);
        const link = node("span",card,"Open workspace");
        icon(link,"M4 12h16m-6-6 6 6-6 6");
    }
}

async function accountAction(user,button,error,erase=false) {
    if (erase && !confirm("Permanently delete your registration and permissions?")) return;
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
    const logout = action(panel,"Sign out",icons.logout);
    logout.id = "signout";
    node("span",logout,"Sign out");
    const erase = action(panel,"Delete account","M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7");
    erase.id = "erase";
    node("span",erase,"Delete account");
    const error = node("div",panel);
    error.setAttribute("role","alert");
    logout.onclick = () => accountAction(user,logout,error);
    erase.onclick = () => accountAction(user,erase,error,true);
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
            const first = event.target === trigger ? event.key === "ArrowDown" : event.target === erase;
            (first ? logout : erase).focus();
        }
    };
    document.addEventListener("click",event => { if (!account.contains(event.target)) show(false); });
    document.addEventListener("focusin",event => { if (!account.contains(event.target)) show(false); });
}
