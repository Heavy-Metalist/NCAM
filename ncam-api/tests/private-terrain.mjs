// Local preview only. Never copy operator files into a build or a static directory.
import {readFileSync,realpathSync,statSync} from "node:fs";
import {basename,isAbsolute,relative,sep} from "node:path";
import {crc32} from "node:zlib";
import {terrain} from "../public/plots/terrain.js";

export function loadTerrain(file) {
    const path = realpathSync(file);
    const rel = relative(realpathSync(new URL("../../",import.meta.url)),path);
    if (!isAbsolute(rel) && !rel.startsWith(".."+sep)) throw Error("Keep the PNG outside the repository.");
    const {x,z,width,height} = terrain;
    const match = /_x(-?\d+)_z(-?\d+)\.png$/i.exec(basename(path));
    if (!match || Number(match[1]) !== x || Number(match[2]) !== z ||
        [x,z,width,height].some(v => !Number.isSafeInteger(v) || v%16 !== 0))
        throw Error("Expected a chunk-aligned export ending in _x"+x+"_z"+z+".png.");
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 32*1024*1024) throw Error("Expected a regular PNG up to 32 MiB.");
    const data = readFileSync(path);
    if (data.length < 45 || data.subarray(0,16).toString("hex") !== "89504e470d0a1a0a0000000d49484452" ||
        data.readUInt32BE(16) !== width || data.readUInt32BE(20) !== height ||
        data.readUInt32BE(29) !== crc32(data.subarray(12,29)) ||
        data.subarray(-12).toString("hex") !== "0000000049454e44ae426082")
        throw Error("Expected a valid "+width+" × "+height+" PNG.");
    return data;
}
