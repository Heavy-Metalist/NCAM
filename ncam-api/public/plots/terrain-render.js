import {viewportTiles,MAX_TILE} from "./terrain-layout.js";
// Only decoded, currently/recently visible 256px tiles; never a world canvas.
const LIMIT=96,CONCURRENCY=4;
const prefix="/api/ncpa/terrain/tile/";
const id=(r,t)=>r.id+"/"+t.level+"/"+t.tx+"/"+t.tz;
export class TileRenderer {
    constructor(redraw,report=()=>{}) {
        this.report=report;
        this.redraw=redraw;this.regions=[];this.cache=new Map();this.pending=new Map();
        this.failure=new Map();this.desired=new Map();this.generation=0;
    }
    reset(regions) {
        clearTimeout(this.retry);this.retry=null;this.report("");
        this.generation++;this.regions=regions;
        for(const bitmap of this.cache.values()) bitmap.close();
        this.cache.clear();this.failure.clear();this.desired.clear();
        // Keep aborted jobs in pending until their finally handlers run.
        for(const controller of this.pending.values()) controller.abort();
    }
    draw(ctx,view,width,height,unit=16) {
        const visible=[];
        for(const r of this.regions) {
            // Completely covered historical layers need no requests.
            if(this.regions.some((n,i)=>i>this.regions.indexOf(r)&&n.x<=r.x&&n.z<=r.z&&
                n.x+n.width>=r.x+r.width&&n.z+n.height>=r.z+r.height))continue;
            const tiles=viewportTiles(r,view,width,height);
            if(tiles.length) visible.push({r,tiles});
        }
        const desired=new Map();
        // Latest layers first, then tiles closest to the camera. Bound the
        // visible workload even with many sparse/overlapping layers.
        for(const {r,tiles} of [...visible].reverse()) {
            tiles.sort((a,b)=>Math.hypot(a.x+a.width/2-view.x,a.z+a.height/2-view.z)-
                Math.hypot(b.x+b.width/2-view.x,b.z+b.height/2-view.z));
            for(const t of tiles) if(desired.size<LIMIT) desired.set(id(r,t),{r,t});
        }
        this.desired=desired;
        const failures=[...desired.keys()].filter(k=>this.failure.has(k));
        this.report(failures.length?"Terrain tiles unavailable. Toggle Terrain to retry. Check private storage or reimport the original PNG if needed.":"");
        clearTimeout(this.retry);
        const now=Date.now(),waiting=failures.map(k=>this.failure.get(k)).filter(time=>Number.isFinite(time)&&time>now);
        if(waiting.length)this.retry=setTimeout(()=>this.redraw(),Math.min(...waiting)-now+10);
        for(const [k,c] of this.pending) if(!desired.has(k)) c.abort();
        for(const {r,tiles} of visible) {
            // An unavailable replacement shows grid, not misleading old imagery.
            ctx.fillStyle="#183a4a";ctx.fillRect(r.x/unit,r.z/unit,r.width/unit,r.height/unit);
            for(const t of tiles) {
                const k=id(r,t),bitmap=this.cache.get(k);
                if(!bitmap||!desired.has(k))continue;
                this.cache.delete(k);this.cache.set(k,bitmap);
                ctx.drawImage(bitmap,t.x/unit,t.z/unit,t.width/unit,t.height/unit);
            }
        }
        this.pump();
    }
    pump() {
        for(const [k,{t}] of this.desired) {
            if(this.pending.size>=CONCURRENCY)break;
            if(this.cache.has(k)||this.pending.has(k)||(this.failure.get(k)||0)>Date.now())continue;
            this.load(k,t);
        }
    }
    async load(k,t) {
        const controller=new AbortController(),generation=this.generation;
        this.pending.set(k,controller);
        const timeout=setTimeout(()=>controller.abort(),15000);
        try {
            const response=await fetch(prefix+k,{cache:"no-store",mode:"same-origin",redirect:"error",signal:controller.signal});
            if(!response.ok||response.headers.get("content-type")!=="image/png"||
                Number(response.headers.get("content-length"))>MAX_TILE)throw Error();
            const blob=await response.blob();if(blob.size>MAX_TILE)throw Error();
            const bitmap=await createImageBitmap(blob);
            if(bitmap.width!==t.pw||bitmap.height!==t.ph){bitmap.close();throw Error();}
            if(generation!==this.generation||!this.desired.has(k)||controller.signal.aborted){
                bitmap.close();return;
            }
            this.cache.set(k,bitmap);
            while(this.cache.size>LIMIT){const oldest=this.cache.keys().next().value;this.cache.get(oldest).close();this.cache.delete(oldest);}
            this.failure.delete(k);this.redraw();
        }catch{
            if(generation===this.generation&&this.desired.has(k)){
                // One automatic retry per view. A missing object must not
                // generate indefinite background traffic.
                this.failure.set(k,this.failure.has(k)?Infinity:Date.now()+60000);
                this.redraw();
                while(this.failure.size>LIMIT)this.failure.delete(this.failure.keys().next().value);
            }
        }finally{
            clearTimeout(timeout);this.pending.delete(k);this.pump();
        }
    }
    pause() {
        clearTimeout(this.retry);this.failure.clear();this.report("");this.desired.clear();for(const c of this.pending.values())c.abort();
    }
}
