import {members} from "./members.mjs";
import {buildMarket} from "../build-market.mjs";
import {identityContext} from "../identity.mjs";
// Run from tests/browser_ci.py. Only the test adapter maps loopback to the Worker's origin.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import {launch} from "../../tests/chrome-pipe.mjs";
import {origin,random} from "../security.mjs";
import worker from "../worker.mjs";
import {database} from "./db.mjs";

const [binary,profile] = process.argv.slice(2);
buildMarket(new URL("../public/market/",import.meta.url));
const fixture = readFileSync(profile + "/data/market.json");
globalThis.fetch = async url => {
    assert.equal(url,"https://heavy-metalist.github.io/NCAM/data/market.json");
    return new Response(fixture,{headers:{"Content-Type":"application/json"}});
};
const email = "test." + "a".repeat(55) + "@example.invalid";
const types = {png:"image/png",html:"text/html",js:"text/javascript",svg:"image/svg+xml",css:"text/css"};
const env = {NCAM_ACCESS_MODE:"closed",NCAM_VERSION:{id:crypto.randomUUID()}, DB:database(), DISCORD_CLIENT_ID:"100000000000000003",
    DISCORD_CLIENT_SECRET:"fixture",OWNER_DISCORD_ID:"100000000000000004",
    OWNER_TEST_SECRET:randomBytes(32).toString("hex"),
        IDENTITY_HMAC_SECRET:randomBytes(32).toString("hex"),
    ASSETS:{fetch(request) {
        const path = new URL(request.url).pathname;
        const name = path.endsWith("/") ? path+"index.html" : path === "/privacy" ? "/privacy.html" : path;
        const body = readFileSync(new URL("../public" + name,import.meta.url));
        return new Response(body,{headers:{"Content-Type":types[name.split(".").at(-1)]}});
    }}};
