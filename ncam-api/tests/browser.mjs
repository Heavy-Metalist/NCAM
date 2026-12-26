// Run from tests/browser_ci.py. Only the test adapter maps loopback to the Worker's origin.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import {launch} from "../../tests/chrome-pipe.mjs";
import {origin} from "../security.mjs";
import worker from "../worker.mjs";
import {database} from "./db.mjs";

const [binary,profile] = process.argv.slice(2);
const email = "test." + "a".repeat(55) + "@example.invalid";
const types = {html:"text/html",js:"text/javascript",svg:"image/svg+xml",css:"text/css"};
const env = {NCAM_OPEN:"false", DB:database(), DISCORD_CLIENT_ID:"100000000000000003",
    DISCORD_CLIENT_SECRET:"fixture",OWNER_DISCORD_ID:"100000000000000004",
    IDENTITY_HMAC_SECRET:randomBytes(32).toString("hex"),
    ASSETS:{fetch(request) {
        const path = new URL(request.url).pathname;
        const name = path === "/" ? "/index.html" : path === "/privacy" ? "/privacy.html" : path;
        const body = readFileSync(new URL("../public" + name,import.meta.url));
        return new Response(body,{headers:{"Content-Type":types[name.split(".").at(-1)]}});
    }}};
let reveals = 0;
const server = createServer(async (req,res) => {
    const headers = new Headers(req.headers);
    if (headers.get("origin") === site) headers.set("origin",origin);
    if (req.url === "/api/privacy/contact") {
        reveals++;
        assert.ok(!headers.has("cookie") && !headers.has("x-ncam-csrf"));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const response = await worker.fetch(new Request(origin + req.url,{method:req.method,
        headers,body:chunks.length ? Buffer.concat(chunks) : undefined}),env);
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
});
await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
const site = "http://127.0.0.1:" + server.address().port;
const {send,close} = launch(binary,profile);

try {
    for (const width of [1280,360]) {
        const {targetId} = await send("Target.createTarget",{url:"about:blank"});
        const {sessionId} = await send("Target.attachToTarget",{targetId,flatten:true});
        const command = (method,params) => send(method,params,sessionId);
        const evaluate = async expression => (await command("Runtime.evaluate",{expression})).result?.value;
        async function waitFor(expression) {
            for (let i=0;i<100;i++) {
                await delay(50);
                if (await evaluate(expression)) return;
            }
            throw new Error("Failed at " + width + "px: " + expression);
        }
        await command("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<600});
        env.NCAM_OPEN = "false";
        delete env.PRIVACY_CONTACT_EMAIL;
        const before = reveals;
        await command("Page.navigate",{url:site + "/"});
        await waitFor("document.querySelector('#welcome')?.hidden === false");
        assert.ok(await evaluate(`document.querySelector('#login').disabled &&
            getComputedStyle(document.querySelector('.privacy-link')).fontSize === '12px' &&
            document.querySelector('.privacy-link').getBoundingClientRect().top >
                document.querySelector('#login').getBoundingClientRect().bottom &&
            document.documentElement.scrollWidth <= innerWidth`));
        await evaluate("document.cookie='fixture=private; Path=/'; document.querySelector('.privacy-link').focus()");
        for (const type of ["keyDown","keyUp"])
            await command("Input.dispatchKeyEvent",{type,key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        await waitFor("location.pathname === '/privacy' && document.querySelector('#reveal')?.disabled === false");
        assert.equal(reveals,before);
        assert.ok(await evaluate("!document.querySelector('a[href^=mailto]') && document.documentElement.scrollWidth <= innerWidth"));
        await evaluate("document.querySelector('#reveal').click()");
        await waitFor("document.querySelector('#contact').textContent.includes('unavailable') && !document.querySelector('#reveal').disabled");
        env.PRIVACY_CONTACT_EMAIL = email;
        await evaluate("document.querySelector('#reveal').click(); document.querySelector('#reveal').click()");
        await waitFor("document.activeElement.href === 'mailto:" + email + "'");
        assert.equal(reveals,before+2);
        assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"));
        env.NCAM_OPEN = "true";
        await evaluate("document.querySelector('.back').click()");
        await waitFor("document.querySelector('#login')?.disabled === false && document.querySelector('.privacy-link').offsetWidth > 0");
        await send("Target.closeTarget",{targetId});
        console.log("PASS NCAM notice, closed and signed-out views, keyboard and contact retry",width);
    }
} finally {
    close();
    server.close();
    env.DB.sql.close();
}
