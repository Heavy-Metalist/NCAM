// Reviewed, local components only. These flags describe preview UI, never authority.
export const levels = ["No access", "Viewer", "Editor"];

export function register(definitions) {
    const ids = new Set();
    return Object.freeze(definitions.map(({id, name, icon, capabilities, render}) => {
        if (typeof id !== "string" || !/^[a-z][a-z0-9-]{1,23}$/.test(id) || ids.has(id)
            || ["admin","welcome","register","pending","workspace"].includes(id)
            || typeof name !== "string" || !name.trim() || typeof icon !== "string" || !icon
            || !Array.isArray(capabilities) || capabilities[0] !== "Viewer"
            || capabilities.length > 2 || (capabilities.length === 2 && capabilities[1] !== "Editor")
            || typeof render !== "function") throw new Error("Invalid or duplicate module");
        ids.add(id);
        return Object.freeze({id, name, icon, render, capabilities: Object.freeze([...capabilities])});
    }));
}

export function tags(user, registry) {
    return registry.map(module => {
        const grant = Object.hasOwn(user.grants, module.id) ? user.grants[module.id] : null;
        const access = user.status === "Approved" && module.capabilities.includes(grant)
            ? grant : levels[0];
        return {module, access};
    });
}

export function cycle(user, id, registry) {
    if (user.owner || user.status !== "Approved") return user;
    const tag = tags(user, registry).find(t => t.module.id === id);
    if (!tag) return user;
    const states = [levels[0], ...tag.module.capabilities];
    const next = states[(states.indexOf(tag.access) + 1) % states.length];
    return {...user, grants: {...user.grants, [id]: next}};
}

export function review(user, action) {
    if (user.owner) return user;
    if (user.status === "Pending" && action === "Reject") return null;
    if (user.status === "Pending" && action === "Approve")
        return {...user, status: "Approved", grants: {}};
    if (user.status === "Approved" && action === "Revoke")
        return {...user, status: "Pending", grants: {}};
    return user;
}
