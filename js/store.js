/* Cassey data layer. Online only: no outbox and no offline copy.
   Demo mode (blank config) keeps invented data in memory; live mode talks to Supabase. */
(function(){
"use strict";
const CFG=window.CASSEY_CONFIG||{};
const PERMS=["see_fees","edit_fees","send_money_docs","see_bank_id","edit_bank_id","approve_vouchers","mark_paid","see_gender_identity","read_dnc_reason","decide_dnc","edit_templates","export","delete","manage_people","backup"];
/* Tables read straight into S. Gender identity is not one: it goes through reveal_identity / set_identity. */
const TABLES=["actors","guardians","notes","grades","productions","castings","locations","team","profiles","roles","role_permissions"];
/* How each table's rows are keyed in S: by id, except roles (key) and role_permissions (role + perm). */
const ROW_KEY={roles:r=>r.key,role_permissions:r=>r.role+"|"+r.perm};
const SORT_BY={roles:["key"],role_permissions:["role","perm"]};
/* Hidden characters refused in audit action names: control characters, every Unicode space but the plain one,
   the soft hyphen and invisible direction/format marks (006). */
const HIDDEN=/[\u0000-\u001f\u007f-\u009f\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u2069\u3000\ufeff]/;
/* Columns the server owns: generated, or stamped by triggers. Never sent on insert or update. */
const SERVER_COLS={"*":["created_at","updated_at"],actors:["dnc_flag"],notes:["author_id"],grades:["author_id"]};
/* A backup holds every bank and ID number, gender identity and Do not cast reason, so it needs all of these (007). */
const BACKUP_PERMS=["backup","see_bank_id","see_gender_identity","read_dnc_reason"];
const BUCKET="headshots", SIGNED_FOR=3600;   // signed links last one hour
const uuid=()=>(crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16)));
const S={
  mode:(CFG.supabaseUrl&&CFG.supabaseKey)?"live":"demo",
  me:null, perms:new Set(), settings:{last_backup_at:null},
  session:null, loaded:false, error:"",
  audit:[],auditLoaded:false,   // audit_log rows (newest first); read only with manage_people
  dnc:new Map()          // actor_id -> {reason, decided_at}; only filled with read_dnc_reason
};
TABLES.forEach(t=>S[t]=new Map());
let sb=null, listeners=[];
let demoIdentity=new Map();           // demo stand-in for actor_identity (private, not on S)
let demoProtected=new Map();          // demo stand-in for actor_protected (never on S): actor_id -> {nic,account,account_name,bank,branch}
const demoPictures=new Map();         // demo stand-in for the headshots bucket: path -> object URL
const DEMO_KEY="demo-invented-data-key-not-a-real-secret-000";   // demo stand-in for the Vault data key
/* Backup table (database name) -> demo table on S */
const DEMO_BACKUP={actors:"actors",actor_guardians:"guardians",actor_notes:"notes",productions:"productions",grades:"grades",
  castings:"castings",locations:"locations",team_contacts:"team"};
const hex=t=>Array.from(new TextEncoder().encode(String(t)),b=>b.toString(16).padStart(2,"0")).join("");
const unhex=h=>{const m=String(h||"").match(/../g)||[];return new TextDecoder().decode(new Uint8Array(m.map(x=>parseInt(x,16))));};
const signed=new Map();               // path -> {url, until}
const psum=new Map();                 // live: actor_id -> protected_summary row (last four and flags only)
const emit=()=>listeners.forEach(f=>{try{f();}catch(e){console.error(e);}});

const rowKey=(t,r)=>(ROW_KEY[t]||(x=>x.id))(r);
function fillTable(t,rows){S[t]=new Map((rows||[]).map(r=>[rowKey(t,r),r]));}
function clean(table,row){
  const out=Object.assign({},row);
  SERVER_COLS["*"].concat(SERVER_COLS[table]||[]).forEach(k=>delete out[k]);
  return out;
}
/* Supabase returns at most 1000 rows a request: page through. */
async function selectAll(t,cols,key){   // ordered, so pages don't overlap or skip rows
  const out=[], keys=[].concat(key||"id");
  for(let from=0;;from+=1000){
    let q=sb.from(t).select(cols||"*");
    keys.forEach(k=>{q=q.order(k);});
    const r=await q.range(from,from+999);
    if(r.error)throw new Error(r.error.message);
    out.push(...(r.data||[]));
    if(!r.data||r.data.length<1000)return out;
  }
}

