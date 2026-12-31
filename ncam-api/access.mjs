import {configured} from "./gate.mjs";

// The built-in version metadata binding changes on every new Worker version.
// Never re-activate a retired version. Publish a fresh version for rollback.
const versionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function accessPolicy(env) {
    const mode = env.NCAM_ACCESS_MODE;
    const id = env.NCAM_VERSION?.id;
    // Even legacy "true" is a veto. keep_vars may retain dashboard variables.
    if (env.NCAM_OPEN !== undefined || !["owner_only","private","public"].includes(mode)
        || (mode === "owner_only" && !configured(env))
        || typeof id !== "string" || !versionId.test(id)) {
        return {mode:"closed", scope:null};
    }
    if (mode==="owner_only") {
        try {
            if (env.NCAM_RECOVERY_LOCK!==undefined || !await env.DB.prepare(
                "SELECT 1 FROM owner_access WHERE version=?").bind(id).first())
                return {mode:"closed",scope:null};
        } catch { return {mode:"closed",scope:null}; }
    }
    // Persistent Owner access is not a test window. The reviewed Worker must
    // be the current D1 release, and a maintenance fence closes it remotely.
    if (mode==="private") {
        try {
            if (env.NCAM_RECOVERY_LOCK!==undefined || !await env.DB.prepare(
                "SELECT 1 FROM maintenance_status WHERE release=? AND phase IN ('normal','scheduled')"
            ).bind(id).first()) return {mode:"closed",scope:null};
        } catch { return {mode:"closed",scope:null}; }
    }
    return {mode, scope:mode + ":" + id};
}
