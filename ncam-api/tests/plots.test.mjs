import test from "node:test";
import assert from "node:assert/strict";
import {chunk,locate,zoom,outline,fit,connectedExtent,inside} from "../public/plots/geometry.js";
import {terrain} from "../public/plots/terrain.js";

test("negative block coordinates floor at exact Minecraft chunk edges",() => {
    for (const [value,index] of [[-16.01,-2],[-16,-1],[-0.01,-1],[0,0],[15.99,0],[16,1]])
        assert.deepEqual(chunk({x:value,z:value}),[index,index]);
});
test("pan and bounded zoom retain the cursor anchor",() => {
    const view = {x:-8,z:8,scale:2};
    assert.deepEqual(locate(view,32,-32),{x:8,z:-8});
    for (const factor of [0.001,1.25,100]) {
        const next = zoom(view,32,-32,factor);
        assert.ok(next.scale >= 0.65 && next.scale <= 10);
        assert.deepEqual(locate(next,32,-32),{x:8,z:-8});
    }
});
test("irregular plots keep concave corners, inner boundaries and islands",() => {
    assert.equal(outline(new Set(["-1,0","0,0","0,1"])).length,8);
    const cells = new Set(["0,0","0,1","0,2","1,0","1,2","2,0","2,1","2,2"]);
    assert.equal(outline(cells).length,16);
    cells.add("5,5");
    assert.equal(outline(cells).length,20);
});


test("Caeldun corners and half-open edges at desktop and mobile fit scales",() => {
    for (const [w,h] of [[810,600],[360,420]]) {
        const view = fit(terrain,w,h);
        assert.deepEqual(locate(view,0,0),{x:-2216,z:14456});
        const keys = new Set();
        for (const [u,v,x,z,cx,cz] of [[0,0,-2624,14048,-164,878],[815,0,-1809,14048,-114,878],
            [0,815,-2624,14863,-164,928],[815,815,-1809,14863,-114,928]]) {
            const pos = locate(view,(u-407.5)*view.scale,(v-407.5)*view.scale);
            assert.ok(inside(terrain,pos));
            assert.deepEqual([Math.floor(pos.x),Math.floor(pos.z)],[x,z]);
            assert.deepEqual(chunk(pos),[cx,cz]);
        }
        for (let x=-2624;x<=-1809;x+=16)
            for (let z=14048;z<=14863;z+=16) keys.add(chunk({x,z}).join());
        assert.equal(keys.size,2601);
        for (const [x,z] of [[-2624.01,14048],[-1808,14048],[-2624,14047.99],[-2624,14864]])
            assert.equal(inside(terrain,{x,z}),false);
        assert.equal(outline(new Set(["-164,878","-163,878","-163,879"])).length,8);
    }
});

import {stroke} from "../public/plots/geometry.js";
import {anchor,labels} from "../public/plots/labels.js";
import {classification,validPropertyName,findPlots,available,plotStatus} from "../public/plots/land.js";

test("strokes cross every intervening cell, including narrow diagonal crossings",()=>{
    const a = {x:-2623,z:14049}, b={x:-1809,z:14049};
    assert.equal(stroke(a,b,terrain).size,51);
    assert.deepEqual(stroke(a,b,terrain),stroke(b,a,terrain));
    assert.deepEqual([...stroke(a,{x:-2591,z:14066},terrain)],["-164,878","-163,878","-163,879","-162,879"]);
    assert.equal(stroke({x:-3000,z:14049},a,terrain).size,1);
});

test("label rectangles fit entirely within concave, hollow and disconnected terrain",()=>{
    const chunks = [[0,0],[1,0],[2,0],[0,1],[2,1],[0,2],[1,2],[2,2],[9,9]];
    const p = {chunks,cells:new Set(chunks.map(c=>c.join())),cx:1.5,cz:1.5};
    assert.equal(anchor(p,2,2),null);
    assert.deepEqual(anchor(p,3,1),[1.5,0.5]);
    assert.deepEqual(classification({kind:"private",occupied:true}),["Private","#BF6666"]);
    assert.deepEqual(classification({kind:"private",occupied:false}),["Vacant private land","#E87924"]);
});


