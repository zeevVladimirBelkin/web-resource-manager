// SPDX-License-Identifier: MPL-2.0
export class ResourceStorage {
  constructor(name="web-resource-manager") {
    this.db = new Promise((resolve,reject)=>{
      const r=indexedDB.open(name,1);
      r.onupgradeneeded=()=>r.result.createObjectStore("records");
      r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error);
    });
  }
  async op(mode,fn) {
    const db=await this.db;
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("records",mode), r=fn(tx.objectStore("records"));
      tx.oncomplete=()=>resolve(r.result); tx.onabort=tx.onerror=()=>reject(tx.error||r.error);
    });
  }
  get(k){return this.op("readonly",s=>s.get(k))}
  put(k,v){return this.op("readwrite",s=>s.put(v,k))}
  remove(k){return this.op("readwrite",s=>s.delete(k))}
}
