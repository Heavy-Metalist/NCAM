// Test/loopback only: private disk-backed R2 subset and PNG tiler.
// No Worker imports this module. No network or provider credentials.
import {mkdirSync,readFileSync,writeFileSync,existsSync,renameSync,unlinkSync} from "node:fs";
import {join,dirname} from "node:path";
import {createHash,randomBytes} from "node:crypto";
import {crc32,deflateSync,inflateSync} from "node:zlib";
import {random,now} from "../security.mjs";
import {tilePlan,tileCount} from "../public/plots/terrain-layout.js";
import {validatePNG} from "../public/plots/terrain-format.js";

export function localBucket(directory) {
    mkdirSync(directory,{recursive:true,mode:0o700});
    function path(key){
        if(!/^caeldun\/v1\/[\w-]{43}\/[0-7]\/\d{1,2}\/\d{1,2}\/[a-f0-9]{64}\.png$/.test(key))throw Error("Invalid local key");
        return join(directory,...key.split("/"));
    }
    return {
        async put(key,value){
            const file=path(key);mkdirSync(dirname(file),{recursive:true,mode:0o700});
            const tmp=file+"."+randomBytes(8).toString("hex");
            try{writeFileSync(tmp,value,{mode:0o600,flag:"wx"});if(!existsSync(file))renameSync(tmp,file);}
            finally{if(existsSync(tmp))unlinkSync(tmp);}
        },
        async get(key){const file=path(key);if(!existsSync(file))return null;
            const body=readFileSync(file);return {size:body.length,body};}
    };
}
export function memoryBucket(){
    const objects=new Map();
    return {objects,async put(k,v){objects.set(k,new Uint8Array(v));},async get(k){const body=objects.get(k);return body?{size:body.length,body}:null;}};
}
function section(type,bytes){
    const out=Buffer.alloc(bytes.length+12);out.writeUInt32BE(bytes.length);
    out.write(type,4);Buffer.from(bytes).copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);return out;
}
export function rgbPNG(width,height,pixel) {
    const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
    const rows=Buffer.alloc((width*3+1)*height);
    for(let z=0;z<height;z++)for(let x=0;x<width;x++){
        const [r,g,b]=pixel(x,z),i=z*(width*3+1)+1+x*3;rows[i]=r;rows[i+1]=g;rows[i+2]=b;
    }
    return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),section("IHDR",header),section("IDAT",deflateSync(rows)),section("IEND",Buffer.alloc(0))]);
}
function paeth(a,b,c){const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;}
async function decode(bytes){
    const info=await validatePNG(bytes),{width,height,channels,depth,color,row,palette,alpha}=info;
    const raw=inflateSync(Buffer.concat(info.idat),{maxOutputLength:row*height});
    const stride=row-1,bpp=Math.max(1,Math.ceil(channels*depth/8)),data=Buffer.alloc(stride*height);
    for(let z=0;z<height;z++){
        const filter=raw[z*row];
        for(let x=0;x<stride;x++){
            const i=z*stride+x,a=x>=bpp?data[i-bpp]:0,b=z?data[i-stride]:0,c=z&&x>=bpp?data[i-stride-bpp]:0;
            data[i]=(raw[z*row+x+1]+[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][filter])&255;
        }
    }
    const pixel=(x,z)=>{
        const i=z*stride+Math.floor(x*channels*depth/8),v=depth===8?data[i]:(data[i]>>(8-depth-(x*depth)%8))&((1<<depth)-1);
        let rgb,a=255;
        if(color===3){rgb=[palette[v*3]||0,palette[v*3+1]||0,palette[v*3+2]||0];a=alpha?.[v]??255;}
        else if(color===0||color===4){const gray=Math.round(v*255/((1<<depth)-1));rgb=[gray,gray,gray];a=color===4?data[i+1]:alpha&&v===((alpha[0]<<8)|alpha[1])?0:255;}
        else{rgb=[v,data[i+1],data[i+2]];a=color===6?data[i+3]:alpha&&rgb.every((v,k)=>v===((alpha[k*2]<<8)|alpha[k*2+1]))?0:255;}
        return a===255?rgb:rgb.map((v,k)=>Math.round((v*a+[24,58,74][k]*(255-a))/255));
    };
    return {width,height,pixel};
}
// Local external --terrain seed only, with the same regional pyramid geometry.
// The live Owner workflow always uses real authenticated Worker APIs.
export async function seedTerrain(env,bytes,x,z){
    const image=await decode(bytes),region={x,z,width:image.width,height:image.height};
    const db=env.DB.sql,id=random(),version=random(),s=db.prepare("SELECT * FROM ncpa_terrain_state").get();
    const previous=db.prepare("SELECT layers FROM ncpa_terrain_versions WHERE id=?").get(s.active);
    const layers=JSON.parse(previous.layers);if(layers.length>=128)throw Error("Local terrain layer cap");
    db.prepare("INSERT INTO ncpa_terrain_regions VALUES(?,?,?,?,?,?,?,?,?)")
        .run(id,s.revision,x,z,image.width,image.height,tileCount(region),now(),"staging");
    for(const {t,png,hash} of pyramid(image,region)){
        await env.TERRAIN.put(`caeldun/v1/${id}/${t.level}/${t.tx}/${t.tz}/${hash}.png`,png);
        db.prepare("INSERT INTO ncpa_terrain_tiles VALUES(?,?,?,?,?,?,1)").run(id,t.level,t.tx,t.tz,hash,png.length);
    }
    db.prepare("INSERT INTO ncpa_terrain_versions VALUES(?,?,?,?,?)").run(version,s.active,id,JSON.stringify([...layers,id]),now());
    return id;
}


// Generate exactly the same bytes for first publication and local recovery.
function* pyramid(image,region) {
    const {x,z}=region;
    for(const t of tilePlan(region)){
        const factor=2**t.level,png=rgbPNG(t.pw,t.ph,(u,v)=>image.pixel(
            Math.min(t.x-x+t.width-1,t.x-x+u*factor),Math.min(t.z-z+t.height-1,t.z-z+v*factor)));
        const hash=createHash("sha256").update(png).digest("hex");
        yield {t,png,hash};
    }
}

// The preview database can survive a partial copy of its sibling tile folder.
// Recover only content-addressed tiles matching the supplied original, never
// substitute it for another export at the same coordinates.
export async function prepareTerrain(env,bytes,x,z) {
    const db=env.DB.sql;
    const state=db.prepare("SELECT active FROM ncpa_terrain_state").get();
    if(state.active==="empty") return seedTerrain(env,bytes,x,z);
    const image=await decode(bytes),region={x,z,width:image.width,height:image.height};
    const lookup=db.prepare(`SELECT t.region_id FROM ncpa_terrain_tiles t
        JOIN ncpa_terrain_regions r ON r.id=t.region_id
        WHERE r.status='published' AND r.x=? AND r.z=? AND r.width=? AND r.height=?
        AND t.level=? AND t.tx=? AND t.tz=? AND t.digest=? AND t.ready=1`);
    for(const {t,png,hash} of pyramid(image,region)){
        for(const row of lookup.all(x,z,image.width,image.height,t.level,t.tx,t.tz,hash)){
            const key=`caeldun/v1/${row.region_id}/${t.level}/${t.tx}/${t.tz}/${hash}.png`;
            if(!await env.TERRAIN.get(key)) await env.TERRAIN.put(key,png);
        }
    }
}
