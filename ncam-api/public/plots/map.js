import {workspace,toast,watchWorkspace,decide} from "/workspace.js";
import {terrain as home} from "./terrain.js";
import {WORLD_LIMIT} from "./terrain-layout.js";
import {TileRenderer} from "./terrain-render.js";
import {setupTerrainManager} from "./terrain-import.js";
import {classification,plotStatus,findPlots,kinds,validPropertyName,generatedResidence,validResident} from "./land.js";
import {labels,anchor} from "./labels.js";
import {stroke,fit,connectedExtent,inside,chunk,locate,outline,size,zoom} from "./geometry.js";

const $ = selector => document.querySelector(selector);
const canvas = $("canvas");
const ctx = canvas.getContext("2d");
let activeVersion,overviewArea=home,area=home,working=[home],regions=[], autoFit=true;
const renderer=new TileRenderer(redraw);
const selectRegion=$("#terrain-region");
// Shared camera presets only. The authenticated manifest supplies working regions.
const expanded={id:"expanded",label:"Expanded · 100 × 100 chunks",x:-3024,z:13648,width:1600,height:1600};
const extents=[
    {...home,id:"original",label:"New Constance · 51 × 51 chunks"},
    expanded,
    ...JSON.parse(selectRegion.dataset.extents||"[]")
];
const cameras=new Map();
const cameraKey="ncpe.camera";
const geometry=r=>[r.x,r.z,r.width,r.height].join();
function initialCamera() {
    // The connected overview can take the place of either preset.
    let preset=home;
    try { if(sessionStorage.getItem(cameraKey)==="expanded") preset=expanded; }
    catch { /* Storage is optional. */ }
    const bounds=geometry(preset);
    return [...cameras].find(([,r])=>geometry(r)===bounds)?.[0] ?? "home";
}
function rememberCamera() {
    // Store only a tab-local preference, never a region ID or coordinates.
    try {
        if(geometry(area)===geometry(expanded)) sessionStorage.setItem(cameraKey,"expanded");
        else sessionStorage.removeItem(cameraKey);
    } catch { /* Navigation still works when storage is disabled. */ }
}
const editable=point=>working.some(r=>inside(r,point));
const navigable=point=>inside(area,point)||editable(point)||!!occupancy.get(chunk(point).join())||regions.some(r=>inside(r,point));
let selected = null, editor = false, editing = null, inspected = null, brush = null;
let records = [], occupancy = new Map(), busy = false;
const past = [], future = [];
const menu = $("#menu"), dialog = $("dialog");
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
const root=document.documentElement;
const expand=$("#expand"), panel=$("#panel");
function fullMap(active) {
    root.classList.toggle("map-full",active);
    root.classList.remove("with-panel");
    panel.setAttribute("aria-expanded","false");
    expand.setAttribute("aria-pressed",String(active));
    expand.title=active ? "Exit fullscreen" : "Enter fullscreen";
    expand.setAttribute("aria-label",expand.title);
    closeMenu();
}
expand.onclick=async()=>{
    if (root.classList.contains("map-full")) {
        if (document.fullscreenElement===root) await document.exitFullscreen();
        fullMap(false);
    } else {
        fullMap(true);
        // Keep the viewport layout when native fullscreen is unavailable or denied.
        try { await root.requestFullscreen?.(); } catch { /* CSS fallback */ }
    }
};
document.addEventListener("fullscreenchange",()=>{
    if (!document.fullscreenElement) fullMap(false);
});
panel.onclick=()=>panel.setAttribute("aria-expanded",String(root.classList.toggle("with-panel")));
document.addEventListener("keydown",event=>{
    if (event.key==="Escape" && !document.fullscreenElement && root.classList.contains("map-full")
        && !$("dialog[open]") && menu.hidden && !event.defaultPrevented) {
        event.preventDefault();
        fullMap(false);
    }
});

new ResizeObserver(() => {
    cancelGesture();
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio,2);
    canvas.width = width*ratio;
    canvas.height = height*ratio;
    if (!width || !height) return;
    // A user-positioned camera is independent of panel and fullscreen layout.
    if (autoFit || !view) centre();
    redraw();
}).observe(canvas);
async function refreshTerrain() {
    const data=await request("/api/ncpa/terrain");
    overviewArea=connectedExtent(home,data.regions);
    working=data.working;regions=data.regions;renderer.reset(regions);
    const previous=cameras.size ? selectRegion.value : null;
    const seen=new Set([geometry(overviewArea)]);
    const homeLabel=extents.find(r=>geometry(r)===geometry(overviewArea))?.label;
    cameras.clear();
    cameras.set("home",overviewArea);
    selectRegion.replaceChildren(new Option(homeLabel||"New Constance","home"));
    // Camera rectangles are independent of imagery and authorization.
    for(const r of [...extents,...regions,...working]){
        const bounds=geometry(r);
        if(seen.has(bounds))continue;
        seen.add(bounds);
        cameras.set(r.id,r);
        selectRegion.add(new Option(r.label||`X ${r.x}, Z ${r.z} · ${r.width} × ${r.height}`,r.id));
    }
    if(previous===null)selectRegion.value=initialCamera();
    else if(cameras.has(previous))selectRegion.value=previous;
    area=cameras.get(selectRegion.value);
    if(activeVersion!==data.active && width && height) centre();
    activeVersion=data.active;
    $("#terrain").disabled=!regions.length;$("#terrain").checked=!!regions.length;
    redraw();
}
selectRegion.onchange=()=>{
    if(drag||busy){
        selectRegion.value=[...cameras].find(([,r])=>r===area)?.[0]||"home";
        return;
    }
    area=cameras.get(selectRegion.value)||overviewArea;
    rememberCamera();
    reset();centre();
};