async function bootDemo(){
  const D=window.CASSEY_DEMO;
  S.mode="demo";S.me=Object.assign({},D.me);
  S.perms=new Set(PERMS);
  S.settings={last_backup_at:null};
  TABLES.forEach(t=>fillTable(t,(D[t]||[]).map(r=>Object.assign({},r,Array.isArray(r.phones)?{phones:r.phones.slice()}:{}))));
  S.dnc=new Map((D.dnc||[]).map(r=>[r.actor_id,Object.assign({},r)]));
  demoIdentity=new Map((D.identity||[]).map(r=>[r.actor_id,r.gender_identity]));
  demoProtected=new Map((D.protectedDetails||[]).map(r=>[r.actor_id,Object.assign({},r)]));
  S.audit=(D.audit||[]).map(r=>Object.assign({},r,{detail:Object.assign({},r.detail)}));S.auditLoaded=true;
  S.loaded=true;
}

async function loadDnc(){
  S.dnc=new Map();
  if(!S.perms.has("read_dnc_reason"))return;
  (await selectAll("actor_dnc","actor_id,reason,decided_at","actor_id")).forEach(r=>S.dnc.set(r.actor_id,r));
}

async function bootLive(){
  if(!window.supabase)throw new Error("The Supabase library did not load.");
  sb=sb||window.supabase.createClient(CFG.supabaseUrl,CFG.supabaseKey);
  const {data}=await sb.auth.getSession();
  S.session=data&&data.session||null;
  if(!S.session){S.loaded=true;return;}
  const u=S.session.user;
  const me=await sb.from("profiles").select("*").eq("id",u.id).maybeSingle();
  if(me.error)throw new Error(me.error.message);
  const row=me.data||{};
  // pending: no profile, no role yet, or deactivated. The database shows them nothing, so nothing is loaded.
  S.me={id:u.id,name:row.name||u.email,email:u.email,role:row.role||null,pending:!row.role||!row.active};
  if(S.me.pending){S.perms=new Set();S.loaded=true;return;}
  const pr=await sb.rpc("my_perms");
  if(pr.error)throw new Error(pr.error.message);
  S.perms=new Set(Array.isArray(pr.data)?pr.data:[]);
  for(const t of TABLES)fillTable(t,await selectAll(t,"*",SORT_BY[t]||"id"));
  await loadDnc();
  const st=await sb.from("settings").select("last_backup_at,last_backup_by").eq("id",1).maybeSingle();
  S.settings=st.data||{last_backup_at:null};
  S.loaded=true;
}

