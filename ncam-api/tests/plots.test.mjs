import test from "node:test";
import assert from "node:assert/strict";
import {chunk,locate,zoom,outline,fit,inside} from "../public/plots/geometry.js";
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
import {anchor} from "../public/plots/labels.js";
import {classification} from "../public/plots/land.js";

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
    assert.deepEqual(classification({kind:"private",occupied:true}),["Private, occupied","#BF6666"]);
    assert.deepEqual(classification({kind:"private",occupied:false}),["Private, unoccupied","#D99A4E"]);
});