// Keep labels clear of the map controls without forcing layout on every pan.
const controls = [...document.querySelectorAll(".zoom, .north, .coords, .scale")];
let controlBoxes = [];
const watchControls = new ResizeObserver(()=>{
    controlBoxes = controls.map(el=>({
        x:el.offsetLeft+el.offsetWidth/2, y:el.offsetTop+el.offsetHeight/2,
        w:el.offsetWidth, h:el.offsetHeight
    }));
    redraw();
});
for (const el of [canvas,...controls]) watchControls.observe(el);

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
    const x0=Math.floor(-left/step),z0=Math.floor(-top/step);
    const x1=Math.ceil((width-left)/step),z1=Math.ceil((height-top)/step);
    if ($("#terrain").checked) renderer.draw(ctx,view,width,height,size);
    else renderer.pause();
    if ($("#properties").checked) {
        for (const property of records) {
            const color = classification(property)[1];
            ctx.fillStyle = color;
            ctx.globalAlpha = $("#opacity").valueAsNumber/100;
            for (const [x,z] of property.chunks) if(x>=x0&&x<x1&&z>=z0&&z<z1)ctx.fillRect(x,z,1,1);
            ctx.globalAlpha = 1;
        }
    }
    if ($("#grid").checked && step>=3) {
        ctx.beginPath();
        for (let x=x0;x<=x1;x++) { ctx.moveTo(x,z0); ctx.lineTo(x,z1); }
        for (let z=z0;z<=z1;z++) { ctx.moveTo(x0,z); ctx.lineTo(x1,z); }
        ctx.lineWidth = 1/step;
        ctx.strokeStyle = "#d3e6ee3f";
        ctx.stroke();
    }
    // Stroke each parcel after all fills and the grid, in CSS pixels.
    if ($("#properties").checked) {
        for (const property of records) border(property.edges,"#0b1422",step,1.25);
    }
    if (inspected && $("#properties").checked) {
        ctx.setLineDash([3/step,7/step]);
        border(inspected.edges,"#ffffff",step);
        ctx.setLineDash([]);
    }
    if (drafting && $("#selection").checked && cells.size) {
        ctx.fillStyle = "#ffc44977";
        for (const key of cells) ctx.fillRect(...key.split(",").map(Number),1,1);
        ctx.setLineDash([6/step,3/step]);
        border(outline(cells),"#ffda78",step);
        ctx.setLineDash([]);
    }
    ctx.lineWidth = 2/step;
    ctx.strokeStyle = "#fff";
    if (cursor && navigable(cursor)) ctx.strokeRect(...chunk(cursor),1,1);
    ctx.restore();
    const reserved = [...controlBoxes,{x:width-14-step/2,y:height-14,w:step,h:6}];
    positionReviews(left,top,step,reserved);
    if ($("#labels").checked) labels(ctx,records,left,top,step,width,height,inspected,reserved);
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
    view.x = Math.min(WORLD_LIMIT-0.5,Math.max(-WORLD_LIMIT+0.5,view.x));
    view.z = Math.min(WORLD_LIMIT-0.5,Math.max(-WORLD_LIMIT+0.5,view.z));
    cursor = locate(view,x,y);
    $("#block").textContent = "X "+Math.floor(cursor.x)+"   Z "+Math.floor(cursor.z);
    $("#chunk").textContent = "Chunk "+chunk(cursor).join(", ");
    redraw();
}

function border(edges,color,step,width=2) {
    ctx.beginPath();
    for (const [x,z,u,v] of edges) { ctx.moveTo(x,z); ctx.lineTo(u,v); }
    ctx.lineWidth = width/step;
    ctx.strokeStyle = color;
    ctx.stroke();
}

function summary(count) {
    return count+" chunk"+(count===1 ? "" : "s")+" · "+count*size*size+" blocks²";
}

const directory = $("#directory");
const entries = $("#entries");
const username = $("#resident");
function showResidents() {
    $("#people").hidden = !inspected;
    $("#hold").hidden = !inspected?.reclamation_required;
    $("#reclaim").hidden = !editor || !inspected?.reclamation_required;
    $("#manage").hidden = !!inspected?.reclamation_required || !editor || inspected?.kind!=="private";
    $("#assigned").textContent = inspected?.residents.join(", ") || "No residents assigned";
}

function entry(text) {
    const row = document.createElement("li");
    row.textContent = text;
    entries.append(row);
    return row;
}
function listResidents() {
    entries.replaceChildren();
    for (const name of inspected.residents) {
        const row = entry(name);
        row.className = "entry";
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "danger";
        remove.textContent = "Remove";
        remove.setAttribute("aria-label","Remove "+name);
        remove.disabled=inspected.reviews.includes(name);
        remove.onclick = () => changeResident("remove",name);
        row.append(remove);
    }
    if (!inspected.residents.length) entry("No residents assigned");
}

async function changeResident(action,name) {
    if (busy || !editor || inspected?.kind!=="private") return;
    if (action==="assign" && !eligible(name)) {
        $("#notice").textContent="Choose a guildmember from the accepted roster.";
        return;
    }
    if (!validResident(name)) {
        $("#notice").textContent = "Check the Minecraft username.";
        return;
    }
    if (action==="assign" && inspected.residents.some(n=>n.toLowerCase()===name.toLowerCase())) {
        $("#notice").textContent = "This resident is already assigned.";
        return;
    }
    const {id,revision} = inspected;
    busy = true;
    $("#notice").textContent = "Saving…";
    $("#assignment").inert = entries.inert = true;
    try {
        await request(endpoint,{action,id,revision,username:name});
        await refresh();
        inspected = records.find(p=>p.id===id);
        sync();
        if (!inspected) return directory.close();
        toast("Residents updated");
        username.value = "";
        showChoices(username);
        listResidents();
        $("#notice").textContent = "";
    } catch (error) {
        toast("Assignment changed or unavailable","error");
        $("#notice").textContent = "Could not confirm the change. Reload before retrying.";
    } finally {
        busy = false;
        $("#assignment").inert = entries.inert = false;
        if (directory.open) username.focus();
    }
}

