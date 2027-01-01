// Exercise the actual preview server and browser cookie jar, without the CI session adapter.
import {fixture} from "./terrain-fixture.mjs";
import {rgbPNG} from "./terrain-store.mjs";
import {existsSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {launch} from "../../tests/chrome-pipe.mjs";

const [binary,profile] = process.argv.slice(2);
const label = existsSync(join(profile,"data","published.json")) ? "Live · published snapshot" : "Synthetic preview";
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
        const point = await command("Runtime.evaluate",{returnByValue:true,expression:`(() => {
            const item = document.querySelector(${JSON.stringify(selector)});
            item.scrollIntoView({block:"center"});
            const rect = item.getBoundingClientRect();
            const x = rect.left + rect.width/2, y = rect.top + rect.height/2;
            return item.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
        })()`});
        assert.ok(point.result.value,"Obscured control: "+selector);
        for (const type of ["mousePressed","mouseReleased"])
            await command("Input.dispatchMouseEvent",{type,...point.result.value,button:"left",clickCount:1});
    };
    async function key(key,code) {
        for (const type of ["rawKeyDown","keyUp"])
            await command("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:code});
    }
    async function rendered(selector,visible) {
        await wait(`(() => {
            const field=document.querySelector('${selector}');
            if (!field) return false;
            const rect=field.getBoundingClientRect();
            const style=getComputedStyle(field);
            return Boolean(rect.width && rect.height && field.getClientRects().length &&
                style.visibility==="visible" && Number(style.opacity)>0) === ${visible};
        })()`);
    }
    async function createResidence() {
        await click("#draft");
        await evaluate("document.querySelector('canvas').focus()");
        for (const [k,v] of [["Enter",13],["ArrowRight",39],["Enter",13],["ArrowDown",40],
                ["Enter",13],["ArrowLeft",37],["Enter",13]]) await key(k,v);
        await wait("document.querySelector('#result').textContent.startsWith('4 chunks')");
        await click("#save");
        await wait("document.activeElement.id==='first-resident' && !document.querySelector('#open-vacancy').hidden");
        await evaluate("document.querySelector('#kind').focus()");
        await wait("document.querySelector('#kind').selectedOptions[0].text==='Private'");
        await rendered("#name",false);
        await rendered("#first-resident",true);
        await rendered("#another",true);
        await key("ArrowUp",38);
        await rendered("#name",true);
        await rendered("#first-resident",false);
        await rendered("#another",false);
        await wait("document.querySelector('#name').willValidate && !document.querySelector('#first-resident').willValidate");
        await key("ArrowDown",40);
        await rendered("#name",false);
        await click("#confirm");
        await wait("document.activeElement.id==='first-resident' && !document.querySelector('#name').willValidate");
        await click("#first-resident");
        await command("Input.insertText",{text:"Test_River"});
        await click("#another");
        await command("Input.insertText",{text:"Test_Oak"});
        await click("#confirm");
        await wait("!document.querySelector('dialog').open && document.querySelector('#result').textContent.startsWith('Residence #1') && document.querySelector('#assigned').textContent==='Test_Oak, Test_River'");
        console.log("PASS preview four-chunk residence, native classification switch and Save");
    }
    async function inspectReview(viewer) {
        await click("#review-pins button");
        await wait("document.querySelector('#review-box').innerText.includes('Test_River')");
        assert.equal(await evaluate("document.querySelectorAll('#review-box button').length"),viewer?1:3);
        await click("#review-box button");
    }
    await command("Page.enable");
    await command("Emulation.setDeviceMetricsOverride",{width:1280,height:840,deviceScaleFactor:1,mobile:false});
    await command("Page.navigate",{url});
    for (const [name,level] of [["Owner","Editor"],["CopperFox","Viewer"],["AsterVale","Editor"]]) {
        await wait("document.querySelector('#login')?.disabled === false");
        await evaluate("document.querySelector('#persona').value = Array.from(document.querySelector('#persona').options).find(o=>o.text==='"+name+"').value");
        await click("#login");
        const logoSize = name === "Owner" ? 28 : 56;
        const logoSelector = name === "Owner" ? "#rail .ncme-logo" : "#modules .ncme-logo";
        await wait(`(() => {
            const img = document.querySelector('${logoSelector}');
            return img?.naturalWidth > 0 && img.offsetWidth === ${logoSize} &&
                img.offsetHeight === ${logoSize} && getComputedStyle(img).objectFit === "contain";
        })()`);
        if(name==="Owner"){
            await evaluate("window.confirm=()=>true");
            await wait("document.querySelector('#maintenance button')?.disabled===false");
            await click("#maintenance button");
            await click(".ncam-decision button:last-child");
            await wait("document.querySelector('#maintenance-warning')?.offsetWidth>0");
            await click("#maintenance button");
            await wait("document.querySelector('#maintenance-warning')?.hidden");
        }
        await click(name === "Owner" ? "#rail a[href*=market]" : "#modules [data-module=ncme]");
        const ready = `location.pathname === '/market/' &&
            document.querySelector('#rail [aria-current]')?.textContent.includes('NCME · ${level}') &&
            state.panels.length === 4 && state.panels.every(p=>p.chart instanceof Chart)`;
        await wait(ready);
        await wait(`document.querySelector('#market-status strong')?.textContent==='${label}' && document.querySelector('#preview-state').textContent.includes('connected')`);
        await delay(1000);
        assert.ok(await evaluate(ready));
        const noSessionFetch = `!document.body.hasAttribute('data-session') &&
            !performance.getEntriesByType('resource').some(r=>new URL(r.name).pathname === '/api/session')`;
        assert.ok(await evaluate(noSessionFetch));
        await evaluate("window.beforeReload = true");
        await command("Page.reload");
        await wait("!window.beforeReload && "+ready);
        assert.ok(await evaluate(noSessionFetch));
        await click("[data-tab=items]");
        await wait("document.querySelector('#market-table-body tr')?.offsetWidth > 0");
        assert.ok(await evaluate(`state.itemsById.size + state.unresolved.size === state.marketData.summary.registered_items &&
            document.querySelectorAll('#market-table-body tr').length === state.itemsById.size &&
            document.querySelector('#calculator-item').options.length === state.itemsById.size+1 &&
            !document.querySelector('main').textContent.includes('Custom item ')`));
        await click("[data-tab=trending]");
        await click("#calculator-toggle");
        await wait("document.querySelector('#calculator-total').textContent.includes('GN')");
        if (name==="Owner" || name==="CopperFox") {
            await click("#rail a[href*=plots]");
            await wait("document.querySelector('#draft')?.hidden===false");
            await wait("!document.querySelector('#population').hidden && document.querySelector('#unassigned').textContent.includes('Local_0') && document.querySelector('#eligible').options.length>0");
            if (name!=="Owner") assert.ok(await evaluate("document.querySelector('#terrain-manage').hidden"));
            if (name==="Owner") {
                await createResidence();
                // Actual Owner upload UI against authenticated loopback R2/D1.
                // Auto-confirm only in this synthetic browser fixture.
                await evaluate("window.confirm=()=>true");
                await click("#terrain-manage");
                await wait("document.querySelector('#terrain-status').textContent==='Ready.' && !document.querySelector('#terrain-close').disabled");
                const backdrop=async()=>{
                    for(const type of ["mousePressed","mouseReleased"])
                        await command("Input.dispatchMouseEvent",{type,x:3,y:3,button:"left",clickCount:1});
                };
                const managerOpen="document.querySelector('#terrain-manager').open";
                await click("#terrain-heading");
                assert.ok(await evaluate(managerOpen));
                await evaluate("document.querySelector('#working-x').value='16'");
                await backdrop();
                assert.ok(await evaluate(managerOpen));
                await evaluate("document.querySelector('#working-x').value=''");
                await backdrop();
                await wait("!"+managerOpen);
                await click("#terrain-manage");
                await wait("document.querySelector('#terrain-status').textContent==='Ready.' && !document.querySelector('#terrain-close').disabled");
                // Observe the canvas chunk transform, including the minimum after resize.
                await evaluate(`(() => {
                    const c=document.querySelector("canvas"),ctx=c.getContext("2d"),scale=ctx.scale;
                    ctx.scale=function(x,y){window.chunkStep=x;return scale.call(this,x,y)};
                    window.fits=blocks=>Math.abs(window.chunkStep/16-Math.min(c.clientWidth,c.clientHeight)/blocks)<1e-8;
                })()`);
                const choose=async value=>evaluate(`(()=>{
                    const el=document.querySelector("#terrain-region");
                    el.value=${JSON.stringify(value)};
                    el.dispatchEvent(new Event("change"));
                })()`);
                assert.ok(await evaluate("!document.querySelector('#terrain-synthetic, #terrain-synthetic-kind')"));
                const upload=async(name,x,z,bytes)=>{
                    const file=join(profile,name+"_x"+x+"_z"+z+".png");
                    writeFileSync(file,bytes);
                    const {root}=await command("DOM.getDocument",{});
                    const {nodeId}=await command("DOM.querySelector",{nodeId:root.nodeId,selector:"#terrain-file"});
                    await command("DOM.setFileInputFiles",{nodeId,files:[file]});
                    await wait("document.querySelector('#terrain-file').files[0]?.name.startsWith('"+name+"') && document.querySelector('#terrain-coverage').textContent.includes('NW ("+x+", "+z+")')");
                    await wait("!document.querySelector('#terrain-upload').disabled");
                    if(name==="original"){
                        await backdrop();
                        assert.ok(await evaluate(managerOpen));
                        await evaluate(`(()=>{
                            const original=window.fetch;
                            window.fetch=async(...args)=>{
                                window.fetch=original;
                                await new Promise(resolve=>window.resumeUpload=resolve);
                                return original(...args);
                            };
                        })()`);
                    }
                    await click("#terrain-upload");
                    if(name==="original"){
                        await wait("!!window.resumeUpload && document.querySelector('#terrain-close').disabled");
                        await backdrop();
                        assert.ok(await evaluate(managerOpen));
                        await evaluate("resumeUpload()");
                    }
                    // Larger regional pyramids may take more than the usual 5 seconds on CI.
                    let ready=false;
                    for(let i=0;i<600;i++){
                        if(await evaluate("!!document.querySelector('#terrain-stages button:not([disabled])') && document.querySelector('#terrain-stages button:not([disabled])').textContent==='Activate'")){ready=true;break;}
                        if(await evaluate("document.querySelector('#terrain-status').textContent.includes('rejected')"))break;
                        await delay(50);
                    }
                    assert.ok(ready, "Synthetic terrain stage did not complete");
                    await click("#terrain-stages button");
                    await wait("document.querySelector('#terrain-status').textContent==='Active terrain updated.'");
                };
                await upload("original",-2624,14048,fixture());
                await click("#terrain-close");
                await wait("fits(816)");
                await evaluate(`(()=>{
                    const fetch=window.fetch;
                    window.writes=0;
                    window.fetch=(url,options)=>{if(options?.method==="POST")writes++;return fetch(url,options)};
                    const c=document.querySelector("canvas"),ctx=c.getContext("2d");
                    window.pixel=(x,z)=>ctx.getImageData(c.width/2+(x+2224)*c.width/c.clientWidth*chunkStep/16,
                        c.height/2+(z-14448)*c.height/c.clientHeight*chunkStep/16,1,1).data;
                })()`);
                await choose("expanded");
                await wait("fits(1600)");
                // Four inset corners of the 816-block image, and empty space beyond.
                await wait("pixel(-2616,14056)[0]===39 && pixel(-1816,14056)[0]===83 && pixel(-2616,14856)[0]===36 && pixel(-1816,14856)[0]===52");
                assert.ok(await evaluate("pixel(-2808,13912)[3]===0 && pixel(-1608,15016)[3]===0 && writes===0"));
                await choose("preview-distant");
                await wait("fits(816)");
                await click("#draft");
                await evaluate("document.querySelector('canvas').focus()");
                await key("Enter",13);
                assert.ok(await evaluate("document.querySelector('#save').disabled && writes===0"));
                await click("#cancel");
                await choose("home");
                await click("#terrain-manage");
                await wait("document.querySelector('#terrain-close').disabled===false");
                await upload("overlay",-2624,14048,rgbPNG(816,816,(x,z)=>[188,50,70,x<128&&z<128?255:0],true));
                await click("#terrain-close");
                await choose("expanded");
                await wait("fits(1600) && pixel(-2616,14056)[0]===188 && pixel(-1816,14856)[0]===52");
                console.log("PASS independent extent, unchanged imagery, no writes, no edit grant and transparent overlay");
                await choose("home");
                await click("#terrain-manage");
                await wait("document.querySelector('#terrain-close').disabled===false");
                await upload("expanded",-3024,13648,fixture(1600,1600));
                await upload("distant",-12032,-8048,fixture());
                await click("#terrain-close");
                await choose("preview-distant");
                await wait("document.querySelector('#block').textContent.includes('Z -')");
                await wait("fits(816)");
                await click("#home");
                await wait("document.querySelector('#block').textContent==='X -2224   Z 14448' && fits(1600)");
                // When active coverage matches the expanded preset, it becomes
                // the overview. The original footprint must still be selectable.
                assert.equal(await evaluate("Array.from(document.querySelector('#terrain-region').options).filter(o=>o.text.includes('100 × 100')).length"),1);
                await choose("original");
                await wait("fits(816) && document.querySelector('#block').textContent==='X -2216   Z 14456'");
                await choose("home");
                await wait("fits(1600)");
                await click("#plus");
                await wait("!fits(1600)");
                await click("#minus");
                await wait("fits(1600)");
                await command("Emulation.setDeviceMetricsOverride",{width:360,height:800,deviceScaleFactor:1,mobile:true});
                await wait("document.querySelector('canvas').clientWidth<=360 && fits(1600)");
                await command("Emulation.setDeviceMetricsOverride",{width:1280,height:840,deviceScaleFactor:1,mobile:false});
                await wait("document.querySelector('canvas').clientWidth>360 && fits(1600)");
                await click("#terrain-manage");
                await wait("document.querySelector('#terrain-status').textContent==='Ready.' && !document.querySelector('#terrain-close').disabled && !!document.querySelector('[data-action=rollback][data-version=empty]:enabled')");
                await click("[data-action=rollback][data-version=empty]");
                await wait("document.querySelector('#terrain-status').textContent==='Active terrain updated.' && document.querySelector('#terrain').disabled");
                await wait("fits(816) && document.querySelector('#block').textContent==='X -2216   Z 14456'");
                await click("#terrain-close");
                await click("#home");
                await click("canvas");
                await wait("document.querySelector('#result').textContent.includes('Residence #1') && document.querySelector('#assigned').textContent==='Test_Oak, Test_River'");
                console.log("PASS preview synthetic stage/activate, overlap, expansion, distant navigation, rollback, parcel preserved");
                await command("Emulation.setDeviceMetricsOverride",{width:360,height:800,deviceScaleFactor:1,mobile:true});
                await click("#terrain-manage");
                await wait("document.querySelector('#terrain-status').textContent==='Ready.' && !document.querySelector('#terrain-close').disabled");
                assert.ok(await evaluate("document.querySelector('#terrain-manager').getBoundingClientRect().width <= innerWidth && document.documentElement.scrollWidth <= innerWidth"));
                await command("Emulation.setTouchEmulationEnabled",{enabled:true});
                await command("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:3,y:3}]});
                await command("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
                await wait("!"+managerOpen);
                await command("Emulation.setTouchEmulationEnabled",{enabled:false});
                await command("Emulation.setDeviceMetricsOverride",{width:1280,height:840,deviceScaleFactor:1,mobile:false});
                await click("#home");
                console.log("PASS mobile Owner terrain manager");


                // Reopen on another free chunk and isolate an input without a change event.
                await click("#draft");
                await evaluate("document.querySelector('canvas').focus()");
                await key("ArrowRight",39);
                await key("ArrowRight",39);
                await key("Enter",13);
                await click("#save");
                await evaluate("document.querySelector('#kind').value='private';document.querySelector('#kind').dispatchEvent(new Event('input',{bubbles:true}))");
                await rendered("#name",false);
                await rendered("#first-resident",true);
                await rendered("#another",true);
                await click("#confirm");
                await wait("document.activeElement.id==='first-resident'");
                assert.ok(await evaluate(`!document.querySelector('#eligible option[value="Test_River"]') &&
                    !document.querySelector('#unassigned').textContent.includes('Test_River')`));
                await command("Input.insertText",{text:"v"});
                await wait(`document.querySelector('#eligible option[value="Test_River"]')?.label==='Test_River · 1 claim'`);
                await command("Input.insertText",{text:"Er_"});
                await wait("document.querySelector('#eligible').options.length===0");
                await evaluate("document.querySelector('#first-resident').value='sT_Ri'; document.querySelector('#first-resident').dispatchEvent(new Event('input',{bubbles:true}))");
                assert.ok(await evaluate("document.querySelector('#eligible').options[0]?.value==='Test_River'"));
                // A silent restoration must not validate the previous mode on Save.
                await evaluate("document.querySelector('#kind').value='government'");
                await click("#confirm");
                await rendered("#name",true);
                await rendered("#first-resident",false);
                await wait("document.activeElement.id==='name'");
                await evaluate("document.querySelector('#kind').value='public';document.querySelector('#kind').dispatchEvent(new Event('change'))");
                assert.ok(await evaluate("!document.querySelector('#name').required && !document.querySelector('#name').value"));
                await click("#confirm");
                await wait("document.querySelector('#result').textContent.startsWith('Public land')");
                await evaluate("document.querySelector('#find').open=true;document.querySelector('#plot-query').value='PUBLIC';document.querySelector('#plot-query').dispatchEvent(new Event('input'))");
                await wait("document.querySelector('#matches button')?.textContent.includes('Public land')");
                await evaluate("document.querySelector('#find').open=false");
                console.log("PASS preview input-only switch and silent restoration");
                for(const [preset,centre] of [["expanded","X -2224   Z 14448"],["home","X -2216   Z 14456"]]){
                    await choose(preset);
                    await evaluate("window.beforeCameraReload=true");
                    await command("Page.reload");
                    await wait(`!window.beforeCameraReload && document.querySelector('#draft')?.hidden===false &&
                        document.querySelector('#terrain-region').value==='${preset}' &&
                        document.querySelector('#block').textContent==='${centre}'`);
                }
                assert.ok(await evaluate("!document.querySelector('#result').textContent.includes('Residence #1')"));
                console.log("PASS both NCPE camera presets survive refresh");
            }
            if (name==="Owner") await click("canvas");
            else await inspectReview(false);
            await wait("document.querySelector('#result').textContent.includes('Residence #1')");
            console.log("PASS preview NCPA saved property",name);
            if (name==="Owner") {
                await click("#identity");
                await wait("document.querySelector('#maintenance button')?.disabled===false");
                await click("#herald summary");
                await wait("!document.querySelector('#sync-toggle').disabled && !document.querySelector('#collector-register').disabled");
                await click("#collector-name");
                await command("Input.insertText",{text:"Browser fixture"});
                await click("#collector-register");
                await wait("document.querySelector('#collector-credential').open");
                assert.ok(await evaluate("/^hc1\\.[A-Za-z0-9_-]{43}\\.[A-Za-z0-9_-]{43}$/.test(document.querySelector('#collector-secret').value)"));
                await click("#collector-close");
                await wait("!document.querySelector('#collector-credential').open && document.querySelector('#collector-secret').value===''");
                assert.ok(await evaluate("document.querySelector('#collector-list').textContent.includes('Browser fixture')"));
                await click("#sync-toggle");
                await wait("document.querySelector('#sync-toggle').textContent.startsWith('Disable')");
                await click("[data-demo=all]");
                await wait("document.querySelector('#sync-state').textContent.includes('Accepted members22')");
                await click("[data-demo=absent]");
                await wait("document.querySelector('#sync-state').textContent.includes('Pending assignments1')");
                await click("[data-demo=absent]");
                await wait("document.querySelector('#sync-state').textContent.includes('Ownership reviews1')");
                await click("[data-demo=loss]");
                await wait("!document.querySelector('#sync-reject').hidden");
                await click("#sync-reject");
                await wait("document.querySelector('#sync-reject').hidden");
                console.log("PASS owner Herald baseline, absence, confirmation and quarantine review");
                async function scenario(name,expected) {
                    await wait("!document.querySelector('#herald').inert");
                    await evaluate("document.querySelector('#demo-result').textContent=''");
                    await click('[data-demo='+name+']');
                    await wait("document.querySelector('#demo-result').textContent.includes("+JSON.stringify(expected)+") && !document.querySelector('#herald').inert");
                }
                await scenario("stage-b","staged");
                await scenario("duplicate","duplicate");
                await scenario("conflict","409");
                await scenario("older","409");
                await scenario("concurrent","201");
                await scenario("revoked","401");
                await scenario("sync","accepted");
                await scenario("repeat","already_processed");
                console.log("PASS collector management, multiple staged captures and slot idempotency");
            } else {
                await wait("document.querySelector('#assigned').textContent==='Test_Oak, Test_River'");
            }
        }
        if (name !== "Owner") await click("#member-account > button");
        await click("#signout");
        await wait("document.querySelector('#login')?.disabled === false");
        console.log("PASS preview /market/",name,level);
    }
    await evaluate("document.querySelector('#persona').value='4'");
    await click("#login");
    await click("#modules [data-module=ncpa]");
    await wait("document.querySelector('#role')?.textContent==='Viewer'");
    await wait("document.querySelector('#help').textContent.includes('Tools')");
    await inspectReview(true);
    assert.ok(await evaluate("document.querySelector('#search-mode').hidden && document.querySelector('#search-mode').options.length===1"));
    await evaluate("document.querySelector('#find').open=true;document.querySelector('#plot-query').value='t_rIv';document.querySelector('#plot-query').dispatchEvent(new Event('input'))");
    await wait("document.querySelector('#matches button')?.textContent.includes('Residence #1')");
    await evaluate("document.querySelector('#matches button').click()");
    assert.ok(await evaluate(`document.querySelector('#population').hidden &&
        !document.querySelector('#unassigned').textContent && !document.querySelector('#eligible').options.length &&
        document.querySelector('#manage').hidden && document.querySelector('#assignment').hidden`));
    await wait("document.querySelector('#result').textContent.includes('Residence #1')");
    await click("#tools");
    assert.ok(await evaluate("document.querySelector('#draft').hidden && document.querySelector('#terrain-manage').hidden && document.querySelector('#menu').innerText.includes('Property details') && !document.querySelector('#menu').innerText.includes('Manage residents')"));
    await evaluate("document.querySelector('#expand').click()");
    await wait("document.documentElement.classList.contains('map-full')");
    await evaluate("document.querySelector('#panel').click()");
    assert.ok(await evaluate("document.querySelector('#draft').hidden && !document.querySelector('#population').offsetWidth"));
    console.log("PASS preview NCPA Viewer read only");
} finally {
    close();
    if(child.exitCode===null&&child.signalCode===null){const exited=once(child,"exit");child.kill();await exited;}
}
