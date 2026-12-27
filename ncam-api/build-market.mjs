// Package only reviewed static files. No market data or user accounts enter the build.
import {lstatSync,mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {marketFiles} from "./market.mjs";

export function buildMarket(target) {
    for (const dir of [target,new URL("assets/",target)]) {
        mkdirSync(dir,{recursive:true});
        if (!lstatSync(dir).isDirectory()) throw Error("Invalid market directory");
    }
    for (const file of marketFiles) {
        const source = new URL("../"+file,import.meta.url);
        const output = new URL(file,target);
        if (!lstatSync(source).isFile() || lstatSync(output,{throwIfNoEntry:false})?.isSymbolicLink())
            throw Error("Invalid market file");
        let body = readFileSync(source);
        if (file === "index.html") {
            const html = body.toString();
            if (!html.includes("<body>")) throw Error("Missing market layout");
            body = html.replace("<body>",'<body class="workspace exchange" data-workspace="ncme">')
                .replace("</head>",`<link rel="stylesheet" href="/workspace.css">
    <script type="module" src="/workspace.js"></script>
</head>`);
        }
        writeFileSync(output,body);
    }
}

if (import.meta.main) buildMarket(new URL("./public/market/",import.meta.url));
