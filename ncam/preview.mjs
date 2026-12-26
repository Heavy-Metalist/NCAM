import {modules} from "./modules.mjs";
import {cycle, review, tags} from "./registry.mjs";

const $ = selector => document.querySelector(selector);
const node = (type, text, cls = "") => {
    const element = document.createElement(type);
    element.textContent = text;
    element.className = cls;
    return element;
};
function icon(path) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const line = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    line.setAttribute("d", path);
    svg.append(line);
    return svg;
}

const seed = [
    {name: "Matrix_Owner", owner: true, status: "Approved", grants: {ncme:"Editor", nctc:"Editor", ncpa:"Editor"}},
    {name: "Slate_Builder", status: "Pending", grants: {}},
    {name: "Copper_Arch", status: "Approved", grants: {ncme:"Viewer", ncpa:"Editor"}},
    {name: "Quartz_Forge", status: "Approved", grants: {ncme:"Editor", nctc:"Viewer"}},
    {name: "Oak_Drafter", status: "Pending", grants: {}},
    {name: "Atlas_Stone", status: "Approved", grants: {nctc:"Editor", ncpa:"Viewer"}}
];
let users = [...seed];
let filter = "All users";
const search = $('input[type="search"]');
const list = $("#list");
const status = $('[role="status"]');

function renderCard(user) {
    const card = node("article", "");
    const identity = node("div", "", "identity");
    const initials = user.name.split("_").filter(Boolean).map(part => part[0]).join("").slice(0, 2);
    const info = node("div", "");
    info.append(node("strong", user.name), node("small", user.owner ? "Owner" : "Minecraft"));
    identity.append(node("span", initials.toUpperCase() || "MC", "avatar"), info);
    const permissions = node("div", "", "permissions");
    for (const {module, access} of tags(user, modules)) {
        const tag = node("button", "", "tag");
        tag.dataset.level = access;
        tag.disabled = user.owner || user.status !== "Approved";
        tag.title = [user.name, module.name, access].join(" · ");
        tag.setAttribute("aria-label", tag.title);
        tag.append(icon(module.icon), module.id.toUpperCase(), node("span", access));
        tag.onclick = () => {
            const updated = cycle(user, module.id, modules);
            const index = users.indexOf(user);
            if (index < 0 || updated === user) return;
            users[index] = updated;
            const replacement = renderCard(updated);
            const position = [...permissions.children].indexOf(tag);
            card.replaceWith(replacement);
            const next = replacement.querySelectorAll(".tag")[position];
            next.focus({preventScroll: true});
            status.textContent = next.title;
        };
        permissions.append(tag);
    }
    const actions = node("div", "", "actions");
    if (user.owner) actions.append(node("small", "Owner locked"));
    else for (const action of user.status === "Pending" ? ["Approve", "Reject"] : ["Revoke"]) {
        const button = node("button", action, action === "Approve" ? "primary" : "remove");
        button.setAttribute("aria-label", action + " " + user.name);
        button.onclick = () => {
            users = users.map(u => u === user ? review(u, action) : u).filter(Boolean);
            renderUsers();
            status.textContent = user.name + " · " + ({Approve:"Approved", Reject:"Request rejected", Revoke:"Access revoked"})[action];
        };
        actions.append(button);
    }
    card.append(identity, node("span", user.status, "badge " + user.status), permissions, actions);
    return card;
}

function renderUsers() {
    const approved = users.filter(u => u.status === "Approved").length;
    const counters = [
        ["Total users", users.length, "M15 20v-2a6 5 0 0 0-12 0v2M9 10a4 4 0 1 0 0-8 4 4 0 1 0 0 8M16 3a4 4 0 0 1 0 7M18 14q4 1 4 6"],
        ["Approved users", approved, "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7"],
        ["Pending requests", users.length - approved, "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2"]
    ];
    $("#stats").replaceChildren(...counters.map(([label, count, path]) => {
        const stat = node("div", "");
        stat.append(icon(path), node("span", label), node("strong", count));
        return stat;
    }));
    const matches = users.filter(u => (filter === "All users" || u.status === filter)
        && u.name.toLowerCase().includes(search.value.trim().toLowerCase()));
    list.replaceChildren(...matches.map(renderCard));
    status.textContent = matches.length ? "" : "No matching users.";
    for (const button of $("#filters").children)
        button.setAttribute("aria-pressed", String(button.textContent === filter));
}

function showScreen() {
    const id = location.hash.slice(1);
    const module = modules.find(m => m.id === id);
    const screen = module || id === "admin" ? "workspace" : ["register","pending"].includes(id) ? id : "welcome";
    for (const main of document.querySelectorAll("main")) main.hidden = main.id !== screen;
    for (const link of document.querySelectorAll("nav a"))
        link.setAttribute("aria-current", link.hash === "#" + (module ? module.id : screen === "workspace" ? "admin" : screen) ? "page" : "false");
    $("#component").hidden = !module;
    $("#admin").hidden = Boolean(module);
    $("#component").replaceChildren();
    if (module) {
        const owner = users.find(user => user.owner);
        const {access} = tags(owner, modules).find(t => t.module === module);
        $("#component").append(node("h1", module.name),
            access === "No access" ? node("p", access) : module.render({access}));
    }
    window.scrollTo(0, 0);
}

function start() {
    $("#offline").hidden = true;
    const nav = $("#modules");
    const admin = node("a", "Administration");
    admin.href = "#admin";
    nav.append(admin);
    for (const module of modules) {
        const link = node("a", module.id.toUpperCase());
        link.href = "#" + module.id;
        link.title = module.name;
        link.prepend(icon(module.icon));
        nav.append(link);
    }
    $("form").onsubmit = event => {
        event.preventDefault();
        const input = $("#username");
        if (users.some(u => u.name.toLowerCase() === input.value.toLowerCase())) {
            input.setCustomValidity("Choose a different preview username.");
            input.reportValidity();
            return;
        }
        users.push({name: input.value, status: "Pending", grants: {}});
        input.value = "";
        filter = "All users";
        search.value = "";
        renderUsers();
        location.hash = "pending";
    };
    $("#username").oninput = event => event.target.setCustomValidity("");
    $("#reset").onclick = () => {
        users = [...seed];
        filter = "All users";
        search.value = "";
        $("#username").value = "";
        $("#username").setCustomValidity("");
        renderUsers();
    };
    for (const button of $("#filters").children) button.onclick = () => {
        filter = button.textContent;
        renderUsers();
    };
    search.oninput = renderUsers;
    window.addEventListener("hashchange", showScreen);
    renderUsers();
    showScreen();
}

if (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) start();
