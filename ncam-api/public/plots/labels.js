import {classification} from "./land.js";

// Find a fully occupied rectangle nearest the centroid. A bounding box or
// centroid alone can land in a courtyard or between disconnected islands.
export function anchor(property,columns,rows) {
    if (columns*rows>property.chunks.length) return null;
    let best = null, distance = Infinity;
    for (const [x,z] of property.chunks) {
        const cx = x+columns/2, cz = z+rows/2;
        const score = (cx-property.cx)**2+(cz-property.cz)**2;
        if (score >= distance) continue;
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

export function labels(ctx,properties,left,top,step,width,height) {
    const title = "600 13px system-ui", subtitle = "600 11px system-ui";
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const placed = [];
    for (const p of properties) {
        const [type,color] = classification(p);
        ctx.font = title;
        const textWidth = ctx.measureText(p.name).width;
        ctx.font = subtitle;
        for (const full of [true,false]) {
            if (full && step<14) continue;
            const w = Math.ceil(Math.max(textWidth,full ? ctx.measureText(type).width : 0))+18;
            const h = full ? 42 : 25;
            const point = anchor(p,Math.ceil((w+4)/step),Math.ceil((h+4)/step));
            if (!point) continue;
            const x = left+point[0]*step, y = top+point[1]*step;
            if (x<w/2 || x>width-w/2 || y<h/2 || y>height-h/2 ||
                placed.some(b => Math.abs(x-b.x)<(w+b.w)/2+4 && Math.abs(y-b.y)<(h+b.h)/2+4)) continue;
            placed.push({x,y,w,h});
            ctx.fillStyle = "#10151cf2";
            ctx.beginPath();
            ctx.roundRect(x-w/2,y-h/2,w,h,5);
            ctx.fill();
            ctx.font = title;
            ctx.fillStyle = "#fafafa";
            ctx.fillText(p.name,x,y-(full ? 8 : 0));
            if (full) {
                ctx.font = subtitle;
                ctx.fillStyle = color;
                ctx.fillText(type,x,y+8);
            }
            break;
        }
    }
    ctx.restore();
}
