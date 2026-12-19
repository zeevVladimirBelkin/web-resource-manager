// SPDX-License-Identifier: MPL-2.0
export function parseManifest(m,base){
  if(m?.schemaVersion!==1||!Array.isArray(m.resources))throw Error("Unsupported manifest");
  const ids=new Set();
  return m.resources.map(r=>{
    if(typeof r.id!=="string"||!r.id||ids.has(r.id)||typeof r.version!=="string"||!r.version||!Number.isSafeInteger(r.size)||r.size<0||!Number.isSafeInteger(r.formatVersion)||r.formatVersion<1||!/^[a-f0-9]{64}$/i.test(r.sha256)||!["json","text","binary"].includes(r.format)||!["gzip","none"].includes(r.compression))throw Error("Invalid descriptor");
    const url=new URL(r.url,base); if(url.protocol!=="https:"&&!(url.protocol==="http:"&&["localhost","127.0.0.1"].includes(url.hostname)))throw Error("Unsafe URL");
    ids.add(r.id);return {...r,url:url.href,sha256:r.sha256.toLowerCase()};
  });
}
