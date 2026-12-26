import {setTimeout as delay} from "node:timers/promises";
import {launch} from "./chrome-pipe.mjs";

const [binary, site, profile] = process.argv.slice(2);
const {send,close} = launch(binary,profile);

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
    close();
}
