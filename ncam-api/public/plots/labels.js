import {classification,available} from "./land.js";

// Find a fully occupied rectangle nearest the centroid. A bounding box or
// centroid alone can land in a courtyard or between disconnected islands.
export function anchor(property,columns,rows,visible=()=>true) {
    if (columns*rows>property.chunks.length) return null;
    let best = null, distance = Infinity;
    for (const [x,z] of property.chunks) {
        const cx = x+columns/2, cz = z+rows/2;
        const score = (cx-property.cx)**2+(cz-property.cz)**2;
        if (score >= distance || !visible(cx,cz)) continue;
        let fits = true;
        for (let i=0;i<columns && fits;i++)
            for (let j=0;j<rows;j++)
                if (!property.cells.has([x+i,z+j].join())) { fits=false; break; }
        if (fits) {
            best = [cx,cz];
            distance = score;
        }
    }
    return best;
}

const segments = new Intl.Segmenter(undefined,{granularity:"grapheme"});
const padding = 10, inset = 6, gutter = 4;
const subtitle = "600 12px system-ui";

// Build solid rectangles from consecutive column heights. A rectangle can
// span even and odd chunk counts alike, independently of the size of its text.
// Cache in world coordinates so dragging and zooming need no geometry scan.
const interiors = new WeakMap();
function spaces(p) {
    if (interiors.has(p)) return interiors.get(p);
    const chunks = [...p.chunks].sort(([x,z],[a,b])=>z-b || x-a);
    const heights = new Map(), stack = [], rects = [];
    function close(end,z,height) {
        let start = end;
        while (stack.length && stack.at(-1).h>height) {
            const {x,h} = stack.pop();
            start = x;
            const w = end-x, cx = x+w/2, cz = z+1-h/2;
            rects.push({cx,cz,w,h,distance:(cx-p.cx)**2+(cz-p.cz)**2});
        }
        if (height && stack.at(-1)?.h!==height) stack.push({x:start,h:height});
    }
    for (const [i,[x,z]] of chunks.entries()) {
        const prev = heights.get(x);
        const h = prev?.z===z-1 ? prev.h+1 : 1;
        heights.set(x,{z,h});
        close(x,z,h);
        const next = chunks[i+1];
        if (!next || next[1]!==z || next[0]!==x+1) close(x+1,z,0);
    }
    rects.sort((a,b)=>b.w*b.h-a.w*a.h || a.distance-b.distance);
    interiors.set(p,rects);
    return rects;
}

// Include glyph overhang on either side of the centred text.
function measure(ctx,text) {
    const m = ctx.measureText(text);
    return Math.ceil(Math.max(m.width,2*m.actualBoundingBoxLeft,2*m.actualBoundingBoxRight));
}

function wrap(ctx,name,limit) {
    if (measure(ctx,name)<=limit) return [name];
    const lines = [];
    let line = "";
    for (const {segment} of segments.segment(name)) {
        if (measure(ctx,line+segment)>limit) {
            const split = line.lastIndexOf(" ");
            if (split>0 && segment!==" ") {
                lines.push(line.slice(0,split));
                line = line.slice(split+1);
            }
            if (measure(ctx,line+segment)>limit) {
                if (line) lines.push(line.trimEnd());
                line = "";
            }
        }
        if (line || segment!==" ") line += segment;
    }
    if (line) lines.push(line);
    return lines;
}

// Cache only measurements for this scale. Positions and collisions are
// always recomputed, including when a neighbouring parcel is selected.
const metrics = new WeakMap();
function box(ctx,p,names,limit,full,size,unbreakable) {
    const room = limit-2*padding;
    if (room<8) return null;
    const [type,color] = classification(p);
    ctx.font = subtitle;
    const subWidth = full ? measure(ctx,type) : 0;
    if (subWidth>room) return null;
    const font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
    ctx.font = font;
    // A Minecraft identity is indivisible, even at underscores. Try a
    // smaller font or defer to the inspected callout if it cannot fit.
    const lines = unbreakable ? names : wrap(ctx,names[0],room);
    const w = Math.max(subWidth,...lines.map(line=>measure(ctx,line)))+2*padding;
    if (w>limit) return null;
    let lineHeight = size+4;
    const offsets = lines.map(line=>{
        const m = ctx.measureText(line);
        const {actualBoundingBoxAscent:a,actualBoundingBoxDescent:d} = m;
        lineHeight = Math.max(lineHeight,Math.ceil(a+d)+2);
        return [(m.actualBoundingBoxLeft-m.actualBoundingBoxRight)/2,(a-d)/2];
    });
    const h = 2*inset+lines.length*lineHeight+(full ? 18 : 0);
    return {lines,offsets,w,h,font,lineHeight,type:full ? type : "",color};
}

const overlaps = (a,b)=>Math.abs(a.x-b.x)<(a.w+b.w)/2+gutter &&
    Math.abs(a.y-b.y)<(a.h+b.h)/2+gutter;
const clamp = (v,min,max)=>Math.min(max,Math.max(min,v));

