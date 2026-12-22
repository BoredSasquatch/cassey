/* Cassey backups: pack and encrypt, decrypt and unpack. WebCrypto only.
   File layout: "CSY1" (4 bytes), salt (16), IV (12), then AES-GCM ciphertext with its tag.
   The key comes from the passphrase through PBKDF2-SHA256, 600,000 rounds.
   The passphrase and the data key are never logged or kept: they live only inside one call. */
(function(){
"use strict";
const MAGIC=[67,83,89,49];   // "CSY1"
const ROUNDS=600000, SALT=16, IV=12, TAG=16, HEAD=MAGIC.length+SALT+IV;
const CHUNK=0x8000;          // base64 in pieces: String.fromCharCode(...bigArray) overflows the stack

function toB64(bytes){
  let s="";
  for(let i=0;i<bytes.length;i+=CHUNK)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+CHUNK));
  return btoa(s);
}
function fromB64(b64){
  const s=atob(String(b64||"")), out=new Uint8Array(s.length);
  for(let i=0;i<s.length;i++)out[i]=s.charCodeAt(i);
  return out;
}
async function keyFrom(passphrase,salt){
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(String(passphrase)),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:ROUNDS},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
const bad=()=>new Error("bad-passphrase");

const CBackup={
  ROUNDS,
  /* tables: {name: rows[]}, files: [{path, bytes}], dataKey: the Vault key. Returns JSON bytes. */
  pack(tables,files,dataKey){
    const doc={format:"cassey-backup",version:1,made_at:new Date().toISOString(),tables:tables||{},
      files:(files||[]).map(f=>({path:f.path,b64:toB64(f.bytes instanceof Uint8Array?f.bytes:new Uint8Array(f.bytes))})),
      data_key:dataKey==null?null:String(dataKey)};
    return new TextEncoder().encode(JSON.stringify(doc));
  },
  unpack(bytes){
    let doc;
    try{doc=JSON.parse(new TextDecoder().decode(bytes));}catch(e){throw new Error("not-a-backup");}
    if(!doc||doc.format!=="cassey-backup"||doc.version!==1||typeof doc.tables!=="object"||!Array.isArray(doc.files))throw new Error("not-a-backup");
    return {tables:doc.tables,files:doc.files.map(f=>({path:String(f.path),bytes:fromB64(f.b64)})),data_key:doc.data_key,made_at:doc.made_at||null};
  },
  async encrypt(bytes,passphrase){
    const salt=crypto.getRandomValues(new Uint8Array(SALT)), iv=crypto.getRandomValues(new Uint8Array(IV));
    const key=await keyFrom(passphrase,salt);
    const ct=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},key,bytes));
    const out=new Uint8Array(HEAD+ct.length);
    out.set(MAGIC,0);out.set(salt,MAGIC.length);out.set(iv,MAGIC.length+SALT);out.set(ct,HEAD);
    return out;
  },
  /* A wrong passphrase, a damaged file and a file that is not a Cassey backup all give "bad-passphrase". */
  async decrypt(bytes,passphrase){
    bytes=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes||[]);
    if(bytes.length<HEAD+TAG||MAGIC.some((b,i)=>bytes[i]!==b))throw bad();
    const salt=bytes.slice(MAGIC.length,MAGIC.length+SALT), iv=bytes.slice(MAGIC.length+SALT,HEAD);
    const key=await keyFrom(passphrase,salt);
    try{return new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv},key,bytes.subarray(HEAD)));}
    catch(e){throw bad();}
  },
  toB64, fromB64
};
window.CBackup=CBackup;
})();
