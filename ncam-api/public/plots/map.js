import {workspace} from "/workspace.js";
import {chunk,locate,outline,size,zoom} from "./geometry.js";

const $ = selector => document.querySelector(selector);
const canvas = $("canvas");
const ctx = canvas.getContext("2d");
const terrain = new Image();
terrain.src = "terrain.svg";
const boundary = [[-8,-6],[-4,-6],[-4,-8],[3,-8],[3,-5],[6,-5],[6,1],[5,1],[5,6],[1,6],[1,8],[-6,8],[-6,5],[-9,5],[-9,-1],[-8,-1]];
const zones = [
    ["Old Town","#80ddc9",[[-6,-4],[0,-4],[0,1],[-4,1],[-4,0],[-6,0]],-3,-2],
    ["East Bank","#beafff",[[1,-4],[4,-4],[4,-2],[6,-2],[6,0],[1,0]],3.5,-1.3],
    ["Harbour","#85ceff",[[-2,3],[5,3],[5,5],[3,5],[3,6],[-2,6]],1,4.5]
];
const cells = new Set();
let width,height,view,cursor,drag,csrf,drafting = false;
let frame;
function redraw() {
    if (!frame) frame = requestAnimationFrame(draw);
}
function centre() {
    view = {x:-8,z:-8,scale:Math.min(width/13,height/19)/size};
    pointer(0,0);
}
new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio,2);
    canvas.width = width*ratio;
    canvas.height = height*ratio;
    if (!view) centre();
    redraw();
}).observe(canvas);
terrain.onload = redraw;
terrain.onerror = () => { $("#error").textContent = "Terrain unavailable."; };

function polygon(points,color,fill) {
    ctx.beginPath();
    for (const [x,z] of points) ctx.lineTo(x,z);
    ctx.closePath();
    if (fill) {
        ctx.fillStyle = color+"46";
        ctx.fill();
    }
    ctx.strokeStyle = color;
    ctx.stroke();
}

function draw() {
    frame = null;
    const step = size*view.scale;
    const left = width/2-view.x*view.scale;
    const top = height/2-view.z*view.scale;
    ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
    ctx.clearRect(0,0,width,height);
    ctx.save();
    ctx.translate(left,top);
    ctx.scale(step,step);
    if (terrain.naturalWidth) ctx.drawImage(terrain,-24,-18,48,36);
    if ($("#grid").checked) {
        const x0 = Math.floor(-left/step), z0 = Math.floor(-top/step);
        const x1 = x0+Math.ceil(width/step)+1, z1 = z0+Math.ceil(height/step)+1;
        ctx.beginPath();
        for (let x=x0;x<=x1;x++) { ctx.moveTo(x,z0); ctx.lineTo(x,z1); }
        for (let z=z0;z<=z1;z++) { ctx.moveTo(x0,z); ctx.lineTo(x1,z); }
        ctx.lineWidth = 1/step;
        ctx.strokeStyle = "#d3e6ee3f";
        ctx.stroke();
    }
    ctx.lineWidth = 2/step;
    if ($("#zones").checked) for (const [,color,points] of zones) polygon(points,color,true);
    if ($("#territory").checked) {
        ctx.setLineDash([8/step,4/step]);
        polygon(boundary,"#ffda85",false);
        ctx.setLineDash([]);
    }
    ctx.fillStyle = "#ffc44977";
    for (const key of cells) ctx.fillRect(...key.split(",").map(Number),1,1);
    ctx.beginPath();
    for (const [x,z,u,v] of outline(cells)) { ctx.moveTo(x,z); ctx.lineTo(u,v); }
    ctx.strokeStyle = "#ffe09b";
    ctx.stroke();
    ctx.strokeStyle = "#fff";
    ctx.strokeRect(...chunk(cursor),1,1);
    ctx.restore();
    if ($("#zones").checked && step >= 19) {
        ctx.font = "600 12px system-ui";
        ctx.textAlign = "center";
        for (const [name,color,,x,z] of zones) {
            const w = ctx.measureText(name).width+16;
            ctx.fillStyle = "#111720e6";
            ctx.beginPath();
            ctx.roundRect(left+x*step-w/2,top+z*step-11,w,22,5);
            ctx.fill();
            ctx.fillStyle = color;
            ctx.fillText(name,left+x*step,top+z*step+4);
        }
    }
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(width-14-step,height-17);
    ctx.lineTo(width-14-step,height-12);
    ctx.lineTo(width-14,height-12);
    ctx.lineTo(width-14,height-17);
    ctx.stroke();
}

