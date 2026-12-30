import {check, origin, boundedBody} from "./security.mjs";

// Relative URLs in the standalone NCME document resolve under this protected prefix.
export const marketFiles = ["index.html","style.css","app.js","assets/items.js","assets/items.svg",
    "assets/ncme-logo.png","assets/chart-4.4.9.js","assets/chart-LICENSE.md"];
export const snapshot = "/market/data/market.json";
const published = "https://heavy-metalist.github.io/NCAM/data/market.json";
const paths = new Set(["/market/",snapshot,...marketFiles.filter(f => f !== "index.html").map(f => "/market/"+f)]);
export const marketPath = path => paths.has(path);

export async function marketResponse(env,path,workspace) {
    if (path !== snapshot) {
        // Never forward cookies, client-supplied headers or query strings.
        const asset = await env.ASSETS.fetch(new Request(origin+path));
        check(asset.status === 200,503);
        if (path !== "/market/") return asset;
        // Only personalize the authorized, no-store document. Never write session
        // details into the shared asset binding or forward them to the feed.
        const html = await asset.text();
        const marker = 'data-workspace="ncme"';
        check(html.includes(marker),503);
        const encoded = encodeURIComponent(await workspace.text());
        return new Response(html.replace(marker,marker+' data-session="'+encoded+'"'),{
            headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}
        });
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),15000);
    try {
        // The pinned Workers runtime rejects redirect:"error" before dispatch.
        // Never follow Location or accept a response from another URL.
        const response = await fetch(published,{
            redirect:"manual",cache:"no-store",signal:controller.signal
        });
        check(response.status === 200 && !response.redirected && (!response.url || response.url === published),503);
        // Keep the published bytes intact. NCME validates the snapshot before rendering.
        const bytes = await boundedBody(response,4*1024*1024);
        return new Response(bytes,{headers:{"Content-Type":"application/json"}});
    } catch {
        check(false,503);
    } finally {
        clearTimeout(timeout);
    }
}
