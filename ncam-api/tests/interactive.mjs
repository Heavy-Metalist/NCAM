// Exercise the actual preview server and browser cookie jar, without the CI session adapter.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {launch} from "../../tests/chrome-pipe.mjs";

const [binary,profile] = process.argv.slice(2);
const child = spawn(process.execPath,[fileURLToPath(new URL("./preview.mjs",import.meta.url)),profile],
    {stdio:["ignore","pipe","inherit"]});
const {send,close} = launch(binary,profile);
try {
    const [url] = await once(createInterface({input:child.stdout}),"line");
    assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
    const {targetId} = await send("Target.createTarget",{url:"about:blank"});
    const {sessionId} = await send("Target.attachToTarget",{targetId,flatten:true});
    const command = (method,params) => send(method,params,sessionId);
    const evaluate = async expression => (await command("Runtime.evaluate",{expression})).result.value;
    async function wait(expression) {
        for (let i=0;i<100;i++) {
            await delay(50);
            if (await evaluate(expression)) return;
        }
        throw Error("Failed at "+await evaluate("location.pathname")+": "+expression);
    }
    const click = async selector => {
        await wait("document.querySelector('"+selector+"')?.offsetWidth > 0");
        await evaluate("document.querySelector('"+selector+"').click()");
    };
    await command("Page.enable");
    await command("Emulation.setDeviceMetricsOverride",{width:1280,height:840,deviceScaleFactor:1,mobile:false});
    await command("Page.navigate",{url});
    for (const [name,level] of [["Owner","Editor"],["CopperFox","Viewer"],["AsterVale","Editor"]]) {
        await wait("document.querySelector('#login')?.disabled === false");
        await evaluate("document.querySelector('#persona').value = Array.from(document.querySelector('#persona').options).find(o=>o.text==='"+name+"').value");
        await click("#login");
        await click(name === "Owner" ? "#rail a[href*=market]" : "#modules [data-module=ncme]");
        const ready = `location.pathname === '/market/' &&
            document.querySelector('#rail [aria-current]')?.textContent.includes('NCME · ${level}') &&
            state.panels.length === 4 && state.panels.every(p=>p.chart instanceof Chart)`;
        await wait(ready);
        await delay(1000);
        assert.ok(await evaluate(ready));
        if (name === "Owner") {
            // Reload the authorized page with one transient session error.
            const {identifier} = await command("Page.addScriptToEvaluateOnNewDocument",{source:`
                const originalFetch = window.fetch;
                window.fetch = (url,options) => {
                    if (url !== "/api/session") return originalFetch(url,options);
                    window.injected = true;
                    window.fetch = originalFetch;
                    return Promise.resolve(Response.json({error:"Request unavailable"},{status:503}));
                };`});
            await command("Page.reload");
            await wait("window.injected && "+ready);
            await command("Page.removeScriptToEvaluateOnNewDocument",{identifier});
        }
        await click("[data-tab=items]");
        await wait("document.querySelector('#market-table-body tr')?.offsetWidth > 0");
        await click("[data-tab=trending]");
        await click("#calculator-toggle");
        await wait("document.querySelector('#calculator-total').textContent.includes('GN')");
        if (name !== "Owner") await click("#member-account > button");
        await click("#signout");
        await wait("document.querySelector('#login')?.disabled === false");
        console.log("PASS preview /market/",name,level);
    }
} finally {
    close();
    child.kill();
}
