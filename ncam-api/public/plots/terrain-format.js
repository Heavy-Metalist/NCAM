// Strict bounded PNG/ZIP reader shared by the client and tile ingestion.
// No external decoder, filesystem extraction, compressed metadata, or network.
import {MAX_SOURCE,MAX_SIDE,MAX_PIXELS} from "./terrain-layout.js";
const sig=[137,80,78,71,13,10,26,10];
const table=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++) i=(i>>>1)^((i&1)?0xedb88320:0);return i>>>0;});
export function crc32(bytes) {let c=0xffffffff;for(const b of bytes)c=(c>>>8)^table[(c^b)&255];return (c^0xffffffff)>>>0;}
function require(ok) { if(!ok) throw Error("Invalid or unsupported bounded terrain image/archive."); }
const type=(b,p)=>String.fromCharCode(...b.subarray(p,p+4));
export async function inflateBounded(parts,format,maximum,visit,exact=true) {
    let count=0;
    const reader=new Blob(parts).stream().pipeThrough(new DecompressionStream(format)).getReader();
    try {
        for(;;) {
            const {done,value}=await reader.read();if(done)break;
            require(count+value.length<=maximum);
            if(visit) visit(value,count);
            count+=value.length;
        }
        if(exact) require(count===maximum);
        return count;
    }finally{await reader.cancel().catch(()=>{});}
}
export function pngInfo(bytes,maxSide=MAX_SIDE,maxBytes=MAX_SOURCE) {
    require(bytes instanceof Uint8Array&&bytes.length>=45&&bytes.length<=maxBytes&&sig.every((v,i)=>bytes[i]===v));
    const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    let at=8,header,palette,alpha,ended=false,afterData=false;const idat=[];
    const ancillary=new Set(["sRGB","gAMA","cHRM","pHYs"]);
    const seen=new Set();
    while(at+12<=bytes.length) {
        const n=d.getUint32(at), k=type(bytes,at+4),start=at+8,end=start+n;
        require(end+4<=bytes.length&&crc32(bytes.subarray(at+4,end))===d.getUint32(end));
        if(!header) require(k==="IHDR");
        if(k==="IHDR") {
            require(!header&&n===13);
            const width=d.getUint32(start),height=d.getUint32(start+4),depth=bytes[start+8],color=bytes[start+9];
            const channels=({0:1,2:3,3:1,4:2,6:4})[color];
            require(width>0&&height>0&&width<=maxSide&&height<=maxSide&&width*height<=MAX_PIXELS&&channels&&
                (depth===8||([0,3].includes(color)&&[1,2,4].includes(depth)))&&
                !bytes[start+10]&&!bytes[start+11]&&!bytes[start+12]);
            header={width,height,depth,color,channels,row:Math.ceil(width*channels*depth/8)+1};
        }else if(k==="PLTE") {
            require(!palette&&!idat.length&&n>=3&&n<=768&&n%3===0&&[2,3,6].includes(header.color));
            require(header.color!==3||n/3<=2**header.depth);palette=bytes.subarray(start,end);
        }else if(k==="tRNS") {
            require(!alpha&&!idat.length&&((header.color===3&&palette&&n<=palette.length/3)||
                (header.color===0&&n===2)||(header.color===2&&n===6)));alpha=bytes.subarray(start,end);
        }else if(k==="IDAT") {require(!afterData&&n>0);idat.push(bytes.subarray(start,end));}
        else if(k==="IEND"){require(n===0&&idat.length&&end+4===bytes.length);ended=true;break;}
        else {
            // Fixed-size harmless metadata only; no ICC profiles, text or animated PNG.
            const lengths={sRGB:1,gAMA:4,cHRM:32,pHYs:9};
            require(ancillary.has(k)&&!seen.has(k)&&n===lengths[k]);seen.add(k);
        }
        if(idat.length&&k!=="IDAT") afterData=true;
        at=end+4;
        require(idat.length<=4096);
    }
    require(ended&&header&&(header.color!==3||palette));
    return {...header,idat,palette,alpha};
}
export async function validatePNG(bytes,maxSide=MAX_SIDE,maxBytes=MAX_SOURCE) {
    const info=pngInfo(bytes,maxSide,maxBytes);
    await inflateBounded(info.idat,"deflate",info.row*info.height,(part,offset)=>{
        for(let i=(info.row-offset%info.row)%info.row;i<part.length;i+=info.row) require(part[i]<=4);
    });
    return info;
}
// Single regular PNG, central and local headers must agree. No ZIP64,
// encryption, descriptors, directory paths, comments, or multiple entries.
export async function unzipPNG(bytes) {
    require(bytes.length>=98&&bytes.length<=MAX_SOURCE);
    const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),end=bytes.length-22;
    const u16=i=>d.getUint16(i,true),u32=i=>d.getUint32(i,true);
    require(u32(end)===0x06054b50&&u16(end+4)===0&&u16(end+6)===0&&u16(end+8)===1&&u16(end+10)===1&&u16(end+20)===0);
    const c=u32(end+16),cs=u32(end+12);
    require(c+cs===end&&cs>=46&&c>=30&&u32(c)===0x02014b50);
    const flags=u16(c+8),method=u16(c+10),hash=u32(c+16),compressed=u32(c+20),length=u32(c+24),
        nl=u16(c+28),extra=u16(c+30),comment=u16(c+32);
    require((flags===0||flags===2048)&&[0,8].includes(method)&&length>0&&length<=MAX_SOURCE&&compressed>0&&
        nl>0&&nl<=255&&cs===46+nl+extra+comment&&!comment&&u16(c+34)===0&&u32(c+42)===0);
    const name=new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(c+46,c+46+nl));
    require(/^[^/\\:\x00-\x1f]+\.png$/i.test(name)&&!name.startsWith("."));
    const mode=u32(c+38)>>>16;require(!(mode&0xf000)||(mode&0xf000)===0x8000);
    require(u32(0)===0x04034b50&&u16(6)===flags&&u16(8)===method&&u32(14)===hash&&
        u32(18)===compressed&&u32(22)===length&&u16(26)===nl&&
        bytes.subarray(30,30+nl).every((v,i)=>v===bytes[c+46+i]));
    const begin=30+nl+u16(28);require(begin+compressed===c);
    const encoded=bytes.subarray(begin,c),png=new Uint8Array(length);
    if(method===0){require(length===compressed);png.set(encoded);}
    else await inflateBounded([encoded],"deflate-raw",length,(part,offset)=>png.set(part,offset));
    require(crc32(png)===hash);
    return {name,png};
}
