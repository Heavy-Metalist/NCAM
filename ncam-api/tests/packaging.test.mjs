import test from "node:test";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {pathToFileURL} from "node:url";
import {buildMarket,marketDocument} from "../build-market.mjs";
import {marketFiles} from "../market.mjs";

const home = readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
const standalone = readFileSync(new URL("../../index.html",import.meta.url),"utf8");

test("reject the NCAM shell even when it contains a valid body tag",() => {
    assert.throws(() => marketDocument(home),/Invalid standalone/);
    assert.throws(() => marketDocument(standalone+home),/Invalid standalone/);
    assert.throws(() => buildMarket(new URL("../public/",import.meta.url)),/Invalid market directory/);
    assert.throws(() => buildMarket(new URL("../../",import.meta.url)),/Invalid market directory/);
});

test("native and file URL destinations isolate the market from same-named sibling files",t => {
    const dir = mkdtempSync(join(tmpdir(),"NCAM #33 % "));
    t.after(() => rmSync(dir,{recursive:true,force:true}));
    const sibling = join(dir,"index.html");
    writeFileSync(sibling,home);
    for (const dest of [join(dir,"market"),pathToFileURL(join(dir,"market URL"))]) {
        const output = buildMarket(dest);
        assert.equal(readFileSync(sibling,"utf8"),home);
        const html = readFileSync(join(output,"index.html"),"utf8");
        assert.match(html,/data-workspace="ncme"/);
        assert.match(html,/<canvas /);
        assert.match(html,/id="market-table-body"/);
        const chart = readFileSync(join(output,"assets","chart-4.4.9.js"));
        const digest = createHash("sha384").update(chart).digest("base64");
        assert.ok(html.includes('integrity="sha384-'+digest+'"'),"Chart.js bytes must match the dashboard integrity pin");
        for (const tab of ["history","items","trending"]) assert.ok(html.includes('data-tab="'+tab+'"'));
        assert.doesNotMatch(html,/Connect with Discord|id="(?:admin|welcome|username|greeting|login)"/);
        for (const file of marketFiles.slice(1))
            assert.deepEqual(readFileSync(join(output,file)),readFileSync(new URL("../../"+file,import.meta.url)));
    }
});
