import {filenameCoordinates,rectangle,tilePlan,tileCount,MAX_SOURCE,MAX_TILE} from "./terrain-layout.js";
import {validatePNG,unzipPNG} from "./terrain-format.js";
const $=s=>document.querySelector(s), endpoint="/api/ncpa/terrain/admin";
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export function setupTerrainManager(csrf,refresh) {
    const panel=$("#terrain-manager"), status=$("#terrain-status"),file=$("#terrain-file");
    const x=$("#terrain-x"),z=$("#terrain-z"),mini=$("#terrain-preview"),upload=$("#terrain-upload");
    let bitmap,info,locked=false,prepared=false;
    const setStatus=text=>{
        status.textContent=text;
        if(panel.open && (text.startsWith("Staging 0") || text.startsWith("Upload complete") || text.startsWith("Error")))
            status.scrollIntoView({block:"nearest"});
    };
    const controls=()=>{for(const element of panel.querySelectorAll("button,input,select"))element.disabled=locked||element.dataset.blocked==="true";upload.disabled=locked||!prepared||!info?.enabled;};
    const request=async(path=endpoint,body,blob)=>{
        const headers={"X-NCAM-Request":"1"};
        if(body!==undefined||blob){headers["X-NCAM-CSRF"]=csrf;headers["Content-Type"]=blob?"image/png":"application/json";}
        for(let attempt=0;attempt<(blob?3:1);attempt++){
            let response;
            try{
                response=await fetch(path,{method:body!==undefined||blob?"POST":"GET",headers,
                    body:blob|| (body===undefined?undefined:JSON.stringify(body)),cache:"no-store",mode:"same-origin",
                    redirect:"error",signal:AbortSignal.timeout(30000)});
            }catch{if(blob&&attempt<2){await sleep(1000*2**attempt);continue;}throw Error("Request interrupted. The active terrain has not changed unless an activation was confirmed; reload status.");}
            if(response.ok)return response.json();
            if(blob&&attempt<2&&[429,500,502,503,504].includes(response.status)){
                const seconds=Number(response.headers.get("retry-after")||2**attempt);
                if(Number.isFinite(seconds)&&seconds>=0&&seconds<=60){await sleep(Math.max(1,seconds)*1000);continue;}
            }
            throw Error(response.status===409 && body?.action==="rollback"?"Refresh history and retry. If the version is incomplete, restore its backup or stage the original PNG.":
                response.status===429?"Too many requests. Wait a minute, then retry.":
                response.status===409 && body?.action==="start"?"Refresh version history, abandon unused stages and check import limits before retrying.":
                response.status===409?"Terrain state changed or stage is incomplete. Refresh and retry.":
                response.status===403||response.status===401?"Owner session required. Sign in again.":
                response.status===503?"Private terrain storage is disabled or unavailable.":
                "Terrain request rejected ("+response.status+").");
        }
    };
    async function reload() {
        const data=await request();info=data;
        $("#terrain-storage").textContent=data.enabled?"Private storage enabled":"Private storage unavailable; grid and properties remain available.";
        const list=$("#terrain-versions"),stages=$("#terrain-stages");list.replaceChildren();stages.replaceChildren();
        const button=(label,action,id,target,disabled=false)=>{
            const b=document.createElement("button");b.type="button";b.textContent=label;b.dataset.action=action;b.dataset.version=id;b.dataset.blocked=String(disabled);b.disabled=disabled;
            b.onclick=()=>task(async()=>{
                if(action==="activate"&&!confirm("Activate this complete regional import? Existing properties and working regions will not change."))return;
                if(action==="rollback"&&!confirm(id==="empty"?"Hide all terrain and show only the grid? Restore a dated version to see imagery.":"Restore this version’s terrain? Properties and authorized regions are unaffected."))return;
                setStatus("Updating terrain…");
                await request(endpoint,{action,id,revision:info.revision});await refresh();await reload();
                setStatus(action==="abandon"?"Staged upload abandoned.":"Active terrain updated.");
            });target.append(b);
        };
        for(const item of data.imports.filter(r=>r.status==="staging")) {
            const li=document.createElement("li");li.textContent=`X ${item.x}, Z ${item.z} · ${item.width} × ${item.height} · ${item.uploaded}/${item.expected} tiles`;
            button("Activate", "activate",item.id,li,item.uploaded!==item.expected||item.base_revision!==data.revision);
            button("Abandon","abandon",item.id,li);stages.append(li);
        }
        for(const v of data.versions){
            const li=document.createElement("li"),r=data.imports.find(i=>i.id===v.region_id);
            li.textContent=v.id==="empty"?"Grid only":(r?`X ${r.x}, Z ${r.z} · ${r.width} × ${r.height} · `:"")+new Date(v.created*1000).toLocaleString();
            if(v.id!=="empty")li.append(" · "+v.id.slice(0,8));
            if(v.id===data.active)li.append(" · Active");
            else button(v.id==="empty"?"Show grid only":"Restore","rollback",v.id,li);
            list.append(li);
        }
        if(!data.enabled)upload.disabled=true;
    }
    async function task(fn) {
        if(locked)return;locked=true;controls();
        try{await fn();}catch(e){setStatus("Error · "+(e.message||"Terrain operation unavailable.")+" Check the file, coordinates and current stages before retrying.");}
        finally{locked=false;controls();}
    }
    function preview() {
        if(!bitmap)return;
        const r={x:Number(x.value),z:Number(z.value),width:bitmap.width,height:bitmap.height};
        prepared=x.value!==""&&z.value!==""&&rectangle(r)&&!!info?.enabled;
        $("#terrain-coverage").textContent=prepared?
            `Caeldun · NW (${r.x}, ${r.z}) · ${r.width} × ${r.height} blocks · SE exclusive (${r.x+r.width}, ${r.z+r.height}) · ${tileCount(r)} tiles. North is up.`:
            "Enter valid northwest coordinates. Private storage must be enabled.";
        controls();
    }
    function replaceBitmap(image,coords) {
        bitmap?.close();bitmap=image;
        x.value=coords?.x??"";z.value=coords?.z??"";
        const ratio=Math.min(1,320/Math.max(bitmap.width,bitmap.height));
        mini.width=Math.max(1,Math.round(bitmap.width*ratio));mini.height=Math.max(1,Math.round(bitmap.height*ratio));
        mini.getContext("2d").drawImage(bitmap,0,0,mini.width,mini.height);mini.hidden=false;preview();
    }
    $("#terrain-manage").onclick=()=>task(async()=>{panel.showModal();setStatus("Loading terrain state…");await reload();preview();setStatus("Ready.");});
    $("#terrain-close").onclick=()=>{if(!locked)panel.close();};
    panel.oncancel=e=>{if(locked)e.preventDefault();};
    x.oninput=z.oninput=preview;
    file.onchange=()=>task(async()=>{
        prepared=false;bitmap?.close();bitmap=null;mini.hidden=true;
        const selected=file.files[0];
        file.value=""; // Selecting the same PNG again must fire change.
        $("#terrain-coverage").textContent="";
        x.value=z.value="";
        if(!selected){setStatus("Choose a terrain file.");return;}
        if(selected.size>MAX_SOURCE)throw Error("Region file must be at most 32 MiB.");
        setStatus("Validating local file…");
        let bytes=new Uint8Array(await selected.arrayBuffer()),name=selected.name;
        if(/\.zip$/i.test(name)){const unpacked=await unzipPNG(bytes);bytes=unpacked.png;name=unpacked.name;}
        else if(!/\.png$/i.test(name))throw Error("Choose a PNG or single-image ZIP.");
        const metadata=await validatePNG(bytes);
        const image=await createImageBitmap(new Blob([bytes],{type:"image/png"}));
        if(image.width!==metadata.width||image.height!==metadata.height){image.close();throw Error("Image dimensions changed during decoding.");}
        replaceBitmap(image,filenameCoordinates(name));setStatus(selected.name+" · Confirm the northwest block coordinates before staging.");
    });
    // Synthetic generator is exposed only by the loopback preview adapter.
    $("#terrain-synthetic").onclick=()=>task(async()=>{
        const choice=$("#terrain-synthetic-kind").value;
        const r=choice==="distant"?{x:-12032,z:-8048,width:816,height:816}:
            choice==="expand"?{x:-3024,z:13648,width:1600,height:1600}:
            choice==="replace"?{x:-2464,z:14192,width:512,height:512}:{x:-2624,z:14048,width:816,height:816};
        const c=document.createElement("canvas");c.width=r.width;c.height=r.height;
        const ctx=c.getContext("2d",{alpha:false});
        const colors=choice==="replace"?["#a17a45","#b19b54","#77554c","#857653"]:["#27543c","#537b51","#244a67","#346284"];
        for(let i=0;i<4;i++){ctx.fillStyle=colors[i];ctx.fillRect(i%2*r.width/2,Math.floor(i/2)*r.height/2,r.width/2,r.height/2);}
        ctx.fillStyle="#d9b76e";ctx.fillRect(0,0,32,32);
        replaceBitmap(await createImageBitmap(c),r);c.width=c.height=1;
        setStatus("Synthetic map ready. Confirm coordinates, stage, then activate.");
    });
    upload.onclick=()=>task(async()=>{
        if(!prepared||!bitmap)return;
        const r={x:Number(x.value),z:Number(z.value),width:bitmap.width,height:bitmap.height};
        if(!rectangle(r)||!confirm("Stage this exact region? No active terrain changes until explicit activation."))return;
        setStatus(`Staging 0 / ${tileCount(r)} tiles…`);
        const stage=await request(endpoint,{action:"start",revision:info.revision,...r});
        const tile=document.createElement("canvas"),ctx=tile.getContext("2d",{alpha:false});
        let done=0;
        try{
            for(const t of tilePlan(r)){
                tile.width=t.pw;tile.height=t.ph;ctx.imageSmoothingEnabled=false;
                ctx.fillStyle="#183a4a";ctx.fillRect(0,0,t.pw,t.ph);
                ctx.drawImage(bitmap,t.x-r.x,t.z-r.z,t.width,t.height,0,0,t.pw,t.ph);
                const blob=await new Promise(resolve=>tile.toBlob(resolve,"image/png"));
                if(!blob||blob.size>MAX_TILE)throw Error("Tile encoding exceeds limit.");
                await request("/api/ncpa/terrain/tile/"+stage.id+"/"+t.level+"/"+t.tx+"/"+t.tz,undefined,blob);
                setStatus(`Staging ${++done} / ${stage.expected} tiles…`);
            }
            setStatus("Upload complete. Select Activate to publish the staged region.");
        }finally{tile.width=tile.height=1;await reload();}
        $("#terrain-stages").querySelector('[data-version="'+stage.id+'"]')?.scrollIntoView({block:"nearest"});
    });
    $("#terrain-region-add").onclick=()=>task(async()=>{
        const r={};for(const k of ["x","z","width","height"]){
            const value=$("#working-"+k).value;if(value==="")throw Error("Fill all working-region fields.");r[k]=Number(value);
        }
        if(!rectangle(r,65536)||!Object.values(r).every(n=>n%16===0))throw Error("Use positive, chunk-aligned dimensions and chunk-aligned coordinates.");
        if(!confirm("Authorize property editing in this additional working region? This does not publish terrain."))return;
        await request(endpoint,{action:"expand",revision:info.working_revision,...r});await refresh();await reload();
        setStatus("Working region added. Existing authorizations were preserved.");
    });
}