// Prefer the exact centre. Slide inside the same solid region only when
// the viewport, a map control or a review marker gets in the way.
function place(b,cx,cy,x1,y1,x2,y2,reserved) {
    if (!b || b.w>x2-x1 || b.h>y2-y1) return null;
    const x = clamp(cx,x1+b.w/2,x2-b.w/2), y = clamp(cy,y1+b.h/2,y2-b.h/2);
    const centred = {...b,x,y};
    const obstacle = reserved.find(a=>overlaps(a,centred));
    if (!obstacle) return centred;
    const dx = (obstacle.w+b.w)/2+gutter, dy = (obstacle.h+b.h)/2+gutter;
    const options = [[x,obstacle.y+dy],[x,obstacle.y-dy],[obstacle.x+dx,y],[obstacle.x-dx,y]];
    const cost = ([u,v])=>(x-u)**2+(y-v)**2;
    for (const [u,v] of options.sort((a,b)=>cost(a)-cost(b))) {
        if (u-b.w/2<x1 || u+b.w/2>x2 || v-b.h/2<y1 || v+b.h/2>y2) continue;
        const moved = {...b,x:u,y:v};
        if (!reserved.some(a=>overlaps(a,moved))) return moved;
    }
    return null;
}

function candidate(ctx,p,left,top,step,width,height,priority,reserved) {
    const screen = width-2*gutter;
    const visible = ([x,z]) => left+x*step<width && left+(x+1)*step>0 &&
        top+z*step<height && top+(z+1)*step>0;
    if (!p.chunks.some(visible)) return null;

    // Only the map substitutes residents. Cap height for large households.
    const residents = p.kind==="private" && p.occupied ? p.residents : null;
    const open = available(p);
    const names = residents?.length ? residents.slice(0,6) : [open ? "Open" : p.name];
    if (residents?.length>6) names.push("+"+(residents.length-6)+" more");
    const unbreakable = open || !!residents?.length;
    const signature = [classification(p)[0],unbreakable,...names].join("\n");
    let cache = metrics.get(p);
    if (!cache || cache.ctx!==ctx || cache.step!==step || cache.width!==width || cache.signature!==signature) {
        cache = {ctx,step,width,signature,boxes:new Map()};
        metrics.set(p,cache);
    }
    function measured(limit,full,size) {
        const key = [limit,full,size].join();
        if (!cache.boxes.has(key)) {
            if (cache.boxes.size>=128) cache.boxes.clear();
            cache.boxes.set(key,box(ctx,p,names,limit,full,size,unbreakable));
        }
        return cache.boxes.get(key);
    }
    const preferred = Math.min(16,12+Math.floor(step/20));
    for (const full of [true,false]) {
        if (full && step<28) continue;
        if (priority && residents?.length && step>=80 && !full) break;
        for (const r of spaces(p)) {
            const cx = left+r.cx*step, cy = top+r.cz*step;
            const halfW = r.w*step/2-gutter, halfH = r.h*step/2-gutter;
            const x1 = Math.max(gutter,cx-halfW), x2 = Math.min(width-gutter,cx+halfW);
            const y1 = Math.max(gutter,cy-halfH), y2 = Math.min(height-gutter,cy+halfH);
            if (x2-x1<28 || y2-y1<28) continue;
            // Keep normal line breaks stable as the map pans. Reflow the
            // inspected name to use the portion still inside the viewport.
            const limit = Math.floor(priority ? x2-x1 : Math.min(2*halfW,screen));
            for (let size=preferred;size>=12;size--) {
                const b = measured(limit,full,size);
                if (!unbreakable && b?.lines.length>4 && (!priority || !full)) continue;
                const placed = place(b,cx,cy,x1,y1,x2,y2,reserved);
                if (placed) return placed;
            }
        }
    }
    if (!priority) return null;

    // Only the inspected label may leave its geometry. Prefer the visible
    // upper edge, falling below it when the viewport clips the top.
    const [x,z] = p.chunks.filter(visible).reduce((best,c) => c[1]<best[1] ||
        (c[1]===best[1] && Math.abs(c[0]+0.5-p.cx)<Math.abs(best[0]+0.5-p.cx)) ? c : best);
    for (const full of [true,false]) {
        if (full && step<28) continue;
        const b = measured(Math.min(screen,380),full,preferred);
        if (!b || b.h>height-2*gutter) continue;
        const above = top+z*step-b.h/2-8;
        const cy = above>=b.h/2+gutter ? above : top+(z+1)*step+b.h/2+8;
        const placed = place(b,left+(x+0.5)*step,cy,gutter,gutter,width-gutter,height-gutter,reserved);
        if (placed) return placed;
    }
    return null;
}

export function labels(ctx,properties,left,top,step,width,height,inspected=null,reserved=[]) {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const placed = [];
    const order = inspected ? [inspected,...properties.filter(p=>p!==inspected)] : properties;
    for (const p of order) {
        const b = candidate(ctx,p,left,top,step,width,height,p===inspected,reserved);
        if (!b || placed.some(a=>overlaps(a,b))) continue;
        placed.push(b);
        ctx.save();
        ctx.shadowColor = "rgba(0,0,0,0.32)";
        ctx.shadowBlur = 3;
        ctx.shadowOffsetY = 1;
        ctx.fillStyle = "#0b0e12fa";
        ctx.beginPath();
        ctx.roundRect(b.x-b.w/2,b.y-b.h/2,b.w,b.h,5);
        ctx.fill();
        ctx.restore();
        ctx.font = b.font;
        ctx.fillStyle = "#fafafa";
        let y = b.y-b.h/2+inset+b.lineHeight/2;
        for (const [i,line] of b.lines.entries()) {
            const [dx,dy] = b.offsets[i];
            ctx.fillText(line,b.x+dx,y+dy);
            y += b.lineHeight;
        }
        if (b.type) {
            ctx.font = subtitle;
            ctx.fillStyle = b.color;
            ctx.fillText(b.type,b.x,b.y+b.h/2-inset-8);
        }
    }
    ctx.restore();
}
