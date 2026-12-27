// Four solid quadrants make orientation errors visible without using any operator pixels.
import {crc32,deflateSync} from "node:zlib";
function section(type,bytes) {
    const out = Buffer.alloc(bytes.length+12);
    out.writeUInt32BE(bytes.length);
    out.write(type,4);
    bytes.copy(out,8);
    out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);
    return out;
}
export function fixture(width=816,height=816) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width);
    header.writeUInt32BE(height,4);
    header[8] = 8; // indexed colour
    header[9] = 3;
    const rows = Buffer.alloc((width+1)*height);
    for (let z=0;z<height;z++) {
        const start = z*(width+1)+1;
        const colour = z < height/2 ? 0 : 2;
        rows.fill(colour,start,start+width/2);
        rows.fill(colour+1,start+width/2,start+width);
    }
    return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),section("IHDR",header),
        section("PLTE",Buffer.from("27543c537b51244a67346284","hex")),
        section("IDAT",deflateSync(rows)),section("IEND",Buffer.alloc(0))]);
}