/* Demo audit entry: newest first, like the screen shows them. Entries hold flags, never values. */
function demoAudit(action,table,target,detail){
  S.audit.unshift({id:Date.now()*1000+S.audit.length,at:new Date().toISOString(),actor_user:S.me&&S.me.id,action,target_table:table,target_id:String(target),detail:detail||{}});
}
/* Demo answers for the database functions a screen calls. Same rules and messages as the SQL. */
function demoRpc(name,a){
  a=a||{};
  const need=p=>{if(!S.perms.has(p))throw new Error("Not allowed.");};
  const needBackup=()=>BACKUP_PERMS.forEach(need);   // 007
  const actor=()=>{const x=S.actors.get(a.p_actor);if(!x)throw new Error("No such actor.");return x;};
  const why=v=>{const t=String(v==null?"":v).trim();return t||null;};
  if(name==="reveal_identity"){need("see_gender_identity");demoAudit("identity.view","actor_identity",a.p_actor,{});const v=demoIdentity.get(a.p_actor);return v?[{gender_identity:v}]:[];}
  if(name==="set_identity"){
    need("see_gender_identity");actor();
    const v=why(a.p_gender_identity);
    if(v)demoIdentity.set(a.p_actor,v);else demoIdentity.delete(a.p_actor);
    demoAudit("identity.edit","actor_identity",a.p_actor,{set:v!==null});
    return null;
  }
  if(name==="set_standing"){
    if(!["active","develop"].includes(a.p_standing))throw new Error("Do not cast and Needs review are set with decide_dnc.");
    const x=actor();
    if(!["active","develop"].includes(x.standing))throw new Error("Moving out of Do not cast or Needs review goes through decide_dnc.");
    x.standing=a.p_standing;return null;
  }
  if(name==="decide_dnc"){
    need("decide_dnc");
    if(!["active","develop","dnc","needs_review"].includes(a.p_standing))throw new Error("Unknown standing.");
    const r=why(a.p_reason);
    if(a.p_standing==="dnc"&&!r)throw new Error("Do not cast needs a written reason.");
    const x=actor();
    if(a.p_standing==="dnc"||a.p_standing==="needs_review"){
      const old=S.dnc.get(x.id);
      S.dnc.set(x.id,{actor_id:x.id,reason:r||(old&&old.reason)||null,decided_by:S.me&&S.me.id,decided_at:new Date().toISOString()});
    }else S.dnc.delete(x.id);
    x.standing=a.p_standing;return null;
  }
  if(name==="reveal_protected"){
    need("see_bank_id");
    demoAudit("protected.view","actor_protected",a.p_actor,{});
    const p=demoProtected.get(a.p_actor);
    return p?[{nic:p.nic||null,bank_account:p.account||null,account_name:p.account_name||null,bank:p.bank||null,branch:p.branch||null}]:[];
  }
  if(name==="protected_summary"){   // last four and two flags; not audited (006)
    need("see_bank_id");
    const p=demoProtected.get(a.p_actor);if(!p)return [];
    const d=String(p.account||"").replace(/\D/g,"");
    return [{bank_account_last4:d.length>=4?d.slice(-4):null,has_nic:!!p.nic,has_account:!!p.account}];
  }
  if(name==="erase_actor"){   // as 004: children go; a stub stays when there are castings
    need("delete");
    const x=actor(), nm=x.full_name;
    ["guardians","notes","grades"].forEach(t=>[...S[t].values()].forEach(r=>{if(r.actor_id===x.id)S[t].delete(r.id);}));
    demoIdentity.delete(x.id);demoProtected.delete(x.id);S.dnc.delete(x.id);
    if([...S.castings.values()].some(c=>c.actor_id===x.id)){
      const keep={id:x.id,full_name:x.full_name,created_at:x.created_at};
      S.actors.set(x.id,Object.assign(keep,{screen_name:null,dob:null,phones:[],email:null,socials:null,tag_ok:null,instagram:null,plays:[],
        height_cm:null,build:null,hair:null,eyes:null,skin_tone:null,tattoos:null,piercings:null,languages:[],skills:[],playing_age_min:null,
        playing_age_max:null,area:null,experience:null,past_work_links:[],headshot_path:null,headshot_link:null,media_links:[],standing:"active",
        dietary:null,meal_pref:null,source:"erased",import_ref:null}));
    }else S.actors.delete(x.id);
    demoAudit("actor.erase","actors",x.id,{name:nm});
    return null;
  }
  if(name==="set_protected"){
    need("edit_bank_id");actor();
    const nic=why(a.p_nic), acct=why(a.p_account);
    demoProtected.set(a.p_actor,{actor_id:a.p_actor,nic,account:acct,account_name:why(a.p_account_name),bank:why(a.p_bank),branch:why(a.p_branch)});
    demoAudit("protected.edit","actor_protected",a.p_actor,{nic:nic!==null,bank_account:acct!==null});
    return null;
  }
  if(name==="audit"){
    const act=String(a.action||"").trim().toLowerCase();
    if(!act)throw new Error("An audit action is required.");
    if(HIDDEN.test(String(a.action)))throw new Error("An audit action can't contain hidden characters.");
    if(/^(protected|backup|identity)\./.test(act)||["standing.decide","actor.erase","people.change","people.rename","permission.change"].includes(act))throw new Error("That audit action is reserved.");
    const d=a.detail==null?{}:a.detail;   // 007: an object, at most 4 KB, never tagged as restored
    if(typeof d!=="object"||Array.isArray(d))throw new Error("Audit details must be a JSON object.");
    if(new TextEncoder().encode(JSON.stringify(d)).length>4096)throw new Error("Audit details are too long.");
    const kept=Object.assign({},d);delete kept.restored;delete kept.orig_id;
    demoAudit(String(a.action).trim(),a.target_table,a.target_id,kept);return null;
  }
  /* backups: same rules as 002, 005 and 007. Demo "encrypted" columns are invented hex stand-ins, not real ciphertext. */
  if(name==="backup_key"){needBackup();demoAudit("backup.key","vault","cassey_data_key",{});return DEMO_KEY;}
  if(name==="backup_export"){
    needBackup();
    const out={};
    Object.keys(DEMO_BACKUP).forEach(t=>{out[t]=[...S[DEMO_BACKUP[t]].values()].map(r=>JSON.parse(JSON.stringify(r)));});
    out.actor_identity=[...demoIdentity].map(([actor_id,gender_identity])=>({actor_id,gender_identity}));
    out.actor_protected=[...demoProtected.values()].map(p=>{
      const d=String(p.account||"").replace(/\D/g,"");
      return {actor_id:p.actor_id,nic_enc:p.nic?hex(p.nic):null,bank_account_enc:p.account?hex(p.account):null,
        bank_account_last4:d.length>=4?d.slice(-4):null,account_name:p.account_name||null,bank:p.bank||null,branch:p.branch||null};
    });
    out.actor_dnc=[...S.dnc.values()].map(r=>Object.assign({},r));
    out.audit_log=S.audit.slice().reverse().map(r=>JSON.parse(JSON.stringify(r)));
    out.settings=[{id:1,last_backup_at:S.settings.last_backup_at||null,last_backup_by:S.settings.last_backup_by||null}];
    const counts={};Object.keys(out).forEach(t=>counts[t]=out[t].length);
    demoAudit("backup.export","backup","all",counts);
    return out;
  }
  if(name==="backup_restore_files"){
    need("backup");
    demoAudit("backup.restore_files","storage","headshots",{files:Math.max(0,a.p_files|0),failed:Math.max(0,a.p_failed|0)});return null;
  }
  if(name==="restore_key"){
    needBackup();
    if(S.actors.size)throw new Error("The key can be restored only into an empty database.");
    if(!a.k||String(a.k).trim().length<32)throw new Error("That does not look like a Cassey data key.");
    demoAudit("backup.restore_key","vault","cassey_data_key",{});return null;
  }
  if(name==="backup_import"){
    needBackup();
    if(S.actors.size||S.productions.size||S.locations.size||S.team.size)throw new Error("Restore only works on an empty Cassey.");
    const p=a.p||{}, rows=t=>Array.isArray(p[t])?p[t]:[], counts={};
    if(!rows("actors").length)throw new Error("This backup has no actors in it.");
    Object.keys(DEMO_BACKUP).forEach(t=>{fillTable(DEMO_BACKUP[t],rows(t).map(r=>Object.assign({},r)));counts[t]=rows(t).length;});
    // 007: a writer is kept only when that person has a profile here
    [S.notes,S.grades].forEach(m=>m.forEach(r=>{if(!S.profiles.has(r.author_id))r.author_id=null;}));
    demoIdentity=new Map(rows("actor_identity").map(r=>[r.actor_id,r.gender_identity]));
    demoProtected=new Map(rows("actor_protected").map(r=>[r.actor_id,{actor_id:r.actor_id,nic:r.nic_enc?unhex(r.nic_enc):null,
      account:r.bank_account_enc?unhex(r.bank_account_enc):null,account_name:r.account_name||null,bank:r.bank||null,branch:r.branch||null}]));
    S.dnc=new Map(rows("actor_dnc").map(r=>[r.actor_id,Object.assign({},r)]));
    // old history comes back with new ids, each tagged as restored (as 005 does)
    const base=Date.now()*1000+S.audit.length;
    const old=rows("audit_log").map((r,i)=>Object.assign({},r,{id:base+i+1,detail:Object.assign({},r.detail,{restored:true,orig_id:r.id})})).reverse();
    S.audit=S.audit.concat(old);
    ["actor_identity","actor_protected","actor_dnc","audit_log"].forEach(t=>counts[t]=rows(t).length);   // settings are not put back (005)
    demoAudit("backup.restore","backup","all",counts);
    return counts;
  }
  return null;   // later tasks add demo answers where a screen needs them
}

