import {memoryBucket,seedTerrain} from "./terrain-store.mjs";
import {fixture as terrainFixture} from "./terrain-fixture.mjs";
import {members} from "./members.mjs";
import {buildMarket} from "../build-market.mjs";
import {identityContext} from "../identity.mjs";
// Run from tests/browser_ci.py. Only the test adapter maps loopback to the Worker's origin.
import {seedRoster} from "./db.mjs";
import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import {launch} from "../../tests/chrome-pipe.mjs";
import {origin,random} from "../security.mjs";
import worker from "../worker.mjs";
import {database} from "./db.mjs";

const [binary,profile] = process.argv.slice(2);
buildMarket();
const fixture = readFileSync(profile + "/data/market.json");
globalThis.fetch = async url => {
    assert.equal(url,"https://heavy-metalist.github.io/NCAM/data/market.json");
    return new Response(fixture,{headers:{"Content-Type":"application/json"}});
};
const email = "test." + "a".repeat(55) + "@example.invalid";
const types = {webp:"image/webp",png:"image/png",html:"text/html",js:"text/javascript",svg:"image/svg+xml",css:"text/css"};
const env = {NCPE_TERRAIN_ENABLED:"true",TERRAIN:memoryBucket(),NCAM_ACCESS_MODE:"closed",NCAM_VERSION:{id:crypto.randomUUID()}, DB:database(), DISCORD_CLIENT_ID:"100000000000000003",
    DISCORD_CLIENT_SECRET:"fixture",OWNER_DISCORD_ID:"100000000000000004",
    OWNER_TEST_SECRET:randomBytes(32).toString("hex"),
        IDENTITY_HMAC_SECRET:randomBytes(32).toString("hex"),
    ASSETS:{fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/plots/terrain.png") return new Response(terrainFixture(),{headers:{"Content-Type":"image/png"}});
        const name = path.endsWith("/") ? path+"index.html" : path === "/privacy" ? "/privacy.html" : path;
        const body = readFileSync(new URL("../public" + name,import.meta.url));
        return new Response(body,{headers:{"Content-Type":types[name.split(".").at(-1)]}});
    }}};
