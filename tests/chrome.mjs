// Exercise real Chrome via a private DevTools pipe. No listening debug port.
import {spawn} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";

const [binary, site, profile] = process.argv.slice(2);
const browser = spawn(binary, ["--headless", "--no-first-run", "--disable-background-networking",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--user-data-dir=" + profile, "--remote-debugging-pipe"],
    {stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"]});
let buffer = "", id = 0;
const pending = new Map();
browser.stdio[4].setEncoding("utf8").on("data", chunk => {
    const messages = (buffer + chunk).split("\0");
    buffer = messages.pop();
    for (const msg of messages) {
        const response = JSON.parse(msg);
        if (!pending.has(response.id)) continue;
        pending.get(response.id)(response);
        pending.delete(response.id);
    }
});
async function send(method, params = {}, sessionId) {
    const reply = new Promise(resolve => pending.set(++id, resolve));
    browser.stdio[3].write(JSON.stringify({id, method, params, sessionId}) + "\0");
    const {result, error} = await reply;
    if (error) throw Error("Chrome command failed: " + method);
    return result;
}

try {
    for (const width of [1280, 360]) {
        for (const page of ["tests/browser.html", "index.html", ""]) {
            const url = new URL(page, site + "/");
            const {targetId} = await send("Target.createTarget", {url: "about:blank"});
            const {sessionId} = await send("Target.attachToTarget", {targetId, flatten: true});
            await send("Emulation.setDeviceMetricsOverride",
                {width, height: 800, deviceScaleFactor: 1, mobile: false}, sessionId);
            await send("Page.navigate", {url: url.href}, sessionId);
            const expression = page === "tests/browser.html"
                ? "document.querySelector('#result')?.textContent === 'PASS'"
                : `typeof Chart === 'function' && Chart.version === '4.4.9'
                    && state.marketData?.items.length > 0 && state.panels.length === 4
                    && state.panels[0].chart instanceof Chart
                    && document.querySelector('link[rel=stylesheet]')?.sheet != null
                    && document.querySelector('.mark img')?.naturalWidth > 0
                    && document.querySelector('.history-panel .commodity-icon use')?.getBBox().width > 0
                    && document.querySelectorAll('.history-panel').length === 4
                    && document.documentElement.scrollWidth <= innerWidth`;
            let passed = false;
            for (let n = 0; n < 100; n++) {
                await delay(50);
                const {result} = await send("Runtime.evaluate", {expression}, sessionId);
                if (result?.value === true) { passed = true; break; }
            }
            if (!passed) throw Error("Failed " + url.pathname + " at " + width);
            console.log("PASS", url.pathname, width);
            await send("Target.closeTarget", {targetId});
        }
    }
} finally {
    browser.kill();
}
