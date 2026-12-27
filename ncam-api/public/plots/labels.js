import {classification} from "./land.js";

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
const padding = 13, gutter = 4;
const subtitle = "600 12px system-ui";

// Include glyph overhang on either side of the centred text.
function measure(ctx,text) {
    const m = ctx.measureText(text);
    return Math.ceil(Math.max(m.width,2*m.actualBoundingBoxLeft,2*m.actualBoundingBoxRight));
}

function wrap(ctx,name,limit,words) {
    if (measure(ctx,name)<=limit) return [name];
    const lines = [];
    let line = "";
    for (const {segment} of segments.segment(name)) {
        if (measure(ctx,line+segment)>limit) {
            const split = line.lastIndexOf(" ");
            if (words && split>0 && segment!==" ") {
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
function box(ctx,p,names,limit,full,font,lineHeight,words=true) {
    const available = limit-2*padding;
    if (available<8) return null;
    const [type,color] = classification(p);
    ctx.font = subtitle;
    const subWidth = full ? measure(ctx,type) : 0;
    if (subWidth>available) return null;
    ctx.font = font;
    const lines = names.flatMap(name=>wrap(ctx,name,available,words));
    const w = Math.max(subWidth,...lines.map(line=>measure(ctx,line)))+2*padding;
    for (const line of lines) {
        const m = ctx.measureText(line);
        lineHeight = Math.max(lineHeight,Math.ceil(2*Math.max(m.actualBoundingBoxAscent,m.actualBoundingBoxDescent))+2);
    }
    const h = 20+lines.length*lineHeight+(full ? 18 : 0);
    if (w>limit) return null;
    return {lines,w,h,font,lineHeight,type:full ? type : "",color};
}

function candidate(ctx,p,left,top,step,width,height,priority) {
    const large = step>=80;
    const font = large ? "600 16px system-ui" : "600 13px system-ui";
    const lineHeight = large ? 22 : 18;
    const screen = width-2*gutter;
    const visible = p.chunks.filter(([x,z]) => left+x*step<width && left+(x+1)*step>0 &&
        top+z*step<height && top+(z+1)*step>0);
    if (!visible.length) return null;

    // Try wider rectangles first, then wrap to narrower ones. Reserve the
    // complete padded background, including the subtitle, before drawing.
    // Only the map substitutes residents. Cap height for large households.
    const residents = p.kind==="private" && p.occupied ? p.residents : null;
    const open = p.kind==="private" && !p.occupied && !p.reclamation_required && !p.residents?.length;
    const names = residents?.length ? residents.slice(0,6) : [open ? "Open" : p.name];
    if (residents?.length>6) names.push("+"+(residents.length-6)+" more");
    const signature = names.join("\n");
    let cache = metrics.get(p);
    if (!cache || cache.ctx!==ctx || cache.step!==step || cache.width!==width ||
        cache.signature!==signature || cache.kind!==p.kind || cache.occupied!==p.occupied) {
        cache = {ctx,step,width,signature,kind:p.kind,occupied:p.occupied,boxes:new Map()};
        metrics.set(p,cache);
    }
    function measured(limit,full,words=true) {
        const key = [limit,full,words].join();
        if (!cache.boxes.has(key)) cache.boxes.set(key,box(ctx,p,names,limit,full,font,lineHeight,words));
        return cache.boxes.get(key);
    }
    const max = Math.min(Math.ceil(screen/step),p.chunks.length);
    for (const full of [true,false]) {
        if (full && step<28) continue;
        // Prefer a complete inspected household callout over a bare or split name.
        if (priority && residents?.length && large && !full) break;
        for (let cols=max;cols>=1;cols--) {
            const limit = Math.min(cols*step-gutter,screen);
            let b = measured(limit,full);
            if (b && b.h+gutter>step && b.lines.length>1) {
                const dense = measured(limit,full,false);
                if (dense && dense.h<b.h && dense.h+gutter<=step) b = dense;
            }
            if (!b || b.h>height-2*gutter || (priority && residents?.length && large && b.lines.length>names.length)) continue;
            const nx = Math.ceil((b.w+gutter)/step), nz = Math.ceil((b.h+gutter)/step);
            const centre = anchor(p,nx,nz,(x,z) => {
                const px = left+x*step, py = top+z*step;
                return px>=b.w/2 && px<=width-b.w/2 && py>=b.h/2 && py<=height-b.h/2;
            });
            if (centre) return {...b,x:left+centre[0]*step,y:top+centre[1]*step};
            cols = Math.min(cols,nx);
        }
    }
    if (!priority) return null;

    // Only the inspected label may leave its geometry. Prefer the visible
    // upper edge, falling below it when the viewport clips the top.
    const [x,z] = visible.reduce((best,c) => c[1]<best[1] ||
        (c[1]===best[1] && Math.abs(c[0]+0.5-p.cx)<Math.abs(best[0]+0.5-p.cx)) ? c : best);
    for (const full of [true,false]) {
        if (full && step<28) continue;
        const b = measured(Math.min(screen,380),full);
        if (!b || b.h>height-2*gutter) continue;
        const above = top+z*step-b.h/2-8;
        const clamp = (v,length,extent) => Math.min(extent-length/2-gutter,Math.max(length/2+gutter,v));
        return {...b,x:clamp(left+(x+0.5)*step,b.w,width),
            y:clamp(above>=b.h/2+gutter ? above : top+(z+1)*step+b.h/2+8,b.h,height)};
    }
    return null;
}

export function labels(ctx,properties,left,top,step,width,height,inspected=null) {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const placed = [];
    const order = inspected ? [inspected,...properties.filter(p=>p!==inspected)] : properties;
    for (const p of order) {
        const b = candidate(ctx,p,left,top,step,width,height,p===inspected);
        if (!b || placed.some(a => Math.abs(a.x-b.x)<(a.w+b.w)/2+gutter &&
            Math.abs(a.y-b.y)<(a.h+b.h)/2+gutter)) continue;
        placed.push(b);
        ctx.fillStyle = "#0b0e12fa";
        ctx.beginPath();
        ctx.roundRect(b.x-b.w/2,b.y-b.h/2,b.w,b.h,7);
        ctx.fill();
        ctx.font = b.font;
        ctx.fillStyle = "#fafafa";
        let y = b.y-b.h/2+10+b.lineHeight/2;
        for (const line of b.lines) {
            ctx.fillText(line,b.x,y);
            y += b.lineHeight;
        }
        if (b.type) {
            ctx.font = subtitle;
            ctx.fillStyle = b.color;
            ctx.fillText(b.type,b.x,b.y+b.h/2-18);
        }
    }
    ctx.restore();
}