let pageToken = 0;
async function loadHistory(id,before) {
    const token = ++pageToken;
    $("#older").hidden = true;
    $("#notice").textContent = "Loading…";
    try {
        const path = "/api/ncpa/history/"+id+(before ? "/"+before : "");
        const {events,next} = await request(path);
        if (!directory.open || token!==pageToken) return;
        for (const event of events) {
            const row = entry(event.username+" · "+(event.event==="assign" ? "Assigned" : "Removed"));
            const time = new Date(event.occurred*1000).toISOString().slice(0,19).replace("T"," ");
            const details = document.createElement("small");
            details.textContent = event.property_name+" · "+time+" UTC · "+event.actor+" · "+event.source;
            row.append(details);
        }
        $("#notice").textContent = entries.childElementCount ? "" : "No assignment history.";
        $("#older").hidden = !next;
        $("#older").onclick = () => loadHistory(id,next);
    } catch {
        if (token===pageToken) $("#notice").textContent = "History unavailable.";
    }
}

const searchForm=$("#archive-search"), query=$("#archive-query");
const previous=$("#prev-page"), nextPage=$("#next-page"), backToArchive=$("#return-archive");
let cursors,term;
function archiveControls(listing,detail=false) {
    searchForm.hidden=!listing;
    previous.hidden=nextPage.hidden=true;
    backToArchive.hidden=!detail;
}
async function archivePage() {
    const token=++pageToken;
    archiveControls(true);
    $("#directory-title").textContent="Property Archive";
    $("#parcel").textContent="Deleted properties with ownership history";
    $("#assignment").hidden=$("#older").hidden=true;
    $("#notice").textContent="Loading…";
    entries.replaceChildren();
    query.value=term;
    query.focus();
    try {
        const {items,next}=await request("/api/ncpa/archive",{query:term,before:cursors.at(-1)});
        if (!directory.open || token!==pageToken) return;
        for (const {id,name} of items) {
            const button=document.createElement("button");
            button.className="archive-link";
            button.textContent=name || id;
            const key=document.createElement("small");
            key.textContent=id;
            button.append(key);
            entry("").append(button);
            button.onclick=()=>{
                archiveControls(false,true);
                $("#directory-title").textContent="Ownership history";
                $("#parcel").textContent=name ? name+" · "+id : id;
                entries.replaceChildren();
                backToArchive.focus();
                loadHistory(id);
            };
        }
        $("#notice").textContent=items.length ? "" : "No matching archived properties.";
        nextPage.hidden=!next;
        nextPage.onclick=()=>{ cursors.push(next); archivePage(); };
    } catch {
        if (token!==pageToken) return;
        $("#notice").textContent="Archive unavailable. Search again to retry.";
    }
    previous.hidden=cursors.length===1;
}
previous.onclick=()=>{ cursors.pop(); archivePage(); };
backToArchive.onclick=archivePage;
searchForm.onsubmit=event=>{
    event.preventDefault();
    term=query.value;
    cursors=[null];
    archivePage();
};
$("#archive").onclick=()=>{
    if (busy) return;
    cursors=[null];
    term="";
    directory.showModal();
    archivePage();
};

function openDirectory(manage) {
    if (!inspected || busy || (manage && (!editor || inspected.kind!=="private"))) return;
    archiveControls(false);
    pageToken++;
    $("#directory-title").textContent = manage ? "Manage residents" : "Ownership history";
    $("#parcel").textContent = inspected.name || classification(inspected)[0];
    $("#notice").textContent = username.value = "";
    $("#assignment").hidden = !manage;
    $("#older").hidden = true;
    entries.replaceChildren();
    directory.showModal();
    if (manage) {
        listResidents();
        username.focus();
    } else loadHistory(inspected.id);
}
$("#assignment").onsubmit = event => {
    event.preventDefault();
    changeResident("assign",username.value);
};
$("#reclaim").onclick = async () => {
    if (!editor || busy || !inspected?.reclamation_required) return;
    $("#error").textContent="";
    const {id,revision}=inspected;
    busy=$("#reclaim").disabled=true;
    try {
        await request(endpoint,{action:"reclaim",id,revision});
        await refresh();
        inspected=records.find(p=>p.id===id);
        sync();
    } catch (error) { $("#error").textContent="Could not confirm reclamation. "+error.message; }
    finally { busy=$("#reclaim").disabled=false; }
};
$("#manage").onclick = () => openDirectory(true);
$("#timeline").onclick = () => openDirectory(false);
$("#done").onclick = () => { if (!busy) directory.close(); };
directory.oncancel = event => { if (busy) event.preventDefault(); };

function sync() {
    $("#inspect").setAttribute("aria-pressed",String(!drafting));
    $("#draft").setAttribute("aria-pressed",String(drafting));
    $("#draft").title=paused ? "Resume Edit Claim with Paint" : "Edit Claim with Paint";
    $("#actions").hidden = !drafting;
    $("#add").setAttribute("aria-pressed",String(brush==="add"));
    $("#subtract").setAttribute("aria-pressed",String(brush==="subtract"));
    $("#undo").disabled = !past.length;
    $("#redo").disabled = !future.length;
    $("#clear").disabled = !cells.size && !inspected && !selected;
    $("#save").disabled = !cells.size;
    $("#save").textContent = editing ? "Save boundaries" : "Create property";
    $("#help").textContent = drafting
        ? (editing?.name ? editing.name+" · " : "")+(brush ? "Drag to "+(brush==="add" ? "paint" : "erase")+". Tap the tool again to pan."
            : "Right-drag to paint. Hold Shift to erase. Use Paint or Erase on touch.")
        : "Click to inspect. Drag to pan. Open Tools or right-click for actions.";
    showResidents();
    $("#result").textContent = drafting ? summary(cells.size) : inspected
        ? [inspected.name,classification(inspected)[0],summary(inspected.chunks.length)].filter(Boolean).join("\n")
        : selected ? "Chunk "+selected.join(", ")+" · 256 blocks²\nUnclassified / wilderness" : "No chunk selected";
    redraw();
}
function replaceCells(keys) {
    cells.clear();
    for (const key of keys) cells.add(key);
}
function reset() {
    drafting = false;
    brush = editing = inspected = selected = null;
    past.length = future.length = 0;
    cells.clear();
    sync();
}
function inspect(key) {
    selected = key.split(",").map(Number);
    inspected = occupancy.get(key);
    sync();
}
function begin(property=null,keys=[]) {
    if (!editor || drafting || busy || paused) return;
    reset();
    drafting = true;
    editing = property;
    brush="add";
    replaceCells(property ? property.cells : keys);
    $("#selection").checked = true;
    sync();
}
function record(previous) {
    if (previous.size === cells.size && [...previous].every(key=>cells.has(key))) return;
    past.push(previous);
    if (past.length>60) past.shift();
    future.length = 0;
    sync();
}
function historyStep(source,target) {
    if (!source.length || drag) return;
    target.push(new Set(cells));
    replaceCells(source.pop());
    sync();
}
function paint(from,to,erase) {
    for (const key of new Set(working.flatMap(r=>[...stroke(from,to,r)]))) {
        if (erase) cells.delete(key);
        else if (cells.size<4096 && (!occupancy.has(key) || occupancy.get(key).id===editing?.id)) cells.add(key);
    }
    redraw();
}
function single(point,keyboard=false) {
    if (!navigable(point)) return;
    const key = chunk(point).join();
    if (!drafting) return inspect(key);
    const previous = new Set(cells);
    paint(point,point,brush==="subtract" || ((keyboard || !brush) && cells.has(key)));
    record(previous);
}
function clear() {
    if (!drafting) return reset();
    const previous = new Set(cells);
    cells.clear();
    record(previous);
}

