// Package only reviewed static files. No market data or user accounts enter the build.
import {lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {marketFiles} from "./market.mjs";

const api = dirname(fileURLToPath(import.meta.url));
const root = dirname(api);
const preferred = join(api,"public","market");

export function marketDocument(html) {
    const required = ['<body>', '</head>', 'class="history-grid"', 'id="history-template"',
        '<canvas ', 'id="market-table-body"', 'data-tab="history"', 'data-tab="items"',
        'data-tab="trending"', 'id="trade-calculator"'];
    if (!required.every(marker => html.includes(marker)) ||
        /id="(?:welcome|login|greeting|username|admin)"|Connect with Discord/.test(html))
        throw Error("Invalid standalone NCME index.html. Extract the full repository into a fresh folder.");
    return html.replace("<body>",'<body class="workspace exchange" data-workspace="ncme">')
        .replace("</head>",`<link rel="stylesheet" href="/workspace.css">
    <script type="module" src="/workspace.js"></script>
</head>`);
}

export function buildMarket(target=preferred) {
    // Treat the destination as a directory even without a trailing slash.
    const dest = resolve(target instanceof URL ? fileURLToPath(target) : target);
    mkdirSync(dest,{recursive:true});
    const actual = realpathSync(dest);
    if (!lstatSync(dest).isDirectory() || actual === realpathSync(root) ||
        actual === realpathSync(join(api,"public"))) throw Error("Invalid market directory");
    const assets = join(dest,"assets");
    mkdirSync(assets,{recursive:true});
    if (!lstatSync(assets).isDirectory()) throw Error("Invalid market directory");
    for (const file of marketFiles) {
        const source = join(root,file);
        const output = join(dest,file);
        const existing = lstatSync(output,{throwIfNoEntry:false});
        if (!lstatSync(source).isFile() || (existing && (!existing.isFile() || existing.nlink !== 1)))
            throw Error("Invalid market file");
        const body = readFileSync(source);
        writeFileSync(output,file === "index.html" ? marketDocument(body.toString()) : body);
    }
    return dest;
}

if (import.meta.main) buildMarket();
