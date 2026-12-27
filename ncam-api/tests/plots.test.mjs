import test from "node:test";
import assert from "node:assert/strict";
import {chunk,locate,zoom,outline} from "../public/plots/geometry.js";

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