const endpoint = "/api/ncpa/properties";
async function request(path,body,background=false) {
    const headers = {"X-NCAM-Request":"1","Content-Type":"application/json"};
    if (editor && path===endpoint && !body) headers["X-NCAM-Population"]="1";
    if (background) headers["X-NCAM-Background"]="1";
    if (body) headers["X-NCAM-CSRF"] = csrf;
    const response = await fetch(path,{method:body ? "POST" : "GET",cache:"no-store",
        mode:"same-origin",redirect:"error",headers,body:body && JSON.stringify(body)});
    if (response.status===401 || response.status===403) location.replace("/");
    if (!response.ok) throw Error(response.status===409
        ? "Property changed, resident unavailable or chunks overlap. Refresh before retrying."
        : response.status===400 ? "Check the name, classification and chunks." : "Property service unavailable.");
    return response.json();
}
let generation=0, reviewId=null;
async function refresh(background=false) {
    const turn=++generation;
    const data=await request(endpoint,null,background);
    const list=editor ? data.list : data;
    if (generation!==turn || (background && (busy || drag || !menu.hidden))) return;
    if (background && document.querySelector("dialog[open]")) {
        if (editor) updatePicker(data.population,list);
        return;
    }
    occupancy = new Map();
    for (const p of list) {
        p.cells = new Set();
        let x=0,z=0;
        for (const pair of p.chunks) {
            p.cells.add(pair.join());
            occupancy.set(pair.join(),p);
            x+=pair[0]+0.5;
            z+=pair[1]+0.5;
        }
        p.cx = x/p.chunks.length;
        p.cz = z/p.chunks.length;
        p.edges = outline(p.cells);
    }
    records = list;
    if (inspected) inspected=list.find(p=>p.id===inspected.id);
    const flagged=records.filter(p=>p.reviews.length);
    if (editor) renderPopulation(data.population,flagged.length);
    renderReviews(flagged);
    renderSearch();
    if (background) {
        sync();
        if (editing && list.find(p=>p.id===editing.id)?.revision!==editing.revision)
            $("#error").textContent="Boundary source changed. Your draft is retained. Cancel and reopen before saving.";
    }
    redraw();
}

