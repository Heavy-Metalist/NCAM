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
    function destination(path,title,d,caption) {
        const link = node("a",links);
        link.href = path;
        link.title = title;
        link.setAttribute("aria-label",title);
        icon(link,d);
        const label = node("span",link,title);
        if (caption) node("small",label,caption);
        if (location.pathname === path) {
            link.setAttribute("aria-current","page");
            current.textContent = title;
        }
    }
    destination("/",user.owner ? "Administration" : "My workspace",user.owner ? icons.admin : icons.home);
    if (user.modules.length) node("small",links,"Modules");
    for (const module of user.modules) {
        if (routes.has(module.id)) destination(routes.get(module.id),module.name,module.icon,module.id.toUpperCase()+" · "+module.level);
    }
    const account = node("div",rail);
    account.id = "profile";
    const name = user.owner ? "Owner" : user.username || "New member";
    account.title = name;
    node("b",account,name.slice(0,2).toUpperCase());
    const details = node("span",account,name);
    node("small",details,user.owner ? "Platform owner" : user.status);
    const logout = action(rail,"Sign out",icons.logout);
    node("span",logout,"Sign out");
    logout.id = "signout";
    logout.onclick = async () => {
        logout.disabled = true;
        try {
            const result = await fetch("/api/logout",{method:"POST",mode:"same-origin",redirect:"error",
                headers:{"Content-Type":"application/json","X-NCAM-Request":"1","X-NCAM-CSRF":user.csrf},body:"{}"});
            if (result.ok || result.status === 401) return location.replace("/");
        } catch { /* Leave the account controls available for retry. */ }
        logout.disabled = false;
        current.textContent = "Sign out failed. Retry.";
    };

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
