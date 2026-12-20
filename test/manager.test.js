// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {ResourceManager} from "../src/index.js";
const bytes=new TextEncoder().encode('{"ok":true}');
const sha256=Buffer.from(await crypto.subtle.digest("SHA-256",bytes)).toString("hex");
const r={id:"x",version:"1",formatVersion:1,url:"https://example.org/x",size:bytes.length,sha256,format:"json",compression:"none"};
function setup(saveData=false){const map=new Map();let n=0;const manager=new ResourceManager({manifestUrl:"https://example.org/manifest",storage:{get:async k=>map.get(k),put:async(k,v)=>map.set(k,v),remove:async k=>map.delete(k)},saveData:()=>saveData,fetch:async url=>new URL(url).pathname.endsWith("/manifest")?Response.json({schemaVersion:1,resources:[r]}):(n++,new Response(bytes))});return {manager,count:()=>n}}
test("on demand and single flight",async()=>{const {manager,count}=setup();assert.deepEqual(await Promise.all([manager.load("x"),manager.load("x")]),[{ok:true},{ok:true}]);assert.equal(count(),1);assert.equal((await manager.status("x")).state,"downloaded");await manager.remove("x");assert.equal((await manager.status("x")).state,"not-downloaded")});
test("saveData blocks automatic only",async()=>{const {manager,count}=setup(true);await assert.rejects(manager.load("x"),/deferred/);assert.equal(count(),0);await manager.download("x");assert.deepEqual(await manager.load("x"),{ok:true})});

test("installed-only load never accesses network",async()=>{
  const {manager}=setup();
  const fetcher=manager.fetcher;
  manager.fetcher=()=>{throw Error("Unexpected network request")};
  await assert.rejects(manager.load("x",{allowDownload:false,allowUpdate:false}),/deferred/);
  manager.fetcher=fetcher;
  await manager.download("x");
  manager.fetcher=()=>{throw Error("Unexpected network request")};
  assert.deepEqual(await manager.load("x",{allowDownload:false,allowUpdate:false}),{ok:true});
  await manager.remove("x");
  await assert.rejects(manager.load("x",{allowDownload:false}),/deferred/);
});
