// SPDX-License-Identifier: MPL-2.0
import {ResourceStorage} from "./storage.js";
import {parseManifest} from "./manifest.js";
export const defaultPolicy = Object.freeze({automaticDownloads:true,automaticUpdates:true,respectDataSaving:true});
const same=(a,b)=>a?.version===b?.version&&a?.sha256===b?.sha256;
// Bound each network operation, including response body reads.
async function bounded(operation, controller, ms) {
  const signal=controller.signal;
  signal.throwIfAborted();
  let timer, abort;
  try {
    return await Promise.race([
      new Promise((_,reject)=>{
        abort=()=>reject(signal.reason);
        signal.addEventListener("abort",abort,{once:true});
        timer=setTimeout(()=>controller.abort(new DOMException("Network timeout","TimeoutError")),ms);
      }),
      Promise.resolve().then(operation)
    ]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort",abort);
  }
}
export class ResourceManager extends EventTarget {
  constructor({manifestUrl,storageName,storage,getPolicy=()=>defaultPolicy,saveData=()=>globalThis.navigator?.connection?.saveData===true,fetch:fetcher=globalThis.fetch.bind(globalThis),supported=()=>true,manifestMaxAge=300000,manifestTimeout=10000,downloadIdleTimeout=30000}={}){
    super();if(!manifestUrl)throw Error("manifestUrl required");
    Object.assign(this,{manifestUrl,storage:storage??new ResourceStorage(storageName),getPolicy,saveData,fetcher,supported,manifestMaxAge,manifestTimeout,downloadIdleTimeout,jobs:new Map(),decoded:new Map()});
  }
  emit(type,detail){this.dispatchEvent(new CustomEvent(type,{detail}))}
  async allowed(update){const p={...defaultPolicy,...await this.getPolicy()};return (update?p.automaticUpdates:p.automaticDownloads)&&!(p.respectDataSaving&&this.saveData())}
  async manifest(force=false){
    if(this.manifestJob){
      if(!force||this.manifestForced)return this.manifestJob;
      await this.manifestJob.catch(()=>{});
      return this.manifest(true);
    }
    this.manifestForced=force;
    this.manifestJob=(async()=>{
      const c=await this.storage.get("manifest");
      if(!force&&c&&Date.now()-c.time<this.manifestMaxAge)return c.resources;
      if(!force&&this.manifestRetryAfter>Date.now()){
        if(c)return c.resources;
        throw this.manifestError;
      }
      const controller=new AbortController();
      try{
        const url=new URL(this.manifestUrl);
        if(force)url.searchParams.set("_wrm",String(Date.now()));
        const resources=await bounded(async()=>{
          const res=await this.fetcher(url.href,{cache:"no-store",signal:controller.signal});
          if(!res.ok)throw Error("Manifest HTTP "+res.status);
          return parseManifest(await res.json(),this.manifestUrl);
        },controller,this.manifestTimeout);
        await this.storage.put("manifest",{resources,time:Date.now()});
        this.manifestRetryAfter=0;
        return resources;
      }catch(e){
        this.manifestError=e;
        this.manifestRetryAfter=Date.now()+30000;
        if(!force&&c)return c.resources;
        throw e;
      }
    })();
    try{return await this.manifestJob}finally{this.manifestJob=null;this.manifestForced=false}
  }
  async descriptor(id){const r=(await this.manifest()).find(r=>r.id===id&&this.supported(r));if(!r)throw Error("Unknown resource "+id);return r}
  async status(id,r){const a=await this.storage.get("resource:"+id)??{};r??=await this.descriptor(id);return {id,descriptor:r,installedVersion:a.active?.descriptor.version,loaded:a.partial?.blob.size??a.active?.blob.size??0,total:a.partial?.descriptor.size??r.size,state:this.jobs.has(id)?"downloading":a.partial?"partial":a.active?(same(a.active.descriptor,r)?"downloaded":"outdated"):"not-downloaded"}}
  async list(){return Promise.all((await this.manifest()).filter(this.supported).map(r=>this.status(r.id,r)))}
  async checkForUpdates(){await this.manifest(true);return this.list()}
  async load(id,{allowDownload=true,allowUpdate=true}={}){
    let a=(await this.storage.get("resource:"+id))?.active;
    if(a&&this.supported(a.descriptor)){
      if(allowUpdate&&await this.allowed(true))this.descriptor(id).then(r=>{if(!same(a.descriptor,r))return this.transfer(id,true)}).catch(error=>this.emit("error",{id,error}));
    }else{if(!allowDownload||!await this.allowed(false))throw Error("Automatic download deferred");await this.transfer(id,true);a=(await this.storage.get("resource:"+id)).active}
    const old=this.decoded.get(id);if(old&&same(old.descriptor,a.descriptor))return old.promise;
    const promise=(async()=>{let b=a.blob;if(a.descriptor.compression==="gzip")b=await new Response(b.stream().pipeThrough(new DecompressionStream("gzip"))).blob();return a.descriptor.format==="json"?JSON.parse(await b.text()):a.descriptor.format==="text"?b.text():b.arrayBuffer()})();
    this.decoded.set(id,{descriptor:a.descriptor,promise});try{return await promise}catch(e){if(this.decoded.get(id)?.promise===promise)this.decoded.delete(id);throw e}
  }
  download(id){return this.transfer(id,false)}
  resume(id){return this.download(id)}
  update(id){return this.download(id)}
  transfer(id,automatic){
    if(this.jobs.has(id))return this.jobs.get(id).promise;
    const controller=new AbortController(),signal=controller.signal;
    const promise=Promise.resolve().then(async()=>{
      const key="resource:"+id,r=await this.descriptor(id);let record=await this.storage.get(key)??{};
      if(same(record.active?.descriptor,r))return;
      if(automatic&&!await this.allowed(!!record.active&&this.supported(record.active.descriptor)))throw Error("Automatic transfer deferred");
      const p=same(record.partial?.descriptor,r)?record.partial:null;
      let blob=p?.validator?p.blob:new Blob(),validator=p?.validator;
      if(blob.size===r.size)blob=new Blob();
      const request=headers=>bounded(()=>this.fetcher(r.url,{signal,cache:"no-store",headers}),controller,this.downloadIdleTimeout);
      let res; try { res=await request(blob.size?{Range:"bytes="+blob.size+"-","If-Range":validator}:{}); } catch(e) { if(!blob.size||signal.aborted)throw e; blob=new Blob(); res=await request({}); }
      const etag=res.headers.get("ETag"),next=etag&&!etag.startsWith("W/")?etag:res.headers.get("Last-Modified");
      if(res.status===206){const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get("Content-Range")??"");if(!blob.size||!range||+range[1]!==blob.size||+range[2]!==r.size-1||+range[3]!==r.size||(next&&next!==validator))throw Error("Invalid range response")}
      else if(res.status===200)blob=new Blob();else throw Error("Resource HTTP "+res.status);
      validator=next??(res.status===206?validator:null);
      const reader=res.body.getReader();let chunks=[],pending=0;
      const checkpoint=async()=>{blob=new Blob([blob,...chunks]);chunks=[];pending=0;record={...record,partial:{descriptor:r,blob,validator}};await this.storage.put(key,record)};
      try{await checkpoint();while(true){signal.throwIfAborted();const {done,value}=await bounded(()=>reader.read(),controller,this.downloadIdleTimeout);if(done)break;if(blob.size+pending+value.length>r.size)throw Error("Size exceeded");chunks.push(value);pending+=value.length;if(pending>=1048576)await checkpoint();this.emit("progress",{id,loaded:blob.size+pending,total:r.size})}await checkpoint()}
      catch(e){if(pending)await checkpoint();throw e}finally{reader.cancel().catch(()=>{});reader.releaseLock()}
      signal.throwIfAborted();
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("");
      if(blob.size!==r.size||hash!==r.sha256){if(blob.size===r.size){delete record.partial;await this.storage.put(key,record)}throw Error("Size or SHA-256 mismatch")}
      signal.throwIfAborted();await this.storage.put(key,{active:{descriptor:r,blob}});this.decoded.delete(id);this.emit("installed",{id,version:r.version});
    }).finally(()=>{this.jobs.delete(id);this.emit("state",{id})});
    this.jobs.set(id,{controller,promise});this.emit("state",{id});return promise;
  }
  async pause(id){const j=this.jobs.get(id);if(j){j.controller.abort();await j.promise.catch(()=>{})}}
  async remove(id){await this.pause(id);await this.storage.remove("resource:"+id);this.decoded.delete(id);this.emit("state",{id})}
}
