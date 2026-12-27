import test from "node:test";
import assert from "node:assert/strict";
import {register, tags, cycle, review} from "./registry.mjs";
import {modules} from "./modules.mjs";

const user = {status:"Approved", grants:{ncme:"Viewer"}};
const future = {id:"atlas", name:"Atlas", icon:"M1 1", capabilities:["Viewer"], render:() => "Atlas"};
const extended = register([...modules, future]);

test("registration preserves stable IDs and rejects collisions or unsupported grants", () => {
    assert.deepEqual(modules.map(m => m.id), ["ncme","nctc","ncpa"]);
    assert.ok(Object.isFrozen(modules[0].capabilities));
    assert.throws(() => register([future, future]));
    for (const change of [{id:"admin"}, {id:"../atlas"}, {name:""}, {icon:""}, {render:null},
        {capabilities:["Editor"]}, {capabilities:["Viewer","Owner"]}])
        assert.throws(() => register([{...future, ...change}]));
});

test("registration generates a new permission tag and defaults to no access", () => {
    const result = tags(user, extended);
    assert.deepEqual(result.map(t => t.access), ["Viewer","No access","No access","No access"]);
    assert.equal(result.at(-1).module.render(), "Atlas");
    const invalid = {...user, grants:{ncme:"Owner", atlas:"Editor"}};
    assert.ok(tags(invalid, extended).every(t => t.access === "No access"));
    assert.equal(cycle(user, "unknown", modules), user);
});

test("permissions cycle independently and skip unsupported states", () => {
    let current = user;
    for (const expected of ["Viewer","Editor","No access"]) {
        current = cycle(current, "ncpa", extended);
        assert.equal(current.grants.ncpa, expected);
        assert.equal(current.grants.ncme, "Viewer");
    }
    const reader = cycle(user, "atlas", extended);
    assert.equal(reader.grants.atlas, "Viewer");
    assert.equal(cycle(reader, "atlas", extended).grants.atlas, "No access");
});

test("owner is locked, including for newly registered modules", () => {
    const owner = {...user, owner:true};
    for (const action of ["Approve","Reject","Revoke"]) assert.equal(review(owner, action), owner);
    for (const module of extended) assert.equal(cycle(owner, module.id, extended), owner);
    assert.deepEqual(tags({...owner, grants:{}}, extended).map(t => t.access),
        ["Editor","Editor","Editor","Viewer"]);
});

test("pending and revoked accounts cannot retain or acquire grants", () => {
    const pending = {...user, status:"Pending"};
    assert.ok(tags(pending, modules).every(t => t.access === "No access"));
    assert.equal(cycle(pending, "ncme", modules), pending);
    assert.equal(review(pending, "Reject"), null);
    assert.equal(review(user, "Reject"), user);
    const revoked = review(user, "Revoke");
    assert.deepEqual(revoked, {status:"Pending", grants:{}});
    assert.deepEqual(review(revoked,"Approve"), {status:"Approved", grants:{}});
    assert.deepEqual(review(pending,"Approve").grants, {});
});
