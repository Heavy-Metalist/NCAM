import {fixture} from "./terrain-fixture.mjs";
import {loadTerrain} from "./private-terrain.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createInterface} from "node:readline";

for (const published of [false,true]) test("local preview isolates cookies, role checks and login origin with "+(published ? "mock published data" : "fixtures"),{timeout:60000},async t => {
    const dir = mkdtempSync(join(tmpdir(),"ncam-test-"));
    mkdirSync(join(dir,"data"));
    writeFileSync(join(dir,"data","market.json"),'{"fixture":true}');
    if (published) writeFileSync(join(dir,"data","published.json"),'{"mockPublished":true}');
    const script = fileURLToPath(new URL("./preview.mjs",import.meta.url));
    const file = join(dir,"map_x-2624_z14048.png");
    const wrong = join(dir,"map_x-2623_z14048.png");
    writeFileSync(wrong,fixture());
    assert.throws(() => loadTerrain(wrong),/chunk-aligned/);
    writeFileSync(file,fixture(800));
    assert.throws(() => loadTerrain(file),/816/);
    writeFileSync(file,fixture());
    const child = spawn(process.execPath,[script,dir,file],{stdio:["ignore","pipe","inherit"]});
    t.after(async () => {
        if (child.exitCode === null && child.signalCode === null) {
            const exited = once(child,"exit");
            child.kill();
            await exited;
        }
        rmSync(dir,{recursive:true,force:true});
    });
    const [url] = await once(createInterface({input:child.stdout}),"line");
    assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
    const get = (path,cookie="") => fetch(url+path,{headers:{cookie}});
    const login = (account,origin=new URL(url).origin) => fetch(url+"preview/login",{
        method:"POST",headers:{origin,"X-NCAM-Request":"1","Content-Type":"application/json"},
        body:JSON.stringify({account})
    });
    const session = async account => {
        const response = await login(account);
        assert.equal(response.status,200);
        return response.headers.get("set-cookie").split(";")[0];
    };
    assert.match(await (await get("")).text(),/Connect locally/);
    const logo = await get("nctc-logo.webp");
    assert.equal(logo.headers.get("content-type"),"image/webp");
    assert.equal(Buffer.from(await logo.arrayBuffer()).toString("ascii",8,12),"WEBP");
    assert.equal((await get("auth/discord/start")).status,403);
    assert.equal((await login("0","https://example.invalid")).status,403);
    assert.equal((await login("99")).status,400);
    const owner = await session("0");
    const pending = await session("2");
    const member = await session("3");
    assert.equal((await get("api/admin/users",member)).status,403);
    assert.equal((await get("plots/",pending)).status,403);
    assert.equal((await get("plots/",member)).status,200);
    assert.equal((await get("plots/terrain.png")).status,401);
    assert.equal((await get("plots/terrain.png",pending)).status,403);
    for (const cookie of [owner,member,await session("4")]) {
        const image = await get("plots/terrain.png",cookie);
        assert.equal(image.headers.get("cache-control"),"no-store");
        assert.equal(image.headers.get("content-type"),"image/png");
        assert.deepEqual(Buffer.from(await image.arrayBuffer()),fixture());
    }
    const logoPath = "market/assets/ncme-logo.png";
    assert.equal((await get(logoPath)).status,401);
    assert.equal((await get(logoPath,pending)).status,403);
    const original = readFileSync(new URL("../../assets/ncme-logo.png",import.meta.url));
    assert.equal((await get("market/")).status,401);
    for (const cookie of [owner,member,await session("1")]) {
        const image = await get(logoPath,cookie);
        assert.equal(image.headers.get("content-type"),"image/png");
        assert.deepEqual(Buffer.from(await image.arrayBuffer()),original);
        const page = await get("market/",cookie);
        assert.equal(page.status,200);
        const html = await page.text();
        assert.match(html,/data-tab="history"[\s\S]*data-tab="items"[\s\S]*data-tab="trending"/);
        assert.ok(html.includes(published ? "Live · published snapshot" : "Synthetic preview"));
        assert.match(html,/<canvas /);
        assert.match(html,/id="market-table-body"/);
        assert.doesNotMatch(html,/Connect with Discord|id="(?:admin|welcome|username|greeting|login)"/);
    }
    assert.deepEqual(await (await get("market/data/market.json",member)).json(),published ? {mockPublished:true} : {fixture:true});
    assert.equal((await (await get("api/admin/users",owner)).json()).registered,6);
    // Exercise the new synthetic scenario adapter in the actual loopback server
    // even on runners without a browser. No real service requests are made.
    const csrf=(await (await get("api/session",owner)).json()).csrf;
    const post=(path,data,cookie=owner,key=csrf)=>fetch(url+path,{method:"POST",
        headers:{cookie,origin:new URL(url).origin,"X-NCAM-Request":"1","X-NCAM-CSRF":key,
            "Content-Type":"application/json"},body:JSON.stringify(data)});
    const collectorPanel="api/admin/herald/collectors";
    assert.equal((await get(collectorPanel,member)).status,403);
    const newCollector=await post(collectorPanel,{action:"register",name:"Loopback fixture"});
    assert.equal(newCollector.status,200);
    const oneTime=await newCollector.json();
    assert.ok(oneTime.created_credential.credential.startsWith("hc1."));
    assert.ok(!(await (await get(collectorPanel,owner)).text()).includes(oneTime.created_credential.credential));
    const sync=(await (await get("api/admin/herald",owner)).json());
    assert.equal((await post("api/admin/herald",{action:"enable",revision:sync.revision})).status,200);
    async function demo(scenario,expected) {
        const response=await post("preview/herald",{scenario});
        assert.equal(response.status,200);
        assert.ok((await response.json()).summary.includes(expected));
    }
    await demo("all","accepted");
    await demo("stage-b","staged");
    await demo("duplicate","duplicate");
    await demo("conflict","409");
    await demo("older","409");
    await demo("invalid","400");
    await demo("concurrent","201");
    await demo("revoked","401");
    await demo("sync","accepted");
    await demo("repeat","already_processed");
});