test("label centres use solid interiors at fractional zoom and avoid controls and review pins",()=>{
    const plot = (chunks,kind="government")=>({
        name:"Guild Hall",kind,chunks,cells:new Set(chunks.map(c=>c.join())),
        cx:chunks.reduce((n,[x])=>n+x+0.5,0)/chunks.length,
        cz:chunks.reduce((n,[,z])=>n+z+0.5,0)/chunks.length
    });
    function render(p,step,reserved=[],selected=false) {
        let box;
        const ctx={
            save(){},restore(){},beginPath(){},fill(){},
            measureText(s) {
                const width=s.length*parseFloat(this.font.split(" ")[1])*0.6;
                return {width,actualBoundingBoxLeft:width/2,actualBoundingBoxRight:width/2,
                    actualBoundingBoxAscent:6,actualBoundingBoxDescent:4};
            },
            roundRect(x,y,w,h){box={cx:x+w/2,cy:y+h/2,w,h,text:[]};},
            fillText(s,x,y){box.text.push([s,this.font,this.fillStyle]);}
        };
        labels(ctx,[p],300,200,step,750,600,selected?p:null,reserved);
        return box;
    }
    const rectangle=[[-2,-1],[-1,-1],[0,-1],[1,-1],[-2,0],[-1,0],[0,0],[1,0]];
    const irregular=plot([...rectangle,[-2,1],[4,2]].reverse());
    for (const step of [44.25,85,120]) {
        for (const p of [plot(rectangle),irregular]) {
            const b=render(p,step);
            assert.deepEqual([b.cx,b.cy],[300,200]);
            assert.deepEqual(b.text.at(-1),["Government","600 12px system-ui","#9B7BC7"]);
        }
    }
    const road=plot([[0,0],[1,0],[2,0],[3,0]],"public");
    road.name="Park";
    assert.deepEqual(render(road,42.5).text.map(t=>t[0]),["Park"]);
    assert.deepEqual(render(road,84).text.map(t=>t[0]),["Park","Public land"]);
    road.name="Supersmelter";
    assert.equal(render(road,14),undefined);
    const ring=plot(rectangle.concat([[-2,1],[-1,1],[0,1],[1,1]]).filter(([x,z])=>z!==0 || x===-2 || x===1));
    const b=render(ring,90);
    assert.deepEqual([b.cx,b.cy],[300,155]);
    assert.ok(b.h<90);
    const pin={x:300,y:200,w:26,h:26};
    const shifted=render(irregular,85,[pin]);
    assert.ok(Math.abs(shifted.cy-pin.y)>=shifted.h/2+13 && Math.abs(shifted.cy-pin.y)+shifted.h/2<85);

    const small=plot([[0,0]],"private");
    const open=render(small,76);
    assert.deepEqual([open.cx,open.cy],[338,238]);
    assert.deepEqual(open.text.map(t=>t[0]),["Open"]);
    assert.ok(open.w<76 && open.h<40);
    small.occupied=true;
    small.residents=["Long_Username_01"];
    const fitted=render(small,160);
    assert.deepEqual(fitted.text.map(t=>t[0]),["Long_Username_01","Private"]);
    assert.match(fitted.text[0][1],/^600 13px /);
    for (const selected of [true,false])
        assert.deepEqual(render(small,80,[],selected).text,[["Private","600 12px system-ui","#BF6666"]]);
    small.kind="public";
    small.name="";
    assert.deepEqual(render(small,160).text,[["Public land","600 12px system-ui","#70B9DF"]]);
});

