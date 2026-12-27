// North-up. Camera positions and cursor locations are measured in blocks.
export const size = 16;
export function locate(view,x,y) {
    return {x:view.x + x/view.scale, z:view.z + y/view.scale};
}
export function chunk({x,z}) {
    return [Math.floor(x/size),Math.floor(z/size)];
}
export function zoom(view,x,y,factor,minimum=0.65) {
    const anchor = locate(view,x,y);
    const scale = Math.max(minimum,Math.min(10,view.scale*factor));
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
        scale:Math.min(width/area.width,height/area.height)};
}

export function inside(area,{x,z}) {
    return x >= area.x && x < area.x+area.width && z >= area.z && z < area.z+area.height;
}