/* ---------- team helpers (demo stand-ins for the 002/004 guards and audit triggers) ---------- */
const isManagerRole=role=>!!role&&S.role_permissions.has(role+"|manage_people");
function otherManagerExists(skipProfile,skipRole){
  return [...S.profiles.values()].some(p=>p.active&&isManagerRole(p.role)&&p.id!==skipProfile&&(skipRole==null||p.role!==skipRole));
}
async function refreshMyPerms(){
  if(S.mode==="live"){const pr=await sb.rpc("my_perms");if(!pr.error)S.perms=new Set(Array.isArray(pr.data)?pr.data:[]);return;}
  const me=S.me&&S.profiles.get(S.me.id);
  S.perms=new Set(me&&me.active?[...S.role_permissions.values()].filter(r=>r.role===me.role).map(r=>r.perm):[]);
}
function toBase64(bytes){
  let out="";for(let i=0;i<bytes.length;i+=0x8000)out+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
  return btoa(out);
}
const typeOf=path=>{const ext=String(path).split(".").pop().toLowerCase();return ext==="png"?"image/png":ext==="webp"?"image/webp":"image/jpeg";};
/* Removes headshot files. Live: Storage API (003 lets 'delete' remove any; 006 lets staff remove replaced files). */
/* Returns how many were removed: the Storage API answers without an error when the rules hold a file back. */
async function removeFiles(paths){
  paths=[...new Set(paths.filter(Boolean))];if(!paths.length)return 0;
  let n;
  if(S.mode==="live"){const r=await sb.storage.from(BUCKET).remove(paths);if(r.error)throw new Error(r.error.message);n=(r.data||[]).length;}
  else{n=0;paths.forEach(p=>{const u=demoPictures.get(p);if(u){try{URL.revokeObjectURL(u);}catch(e){}n++;}demoPictures.delete(p);});}
  paths.forEach(p=>signed.delete(p));
  return n;
}
const FILES_LEFT="Some photo files couldn't be removed.";
/* Every file stored for one actor: their folder, plus the current headshot wherever it is. */
async function actorFiles(id,current){
  let paths=[];
  if(S.mode==="live"){
    const r=await sb.storage.from(BUCKET).list(id,{limit:1000});
    if(r.error)throw new Error(r.error.message);
    paths=(r.data||[]).filter(o=>o&&o.name&&o.id).map(o=>id+"/"+o.name);
  }else paths=[...demoPictures.keys()].filter(p=>p.startsWith(id+"/"));
  if(current)paths.push(current);
  return paths;
}