for (const [kind,[title]] of Object.entries(kinds)) {
    $("#kind").add(new Option(title,kind));
}
function eligible(name) {
    return roster.some(n=>n.toLowerCase()===name.toLowerCase());
}
const initialResidents = $("#initial-residents");
function addResidentField(first=false) {
    const row=document.createElement("div");
    row.className="entry";
    const field=document.createElement("input");
    field.setAttribute("list","eligible");
    field.autocomplete="off";
    field.autocapitalize="none";
    field.spellcheck=false;
    field.required=true;
    field.pattern="[A-Za-z0-9_]{3,16}";
    field.placeholder="Minecraft username";
    row.append(field);
    if (first) field.id="first-resident";
    else {
        field.setAttribute("aria-label","Additional Minecraft username");
        const remove=document.createElement("button");
        remove.type="button";
        remove.textContent="Remove";
        remove.onclick=()=>{ row.remove(); $("#another").focus(); };
        row.append(remove);
    }
    initialResidents.append(row);
    if (!first) field.focus();
}
$("#another").onclick=()=>addResidentField();
function form(property=null,action="create",focus="name") {
    if (!editor || busy || dialog.open) return;
    const deleting = action==="delete";
    const chunks = drafting ? [...cells].map(key=>key.split(",").map(Number)) : property.chunks;
    $("#failure").textContent = "";

    $("#fields").hidden = deleting;
    $("#name").value = property?.name || "";
    $("#kind").value = property?.kind ?? "private";
    $("#kind").disabled = !!property?.residents.length;
    initialResidents.replaceChildren();
    const vacancy=$("#open-vacancy");
    let open=false;
    const needsResidents = () => !deleting && property?.kind!=="private" && $("#kind").value==="private";
    function syncClassification() {
        const residence=needsResidents();
        $("#failure").textContent="";
        $("#named").hidden=residence;
        $("#name").disabled=deleting || residence;
        const optional=$("#kind").value==="public";
        $("#name").required=!deleting && !residence && !optional;
        $("#named label").textContent=optional ? "Property name (optional)" : "Property name";
        $("#household").hidden=!residence;
        if (!residence) open=false;
        vacancy.setAttribute("aria-pressed",String(open));
        $("#occupants").hidden=open;
        $("#residence-note").textContent=(open ? "No resident will be assigned. " : "")+
            (property ? "The property name will be kept." : "A residence number will be assigned on save.");
        if (residence && !initialResidents.childElementCount) addResidentField(true);
        for (const input of initialResidents.querySelectorAll("input")) {
            input.disabled=!residence || open;
            input.required=!input.disabled;
        }
        $("#hint").textContent = $("#kind").value==="landmark" ? "Churches, parks, monuments and cultural sites." : "";
    }
    vacancy.onclick=()=>{
        if (busy) return;
        open=!open;
        syncClassification();
    };
    const kindSelect=$("#kind");
    kindSelect.oninput=kindSelect.onchange=syncClassification;
    syncClassification();
    $("#heading").textContent = deleting ? "Delete property?" : property ? "Edit property" : "Create property";
    $("#summary").textContent = deleting ? (property.name || classification(property)[0])+" · "+summary(chunks.length)+"\nThis permanently removes the property and releases its chunks." : summary(chunks.length);
    $("#confirm").className = deleting ? "danger" : "primary";
    $("#confirm").textContent = deleting ? "Delete property" : "Save";
    // Native validation normally runs before submit. Reconcile restored or
    // silently changed select values first, then validate the active fields.
    const propertyForm=dialog.querySelector("form");
    propertyForm.noValidate=true;
    propertyForm.onsubmit = async event => {
        event.preventDefault();
        if (busy) return;
        syncClassification();
        if (!propertyForm.reportValidity()) return;
        if (needsResidents() && property?.name==="") {
            $("#failure").textContent="Save a name for this public property before converting it to Private.";
            return;
        }
        const keepNumber = generatedResidence(property?.name) && property.name===$("#name").value;
        if (!deleting && !needsResidents() && !keepNumber && !validPropertyName($("#name").value,$("#kind").value)) {
            $("#failure").textContent = "Use 1–64 characters with a letter or number, no markup or outer spaces.";
            $("#name").focus();
            return;
        }
        const body = {action};
        if (property) Object.assign(body,{id:property.id,revision:property.revision});
        if (!deleting) {
            const kind = $("#kind").value;
            Object.assign(body,{kind,chunks});
            if (needsResidents() && open) {
                body.occupied=false;
            } else if (needsResidents()) {
                const names=Array.from(initialResidents.querySelectorAll("input"),field=>field.value);
                if (!names.length || !names.every(n=>validResident(n)&&eligible(n)) ||
                        new Set(names.map(n=>n.toLowerCase())).size!==names.length) {
                    $("#failure").textContent="Select distinct guildmembers from the accepted roster.";
                    return;
                }
                body.residents=names;
                body.occupied=true;
            } else body.name=$("#name").value;
        }
        busy = $("#confirm").disabled = $("#back").disabled = true;
        try {
            const {id} = await request(endpoint,body);
            dialog.close();
            toast(action==="delete"?"Property deleted":"Property saved");
            reset();
            await refresh();
            inspected = records.find(p=>p.id===id);
            if (inspected) selected = inspected.chunks[0];
            sync();
        } catch (error) {
            toast(error.message,"error");
            if (dialog.open) $("#failure").textContent = error.message;
            else $("#error").textContent = "Saved. Reload the map to retrieve the latest properties.";
        } finally {
            busy = $("#confirm").disabled = $("#back").disabled = false;
        }
    };
    dialog.showModal();
    $(deleting ? "#back" : needsResidents() ? "#first-resident" : "#"+focus).focus();
}
$("#back").onclick = () => dialog.close();
dialog.oncancel = event => { if (busy) event.preventDefault(); };

