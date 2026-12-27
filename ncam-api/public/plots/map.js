import {workspace} from "/workspace.js";
import {terrain as area} from "./terrain.js";
import {fit,inside,chunk,locate,outline,size,zoom} from "./geometry.js";

const $ = selector => document.querySelector(selector);
const canvas = $("canvas");
const ctx = canvas.getContext("2d");
const terrain = new Image();
let loaded = false, autoFit = true;
$(".badge").textContent = area.world;
const cells = new Set();
let width,height,view,cursor,drag,csrf,drafting = false;
let frame;
function redraw() {
    if (!frame) frame = requestAnimationFrame(draw);
}
function centre() {
    autoFit = true;
    view = fit(area,width,height);
    pointer(0,0);
}
new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio,2);
    canvas.width = width*ratio;
    canvas.height = height*ratio;
    if (!width || !height) return;
    if (autoFit) centre();
    redraw();
}).observe(canvas);
terrain.onload = () => {
    if (terrain.naturalWidth !== area.width || terrain.naturalHeight !== area.height) {
        $("#error").textContent = "Terrain dimensions do not match the map.";
        return;
    }
    loaded = true;
    $("#terrain").disabled = false;
    $("#terrain").checked = true;
    redraw();
};
terrain.onerror = () => { $("#error").textContent = "No terrain loaded. Grid only."; };
terrain.src = "terrain.png";

function draw() {
    frame = null;
    if (!view || !width || !height) return;
    const step = size*view.scale;
    const left = width/2-view.x*view.scale;
    const top = height/2-view.z*view.scale;
    ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
    ctx.clearRect(0,0,width,height);
    ctx.imageSmoothingEnabled = false;
    ctx.save();
    ctx.translate(left,top);
    ctx.scale(step,step);
    const x0 = area.x/size, z0 = area.z/size;
    const x1 = x0+area.width/size, z1 = z0+area.height/size;
    if (loaded && $("#terrain").checked) {
        ctx.drawImage(terrain,x0,z0,x1-x0,z1-z0);
    }
    if ($("#grid").checked) {
        ctx.beginPath();
        for (let x=x0;x<=x1;x++) { ctx.moveTo(x,z0); ctx.lineTo(x,z1); }
        for (let z=z0;z<=z1;z++) { ctx.moveTo(x0,z); ctx.lineTo(x1,z); }
        ctx.lineWidth = 1/step;
        ctx.strokeStyle = "#d3e6ee3f";
        ctx.stroke();
    }
    ctx.lineWidth = 2/step;
    ctx.fillStyle = "#ffc44977";
    for (const key of cells) ctx.fillRect(...key.split(",").map(Number),1,1);
    ctx.beginPath();
    for (const [x,z,u,v] of outline(cells)) { ctx.moveTo(x,z); ctx.lineTo(u,v); }
    ctx.strokeStyle = "#ffe09b";
    ctx.stroke();
    ctx.strokeStyle = "#fff";
    if (inside(area,cursor)) ctx.strokeRect(...chunk(cursor),1,1);
    ctx.restore();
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
    view.x = Math.min(area.x+area.width-0.5,Math.max(area.x+0.5,view.x));
    view.z = Math.min(area.z+area.height-0.5,Math.max(area.z+0.5,view.z));
    cursor = locate(view,x,y);
    $("#block").textContent = "X "+Math.floor(cursor.x)+"   Z "+Math.floor(cursor.z);
    $("#chunk").textContent = "Chunk "+chunk(cursor).join(", ");
    redraw();
}
function select() {
    if (!inside(area,cursor)) return;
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
    autoFit = false;
    view = zoom(view,x,y,factor,fit(area,width,height).scale);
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
        if (drag.moved) {
            autoFit = false;
            view = {...drag.view,...locate(drag.view,dx,dy)};
        }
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
        autoFit = false;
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