function seedMembers() {
    for (const [username,levels] of members) {
        const id = random();
        env.DB.sql.prepare("INSERT INTO users VALUES(?,?,?,?,?,?)")
            .run(id,randomBytes(32).toString("hex"),username,levels ? "Approved" : "Pending",random(),1);
        levels?.forEach((level,i) => {
            if (level) env.DB.sql.prepare("INSERT INTO grants VALUES(?,?,?)").run(id,["ncme","nctc","ncpa"][i],level);
        });
    }
}
// Only synthetic credentials are used. Do not send browser traffic to Discord.
let sessionCookie;
async function signIn(id) {
    let permit = "";
    if (env.NCAM_ACCESS_MODE === "owner_only") {
        const grant = await worker.fetch(new Request(origin+"/auth/owner/gate",{
            method:"POST",headers:{Origin:origin,"X-NCAM-Request":"1","Content-Type":"application/json"},
            body:JSON.stringify({secret:env.OWNER_TEST_SECRET})
        }),env);
        assert.equal(grant.status,200);
        permit = grant.headers.get("set-cookie").split(";")[0];
    }
    const started = await worker.fetch(new Request(origin+"/auth/discord/start",{
        method:"POST",headers:{Cookie:permit,Origin:origin,"X-NCAM-Request":"1","Content-Type":"application/json"},body:"{}"
    }),env);
    assert.equal(started.status,200);
    const state = new URL((await started.json()).authorize).searchParams.get("state");
    const flow = started.headers.get("set-cookie").split(";")[0];
    const original = globalThis.fetch;
    try {
        globalThis.fetch = async url => {
            if (url === "https://discord.com/api/oauth2/token")
                return Response.json({scope:"identify",token_type:"Bearer",access_token:"fixture",expires_in:60});
            if (url === "https://discord.com/api/v10/users/@me") return Response.json({id});
            throw new Error("Untrusted request");
        };
        const result = await worker.fetch(new Request(origin + "/auth/discord/callback?code=fixture&state=" + state,
            {headers:{Cookie:[flow,permit].filter(Boolean).join("; ")}}),env);
        const cookie = result.headers.getSetCookie().find(s => s.startsWith("__Host-ncam="));
        sessionCookie = cookie?.split(";")[0];
        return result.headers.get("Location").slice(origin.length);
    } finally {
        globalThis.fetch = original;
    }
}
let reveals = 0;
const server = createServer(async (req,res) => {
    const headers = new Headers(req.headers);
    if (headers.get("origin") === site) headers.set("origin",origin);
    if (req.url === "/api/privacy/contact") {
        reveals++;
        assert.ok(!headers.has("cookie") && !headers.has("x-ncam-csrf"));
    }
    if (sessionCookie && (req.url.startsWith("/api/") || req.url.startsWith("/market/") || req.url.startsWith("/plots/") || req.url.startsWith("/trading/")) && req.url !== "/api/privacy/contact")
        headers.set("Cookie",sessionCookie);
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
        const checkLogo = size => waitFor(`document.querySelector('header img')?.naturalWidth > 0 &&
            document.querySelector('header img').width === ${size}`);
        await command("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<600});
        env.NCAM_ACCESS_MODE = "closed";
        env.NCAM_VERSION = {id:crypto.randomUUID()};
        sessionCookie = undefined;
        delete env.PRIVACY_CONTACT_EMAIL;
        const before = reveals;
        await command("Page.navigate",{url:site + "/"});
        await waitFor("document.querySelector('#welcome')?.hidden === false");
        await checkLogo(72);
        assert.ok(await evaluate(`document.querySelector('#login').disabled &&
            getComputedStyle(document.querySelector('.privacy-link')).fontSize === '12px' &&
            document.querySelector('.privacy-link').getBoundingClientRect().top >
                document.querySelector('#login').getBoundingClientRect().bottom &&
            document.documentElement.scrollWidth <= innerWidth`));
        await evaluate("document.cookie='fixture=private; Path=/'; document.querySelector('.privacy-link').focus()");
        for (const type of ["keyDown","keyUp"])
            await command("Input.dispatchKeyEvent",{type,key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        await waitFor("location.pathname === '/privacy' && document.querySelector('#reveal')?.disabled === false");
        await checkLogo(60);
        assert.equal(reveals,before);
        assert.ok(await evaluate("!document.querySelector('a[href^=mailto]') && document.documentElement.scrollWidth <= innerWidth"));
        await evaluate("document.querySelector('#reveal').click()");
        await waitFor("document.querySelector('#contact').textContent.includes('unavailable') && !document.querySelector('#reveal').disabled");
        await checkLogo(60);
        env.PRIVACY_CONTACT_EMAIL = email;
        await evaluate("document.querySelector('#reveal').click(); document.querySelector('#reveal').click()");
        await waitFor("document.activeElement.href === 'mailto:" + email + "'");
        assert.equal(reveals,before+2);
        assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"));
        env.NCAM_ACCESS_MODE = "owner_only";
        env.NCAM_VERSION = {id:crypto.randomUUID()};
        await evaluate("document.querySelector('.back').click()");
        await waitFor("document.querySelector('#login')?.disabled === false && document.querySelector('.privacy-link').offsetWidth > 0");
        await checkLogo(72);
        const layout = `document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector('.privacy-link').offsetWidth > 0`;
        assert.ok(await evaluate(`document.querySelector('#test-secret').type === 'password' && document.querySelector('#gate').offsetWidth > 0`));
        const restricted = `document.querySelector('#owner-testing')?.offsetWidth > 0 &&
            document.querySelector('form').offsetWidth === 0`;
        assert.ok(await evaluate(restricted + " && " + layout));
        await evaluate("document.querySelector('#test-secret').value='incorrect'; document.querySelector('#login').click()");
        await waitFor("document.querySelector('[role=status]').textContent.includes('Sign-in unavailable')");
        assert.ok(await evaluate("!document.querySelector('#test-secret').value && !location.search"));
        const ordinary = "100000000000000002";
        const failure = await signIn(ordinary);
        assert.equal(failure,"/#signin-failed");
        // Force a new document even for a same-page failure fragment.
        await command("Page.navigate",{url:"about:blank"});
        await command("Page.navigate",{url:site + failure});
        await waitFor("document.querySelector('[role=status]')?.textContent.includes('Discord sign-in failed')");
        assert.ok(await evaluate(restricted + " && !location.hash"));
        assert.equal(await signIn(env.OWNER_DISCORD_ID),"/");
        if (width === 1280) seedMembers();
        await command("Page.navigate",{url:site + "/"});
        await waitFor("document.querySelector('#admin')?.offsetWidth > 0");
        await waitFor("document.querySelector('#identity img')?.naturalWidth > 0");
        await waitFor("document.querySelector('#registered').textContent === '6'");
        assert.ok(await evaluate(restricted + " && " + layout));
        assert.ok(await evaluate("document.querySelectorAll('#users select').length === 12"));
        assert.ok(await evaluate("document.querySelector('#rail [aria-current]').textContent === 'Administration'"));
        assert.equal(await evaluate("document.querySelectorAll('#rail nav a').length"),4);
        await evaluate("document.querySelector('#toggle').click()");
        assert.ok(await evaluate(width < 801 ? "document.body.classList.contains('drawer')" : "document.body.classList.contains('compact')"));
        if (width === 360 && process.env.NCAM_SCREENSHOTS) {
            const {data} = await command("Page.captureScreenshot",{format:"png"});
            writeFileSync(new URL("../screenshots/menu-360.png",import.meta.url),Buffer.from(data,"base64"));
        }
        await evaluate("document.querySelector('#toggle').click()");
        if (process.env.NCAM_SCREENSHOTS) {
            const height = await evaluate("document.documentElement.scrollHeight");
            const {data} = await command("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,
                clip:{x:0,y:0,width,height,scale:1}});
            writeFileSync(new URL("../screenshots/owner-"+width+".png",import.meta.url),Buffer.from(data,"base64"));
        }
        await evaluate("document.querySelector('[data-status=Pending]').click()");
        await waitFor("document.querySelectorAll('#users article').length === 2");
        await evaluate("document.querySelector('[data-status=Approved]').click()");
        await waitFor("document.querySelectorAll('#users article').length === 4");
        await evaluate("document.querySelector('#search').value='FOX'; document.querySelector('#search').dispatchEvent(new Event('input'))");
        await waitFor("document.querySelectorAll('#users article').length === 1 && document.querySelector('#users strong').textContent === 'CopperFox'");
        for (const level of ["Editor","No access","Viewer"]) {
            await evaluate("document.querySelector('select').value='"+level+"'; document.querySelector('select').dispatchEvent(new Event('change'))");
            await waitFor("!document.querySelector('#admin').inert && document.querySelector('select').value === '"+level+"'");
        }
        // Confirm only actions against the synthetic pending member.
        await evaluate("window.confirm = message => message.includes('Birchwood')");
        await evaluate("document.querySelector('#search').value='Birch'; document.querySelector('#filters button').click()");
        await waitFor("document.querySelector('#users strong')?.textContent === 'Birchwood'");
        for (const [action,approved,pending] of [["Approve",5,1],["Revoke",4,2],["Reject",4,1]]) {
            await evaluate("document.querySelector('."+action+"').click()");
            await waitFor("document.querySelector('#approved').textContent === '"+approved+"' && document.querySelector('#pending').textContent === '"+pending+"' && document.querySelector('#registered').textContent === '"+(approved+pending)+"'");
        }
        env.DB.sql.prepare("INSERT INTO users VALUES(?,?,?,'Pending',?,?)")
            .run(random(),randomBytes(32).toString("hex"),"Birchwood",random(),1);
        await evaluate("document.querySelector('#toggle').click()");
        await evaluate("document.querySelector('#rail a[href*=trading]').click()");
        await waitFor("location.pathname === '/trading/' && document.querySelector('#rail [aria-current]')?.textContent.includes('Trading Centre')");
        if (width === 1280) {
            assert.ok(await evaluate("document.body.classList.contains('compact')"));
            await evaluate("document.querySelector('#toggle').click()");
        }
        assert.ok(await evaluate("document.querySelector('main').textContent.includes('Coming soon') && document.documentElement.scrollWidth <= innerWidth"));
        if (process.env.NCAM_SCREENSHOTS) {
            const {data} = await command("Page.captureScreenshot",{format:"png"});
            writeFileSync(new URL("../screenshots/trading-"+width+".png",import.meta.url),Buffer.from(data,"base64"));
        }
        if (width === 360) await evaluate("document.querySelector('#toggle').click()");
        await evaluate("document.querySelector('#signout').click()");
        await waitFor("document.querySelector('#login')?.disabled === false");
        env.NCAM_ACCESS_MODE = "public";
        env.NCAM_VERSION = {id:crypto.randomUUID()};
        await command("Page.navigate",{url:site + "/"});
        await waitFor("document.querySelector('#login')?.disabled === false");
        await checkLogo(72);
        assert.ok(await evaluate("document.querySelector('#owner-testing').hidden && " + layout));
        assert.equal(await signIn(ordinary),"/");
        await command("Page.navigate",{url:site + "/"});
        await waitFor("document.querySelector('#username')?.offsetWidth > 0");
        await checkLogo(60);
        assert.ok(await evaluate("document.querySelector('#admin').hidden && " + layout));
        // A mixed-grant synthetic account exercises navigation through the real session route.
        const identity = await identityContext(env.IDENTITY_HMAC_SECRET,env.OWNER_DISCORD_ID);
        const id = random();
        env.DB.sql.prepare("INSERT INTO users VALUES(?,?,?,'Approved',?,?)")
            .run(id,await identity.derive(ordinary),"MixedGrants",random(),1);
        const grant = env.DB.sql.prepare("INSERT INTO grants VALUES(?,?,?)");
        grant.run(id,"ncme","Viewer");
        grant.run(id,"ncpa","Editor");
        await command("Page.navigate",{url:site + "/"});
        await waitFor("document.querySelectorAll('#modules button').length === 2");
        assert.equal(await evaluate("Array.from(document.querySelectorAll('#modules button'),b=>b.textContent).join('|')"),
            "Market Exchange · Viewer|Plot Arrangement · Editor");
        assert.ok(await evaluate("document.querySelector('#admin').hidden && " + layout));
        assert.equal(await evaluate("document.querySelectorAll('#rail nav a').length"),3);
        assert.ok(await evaluate("!document.querySelector('#rail a[href*=trading]') && !document.querySelector('#rail').textContent.includes('Administration')"));
        await evaluate("document.querySelector('#modules button').click()");
        await waitFor("location.pathname === '/market/' && state.panels.length === 4 && state.panels.every(p => p.chart instanceof Chart)");
        await waitFor("document.querySelector('.history-panel .commodity-icon use')?.getBBox().width > 0");
        assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"));
        await command("Page.bringToFront");
        const painted = `state.panels.every(({chart}) => chart.width > 0 && chart.height > 0 &&
            chart.ctx.getImageData(0,0,chart.width,chart.height).data.some(value => value > 0))`;
        await waitFor(painted);
        if (process.env.MARKET_SCREENSHOTS) {
            const height = width >= 1000 ? 1530 : await evaluate("document.documentElement.scrollHeight");
            await command("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
            await delay(500);
            await waitFor(painted);
            const {data} = await command("Page.captureScreenshot",{format:"png"});
            writeFileSync(new URL("../screenshots/market-"+width+".png",import.meta.url),Buffer.from(data,"base64"));
            await command("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<600});
        }
        await evaluate("document.querySelector('[data-range=all]').click()");
        assert.ok(await evaluate("state.panels[0].range === 'all' && state.panels[1].range === '30'"));
        await evaluate("document.querySelector('[data-tab=items]').click()");
        await waitFor("document.querySelector('#market-table-body tr')?.offsetWidth > 0");
        await evaluate("document.querySelector('[data-tab=trending]').click()");
        await waitFor("document.querySelector('#most-traded')?.offsetWidth > 0 && document.querySelector('#most-traded').textContent.includes('Iron')");
        await evaluate("document.querySelector('#calculator-toggle').click()");
        await evaluate("document.querySelector('#calculator-quantity').value=128; document.querySelector('#calculator-quantity').dispatchEvent(new Event('input'))");
        assert.ok(await evaluate("document.querySelector('#calculator-total').textContent === formatNumber(19835 / 1568 * 128,4) + ' GN'"));
        assert.ok(await evaluate("document.querySelector('#rail [aria-current]').textContent.includes('Market Exchange')"));
        await evaluate("document.querySelector('#bar a').click()");
        await waitFor("location.pathname === '/' && document.querySelectorAll('#modules button').length === 2");
        await evaluate("document.querySelector('#modules button:last-child').click()");
        await waitFor("document.querySelector('#role')?.textContent === 'Editor'");
        await waitFor("document.querySelector('canvas').getContext('2d').getImageData(0,0,100,100).data.some(v=>v>0)");
        assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"));
        const canvasLeft = await evaluate("document.querySelector('canvas').getBoundingClientRect().left");
        const mouse = (type,x) => command("Input.dispatchMouseEvent",{
            type,x:canvasLeft+x,y:260,button:"left",buttons:type === "mouseReleased" ? 0 : 1,clickCount:1
        });
        await mouse("mousePressed",120);
        const start = await evaluate("document.querySelector('#block').textContent");
        await mouse("mouseMoved",185);
        await mouse("mouseReleased",185);
        assert.ok(await evaluate("document.querySelector('#clear').disabled"));
        await mouse("mousePressed",120);
        await mouse("mouseReleased",120);
        assert.notEqual(await evaluate("document.querySelector('#block').textContent"),start);
        assert.ok(await evaluate("document.querySelector('#result').textContent.startsWith('Chunk ')"));
        await evaluate("document.querySelector('#home').click()");
        await evaluate("document.querySelector('#draft').click()");
        await waitFor("document.querySelector('#draft').getAttribute('aria-pressed') === 'true'");
        const key = async key => evaluate("document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown',{key:'"+key+"'}))");
        for (const k of ["Enter","ArrowRight","Enter","ArrowRight","Enter","ArrowUp","Enter"])
            await key(k);
        assert.equal(await evaluate("document.querySelector('#result').textContent"),"4 chunks · 1024 blocks²");
        if (process.env.PLOT_SCREENSHOTS) {
            await delay(350);
            const height = await evaluate("document.documentElement.scrollHeight");
            const {data} = await command("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,
                clip:{x:0,y:0,width,height,scale:1}});
            writeFileSync(new URL("../screenshots/plots-"+width+".png",import.meta.url),Buffer.from(data,"base64"));
        }
        await key("Enter");
        assert.ok(await evaluate("document.querySelector('#result').textContent.startsWith('3 chunks')"));
        for (const id of ["territory","grid","zones","plus","minus","home","clear"])
            await evaluate("document.querySelector('#"+id+"').click()");
        assert.ok(await evaluate("!document.querySelector('input:checked') && document.querySelector('#clear').disabled"));
        await evaluate("document.querySelector('#bar a').click()");
        await waitFor("location.pathname === '/' && document.querySelectorAll('#modules button').length === 2");
        env.DB.sql.prepare("DELETE FROM users WHERE id=?").run(id);
        await evaluate("document.querySelector('#modules button').click()");
        await waitFor("document.querySelector('#welcome')?.hidden === false && !document.querySelector('#modules button')");
        await send("Target.closeTarget",{targetId});
        console.log("PASS NCAM privacy, closed, restricted login/denial/owner and public login/registration, NCME, NCTC and NCPA",width);
    }
} finally {
    close();
    server.close();
    env.DB.sql.close();
}