test("property names accept municipal punctuation without markup or controls",()=>{
    for (const name of ["_East/West; King's Hall","O’Brien & Co. (1)","A".repeat(64)])
        assert.ok(validPropertyName(name));
    for (const name of ["","<script>","Hall\nEast","A\tB","A\u0000B","A\u007fB","A".repeat(65)])
        assert.equal(validPropertyName(name),false);
});

test("adjacent labels stay inside parcels even when inspected and restore on zoom",()=>{
    const parcel = (name,x,z) => ({name,kind:"private",occupied:1,chunks:[[x,z]],cells:new Set([[x,z].join()]),cx:x+0.5,cz:z+0.5});
    const upper = parcel("Upper_Long_House",2,1);
    const lower = parcel("W".repeat(64),2,2);
    const far = parcel("Depot",5,1);
    const parcels = [upper,far,lower];
    let boxes;
    const ctx = {
        save(){},restore(){},beginPath(){},fill(){},
        measureText(text) {
            const width = text.length*(this.font.includes("12px") ? 6 : 10);
            return {width,actualBoundingBoxLeft:width/2,actualBoundingBoxRight:width/2,
                actualBoundingBoxAscent:8,actualBoundingBoxDescent:8};
        },
        roundRect(x,y,w,h) {
            for (const b of boxes)
                assert.ok(x>=b.x+b.w || x+w<=b.x || y>=b.y+b.h || y+h<=b.y);
            boxes.push({x,y,w,h,lines:[]});
        },
        fillText(text,x,y) {
            const b = boxes.at(-1), half = this.measureText(text).width/2;
            assert.ok(x-half>=b.x && x+half<=b.x+b.w && y-8>=b.y && y+8<=b.y+b.h);
            if (b.lines.length) assert.ok(y>=b.lastY+16);
            b.lastY = y;
            b.lines.push(text);
        }
    };
    function render(selected,step=120,left=0) {
        boxes = [];
        labels(ctx,parcels,left,0,step,850,620,selected);
        return boxes.map(b=>b.lines.join(""));
    }
    assert.deepEqual(render(null),["Private","DepotPrivate","Private"]);
    assert.deepEqual(render(lower),["Private","Private","DepotPrivate"]);
    assert.ok(boxes[0].y>=240 && boxes[0].y+boxes[0].h<=360);
    assert.deepEqual(render(lower,20),[]);
    assert.deepEqual(render(lower,120,-500),["DepotPrivate"]);
    lower.name="Government Hall";
    render(lower,100.5);
    assert.deepEqual(boxes[0].lines,["Government","Hall","Private"]);
    lower.name="Lighthouse";
    assert.equal(render(lower,80)[0],"Private");
    assert.equal(render(lower,160)[0],"LighthousePrivate");
    lower.name="House";
    const original=lower.name;
    lower.occupied=1;
    lower.residents=["Red_Fox"];
    render(lower,180);
    assert.deepEqual(boxes[0].lines,["Red_Fox","Private"]);
    lower.residents.push("MiXeD_Builder_02");
    upper.occupied=1;
    upper.residents=["North_Fox","North_Oak"];
    render(lower,180);
    assert.deepEqual(boxes[0].lines,[...lower.residents,"Private"]);
    assert.ok(boxes.some(b=>b.lines.includes("North_Fox")));
    render(upper,180);
    assert.deepEqual(boxes[0].lines,[...upper.residents,"Private"]);
    lower.residents.pop();
    render(lower);
    assert.deepEqual(boxes[0].lines,["Red_Fox","Private"]);
    lower.residents.pop();
    assert.equal(render(lower)[0],original+"Private");
    lower.occupied=0;
    lower.reclamation_required=1;
    assert.equal(render(lower,180)[0],original+"Vacant private land");
    lower.reclamation_required=0;
    render(lower);
    assert.equal(boxes[0].lines[0],"Open");
    assert.equal(lower.name,original);
    lower.residents=Array.from({length:20},(_,i)=>"Builder_"+i);
    for(const kind of ["private","government","industrial","public","harbor","landmark"]) {
        lower.kind=kind;
        assert.ok(render(lower)[0].startsWith(original));
    }
    lower.kind="private";
    lower.occupied=1;
    render(lower,180);
    assert.ok(boxes[0].lines.includes("+14 more"));
    assert.equal(lower.residents.length,20);
});

