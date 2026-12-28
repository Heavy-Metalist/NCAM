// Regional pyramids: a tile's northwest world position is independent of the camera.
// Each immutable overlay covers its exact half-open rectangle; no global raster.
export const TILE=256, LEVELS=8, MAX_SIDE=4096, MAX_PIXELS=MAX_SIDE**2;
export const WORLD_LIMIT=30000000, MAX_LAYERS=128, MAX_IMPORTS=256, MAX_WORKING=64;
export const MAX_SOURCE=32*1024*1024, MAX_TILE=300000, MAX_TILE_COUNT=512;
export function rectangle(a,max=MAX_SIDE) {
    return a && [a.x,a.z,a.width,a.height].every(Number.isSafeInteger) &&
        a.width>0 && a.height>0 && a.width<=max && a.height<=max &&
        a.x>=-WORLD_LIMIT && a.z>=-WORLD_LIMIT &&
        a.x+a.width<=WORLD_LIMIT && a.z+a.height<=WORLD_LIMIT;
}
export function tileShape(r,level,tx,tz) {
    if (![level,tx,tz].every(Number.isSafeInteger)||level<0||level>=LEVELS||tx<0||tz<0) return null;
    const factor=2**level, span=TILE*factor, ox=tx*span, oz=tz*span;
    if (ox>=r.width||oz>=r.height) return null;
    const width=Math.min(span,r.width-ox),height=Math.min(span,r.height-oz);
    return {x:r.x+ox,z:r.z+oz,width,height,pw:Math.ceil(width/factor),ph:Math.ceil(height/factor)};
}
export function* tilePlan(r) {
    for(let level=0;level<LEVELS;level++) {
        const span=TILE*2**level;
        for(let tz=0;tz<Math.ceil(r.height/span);tz++)
            for(let tx=0;tx<Math.ceil(r.width/span);tx++)
                yield {level,tx,tz,...tileShape(r,level,tx,tz)};
    }
}
export function tileCount(r) { return [...tilePlan(r)].length; }
export function levelFor(scale) { return Math.min(LEVELS-1,Math.max(0,Math.floor(Math.log2(1/scale)))); }
export function viewportTiles(r,view,width,height) {
    const level=levelFor(view.scale),span=TILE*2**level;
    const x0=Math.max(r.x,view.x-width/(2*view.scale)),z0=Math.max(r.z,view.z-height/(2*view.scale));
    const x1=Math.min(r.x+r.width,view.x+width/(2*view.scale)),z1=Math.min(r.z+r.height,view.z+height/(2*view.scale));
    if(x1<=x0||z1<=z0) return [];
    const output=[];
    for(let tz=Math.floor((z0-r.z)/span);tz<Math.ceil((z1-r.z)/span);tz++)
        for(let tx=Math.floor((x0-r.x)/span);tx<Math.ceil((x1-r.x)/span);tx++)
            output.push({level,tx,tz,...tileShape(r,level,tx,tz)});
    return output;
}
export function filenameCoordinates(name) {
    const m=/_x(-?\d+)_z(-?\d+)\.png$/i.exec(name);
    if(!m) return null;
    const x=Number(m[1]),z=Number(m[2]);
    return Number.isSafeInteger(x)&&Number.isSafeInteger(z)&&Math.abs(x)<=WORLD_LIMIT&&Math.abs(z)<=WORLD_LIMIT?{x,z}:null;
}