function pointer(x,y) {
    view.x = Math.min(24*size,Math.max(-24*size,view.x));
    view.z = Math.min(18*size,Math.max(-18*size,view.z));
    cursor = locate(view,x,y);
    $("#block").textContent = "X "+Math.floor(cursor.x)+"   Z "+Math.floor(cursor.z);
    $("#chunk").textContent = "Chunk "+chunk(cursor).join(", ");
    redraw();
}
function select() {
    const key = chunk(cursor).join();
    if (!drafting) cells.clear();
    if (!cells.delete(key)) cells.add(key);
    $("#clear").disabled = !cells.size;
    $("#result").textContent = !cells.size ? "No chunk selected" : drafting
        ? cells.size+" chunk"+(cells.size === 1 ? "" : "s")+" · "+cells.size*size*size+" blocks²"
        : "Chunk "+chunk(cursor).join(", ")+" · 256 blocks²";
    redraw();
}
function clear() {
    cells.clear();
    $("#result").textContent = "No chunk selected";
    $("#clear").disabled = true;
    redraw();
}
function mode(enabled) {
    if (drafting === enabled) return;
    drafting = enabled;
    $("#inspect").setAttribute("aria-pressed",String(!enabled));
    $("#draft").setAttribute("aria-pressed",String(enabled));
    $("#help").textContent = enabled ? "Tap chunks to add or remove them from this temporary shape."
        : "Click a chunk to inspect it. Drag to pan the map.";
    clear();
}
function magnify(factor,x=0,y=0) {
    view = zoom(view,x,y,factor);
    pointer(x,y);
}
function offset(event) {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX-rect.left-width/2,event.clientY-rect.top-height/2];
}
canvas.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId,start:offset(event),view};
};
canvas.onpointermove = event => {
    if (!event.isPrimary) return;
    const [x,y] = offset(event);
    if (drag?.id === event.pointerId) {
        const dx = drag.start[0]-x, dy = drag.start[1]-y;
        if (Math.hypot(dx,dy)>4) drag.moved = true;
        if (drag.moved) view = {...drag.view,...locate(drag.view,dx,dy)};
    }
    pointer(x,y);
};
canvas.onpointerup = event => {
    if (drag?.id !== event.pointerId) return;
    canvas.onpointermove(event);
    if (!drag.moved) select();
    drag = null;
};
canvas.onlostpointercapture = event => { if (drag?.id === event.pointerId) drag = null; };
canvas.onwheel = event => {
    event.preventDefault();
    magnify(event.deltaY < 0 ? 1.25 : 0.8,...offset(event));
};
canvas.onkeydown = event => {
    const delta = {ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[event.key];
    if (delta) {
        view.x += delta[0]*size;
        view.z += delta[1]*size;
        pointer(0,0);
    } else if (event.key === "Enter") { pointer(0,0); select(); }
    else if (["+","=","-"].includes(event.key)) magnify(event.key === "-" ? 0.8 : 1.25);
    else return;
    event.preventDefault();
};
$("#plus").onclick = () => magnify(1.25);
$("#minus").onclick = () => magnify(0.8);
$("#home").onclick = centre;
$("#clear").onclick = clear;
$("#inspect").onclick = () => mode(false);
for (const input of document.querySelectorAll("input")) input.onchange = redraw;

async function access(edit=false) {
    const headers = {"X-NCAM-Request":"1","Content-Type":"application/json"};
    if (edit) headers["X-NCAM-CSRF"] = csrf;
    const response = await fetch(edit ? "/api/modules/ncpa/edit-check" : "/api/session",{
        method:edit ? "POST" : "GET",cache:"no-store",mode:"same-origin",redirect:"error",headers,
        body:edit ? JSON.stringify({module:"ncpa"}) : undefined
    });
    if (!response.ok) throw Error();
    return response.json();
}
function denied() {
    location.replace("/");
}
access().then(session => {
    const grant = session.modules.find(m => m.id === "ncpa");
    if (!grant) return denied();
    workspace(session);
    csrf = session.csrf;
    $("#role").textContent = grant.level;
    $("#draft").hidden = grant.level !== "Editor";
}).catch(denied);
$("#draft").onclick = async () => {
    try {
        await access(true);
        mode(true);
    } catch { denied(); }
};
window.onpageshow = event => { if (event.persisted) location.reload(); };