await seedTerrain(env,terrainFixture(),-2624,14048);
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
let deletions = 0;
let reveals = 0;
const server = createServer(async (req,res) => {
    if (req.url === "/api/delete") deletions++;
    const headers = new Headers(req.headers);
    if (sessionCookie) headers.set("CF-Connecting-IP",createHash("sha256").update(sessionCookie).digest("hex"));
    if (headers.get("referer")?.startsWith(site+"/")) headers.set("referer",origin+"/");
    if (headers.get("origin") === site) headers.set("origin",origin);
    if (req.url === "/api/privacy/contact") {
        reveals++;
        assert.ok(!headers.has("cookie") && !headers.has("x-ncam-csrf"));
    }
    if (sessionCookie && (req.url === "/ncpe-logo.png" || req.url.startsWith("/api/") || req.url.startsWith("/market/") || req.url.startsWith("/plots/") || req.url.startsWith("/trading/")) && req.url !== "/api/privacy/contact")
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
        // Each viewport exercises a complete login and navigation suite.
        // Keep its synthetic accounts and protected asset request budget independent.
        if (width === 360) {
            env.DB.sql.close();
            env.DB = database();seedRoster(env.DB.sql,["River_01","Oak","Birch","New_Oak","East_02"]);env.TERRAIN=memoryBucket();await seedTerrain(env,terrainFixture(),-2624,14048);
        }
        if(width===1280)seedRoster(env.DB.sql,["River_01","Oak","Birch","New_Oak","East_02"]);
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
        env.DB.sql.prepare("UPDATE maintenance SET release=?").run(env.NCAM_VERSION.id);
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
        env.DB.sql.prepare("UPDATE maintenance SET release=?").run(env.NCAM_VERSION.id);
        env.DB.sql.prepare("INSERT INTO owner_window VALUES(1,?,600,unixepoch()+600)").run(env.NCAM_VERSION.id);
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
        await waitFor(restricted + " && !location.hash");
        assert.equal(await signIn(env.OWNER_DISCORD_ID),"/");
        seedMembers();
        await command("Page.navigate",{url:site + "/"});
        await waitFor("document.querySelector('#admin')?.offsetWidth > 0");
        await waitFor("document.querySelector('#identity img')?.naturalWidth > 0");
        await waitFor("document.querySelector('#registered').textContent === '6'");
        assert.ok(await evaluate(restricted + " && " + layout));
        await evaluate("document.querySelector('#herald').open=true");
        await waitFor("document.querySelector('#sync-state').textContent.includes('Disabled')");
        assert.ok(await evaluate(layout));
        await evaluate("document.querySelector('#herald').open=false");
        assert.ok(await evaluate("document.querySelectorAll('#users select').length === 12"));
        assert.ok(await evaluate("document.querySelector('#rail [aria-current]').textContent === 'Administration'"));
        assert.equal(await evaluate("document.querySelectorAll('#rail nav a').length"),4);
        await evaluate("document.querySelector('#toggle').click()");
        assert.ok(await evaluate(width < 801 ? "document.body.classList.contains('drawer')" : "document.body.classList.contains('compact')"));
        assert.ok(await evaluate("!document.querySelector('#member-account') && !document.querySelector('#erase')"));
        await waitFor("document.querySelector('#rail .ncme-logo')?.naturalWidth > 0 && document.querySelector('#rail .ncme-logo').width === 28");
        await waitFor("document.querySelector('#rail .ncpa-logo')?.naturalWidth === 1254 && document.querySelector('#rail .ncpa-logo').width === 28");
        await waitFor("document.querySelector('#rail .nctc-logo')?.naturalWidth === 1024");
        assert.ok(await evaluate("document.querySelector('#rail .nctc-logo').offsetWidth === 28"));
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
        await evaluate("window.confirm = () => {throw Error('native dialog')}");
        await evaluate("document.querySelector('#search').value='Birch'; document.querySelector('#filters button').click()");
        await waitFor("document.querySelector('#users strong')?.textContent === 'Birchwood'");
        for (const [action,approved,pending] of [["Approve",5,1],["Revoke",4,2],["Reject",4,1]]) {
            await evaluate("document.querySelector('."+action+"').click()");
            if (action!=="Approve") await evaluate("document.querySelector('.ncam-decision button:last-child').click()");
            await waitFor("document.querySelector('#approved').textContent === '"+approved+"' && document.querySelector('#pending').textContent === '"+pending+"' && document.querySelector('#registered').textContent === '"+(approved+pending)+"'");
        }
        env.DB.sql.prepare("INSERT INTO users VALUES(?,?,?,'Pending',?,?)")
            .run(random(),randomBytes(32).toString("hex"),"Birchwood",random(),1);
        await evaluate("document.querySelector('#toggle').click()");
        await evaluate("document.querySelector('#rail a[href*=trading]').click()");
        await waitFor("location.pathname === '/trading/' && document.querySelector('#rail [aria-current]')?.textContent.includes('Trading Company')");
        if (width === 1280) {
            assert.ok(await evaluate("document.body.classList.contains('compact')"));
            await evaluate("document.querySelector('#toggle').click()");
        }
        await waitFor("document.querySelector('main .nctc-logo')?.naturalWidth === 1024");
        assert.ok(await evaluate(`(() => {
            const logo = document.querySelector("main .nctc-logo").getBoundingClientRect();
            const main = document.querySelector("main").getBoundingClientRect();
            return logo.width === ${width === 1280 ? 420 : 312} && logo.width === logo.height
                && Math.abs(logo.left + logo.width/2 - main.left - main.width/2) < 1
                && document.querySelector("main h1").textContent === "New Constance Trading Company";
        })()`));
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
        env.DB.sql.prepare("UPDATE maintenance SET release=?").run(env.NCAM_VERSION.id);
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
        async function capture(name) {
            if (!process.env.NCAM_SCREENSHOTS) return;
            const height = await evaluate(name === "delete" ? "innerHeight" : "document.documentElement.scrollHeight");
            const {data} = await command("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,
                clip:{x:0,y:0,width,height,scale:1}});
            writeFileSync(new URL("../screenshots/"+name+"-"+width+".png",import.meta.url),Buffer.from(data,"base64"));
        }
        const ids = ["ncme","nctc","ncpa"];
        for (const mask of [0,1,2,3,4,6,5,7,5]) {
            if (mask === 7) {
                // Add Trading last to an account already holding Market and Plot grants.
                grant.run(id,"nctc","Viewer");
            } else {
                env.DB.sql.prepare("DELETE FROM grants WHERE user_id=?").run(id);
                for (let i=2;i>=0;i--) if (mask & (1<<i)) grant.run(id,ids[i],i===2?"Editor":"Viewer");
            }
            const expected = ids.filter((_,i) => mask & (1<<i));
            await command("Page.navigate",{url:site + "/"});
            if (expected.includes("ncpa")) await waitFor("document.querySelector('#modules .ncpa-logo')?.naturalWidth === 1254 && document.querySelector('#modules .ncpa-logo').width === 56");
            await waitFor("document.querySelector('.member-home') && document.querySelectorAll('#modules button').length === "+expected.length);
            assert.equal(await evaluate("Array.from(document.querySelectorAll('#modules button'),b=>b.dataset.module).join()"),expected.join());
            assert.equal(await evaluate("document.querySelector('#account h1').textContent"),"Welcome, MixedGrants.");
            assert.equal(await evaluate("document.querySelector('#greeting').textContent"),
                "Welcome to the collective information matrix, where knowledge empowers progress and possibilities are limitless.");
            assert.ok(await evaluate("!document.querySelector('[role=status]').textContent && document.documentElement.scrollWidth <= innerWidth"));
            assert.equal(await evaluate("!!document.querySelector('#modules .ncme-logo')"),expected.includes("ncme"));
            if (mask !== 7) continue;
            await waitFor("document.querySelector('#modules .ncme-logo')?.naturalWidth > 0 && document.querySelector('#modules .ncme-logo').width === 56");
            await waitFor("document.querySelector('#modules .nctc-logo')?.naturalWidth === 1024 && document.querySelector('#modules .nctc-logo').width === 56");
            await capture("member");
            await evaluate("document.querySelector('#member-account > button').focus()");
            async function press(key) {
                for (const type of ["keyDown","keyUp"]) await command("Input.dispatchKeyEvent",{type,key});
            }
            await press("ArrowDown");
            assert.equal(await evaluate("document.activeElement.id"),"erase");
            await press("ArrowDown");
            assert.equal(await evaluate("document.activeElement.id"),"signout");
            await press("Escape");
            assert.ok(await evaluate("document.activeElement.matches('#member-account > button') && document.querySelector('#account-options').hidden"));
            await evaluate("document.querySelector('#member-account > button').click()");
            assert.ok(await evaluate("document.querySelector('#account-options').innerText.includes('Approved')"));
            await capture("account");
            await evaluate("document.querySelector('#greeting').click()");
            assert.ok(await evaluate("document.querySelector('#account-options').hidden"));
            const openDialog = "document.querySelector('#member-account > button').click(); document.querySelector('#erase').click()";
            await evaluate(openDialog);
            assert.ok(await evaluate("document.querySelector('#delete-profile:modal') && document.activeElement.textContent === 'Cancel'"));
            assert.ok(await evaluate("document.querySelector('#delete-profile button:last-child').disabled"));
            await capture("delete");
            await press("Tab");
            assert.ok(await evaluate("document.activeElement.matches('#delete-profile input')"));
            await evaluate("document.activeElement.click()");
            assert.ok(await evaluate("!document.querySelector('#delete-profile button:last-child').disabled"));
            await press("Escape");
            await waitFor("!document.querySelector('#delete-profile') && document.activeElement.matches('#member-account > button')");
            await evaluate(openDialog);
            assert.ok(await evaluate("!document.querySelector('#delete-profile input').checked && document.querySelector('#delete-profile button:last-child').disabled"));
            await evaluate("document.querySelector('#delete-profile button').click()");
            await waitFor("!document.querySelector('#delete-profile') && document.activeElement.matches('#member-account > button')");
            assert.equal(deletions,0);
            await evaluate("document.querySelector('#modules [data-module=nctc]').click()");
            await waitFor("location.pathname === '/trading/' && !!document.querySelector('#member-account')");
        }
        assert.equal(await evaluate("Array.from(document.querySelectorAll('#modules small'),s=>s.textContent).join()"),"Viewer,Editor");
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
        await waitFor("document.querySelector('#role')?.textContent === 'Editor' && !document.querySelector('#draft').hidden");
        assert.ok(await evaluate("!document.querySelector('#terrain-region[data-extents], #terrain-synthetic, #terrain-demo, option[value^=preview-]')"));
        await waitFor("document.querySelector('canvas').getContext('2d').imageSmoothingEnabled === false && document.querySelector('#terrain').checked");
        assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"));
        assert.equal(await evaluate("document.querySelector('#block').textContent"),"X -2216   Z 14456");
        await waitFor(`(() => {
            const c = document.querySelector("canvas");
            const ctx = c.getContext("2d");
            const scale = Math.min(c.clientWidth,c.clientHeight)/816;
            const points = [[-400,-400,39], [400,-400,83], [-400,400,36], [400,400,52]];
            return points.every(([dx,dz,red]) => {
                const x = c.width*(0.5+dx*scale/c.clientWidth);
                const y = c.height*(0.5+dz*scale/c.clientHeight);
                return ctx.getImageData(x,y,1,1).data[0] === red;
            });
        })()`);
        // Exercise the protected page without the local preview adapter.
        await evaluate(`(() => {
            const select=document.querySelector("#terrain-region");
            const canvas=document.querySelector("canvas"), ctx=canvas.getContext("2d"), scale=ctx.scale;
            ctx.scale=function(x,y){ window.cameraStep=x; return scale.call(this,x,y); };
            window.cameraFits=blocks=>Math.abs(cameraStep/16-Math.min(canvas.clientWidth,canvas.clientHeight)/blocks)<1e-8;
            window.chooseCamera=value=>{ select.value=value; select.dispatchEvent(new Event("change")); };
        })()`);
        assert.equal(await evaluate("document.querySelector('#terrain-region option[value=expanded]')?.text"),"Expanded · 100 × 100 chunks");
        await evaluate("chooseCamera('expanded')");
        await waitFor("window.cameraStep && cameraFits(1600) && document.querySelector('#block').textContent==='X -2224   Z 14448'");
        await evaluate("chooseCamera('home')");
        await waitFor("cameraFits(816) && document.querySelector('#block').textContent==='X -2216   Z 14456'");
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
        await key("Enter");
        assert.ok(await evaluate("document.querySelector('#result').textContent.startsWith('3 chunks')"));
        const tap = selector => evaluate("document.querySelector('"+selector+"').click()");
        const result = () => evaluate("document.querySelector('#result').textContent");
        await tap("#inspect");
        await key("Enter");
        assert.ok(!(await result()).startsWith("3 chunks"));
        await evaluate("document.dispatchEvent(new Event('visibilitychange'))");
        await waitFor("document.querySelector('#eligible').options.length===5");
        await tap("#draft");
        assert.ok((await result()).startsWith("3 chunks"));
        await tap("#undo");
        assert.ok((await result()).startsWith("4 chunks"));
        await tap("#cancel");
        const right = (type,x,shift=false) => command("Input.dispatchMouseEvent",{
            type,x:canvasLeft+x,y:270,button:"right",buttons:type==="mouseReleased" ? 0 : 2,
            modifiers:shift ? 8 : 0,clickCount:1
        });
        await right("mousePressed",135);
        await right("mouseReleased",135);
        assert.ok(await evaluate("document.querySelector('#menu').innerText.includes('Start selection')"));
        await command("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape"});
        assert.ok(await evaluate("document.activeElement===document.querySelector('canvas')"));
        const sweep = async shift => {
            await right("mousePressed",120,shift);
            await right("mouseMoved",230,shift);
            await right("mouseReleased",120,shift);
        };
        await sweep(true);
        assert.ok(await evaluate("document.querySelector('#actions').hidden && document.querySelector('#draft').getAttribute('aria-pressed')==='false'"));
        await sweep(false);
        const strokeResult = await result();
        assert.ok(parseInt(strokeResult)>5);
        await sweep(true);
        assert.equal(await result(),"0 chunks · 0 blocks²");
        for (const k of ["z","y","z"]) {
            await command("Input.dispatchKeyEvent",{type:"keyDown",key:k,modifiers:2});
            assert.equal(await result(),k==="y" ? "0 chunks · 0 blocks²" : strokeResult);
        }
        await tap("#cancel");
        assert.equal(await evaluate("document.querySelector('#draft').textContent"),"Edit Claim");
        if (width===1280) {
            const [x,y]=JSON.parse(await evaluate("JSON.stringify(((r)=>[r.x+10,r.y+10])(document.querySelector('#expand').getBoundingClientRect()))"));
            for(const type of ["mousePressed","mouseReleased"])
                await command("Input.dispatchMouseEvent",{type,x,y,button:"left",clickCount:1});
            await waitFor("document.documentElement.classList.contains('map-full') && !document.querySelector('#shell').offsetWidth");
            await tap("#expand");
            await waitFor("!document.fullscreenElement && !document.documentElement.classList.contains('map-full')");
            await command("Input.dispatchMouseEvent",{type:"mouseWheel",x:canvasLeft+160,y:260,deltaX:0,deltaY:-90});
            await waitFor("!cameraFits(816)");
            await tap("#home");
        }
        if (width===360) {
            await command("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:3});
            await evaluate("document.documentElement.requestFullscreen=undefined");
            await tap("#expand");
            await waitFor("document.querySelector('canvas').clientHeight===800 && !document.querySelector('#plus').offsetWidth && !document.querySelector('#minus').offsetWidth");
            await tap("#tools");
            await waitFor("document.querySelector('#menu').innerText.includes('Zoom in')");
            await evaluate("Array.from(document.querySelectorAll('#menu button')).find(b=>b.textContent==='Zoom in').click()");
            await waitFor("!cameraFits(816)");
            await tap("#home");
            await waitFor("cameraFits(816)");
            const touch=(type,...xs)=>command("Input.dispatchTouchEvent",{type,touchPoints:xs.map((x,id)=>({x,y:320,id}))});
            const pan=async()=>{
                await touch("touchStart",110);
                await touch("touchMove",150);
                await touch("touchEnd");
            };
            await pan();
            await key("ArrowUp"); await key("ArrowDown");
            assert.ok(await evaluate("document.querySelector('#block').textContent.startsWith('X -2307')"));
            await tap("#home");
            await tap("#panel");
            await tap("#draft");
            await key("Enter");
            const before=await result();
            await tap("#panel");
            await waitFor("document.querySelector('canvas').clientHeight===800 && cameraFits(816)");
            // A partial paint stroke must be rolled back as soon as the second finger lands.
            await touch("touchStart",80);
            await touch("touchMove",110);
            await touch("touchStart",110,190);
            await touch("touchMove",70,230);
            await waitFor("Math.abs(cameraStep-2*360*16/816)<0.01");
            assert.equal(await evaluate("document.querySelector('#block').textContent"),"X -2284   Z 14274");
            await touch("touchMove",140,160);
            await waitFor("cameraFits(816)");
            await touch("touchCancel");
            await touch("touchStart",148,152);
            await touch("touchMove",10,330);
            await waitFor("cameraStep===160");
            await touch("touchEnd");
            await tap("#subtract");
            await command("Emulation.setDeviceMetricsOverride",{width:844,height:390,mobile:true,deviceScaleFactor:1});
            await waitFor("document.querySelector('canvas').clientHeight===390 && cameraStep===160");
            await tap("#panel");
            await waitFor("document.querySelector('#inspector').offsetWidth && document.documentElement.scrollWidth<=844 && document.querySelector('#expand').getBoundingClientRect().right<=844");
            await tap("#expand");
            await command("Emulation.setDeviceMetricsOverride",{width,height:800,mobile:true,deviceScaleFactor:1});
            await waitFor("!document.documentElement.classList.contains('map-full') && document.querySelector('#subtract').getAttribute('aria-pressed')==='true' && cameraStep===160");
            await tap("#undo");
            assert.ok((await result()).startsWith("0 chunks"));
            await tap("#redo");
            assert.equal(await result(),before);
            await tap("#cancel");
            await tap("#home");
            await waitFor("cameraFits(816)");
            await evaluate("scrollTo(0,0)");
            await tap("#draft");
            assert.ok(await evaluate("document.querySelector('#add').getAttribute('aria-pressed')==='true'"));
            for (const [type,x] of [["touchStart",120],["touchMove",200],["touchEnd",0]])
                await command("Input.dispatchTouchEvent",{type,touchPoints:x ? [{x:canvasLeft+x,y:270}] : []});
            await waitFor("parseInt(document.querySelector('#result').textContent)>5");
            await tap("#cancel");
            await command("Emulation.setTouchEmulationEnabled",{enabled:false});
        }
        await tap("#home");
        await tap("#draft");
        for (const k of ["Enter","ArrowRight","Enter","ArrowRight","Enter","ArrowUp","Enter","ArrowLeft","Enter","ArrowLeft","Enter","ArrowUp","Enter"])
            await key(k);
        await tap("#save");
        const submit = async (name,kind) => {
            await evaluate("document.querySelector('#name').value="+JSON.stringify(name)+";document.querySelector('#kind').value="+JSON.stringify(kind));
            await tap("#confirm");
            await waitFor("document.querySelector('#result').textContent.startsWith("+JSON.stringify(name)+")");
        };
        const privateOptions = "Array.from(document.querySelector('#kind').options).filter(o=>['private','taken'].includes(o.value)).map(o=>o.text).join('|')";
        assert.equal(await evaluate(privateOptions),"Private");
        assert.ok(await evaluate("document.querySelector('#kind').value==='private' && document.activeElement.id==='first-resident'"));
        await evaluate("document.querySelector('#kind').value='public';document.querySelector('#kind').dispatchEvent(new Event('change'))");
        await evaluate("document.querySelector('#name').value='<invalid>'");
        await tap("#confirm");
        assert.ok(await evaluate("document.querySelector('dialog').open && !!document.querySelector('#failure').textContent"));
        const longName = "King's_House/West;".padEnd(64,"W");
        await submit(longName,"public");
        // Verify actual canvas text and screen-space type at maximum zoom.
        await evaluate(`(() => {
            const ctx = document.querySelector("canvas").getContext("2d");
            const original = ctx.fillText;
            window.drawn = [];
            ctx.fillText = function(text,...args) {
                window.drawn.push([text,this.font]);
                return original.call(this,text,...args);
            };
            for (let i=0;i<18;i++) document.querySelector("#plus").click();
        })()`);
        await waitFor("window.drawn.some(([s,f])=>s==='Public land' && f.includes('12px'))");
        assert.ok(await evaluate("!window.drawn.some(([s])=>s.includes('WW'))"));
        await evaluate("delete document.querySelector('canvas').getContext('2d').fillText");
        for (let i=0;i<18;i++) await tap("#minus");
        assert.ok((await result()).includes("Public land"));
        const tool = async title => {
            await tap("#tools");
            await evaluate("Array.from(document.querySelectorAll('#menu button')).find(b=>b.textContent==='"+title+"').click()");
        };
        await tool("Change plot type");
        assert.ok(await evaluate("document.querySelector('#kind').value==='public' && document.querySelector('#household').hidden"));
        assert.equal(await evaluate(privateOptions),"Private");
        await evaluate("document.querySelector('#kind').value='private';document.querySelector('#kind').dispatchEvent(new Event('change'))");
        await tap("#confirm");
        assert.ok(await evaluate("document.activeElement.id==='first-resident' && document.querySelector('#name').disabled"));
        await evaluate("document.querySelector('#first-resident').value='River_01'");
        await tap("#confirm");
        await waitFor("document.querySelector('#assigned').textContent==='River_01'");
        assert.ok((await result()).startsWith(longName+"\nPrivate"));
        assert.ok(await evaluate("!Array.from(document.querySelector('#eligible').options).some(o=>o.value==='River_01')"));
        await tap("#manage");
        await evaluate("document.querySelector('#resident').value='i'; document.querySelector('#resident').dispatchEvent(new Event('input',{bubbles:true}))");
        assert.ok(await evaluate(`!document.querySelector('#eligible option[value="River_01"]') &&
            document.querySelector('#eligible option[value="Birch"]')?.label==='Birch · 0 claims'`));
        await evaluate("document.querySelector('#resident').value='Oak'");
        await tap("#assignment button");
        await waitFor("document.querySelector('#assigned').textContent.includes('Oak')");
        for (const count of [1,0]) {
            await tap("#entries button");
            await waitFor("document.querySelectorAll('#entries button').length==="+count);
        }
        await tap("#done");
        await tap("#timeline");
        await waitFor("document.querySelector('#entries').children.length===4");
        await tap("#done");
        await tool("Rename property");
        await submit("Civic Park","landmark");
        await tool("Edit boundaries");
        assert.ok(await evaluate("document.querySelector('#add').getAttribute('aria-pressed')==='true' && document.querySelector('#undo').disabled"));
        assert.ok((await result()).startsWith("7 chunks"));
        await tap("#subtract");
        await key("Enter");
        assert.ok((await result()).startsWith("6 chunks"));
        await evaluate("document.dispatchEvent(new Event('visibilitychange'))");
        await delay(250);
        assert.ok(await evaluate("document.querySelector('#subtract').getAttribute('aria-pressed')==='true'"));
        await tap("#inspect");
        await tap("#draft");
        assert.ok(await evaluate("document.querySelector('#add').getAttribute('aria-pressed')==='true'"));
        await tap("#undo");
        assert.ok((await result()).startsWith("7 chunks"));
        await tap("#redo");
        assert.ok((await result()).startsWith("6 chunks"));
        await key("Enter");
        assert.ok((await result()).startsWith("7 chunks"));
        // Minimum zoom now restores the overview. The draft already extends north.
        await key("ArrowDown");
        await key("Enter");
        await tap("#save");
        assert.ok(await evaluate("document.querySelector('#kind').value==='landmark'"));
        await submit("Civic Park","landmark");
        assert.ok((await result()).includes("8 chunks"));
        await evaluate("document.querySelector('#opacity').value=70;document.querySelector('#opacity').dispatchEvent(new Event('input'))");
        assert.equal(await evaluate("document.querySelector('#percent').textContent"),"70%");
        for (let i=0;i<(width===360 ? 9 : 8);i++) await key("+");
        await key("ArrowDown"); await key("ArrowDown");
        await key("ArrowRight");
        if (process.env.PLOT_SCREENSHOTS) {
            await delay(350);
            const height = await evaluate("document.documentElement.scrollHeight");
            const {data} = await command("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,
                clip:{x:0,y:0,width,height,scale:1}});
            writeFileSync(new URL("../screenshots/plots-"+width+".png",import.meta.url),Buffer.from(data,"base64"));
        }
        await tool("Delete property");
        await tap("#back");
        assert.ok((await result()).includes("Civic Park"));
        await tool("Delete property");
        await tap("#confirm");
        await waitFor("document.querySelector('#result').textContent==='No chunk selected' && !document.querySelector('dialog').open && !document.querySelector('#confirm').disabled");
        await tap("#archive");
        await waitFor("document.querySelector('.archive-link')?.textContent.includes('Civic Park')");
        await evaluate("document.querySelector('#archive-query').value='civic'");
        await tap("#archive-search button");
        await waitFor("!!document.querySelector('.archive-link')");
        await tap(".archive-link");
        await waitFor("document.querySelector('#entries').children.length===4 && document.querySelector('#assignment').hidden");
        await tap("#return-archive");
        await waitFor("!!document.querySelector('.archive-link') && document.querySelector('#archive-query').value==='civic'");
        await tap("#done");
        await tap("#home");
        await tap("#draft");
        await key("Enter");
        await tap("#save");
        await evaluate("document.querySelector('#kind').value='private';document.querySelector('#kind').dispatchEvent(new Event('change'))");
        assert.ok(await evaluate("document.querySelector('#name').disabled && !document.querySelector('#first-resident').checkValidity()"));
        await evaluate("document.querySelector('#first-resident').value='River_01'");
        await tap("#another");
        await evaluate("document.querySelector('#initial-residents .entry:last-child input').value='river_01'");
        await tap("#confirm");
        assert.ok(await evaluate("document.querySelector('#failure').textContent.includes('distinct')"));
        await evaluate("document.querySelector('#initial-residents .entry:last-child input').value='Birch'");
        await tap("#confirm");
        await waitFor("document.querySelector('#result').textContent.startsWith('Residence #1') && document.querySelector('#assigned').textContent==='Birch, River_01'");
        await tool("Rename property");
        assert.ok(await evaluate("document.querySelector('#kind').value==='private' && document.querySelector('#household').hidden"));
        await submit("Harbour House","private");
        await tap("#timeline");
        await waitFor("document.querySelector('#entries').children.length===2 && document.querySelector('#entries').textContent.includes('Residence #1')");
        await tap("#done");
        env.DB.sql.exec("INSERT INTO ncpa_review(property_id,username_key,confirmed) SELECT id,'birch',1 FROM ncpa_properties WHERE name='Harbour House'");
        await evaluate("document.dispatchEvent(new Event('visibilitychange'))");
        await waitFor("document.querySelector('#review-pins button')?.offsetWidth>0");
        await tap("#review-pins button");
        await waitFor("document.querySelector('#review-box').innerText.includes('Birch')");
        await tap("#review-box button:nth-of-type(2)");
        await waitFor("!document.querySelector('#review-pins button') && document.querySelector('#review-box').hidden");
        assert.equal(env.DB.sql.prepare("SELECT protected FROM ncpa_review WHERE username_key='birch'").get().protected,1);
        // Separate the legacy-hold scenario from the compressed editing session's source quota.
        assert.equal(await signIn(ordinary),"/");
        // Reopen on a confirmed final departure. Reclaim itself must stay in-page.
        env.DB.sql.exec(`INSERT INTO ncpa_history(property_id,world,property_name,username,event,occurred,actor_ref,source)
            SELECT p.id,p.world,p.name,r.username,'remove',1,'system','herald'
            FROM ncpa_properties p JOIN ncpa_residents r ON r.property_id=p.id WHERE p.name='Harbour House'`);
        await evaluate("window.beforeDeparture=true");
        await command("Page.reload");
        // Terrain load and API completion can both precede ResizeObserver's first paint.
        await waitFor(`!window.beforeDeparture && document.querySelector('#draft')?.hidden===false &&
            document.querySelector('#terrain').checked && document.querySelector('#block').textContent==='X -2216   Z 14456' &&
            !document.querySelector('canvas').getContext('2d').imageSmoothingEnabled`);
        await evaluate(`window.popups=0; window.alert=window.confirm=()=>++window.popups;
            window.labelsSeen=[];
            const ctx=document.querySelector('canvas').getContext('2d'), draw=ctx.fillText;
            ctx.fillText=function(t,...a){window.labelsSeen.push(t);return draw.call(this,t,...a)};
            for(let i=0;i<18;i++) document.querySelector('#plus').click();
            document.querySelector('canvas').focus()`);
        await key("Enter");
        await waitFor("!document.querySelector('#reclaim').hidden");
        await waitFor("labelsSeen.join('').replaceAll(' ','').includes('HarbourHouse')");
        assert.ok(await evaluate("!labelsSeen.includes('Open')"));
        await evaluate(`window.realFetch=window.fetch; window.attempts=0;
            window.fetch=async()=>{attempts++;return new Response(null,{status:409})};
            document.querySelector('#reclaim').click();
            document.querySelector('#reclaim').click()`);
        await waitFor("document.querySelector('#error').textContent.includes('Property changed')");
        assert.ok(await evaluate("attempts===1 && !labelsSeen.includes('Open') && !document.querySelector('#hold').hidden"));
        await evaluate("window.fetch=realFetch");
        await tap("#reclaim");
        await waitFor("document.querySelector('#reclaim').hidden && !document.querySelector('#manage').hidden && labelsSeen.includes('Open')");
        assert.equal(await evaluate("window.popups"),0);
        assert.ok((await result()).startsWith("Harbour House\nVacant private land"));
        await tap("#manage");
        await evaluate("document.querySelector('#resident').value='New_Oak';labelsSeen.length=0");
        await tap("#assignment button");
        await waitFor("labelsSeen.includes('New_Oak') && document.querySelector('#assigned').textContent==='New_Oak'");
        await tap("#done");
        // Exercise the new picker and directories within the real editor.
        await tap("#home");
        await tap("#draft");
        await key("ArrowRight");
        await key("ArrowRight");
        await key("Enter");
        await tap("#save");
        await tap("#open-vacancy");
        assert.ok(await evaluate("document.querySelector('#occupants').hidden && !document.querySelector('#first-resident').willValidate"));
        await tap("#confirm");
        await waitFor("document.querySelector('#result').textContent.startsWith('Residence #2\\nVacant private land')");
        const search=async(mode,term)=>{
            await evaluate(`document.querySelector('#find').open=true;
                document.querySelector('#search-mode').value=${JSON.stringify(mode)};
                document.querySelector('#search-mode').dispatchEvent(new Event('change'));
                document.querySelector('#plot-query').value=${JSON.stringify(term)};
                document.querySelector('#plot-query').dispatchEvent(new Event('input'))`);
        };
        await search("vacant","DeNcE");
        assert.ok(await evaluate("document.querySelector('#matches button').textContent.includes('Residence #2')"));
        assert.equal(await evaluate("Array.from(document.querySelectorAll('#counts dd'),n=>n.textContent).join()"),"2,1,1,4,0");
        await tap("#home");
        await tap("#matches button");
        assert.equal(await evaluate("document.querySelector('#block').textContent"),"X -2184   Z 14456");
        await tap("#manage");
        await evaluate("document.querySelector('#resident').value='new_OAK'");
        await tap("#assignment button");
        await waitFor("document.querySelector('#assigned').textContent==='New_Oak' && !document.querySelector('#matches button')");
        await tap("#done");
        await search("plots","W_oa");
        assert.equal(await evaluate("document.querySelectorAll('#matches button').length"),2);
        await search("members","W_oa");
        assert.ok(await evaluate("document.querySelector('#matches strong').textContent==='New_Oak · 2 claims'"));
        await tap("#draft");
        await key("ArrowRight");
        await key("Enter");
        await evaluate("document.dispatchEvent(new Event('visibilitychange'))");
        await delay(250);
        assert.ok(await evaluate("document.querySelector('#plot-query').value==='W_oa' && document.querySelector('#search-mode').value==='members' && document.querySelectorAll('#matches button').length===2"));
        await tap("#matches button");
        assert.ok((await result()).startsWith("Harbour House"));
        await tap("#draft");
        assert.ok((await result()).startsWith("1 chunk"));
        await tap("#cancel");
        await tap("#legend summary");
        assert.ok(await evaluate("document.querySelectorAll('#legend li').length===8 && document.documentElement.scrollWidth<=innerWidth"));
        await tap("#clear");
        for (const id of ["terrain","grid","labels","selection","properties","plus","minus","home","clear"])
            await tap("#"+id);
        assert.ok(await evaluate("!document.querySelector('input:checked') && document.querySelector('#clear').disabled"));
        await evaluate("document.querySelector('#bar a').click()");
        await waitFor("location.pathname === '/' && document.querySelectorAll('#modules button').length === 2");
        env.DB.sql.prepare("DELETE FROM users WHERE id=?").run(id);
        await evaluate("document.querySelector('#modules button').click()");
        await waitFor("document.querySelector('#welcome')?.hidden === false && !document.querySelector('#modules button')");
        // A new synthetic session exercises cancellation and both real account endpoints.
        env.DB.sql.prepare("INSERT INTO users VALUES(?,?,?,'Approved',?,?)")
            .run(id,await identity.derive(ordinary),"MixedGrants",random(),1);
        assert.equal(await signIn(ordinary),"/");
        await command("Page.navigate",{url:site + "/"});
        await waitFor("!!document.querySelector('#member-account')");
        await evaluate("document.querySelector('#member-account > button').click()");
        if (width === 360) {
            await evaluate(`document.querySelector('#erase').click();
                document.querySelector('#delete-profile input').click();
                const removeButton = document.querySelector('#delete-profile button:last-child');
                removeButton.click(); removeButton.click();`);
        } else await evaluate("document.querySelector('#signout').click()");
        await waitFor("document.querySelector('#login')?.disabled === false");
        assert.equal(deletions,width === 360 ? 1 : 0);
        assert.equal(env.DB.sql.prepare("SELECT count(*) n FROM users WHERE id=?").get(id).n,width===360?0:1);
        env.DB.sql.prepare("DELETE FROM users WHERE id=?").run(id);
        assert.equal(await signIn(env.OWNER_DISCORD_ID),"/");
        await command("Page.navigate",{url:site + "/"});
        await waitFor("document.querySelector('#maintenance button')?.disabled===false");
        await evaluate("document.querySelector('#search').value='Draft_Oak'");
        env.DB.sql.exec("UPDATE maintenance SET phase='scheduled',deadline=unixepoch()+3");
        await evaluate("document.dispatchEvent(new Event('visibilitychange'))");
        await waitFor("document.querySelector('#maintenance-warning')?.offsetWidth>0");
        await waitFor("document.querySelector('#maintenance-lock')?.open");
        assert.ok(await evaluate("document.querySelector('#search').value==='Draft_Oak'"));
        await send("Target.closeTarget",{targetId});
        console.log("PASS NCAM privacy, closed, restricted login/denial/owner and public login/registration, NCME, NCTC and NCPA",width);
    }
} finally {
    close();
    server.close();
    env.DB.sql.close();
}
