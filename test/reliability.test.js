// SPDX-License-Identifier: MPL-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {ResourceManager,parseManifest} from "../src/index.js";
const data=new TextEncoder().encode("abcdefghij");
const hash=async b=>Buffer.from(await crypto.subtle.digest("SHA-256",b)).toString("hex");
const descriptor={id:"x",version:"1",formatVersion:1,url:"https://example.org/x",size:data.length,sha256:await hash(data),format:"text",compression:"none"};
function fixture(){const map=new Map();const storage={get:async k=>map.get(k),put:async(k,v)=>map.set(k,v),remove:async k=>map.delete(k)};let r=descriptor,serve=()=>new Response(data),policy={automaticUpdates:false};return {map,setDescriptor:v=>r=v,setServe:v=>serve=v,setPolicy:v=>policy=v,manager:()=>new ResourceManager({manifestUrl:"https://example.org/manifest",storage,getPolicy:()=>policy,fetch:async(url,opts)=>new URL(url).pathname.endsWith("/manifest")?Response.json({schemaVersion:1,resources:[r]}):serve(opts)})}}
test("partial survives manager recreation and resumes with Range",async()=>{const f=fixture();f.setServe(()=>new Response(data.slice(0,4),{headers:{ETag:'"a"'}}));let m=f.manager();await assert.rejects(m.download("x"),/mismatch/);assert.equal((await m.status("x")).loaded,4);f.setServe(opts=>{assert.equal(opts.headers.Range,"bytes=4-");assert.equal(opts.headers["If-Range"],'"a"');return new Response(data.slice(4),{status:206,headers:{"Content-Range":"bytes 4-9/10",ETag:'"a"'}})});m=f.manager();await m.resume("x");assert.equal(await m.load("x"),"abcdefghij")});
test("CORS failure on resume falls back to full GET",async()=>{const f=fixture();f.setServe(()=>new Response(data.slice(0,4),{headers:{ETag:'"a"'}}));const m=f.manager();await assert.rejects(m.download("x"));f.setServe(opts=>{if(opts.headers?.Range)throw new TypeError("CORS");return new Response(data)});await m.resume("x");assert.equal(await m.load("x"),"abcdefghij")});
test("bad update preserves installed data",async()=>{const f=fixture(),m=f.manager();await m.download("x");const next=new TextEncoder().encode("0123456789");f.setDescriptor({...descriptor,version:"2",sha256:await hash(next)});await m.checkForUpdates();await assert.rejects(m.update("x"),/SHA-256/);assert.equal(await m.load("x"),"abcdefghij");assert.equal((await m.status("x")).state,"outdated");f.setServe(()=>new Response(next));await m.update("x");assert.equal(await m.load("x"),"0123456789")});
test("automatic download disabled",async()=>{const f=fixture();f.setPolicy({automaticDownloads:false});const m=f.manager();await assert.rejects(m.load("x"),/deferred/);await m.download("x");assert.equal(await m.load("x"),"abcdefghij")});
test("manifest rejects duplicate IDs and invalid digest",()=>{assert.throws(()=>parseManifest({schemaVersion:1,resources:[descriptor,descriptor]},"https://example.org/"));assert.throws(()=>parseManifest({schemaVersion:1,resources:[{...descriptor,sha256:"bad"}]},"https://example.org/"))});
test("gzip decoding",async()=>{const f=fixture(),compressed=await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"))).blob();f.setDescriptor({...descriptor,compression:"gzip",size:compressed.size,sha256:await hash(await compressed.arrayBuffer())});f.setServe(()=>new Response(compressed));assert.equal(await f.manager().load("x"),"abcdefghij")});

test("forced manifest bypasses concurrent cached read",async()=>{
  const f=fixture(),m=f.manager();
  await m.manifest();
  f.setDescriptor({...descriptor,version:"2"});
  const fetcher=m.fetcher;
  m.fetcher=(url,opts)=>{
    assert.ok(new URL(url).searchParams.has("_wrm"));
    assert.equal(opts.cache,"no-store");
    return fetcher(url,opts);
  };
  const cached=m.manifest();
  const forced=m.manifest(true);
  assert.equal((await cached)[0].version,"1");
  assert.equal((await forced)[0].version,"2");
});
test("unresponsive manifest times out and cached data survives",async()=>{
  const f=fixture(),m=f.manager();
  await m.download("x");
  m.manifestTimeout=20;
  m.manifestMaxAge=0;
  let calls=0;
  m.fetcher=()=>{calls++;return new Promise(()=>{})};
  assert.equal((await m.manifest())[0].version,"1");
  assert.equal((await m.manifest())[0].version,"1");
  assert.equal(calls,1);
  await assert.rejects(m.manifest(true),{name:"TimeoutError"});
  assert.equal(await m.load("x",{allowDownload:false,allowUpdate:false}),"abcdefghij");
});
test("manifest body timeout without cached manifest",async()=>{
  const m=fixture().manager();
  m.manifestTimeout=20;
  m.fetcher=async()=>new Response(new ReadableStream({}));
  await assert.rejects(m.manifest(),{name:"TimeoutError"});
  assert.equal(m.manifestJob,null);
});
test("stalled update preserves old version and partial bytes",async()=>{
  const f=fixture(),m=f.manager();
  await m.download("x");
  f.setDescriptor({...descriptor,version:"2"});
  await m.manifest(true);
  m.downloadIdleTimeout=20;
  f.setServe(()=>new Response(new ReadableStream({start(c){c.enqueue(data.slice(0,4))}}),{headers:{ETag:'"a"'}}));
  await assert.rejects(m.update("x"),{name:"TimeoutError"});
  assert.equal(m.jobs.size,0);
  assert.equal(f.map.get("resource:x").partial.blob.size,4);
  assert.equal(await m.load("x",{allowUpdate:false}),"abcdefghij");
  f.setServe(opts=>{
    assert.equal(opts.headers.Range,"bytes=4-");
    return new Response(data.slice(4),{status:206,headers:{"Content-Range":"bytes 4-9/10",ETag:'"a"'}});
  });
  await m.resume("x");
  assert.equal((await m.status("x")).installedVersion,"2");
});
test("unresponsive download headers time out",async()=>{
  const f=fixture(),m=f.manager();
  m.downloadIdleTimeout=20;
  f.setServe(()=>new Promise(()=>{}));
  await assert.rejects(m.download("x"),{name:"TimeoutError"});
  assert.equal(m.jobs.size,0);
});