test("NCPE zoom out ignores pointer and restores the terrain overview",()=>{
    const home={x:-2216,z:14456,scale:0.5}, view={x:-2100,z:14300,scale:2};
    const next=zoom(view,90,120,0.5,home.scale,home);
    assert.deepEqual(next,zoom(view,-30,50,0.5,home.scale,home));
    assert.ok(next.x>home.x && next.x<view.x && next.z<home.z && next.z>view.z);
    assert.deepEqual(zoom(next,20,30,0.5,home.scale,home),home);
    assert.deepEqual(zoom(view,45,50,2,home.scale,home),zoom(view,45,50,2));
});

import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
test("NCPE serves the approved map PNG byte for byte",()=>{
    const bytes=readFileSync(new URL("../public/ncpe-logo.png",import.meta.url));
    assert.equal(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex"),
        "54d98f954b76a74fafa4b4f7e0c824fb555125dc");
});

test("home fit follows connected imports, not distant settlements or empty bounding-box corners",()=>{
    const expanded={x:-3024,z:13648,width:1600,height:1600};
    const east={...expanded,x:-1424,width:800,height:400};
    const far={...terrain,x:-12032,z:-8048};
    const isolated={...east,z:14500,x:-1400,width:30,height:30};
    const extent=connectedExtent(terrain,[far,isolated,east,expanded]);
    assert.deepEqual(extent,{...expanded,width:2400});
    for(const [w,h] of [[1200,800],[360,720],[720,360]]){
        const full=fit(extent,w,h),base=fit(terrain,w,h);
        assert.ok(full.scale<base.scale);
        assert.equal(full.scale,Math.min(w/2400,h/1600));
        assert.equal(fit(far,w,h).scale,base.scale);
        const closer=zoom(full,12,10,1.25,full.scale,full);
        assert.deepEqual(zoom(closer,12,10,0.8,full.scale,full),full);
        assert.deepEqual(zoom(base,12,10,0.01,full.scale,full),full);
        assert.deepEqual(fit(connectedExtent(terrain,[far]),w,h),base);
    }
});

test("adjacent same-kind parcels retain their shared perimeter but no internal seam",()=>{
    const left=outline(new Set(["-2,0","-1,0"])),right=outline(new Set(["0,0"]));
    assert.equal(left.length,6);
    assert.ok(!left.some(([x,,u])=>x===-1 && u===-1));
    for (const edges of [left,right]) assert.ok(edges.some(([x,z,u,v])=>x===0 && u===0 && z===0 && v===1));
});

test("property search finds every claim and excludes reviews and holds from available vacancies",()=>{
    const base={name:"River House",kind:"private",residents:[],occupied:0,reviews:[]};
    const all=[base,{...base,name:"West",residents:["A_B1"],occupied:1},
        {...base,name:"East",residents:["A_B1","Oak"],occupied:1,reviews:["Oak"]},
        {...base,name:"North",reclamation_required:1},{...base,kind:"public",name:"River Park"}];
    assert.deepEqual(findPlots(all,"_b1"),all.slice(1,3));
    assert.deepEqual(findPlots(all,"riVER"),[base,all[4]]);
    assert.deepEqual(findPlots(all,"AB1"),[]);
    assert.deepEqual(findPlots(all,"",true),[base]);
    assert.deepEqual(findPlots(all,"HoUs",true),[base]);
    assert.ok(!available({...base,reviews:["Oak"]}));
    assert.ok(!available({...base,residents:["Oak"]}));
    assert.deepEqual(all.map(plotStatus),["Private · Vacant","Private · Occupied",
        "Private · Occupied · Review pending","Private · Vacant · Reclamation required","Public land · Non-residential"]);
});