const Store={
  S, uuid, PERMS, TABLES, clean, fillTable,
  on(f){listeners.push(f);},
  can(p){return S.perms.has(p);},
  canBackup(){return BACKUP_PERMS.every(p=>S.perms.has(p));},
  emit,
  async boot(){
    S.error="";
    try{
      if(CFG.supabaseUrl&&CFG.supabaseKey)await bootLive();else await bootDemo();
    }catch(e){S.error=String(e&&e.message||e);console.error(e);}
    emit();
  },
  /* Inserts a new row, or updates only the given columns of an existing one (no upsert: a partial
     upsert would trip NOT NULL columns, and would send columns the server owns). */
  async save(table,row){
    row=clean(table,row);
    const isNew=!row.id||!S[table].has(row.id);
    if(!row.id)row.id=uuid();
    const writer={grades:"reviewer",notes:"author"}[table];
    if(writer&&S.mode!=="live"){   // 006 and 007 stamp these from the signed-in profile and refuse changes; demo does the same
      const mine=S.me&&S.me.id||null;
      if(isNew){row[writer]=S.me&&S.me.name||null;row.author_id=mine;}
      else if(!mine||S[table].get(row.id).author_id!==mine)throw new Error("Only the person who wrote a note or grade can change it.");
      else if(writer in row&&row[writer]!==S[table].get(row.id)[writer])throw new Error("Who wrote a note or grade can't be changed.");
    }
    if(S.mode==="live"){
      const q=isNew?sb.from(table).insert(row):sb.from(table).update(row).eq("id",row.id);
      const r=await q.select().single();
      if(r.error)throw new Error(r.error.message);
      row=r.data;
    }else if(isNew)row.created_at=new Date().toISOString();
    S[table].set(row.id,Object.assign({},S[table].get(row.id)||{},row));
    emit();return S[table].get(row.id);
  },
  async remove(table,id){
    if(table==="actors")throw new Error("Actors are erased from the admin screen, not deleted here.");
    if(S.mode==="live"){const r=await sb.from(table).delete().eq("id",id);if(r.error)throw new Error(r.error.message);}
    S[table].delete(id);emit();
  },
  async rpc(name,args){
    if(S.mode==="demo")return demoRpc(name,args);
    if(args&&args.p_actor&&(name==="set_protected"||name==="erase_actor"))psum.delete(args.p_actor);
    const r=await sb.rpc(name,args||{});
    if(r.error)throw new Error(r.error.message);
    return r.data;
  },
  /* Bank and ID at a glance: last four digits and whether a NIC and an account are on file (see_bank_id).
     Demo answers at once; live answers from what loadProtectedSummary fetched (undefined until then). */
  protectedSummary(id){
    if(!S.perms.has("see_bank_id"))return null;
    if(S.mode==="demo"){const r=demoRpc("protected_summary",{p_actor:id});return r[0]||{bank_account_last4:null,has_nic:false,has_account:false};}
    return psum.get(id);
  },
  async loadProtectedSummary(id){
    if(S.mode==="demo")return Store.protectedSummary(id);
    const r=await Store.rpc("protected_summary",{p_actor:id});
    const v=Array.isArray(r)&&r[0]||{bank_account_last4:null,has_nic:false,has_account:false};
    psum.set(id,v);return v;
  },
  /* Last four digits of the bank account. Not a secret, but actor_protected is not readable by the app,
     so only demo mode can give it; live mode shows it from a revealed number instead. */
  protectedLast4(id){
    if(S.mode!=="demo")return null;
    const p=demoProtected.get(id), d=String(p&&p.account||"").replace(/\D/g,"");
    return d.length>=4?d.slice(-4):null;
  },
  /* The audit log (manage_people only; the database enforces it). Newest 500 entries. */
  async loadAudit(){
    if(S.mode==="live"){
      const r=await sb.from("audit_log").select("*").order("id",{ascending:false}).limit(500);
      if(r.error)throw new Error(r.error.message);
      S.audit=r.data||[];
    }
    S.auditLoaded=true;emit();
  },
  /* After a standing change: re-read the actor (and its reason) from the server. Demo already changed it. */
  async refreshActor(id){
    if(S.mode==="live"){
      const r=await sb.from("actors").select("*").eq("id",id).maybeSingle();
      if(r.error)throw new Error(r.error.message);
      if(r.data)S.actors.set(id,r.data);
      if(S.perms.has("read_dnc_reason")){
        const d=await sb.from("actor_dnc").select("actor_id,reason,decided_at").eq("actor_id",id).maybeSingle();
        if(d.data)S.dnc.set(id,d.data);else S.dnc.delete(id);
      }
    }
    emit();
  },
  /* Headshots: private bucket, shown through signed links that last an hour. */
  async uploadHeadshot(actorId,blob){
    const path=actorId+"/"+uuid()+".jpg", old=(S.actors.get(actorId)||{}).headshot_path;
    if(S.mode==="live"){
      const r=await sb.storage.from(BUCKET).upload(path,blob,{contentType:"image/jpeg",upsert:false});
      if(r.error)throw new Error(r.error.message);
    }else demoPictures.set(path,URL.createObjectURL(blob));
    const saved=await Store.save("actors",{id:actorId,headshot_path:path});
    // the replaced file is no longer anyone's headshot: remove it (006 lets staff remove replaced files only)
    if(old&&old!==path){try{if(await removeFiles([old])<1)console.warn(FILES_LEFT);}catch(e){console.warn(FILES_LEFT);}}
    return saved;
  },
  cachedHeadshot(path){const c=signed.get(path);if(c&&c.until>Date.now())return c.url;return S.mode==="demo"?(demoPictures.get(path)||null):null;},
  async headshotUrl(path){
    if(!path)return null;
    const c=Store.cachedHeadshot(path);if(c||S.mode==="demo")return c;
    const r=await sb.storage.from(BUCKET).createSignedUrl(path,SIGNED_FOR);
    if(r.error||!r.data)return null;
    signed.set(path,{url:r.data.signedUrl,until:Date.now()+(SIGNED_FOR-300)*1000});
    return r.data.signedUrl;
  },
  async headshotUrls(paths){
    paths=[...new Set(paths.filter(p=>p&&!Store.cachedHeadshot(p)))];
    if(S.mode!=="live"||!paths.length)return;
    const r=await sb.storage.from(BUCKET).createSignedUrls(paths,SIGNED_FOR);
    (r.data||[]).forEach(x=>{if(x.signedUrl&&x.path)signed.set(x.path,{url:x.signedUrl,until:Date.now()+(SIGNED_FOR-300)*1000});});
  },
  /* Backups: record that one was made. last_backup_by is stamped by the database, and a trigger (005) audits
     'backup.run'; demo mode does the same here. */
  async markBackedUp(at){
    const t=new Date(at).getTime();
    if(isNaN(t)||t>Date.now()+5*60*1000)throw new Error("The last backup time can't be in the future.");   // 005 refuses it too
    if(S.mode==="live"){
      const r=await sb.from("settings").update({last_backup_at:at}).eq("id",1).select("last_backup_at,last_backup_by").single();
      if(r.error)throw new Error(r.error.message);
      S.settings=r.data;
    }else{S.settings={last_backup_at:at,last_backup_by:S.me&&S.me.id};demoAudit("backup.run","settings","1",{});}
    emit();
  },
  /* A headshot file's bytes from the private bucket, or null when it is missing. */
  async headshotBytes(path){
    try{
      if(S.mode==="live"){
        const r=await sb.storage.from(BUCKET).download(path);
        if(r.error||!r.data)return null;
        return new Uint8Array(await r.data.arrayBuffer());
      }
      const u=demoPictures.get(path);if(!u)return null;
      return new Uint8Array(await (await fetch(u)).arrayBuffer());
    }catch(e){return null;}
  },
  /* Puts a headshot file back at its old path (restore). */
  async putHeadshot(path,bytes){
    const ext=String(path).split(".").pop().toLowerCase();
    const type=ext==="png"?"image/png":ext==="webp"?"image/webp":"image/jpeg";
    const blob=new Blob([bytes],{type});
    if(S.mode==="live"){
      const r=await sb.storage.from(BUCKET).upload(path,blob,{contentType:type,upsert:true});
      if(r.error)throw new Error(r.error.message);
    }else demoPictures.set(path,URL.createObjectURL(blob));
  },
  /* ---------- the Team screen (manage_people). The database guards and audits each change (002, 004);
     demo mode applies the same rules and writes the same audit entries. ---------- */
  async setProfile(id,changes){
    const p=S.profiles.get(id);if(!p)throw new Error("No such person.");
    const ch={};["role","active"].forEach(k=>{if(k in changes)ch[k]=changes[k];});
    if(S.mode==="live"){
      const r=await sb.from("profiles").update(ch).eq("id",id).select().maybeSingle();
      if(r.error)throw new Error(r.error.message);
      if(!r.data)throw new Error("Not allowed.");
      S.profiles.set(id,r.data);
    }else{
      if(!S.perms.has("manage_people"))throw new Error("Only someone with manage_people can change role, active or email.");
      const next=Object.assign({},p,ch);
      const was=p.active&&isManagerRole(p.role), still=next.active&&isManagerRole(next.role);
      if(was&&!still&&!otherManagerExists(id,null))throw new Error("This is the last active person who can manage people. Give someone else that permission first.");
      S.profiles.set(id,next);
      if(next.role!==p.role||next.active!==p.active)
        demoAudit("people.change","profiles",id,{role_from:p.role==null?null:p.role,role_to:next.role==null?null:next.role,active_from:!!p.active,active_to:!!next.active});
    }
    if(S.me&&id===S.me.id){const me=S.profiles.get(id);if(me.role)S.me.role=me.role;await refreshMyPerms();}
    emit();return S.profiles.get(id);
  },
  async setPermission(role,perm,on){
    if(!PERMS.includes(perm)||!S.roles.has(role))throw new Error("Unknown role or permission.");
    const k=role+"|"+perm, has=S.role_permissions.has(k);
    if(!!on===has)return;
    if(S.mode==="live"){
      if(on){
        const r=await sb.from("role_permissions").insert({role,perm}).select().single();
        if(r.error)throw new Error(r.error.message);
        S.role_permissions.set(k,r.data);
      }else{
        const r=await sb.from("role_permissions").delete().eq("role",role).eq("perm",perm).select();
        if(r.error)throw new Error(r.error.message);
        if(!r.data||!r.data.length)throw new Error("Not allowed.");
        S.role_permissions.delete(k);
      }
    }else{
      if(!S.perms.has("manage_people"))throw new Error("Not allowed.");
      if(!on&&perm==="manage_people"&&!otherManagerExists(null,role))throw new Error("Removing manage_people from this role would leave nobody who can manage people.");
      if(on)S.role_permissions.set(k,{role,perm});else S.role_permissions.delete(k);
      demoAudit("permission.change","role_permissions",role,{op:on?"grant":"revoke",role,perm});
    }
    if(S.me&&S.me.role===role)await refreshMyPerms();
    emit();
  },
  /* ---------- privacy tools ---------- */
  /* Everything held about one actor, as one object (needs export). Protected parts only with their own
     permission, read through the audited functions. Audited 'actor.export' with counts only. */
  async exportActor(id){
    if(!S.perms.has("export"))throw new Error("Not allowed.");
    const copy=v=>JSON.parse(JSON.stringify(v));
    let rows;
    if(S.mode==="live"){
      const get=async(t,col)=>{const r=await sb.from(t).select("*").eq(col,id);if(r.error)throw new Error(r.error.message);return r.data||[];};
      rows={actors:await get("actors","id"),guardians:await get("guardians","actor_id"),notes:await get("notes","actor_id"),
        grades:await get("grades","actor_id"),castings:await get("castings","actor_id")};
      if(S.perms.has("read_dnc_reason"))rows.actor_dnc=await get("actor_dnc","actor_id");
    }else{
      const of=t=>copy([...S[t].values()].filter(r=>r.actor_id===id));
      rows={actors:S.actors.has(id)?[copy(S.actors.get(id))]:[],guardians:of("guardians"),notes:of("notes"),grades:of("grades"),castings:of("castings")};
      if(S.perms.has("read_dnc_reason"))rows.actor_dnc=S.dnc.has(id)?[copy(S.dnc.get(id))]:[];
    }
    if(rows.actors.length!==1)throw new Error("No such actor.");
    const a=rows.actors[0];
    const prodIds=new Set(rows.castings.concat(rows.grades).map(r=>r.production_id).filter(Boolean));
    const out=Object.assign({format:"cassey-actor-export",version:1,made_at:new Date().toISOString()},rows,
      {productions:[...prodIds].map(p=>({id:p,title:(S.productions.get(p)||{}).title||null}))});
    if(S.perms.has("see_gender_identity"))out.actor_identity=(await Store.rpc("reveal_identity",{p_actor:id}))||[];
    if(S.perms.has("see_bank_id"))out.actor_protected=(await Store.rpc("reveal_protected",{p_actor:id}))||[];
    out.headshot=null;
    if(a.headshot_path){
      const bytes=await Store.headshotBytes(a.headshot_path);
      if(bytes)out.headshot={path:a.headshot_path,content_type:typeOf(a.headshot_path),base64:toBase64(bytes)};
    }
    const counts={actors:1};
    ["guardians","notes","grades","castings","actor_dnc","actor_identity","actor_protected"].forEach(t=>{if(out[t])counts[t]=out[t].length;});
    counts.headshot=out.headshot?1:0;
    await Store.rpc("audit",{action:"actor.export",target_table:"actors",target_id:id,detail:counts});
    return out;
  },
  /* Erase (needs delete): the actor's headshot files first, through Storage, then erase_actor. A stub stays
     when they have castings (004); part 1c keeps their signed documents too. */
  async eraseActor(id){
    if(!S.perms.has("delete"))throw new Error("Not allowed.");
    const a=S.actors.get(id);if(!a)throw new Error("No such actor.");
    const files=[...new Set(await actorFiles(id,a.headshot_path))];
    const removed=await removeFiles(files);   // a failed storage call stops the erase here
    // files the rules held back (or that were already gone) are reported, and the erase goes on
    let warning=null;if(removed<files.length){warning=FILES_LEFT;console.warn(FILES_LEFT);}
    await Store.rpc("erase_actor",{p_actor:id});
    ["guardians","notes","grades"].forEach(t=>[...S[t].values()].forEach(r=>{if(r.actor_id===id)S[t].delete(r.id);}));
    S.dnc.delete(id);psum.delete(id);
    if(S.mode==="live"){
      const r=await sb.from("actors").select("*").eq("id",id).maybeSingle();
      if(r.data)S.actors.set(id,r.data);else S.actors.delete(id);
    }
    emit();return {actor:S.actors.get(id)||null,warning};
  },
  /* After a restore: read everything again (demo already holds the restored rows). */
  async reload(){if(S.mode==="live")return Store.boot();emit();},
  async signIn(){if(sb)await sb.auth.signInWithOAuth({provider:"azure",options:{scopes:"email",redirectTo:location.href.split("#")[0]}});},
  async signOut(){if(sb)await sb.auth.signOut();location.reload();}
};
window.CStore=Store;
})();
