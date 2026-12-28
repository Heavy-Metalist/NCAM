// North-up. Camera positions and cursor locations are measured in blocks.
export const size = 16;
export function locate(view,x,y) {
    return {x:view.x + x/view.scale, z:view.z + y/view.scale};
}
export function chunk({x,z}) {
    return [Math.floor(x/size),Math.floor(z/size)];
}
export function zoom(view,x,y,factor,minimum=0.65,overview=null) {
    const anchor = locate(view,x,y);
    const scale = Math.max(minimum,Math.min(10,view.scale*factor));
    if (overview && factor<1) {
        if (scale<=minimum*(1+1e-12) || view.scale<=minimum) return {...overview};
        const remaining = (scale-minimum)/(view.scale-minimum);
        return {x:overview.x+(view.x-overview.x)*remaining,
            z:overview.z+(view.z-overview.z)*remaining,scale};
    }
    return {x:anchor.x-x/scale,z:anchor.z-y/scale,scale};
}

// Emit exposed edges only. Concavities, holes and disconnected cells survive.
export function outline(cells) {
    const edges = [];
    for (const key of cells) {
        const [x,z] = key.split(",").map(Number);
        if (!cells.has([x-1,z].join())) edges.push([x,z,x,z+1]);
        if (!cells.has([x+1,z].join())) edges.push([x+1,z,x+1,z+1]);
        if (!cells.has([x,z-1].join())) edges.push([x,z,x+1,z]);
        if (!cells.has([x,z+1].join())) edges.push([x,z+1,x+1,z+1]);
    }
    return edges;
}

export function fit(area,width,height) {
    return {x:area.x+area.width/2,z:area.z+area.height/2,
        scale:Math.min(10,width/area.width,height/area.height)};
}

export function inside(area,{x,z}) {
    return x >= area.x && x < area.x+area.width && z >= area.z && z < area.z+area.height;
}

// Split the segment exactly at vertical and horizontal grid crossings.
// Midpoints visit each traversed cell once, even for fast diagonal strokes.
export function stroke(from,to,area) {
    const cuts = new Set([0,1]);
    for (const [axis,length] of [["x",area.width],["z",area.height]]) {
        const delta = to[axis]-from[axis];
        if (!delta) continue;
        const low=Math.max(area[axis],Math.min(from[axis],to[axis]));
        const high=Math.min(area[axis]+length,Math.max(from[axis],to[axis]));
        for (let line=Math.ceil(low/size)*size;line<=high;line+=size) {
            const t = (line-from[axis])/delta;
            if (t>0 && t<1) cuts.add(t);
        }
    }
    const points = [...cuts].sort((a,b)=>a-b);
    const result = new Set();
    function visit(p) {
        if (inside(area,p)) result.add(chunk(p).join());
    }
    visit(from);
    for (let i=1;i<points.length;i++) {
        const t = (points[i-1]+points[i])/2;
        visit({x:from.x+t*(to.x-from.x),z:from.z+t*(to.z-from.z)});
    }
    visit(to);
    return result;
}

// Grow from the home footprint through overlapping or edge-adjacent
// imports. Test actual rectangles, never gaps inside their bounding box.
export function connectedExtent(home,regions) {
    const connected=[home],remaining=new Set(regions);
    let {x,z,width,height}=home;
    let east=x+width,south=z+height;
    for(const a of connected) for(const b of remaining) {
        const dx=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x);
        const dz=Math.min(a.z+a.height,b.z+b.height)-Math.max(a.z,b.z);
        if(dx<0 || dz<0 || (!dx && !dz)) continue;
        remaining.delete(b);
        connected.push(b);
        x=Math.min(x,b.x); z=Math.min(z,b.z);
        east=Math.max(east,b.x+b.width); south=Math.max(south,b.z+b.height);
    }
    return {x,z,width:east-x,height:south-z};
}