let returnTo;
function closeMenu() {
    if (menu.hidden) return;
    menu.hidden = true;
    $("#tools").setAttribute("aria-expanded","false");
    returnTo.focus({preventScroll:true});
}
function tools(point,x,y,trigger) {
    if (busy || (!navigable(point) && trigger===canvas)) return;
    const key = chunk(point).join(), property = occupancy.get(key);
    returnTo = trigger;
    menu.replaceChildren();
    function item(title,task,disabled=false) {
        const button = document.createElement("button");
        button.setAttribute("role","menuitem");
        button.textContent = title;
        button.disabled = disabled;
        button.onclick = () => { closeMenu(); task(); };
        menu.append(button);
    }
    if (drafting) {
        item(editing ? "Save boundaries" : "Create property from selection",()=>form(editing,editing ? "update" : "create"),!cells.size);
        item("Clear selection",clear,!cells.size);
        item("Undo",()=>historyStep(past,future),!past.length);
        item("Redo",()=>historyStep(future,past),!future.length);
        item("Cancel draft",reset);
    } else if (property) {
        if (editor && !property.reclamation_required) {
            item("Rename property",()=>form(property,"update"));
            if (!property.residents.length) item("Change plot type",()=>form(property,"update","kind"));
            item("Edit boundaries",()=>begin(property),!!paused);
        }
        item("Property details",()=>inspect(key));
        if (editor && !property.reclamation_required && property.kind==="private") item("Manage residents",()=>{ inspect(key); openDirectory(true); });
        item("Ownership history",()=>{ inspect(key); openDirectory(false); });
        if (editor && !property.reclamation_required && !property.residents.length) item("Delete property",()=>form(property,"delete"));
    } else {
        if (editor && !paused && editable(point)) {
            item("Create property",()=>{begin(null,[key]); form();});
            item("Start selection",()=>begin(null,[key]));
        }
        item("Inspect coordinates",()=>inspect(key));
    }
    if (!$("#plus").offsetWidth) {
        item("Zoom in",()=>magnify(1.25));
        item("Zoom out",()=>magnify(0.8));
    }
    menu.hidden = false;
    $("#tools").setAttribute("aria-expanded","true");
    menu.style.left = Math.max(4,Math.min(x,innerWidth-menu.offsetWidth-6))+"px";
    menu.style.top = Math.max(4,Math.min(y,innerHeight-menu.offsetHeight-6))+"px";
    menu.querySelector(":enabled").focus({preventScroll:true});
}
menu.onkeydown = event => {
    const items = [...menu.querySelectorAll(":enabled")];
    const index = items.indexOf(document.activeElement);
    const next = {ArrowDown:index+1,ArrowUp:index-1,Home:0,End:items.length-1}[event.key];
    if (event.key==="Tab") return closeMenu();
    if (next===undefined) return;
    event.preventDefault();
    items[(next+items.length)%items.length].focus();
};
document.addEventListener("pointerdown",event=>{
    if (!menu.contains(event.target) && event.target!==$("#tools")) closeMenu();
});
window.addEventListener("resize",closeMenu);
document.addEventListener("keydown",event=>{
    if (event.defaultPrevented || dialog.open || directory.open || $("#terrain-manager").open || event.target===$("#plot-query")) return;
    if (event.key==="Escape") {
        if (!menu.hidden) closeMenu();
        else if (drafting) { drag=null; reset(); }
    }
    if (drafting && event.ctrlKey && ["z","y"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        closeMenu();
        $("#"+(event.key.toLowerCase()==="z" ? "undo" : "redo")).click();
    }
});

function magnify(factor,x=0,y=0) {
    autoFit = false;
    const overview = fit(area,width,height);
    view = zoom(view,x,y,factor,overview.scale,overview);
    autoFit = view.scale===overview.scale;
    pointer(x,y);
}
function offset(event) {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX-rect.left-width/2,event.clientY-rect.top-height/2];
}
canvas.oncontextmenu = event => event.preventDefault();
// Do not commit any stroke until pointerup. Once multi-touch begins, none
// of the participating fingers can complete a stroke or tap on release.
const touches=new Map();
let pinch;
function cancelGesture() {
    pinch=null;
    touches.clear();
    if (drag?.before) replaceCells(drag.before);
    drag=null;
    redraw();
}
function fingers() {
    const [[a,b],[c,d]]=touches.values();
    return {x:(a+c)/2,y:(b+d)/2,distance:Math.max(1,Math.hypot(a-c,b-d))};
}
canvas.onpointerdown = event => {
    if (event.pointerType==="touch" && !busy && view) {
        canvas.setPointerCapture(event.pointerId);
        touches.set(event.pointerId,offset(event));
        if (touches.size>=2) {
            if (drag?.before) replaceCells(drag.before);
            drag=null;
            const start=fingers();
            pinch={...start,anchor:locate(view,start.x,start.y),scale:view.scale};
            redraw();
            return;
        }
    }
    if (pinch) return;
    if (!event.isPrimary || ![0,2].includes(event.button) || busy || !view || drag) return;
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(event.pointerId);
    const start = offset(event);
    const right = event.button===2;
    drag = {id:event.pointerId,start,view,right,last:locate(view,...start),
        paint:editor && !paused && (right || !!brush),erase:right ? event.shiftKey : brush==="subtract"};
};
canvas.onpointermove = event => {
    if (touches.has(event.pointerId)) touches.set(event.pointerId,offset(event));
    if (pinch) {
        if (touches.size===2) {
            const {x,y,distance}=fingers();
            const scale=Math.max(fit(area,width,height).scale,Math.min(10,pinch.scale*distance/pinch.distance));
            autoFit=false;
            view={scale,x:pinch.anchor.x-x/scale,z:pinch.anchor.z-y/scale};
            pointer(x,y);
        }
        return;
    }
    if (!event.isPrimary || !view) return;
    const [x,y] = offset(event);
    if (drag?.id === event.pointerId) {
        const dx = drag.start[0]-x, dy = drag.start[1]-y;
        if (!drag.moved && Math.hypot(dx,dy)>4) {
            drag.moved = true;
            if (drag.right && drag.erase && !cells.size) drag.paint = false;
            if (drag.paint) {
                begin();
                drag.before = new Set(cells);
            }
        }
        if (drag.moved && drag.paint) {
            const point = locate(view,x,y);
            paint(drag.last,point,drag.erase);
            drag.last = point;
        } else if (drag.moved && !drag.right) {
            autoFit = false;
            view = {...drag.view,...locate(drag.view,dx,dy)};
        }
    }
    pointer(x,y);
};
canvas.onpointerup = event => {
    touches.delete(event.pointerId);
    if (pinch) {
        if (!touches.size) pinch=null;
        return;
    }
    if (drag?.id !== event.pointerId) return;
    canvas.onpointermove(event);
    const gesture = drag;
    drag = null;
    if (gesture.before) record(gesture.before);
    else if (!gesture.moved) {
        if (gesture.right) tools(cursor,event.clientX,event.clientY,canvas);
        else if (brush) single(cursor);
        else if (navigable(cursor)) {
            if (drafting) {
                const p = occupancy.get(chunk(cursor).join());
                $("#help").textContent = p ? (p.name ? p.name+" · " : "")+classification(p)[0]+" · "+summary(p.chunks.length) : "Unclassified / wilderness";
            } else single(cursor);
        }
    }
};
canvas.onpointercancel = canvas.onlostpointercapture = event => {
    if (touches.has(event.pointerId) || drag?.id===event.pointerId) cancelGesture();
};
window.addEventListener("blur",cancelGesture);
canvas.onwheel = event => {
    event.preventDefault();
    if (view && !drag) magnify(event.deltaY < 0 ? 1.25 : 0.8,...offset(event));
};
canvas.onkeydown = event => {
    if (!view || drag) return;
    const delta = {ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[event.key];
    if (delta) {
        autoFit = false;
        view.x += delta[0]*size;
        view.z += delta[1]*size;
        pointer(0,0);
    } else if (event.key === "Enter") { pointer(0,0); single(cursor,true); }
    else if (event.key==="ContextMenu" || (event.shiftKey && event.key==="F10")) {
        const rect = canvas.getBoundingClientRect();
        tools(view,rect.left+width/2,rect.top+height/2,canvas);
    } else if (["+","=","-"].includes(event.key)) magnify(event.key === "-" ? 0.8 : 1.25);
    else return;
    event.preventDefault();
};
$("#tools").onclick = event => {
    if (!menu.hidden) return closeMenu();
    if (!view) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const point = selected && !drafting ? {x:selected[0]*size,z:selected[1]*size} : view;
    tools(point,rect.left,rect.bottom+4,event.currentTarget);
};
$("#plus").onclick = () => magnify(1.25);
$("#minus").onclick = () => magnify(0.8);
$("#home").onclick = ()=>{area=overviewArea;selectRegion.value="home";rememberCamera();centre();};
$("#clear").onclick = clear;
let paused=null;
$("#cancel").onclick=reset;
$("#inspect").onclick=pauseDraft;
function pauseDraft() {
    if (drag || busy) return;
    if (drafting) paused={editing,keys:[...cells],past:[...past],future:[...future]};
    reset();
}
$("#draft").onclick=()=>{
    if (!paused) return begin();
    if (busy || drag) return;
    reset();
    drafting=true;
    editing=paused.editing;
    brush="add";
    replaceCells(paused.keys);
    past.push(...paused.past);
    future.push(...paused.future);
    paused=null;
    sync();
};
$("#save").onclick = () => form(editing,editing ? "update" : "create");
$("#undo").onclick = () => historyStep(past,future);
$("#redo").onclick = () => historyStep(future,past);
for (const tool of ["add","subtract"]) $("#"+tool).onclick = () => {
    brush = brush===tool ? null : tool;
    sync();
};
for (const input of document.querySelectorAll("aside input:not([type=search])")) input.oninput = () => {
    $("#percent").textContent = $("#opacity").value+"%";
    redraw();
};

async function initialize() {
    const session = await request("/api/session");
    const grant = session.modules.find(m => m.id === "ncpa");
    if (!grant) return location.replace("/");
    workspace(session);
    csrf = session.csrf;
    $("#role").textContent = grant.level;
    editor = grant.level==="Editor";
    if (editor) {
        searchMode.add(new Option("Available vacancies","vacant"));
        searchMode.add(new Option("Guildmember claims","members"));
        searchMode.hidden=false;
    }
    await refresh();
    await refreshTerrain();
    if(session.owner){$("#terrain-manage").hidden=false;setupTerrainManager(csrf,refreshTerrain);}
    watchWorkspace(()=>{ if (!busy && !drag && menu.hidden) return refresh(true); },true);
    $("#draft").hidden = !editor;
    sync();
}
initialize().catch(()=>{ $("#error").textContent="Unable to load properties. Reload to try again."; });
window.onpageshow = event => { if (event.persisted) location.reload(); };

const pins=new Map(), reviewBox=$("#review-box");
let roster=[], claims=new Map(), residentsById=new Map();
function showChoices(field) {
    const query=field?.value.toLowerCase() || "";
    const excluded=field===username ? (residentsById.get(inspected?.id) ?? new Set()) : new Set(
        Array.from(initialResidents.querySelectorAll("input")).filter(f=>f!==field).map(f=>f.value.toLowerCase()));
    const options=[];
    for (const name of roster) {
        const key=name.toLowerCase(), count=claims.get(key)?.length || 0;
        if (excluded.has(key) || (query ? !key.includes(query) : count>0)) continue;
        const option=new Option(name,name);
        if (query) option.label=name+" · "+count+(count===1?" claim":" claims");
        options.push(option);
    }
    $("#eligible").replaceChildren(...options);
}
for (const event of ["focusin","input"]) document.addEventListener(event,e=>{
    if (editor && e.target.matches('input[list="eligible"]')) showChoices(e.target);
});

function updatePicker(population,list) {
    roster=population.names;
    claims=new Map();
    residentsById=new Map();
    for (const property of list) {
        if (property.kind!=="private") continue;
        const keys=new Set(property.residents.map(name=>name.toLowerCase()));
        residentsById.set(property.id,keys);
        for (const key of keys) {
            if (!claims.has(key)) claims.set(key,[]);
            claims.get(key).push(property);
        }
    }
    showChoices(document.activeElement.matches('input[list="eligible"]') ? document.activeElement : null);
    return roster.filter(n=>!claims.has(n.toLowerCase()));
}

function renderPopulation(population,reviewCount) {
    const free=updatePicker(population,records);
    $("#population").hidden=false;
    const privatePlots=records.filter(p=>p.kind==="private");
    const occupied=privatePlots.filter(p=>p.occupied).length;
    const totals=[
        ["Private properties",privatePlots.length],
        ["Occupied",occupied],
        ["Vacant",privatePlots.length-occupied],
        ["Unassigned members",population.ready ? free.length : "—"],
        ["Plots pending review",reviewCount]
    ];
    $("#counts").replaceChildren(...totals.map(([label,count])=>{
        const row=document.createElement("div");
        row.append(textNode("dt",label),textNode("dd",count));
        return row;
    }));
    $("#unassigned").textContent=population.ready ? free.join(", ") || "None" : "Unavailable";
}

function renderReviews(flagged) {
    $("#reviews").replaceChildren();
    pins.clear();
    $("#review-pins").replaceChildren();
    for (const p of flagged) {
        const pin=document.createElement("button"), link=document.createElement("button");
        pin.textContent="!";
        link.textContent=p.name+" · "+p.reviews.join(", ");
        pin.setAttribute("aria-label","Review "+link.textContent);
        const [x,z]=anchor(p,1,1);
        pins.set(p.id,{pin,x,z,p});
        link.onclick=()=>{
            if (visit(p)) openReview(p);
        };
        pin.onclick=()=>openReview(p);
        if (editor) $("#reviews").append(link);
        $("#review-pins").append(pin);
    }
    if (reviewId && pins.get(reviewId)?.p.revision!==Number(reviewBox.dataset.revision)) {
        reviewBox.hidden=true;
        reviewId=null;
        toast("Review changed. Open the latest property to continue.","warning");
    }
}
function positionReviews(left,top,step,reserved) {
    for (const [id,{pin,x,z}] of pins) {
        const px=left+x*step;
        let py=top+z*step;
        pin.hidden=!$("#properties").checked || px<0 || py<0 || px>width || py>height;
        // Keep actionable markers clear of the toolbar, even on a narrow phone.
        const bar=controlBoxes[0];
        if (bar && px>bar.x-bar.w/2-16) py=Math.max(py,bar.y+bar.h/2+17);
        if (!pin.hidden) reserved.push({x:px,y:py,w:26,h:26});
        pin.style.left=px+"px";
        pin.style.top=py+"px";
        if (id===reviewId) {
            reviewBox.hidden=pin.hidden;
            reviewBox.style.left=Math.max(0,Math.min(width-reviewBox.offsetWidth,px+14))+"px";
            reviewBox.style.top=Math.max(56,Math.min(height-reviewBox.offsetHeight,py))+"px";
        }
    }
}
function openReview(p) {
    if (busy) return;
    if (!drafting) inspect(p.chunks[0].join());
    reviewId=p.id;
    reviewBox.dataset.revision=p.revision;
    const close=document.createElement("button"), title=document.createElement("strong");
    title.textContent=p.name;
    close.textContent="Close";
    close.onclick=()=>{reviewId=null;reviewBox.hidden=true; pins.get(p.id)?.pin.focus();};
    reviewBox.replaceChildren(title,close);
    for (const username of p.reviews) {
        const message=document.createElement("p");
        message.textContent=username+" was no longer a confirmed guildmember at the last departure check.";
        reviewBox.append(message);
        if (!editor) continue;
        for (const [action,label] of [["restore","Restore ownership"],["dismiss","Remove owner"]]) {
            const button=document.createElement("button");
            button.textContent=label;
            button.onclick=async()=>{
                if (busy) return;
                if (action==="dismiss" && !await decide("Remove "+username+" from "+p.name+"?",label)) return;
                busy=reviewBox.inert=true;
                try {
                    await request(endpoint,{action,id:p.id,revision:p.revision,username});
                    reviewId=null;
                    reviewBox.hidden=true;
                    await refresh();
                    sync();
                    toast(action==="restore"?"Ownership restored":"Owner removed");
                } catch {
                    toast("Decision unconfirmed. Check the latest ownership before retrying.","error");
                    await refresh().then(sync).catch(()=>{});
                } finally {busy=reviewBox.inert=false;}
            };
            reviewBox.append(button);
        }
    }
    reviewBox.hidden=false;
    close.focus({preventScroll:true});
    redraw();
}

function textNode(tag,value) {
    const node=document.createElement(tag);
    node.textContent=value;
    return node;
}

// Keep live property IDs as the navigation targets, including for irregular plots.
function visit({id}) {
    const p=records.find(plot=>plot.id===id);
    if (busy || drag || !view || !p) return false;
    if (drafting) pauseDraft();
    reviewId=null;
    reviewBox.hidden=true;
    const [x,z]=anchor(p,1,1);
    autoFit=false;
    view={...view,x:x*size,z:z*size};
    pointer(0,0);
    inspect(chunk(cursor).join());
    $("aside").scrollTop=0;
    canvas.scrollIntoView({block:"nearest"});
    canvas.focus({preventScroll:true});
    return true;
}

const searchMode=$("#search-mode"), searchInput=$("#plot-query"), matches=$("#matches");
const nameOrder=new Intl.Collator("en",{numeric:true,sensitivity:"base"});
const byName=(a,b)=>nameOrder.compare(a.name,b.name);
let searchPage=0;
function plotLink(p) {
    const button=textNode("button",p.name || classification(p)[0]+" · "+p.chunks[0].join(", "));
    button.append(textNode("small",plotStatus(p)));
    button.onclick=()=>visit(p);
    return button;
}
function renderSearch() {
    if (!$("#find").open) return;
    const members=editor && searchMode.value==="members";
    const term=searchInput.value.trim().toLowerCase();
    const results=members ? roster.filter(name=>name.toLowerCase().includes(term))
        : !editor && !term ? [] : findPlots(records,term,editor && searchMode.value==="vacant").sort(byName);
    const pages=Math.ceil(results.length/10);
    searchPage=Math.max(0,Math.min(searchPage,pages-1));
    const top=matches.scrollTop;
    const content=document.createDocumentFragment();
    for (const result of results.slice(searchPage*10,searchPage*10+10)) {
        if (!members) {
            content.append(plotLink(result));
            continue;
        }
        const plots=(claims.get(result.toLowerCase()) || []).slice().sort(byName);
        content.append(textNode("strong",result+" · "+plots.length+(plots.length===1?" claim":" claims")));
        for (const p of plots) content.append(plotLink(p));
    }
    if (!results.length) content.append(textNode("p",!editor && !term ? "Enter a property or resident name."
        : members && !roster.length ? "No accepted guildmembers available." : "No matches."));
    matches.replaceChildren(content);
    matches.scrollTop=top;
    $("#match-pages").hidden=pages<=1;
    $("#page-count").textContent=(searchPage+1)+" / "+pages;
    $("#earlier").disabled=searchPage===0;
    $("#later").disabled=searchPage+1>=pages;
}
function changePage(page) {
    searchPage=page;
    matches.scrollTop=0;
    renderSearch();
}
$("#find").ontoggle=renderSearch;
$("#earlier").onclick=()=>changePage(searchPage-1);
$("#later").onclick=()=>changePage(searchPage+1);
searchInput.oninput=()=>changePage(0);
searchMode.onchange=()=>{
    searchInput.placeholder=searchMode.value==="members" ? "Guildmember username" :
        searchMode.value==="vacant" ? "Vacant property name" : "Property or resident";
    searchInput.setAttribute("aria-label",searchInput.placeholder);
    changePage(0);
};

for (const [label,color] of [...Object.values(kinds),classification({kind:"private",occupied:false})]) {
    const row=document.createElement("li"), swatch=document.createElement("i");
    swatch.style.backgroundColor=color;
    row.append(swatch,label==="Private" ? "Private · Occupied" : label);
    $("#legend ul").append(row);
}
const reviewKey=document.createElement("li");
reviewKey.append(textNode("b","!"),"Orange · Ownership review");
$("#legend ul").append(reviewKey);
