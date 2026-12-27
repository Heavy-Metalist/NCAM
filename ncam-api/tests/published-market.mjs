// Only preview.py --live-market invokes this process. No session or OAuth context.
import {readFileSync,writeFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {boundedBody} from "../security.mjs";

const source="https://heavy-metalist.github.io/NCAM/data/market.json";

export async function publishedSnapshot() {
    const response=await fetch(source,{
        redirect:"error",cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(15000)
    });
    if (response.status!==200 || response.redirected || response.url && response.url!==source)
        throw Error("Unexpected market response");
    const bytes=await boundedBody(response,4*1024*1024);
    const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    // Execute only the reviewed local application. The network payload stays data.
    const app=readFileSync(new URL("../../app.js",import.meta.url),"utf8");
    const validate=runInNewContext(app+"\nvalidateV2", {document:{addEventListener(){}}});
    validate(data);
    return bytes;
}

if (import.meta.main) {
    try {
        writeFileSync(process.argv[2],await publishedSnapshot(),{flag:"wx"});
    } catch {
        process.exitCode=1;
    }
}
