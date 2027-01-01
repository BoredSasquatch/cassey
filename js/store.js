/* Cassey data layer. Online only: no outbox and no offline copy.
   Demo mode (blank config) keeps invented data in memory; live mode talks to Supabase. */
(function(){
"use strict";
const CFG=window.CASSEY_CONFIG||{};
const PERMS=["see_fees","edit_fees","send_money_docs","see_bank_id","edit_bank_id","approve_vouchers","mark_paid","see_gender_identity","read_dnc_reason","decide_dnc","edit_templates","export","delete","manage_people","backup"];
/* Tables read straight into S. Gender identity is not one: it goes through reveal_identity / set_identity. */
const TABLES=["actors","guardians","notes","grades","productions","castings","locations","team","profiles","roles","role_permissions",
  "production_days","production_roles","role_days","casting_days","casting_checks","casting_events","casting_snoozes","messages","templates","costume_photos"];
/* What the casting screens show: read again by refreshCasting(). */
const CASTING_TABLES=["productions","castings","actors","guardians","production_days","production_roles","role_days","casting_days","casting_checks",
  "casting_events","casting_snoozes","messages","templates","costume_photos"];
const CASTING_CHILDREN=["casting_days","casting_checks","casting_events","casting_snoozes","costume_photos"];   // rows that belong to one casting
/* Tables with a two-part key (008): rows are switched on and off with setLink, not saved by id. */
const LINK_KEYS={role_days:["role_id","day_id"],casting_days:["casting_id","day_id"],casting_checks:["casting_id","item"],casting_snoozes:["casting_id","what"]};
/* How each table's rows are keyed in S: by id, except roles and templates (key), role_permissions (role + perm)
   and the two-part keys above. */
const ROW_KEY={roles:r=>r.key,templates:r=>r.key,role_permissions:r=>r.role+"|"+r.perm};
const SORT_BY={roles:["key"],templates:["key"],role_permissions:["role","perm"]};
Object.keys(LINK_KEYS).forEach(t=>{SORT_BY[t]=LINK_KEYS[t];ROW_KEY[t]=r=>LINK_KEYS[t].map(k=>r[k]).join("|");});
const idCol=t=>t==="templates"?"key":"id";
/* Hidden characters refused in audit action names: control characters, every Unicode space but the plain one,
   the soft hyphen and invisible direction/format marks (006). */
const HIDDEN=/[\u0000-\u001f\u007f-\u009f\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u2069\u3000\ufeff]/;
/* Columns the server owns: generated, or stamped by triggers. Never sent on insert or update. */
const SERVER_COLS={"*":["created_at","updated_at"],actors:["dnc_flag"],notes:["author_id"],grades:["author_id"],
  casting_checks:["done_by","done_at"],production_days:["details_changed_at"],messages:["sent_by","sent_at"],templates:["updated_by"]};
/* A backup holds every bank and ID number, gender identity and Do not cast reason, so it needs all of these (007). */
const BACKUP_PERMS=["backup","see_bank_id","see_gender_identity","read_dnc_reason"];
const BUCKET="headshots", COSTUMES="costumes", SIGNED_FOR=3600;   // signed links last one hour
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
const demoPictures=new Map();         // demo stand-in for the storage buckets: "bucket/path" -> object URL
const DEMO_KEY="demo-invented-data-key-not-a-real-secret-000";   // demo stand-in for the Vault data key
/* Backup table (database name) -> demo table on S */
const DEMO_BACKUP={actors:"actors",actor_guardians:"guardians",actor_notes:"notes",productions:"productions",grades:"grades",
  castings:"castings",locations:"locations",team_contacts:"team"};
["production_days","production_roles","role_days","casting_days","casting_checks","casting_events","casting_snoozes","messages","templates","costume_photos"]
  .forEach(t=>{DEMO_BACKUP[t]=t;});
const hex=t=>Array.from(new TextEncoder().encode(String(t)),b=>b.toString(16).padStart(2,"0")).join("");
const unhex=h=>{const m=String(h||"").match(/../g)||[];return new TextDecoder().decode(new Uint8Array(m.map(x=>parseInt(x,16))));};
const signed=new Map();               // "bucket/path" -> {url, until}
const psum=new Map();                 // live: actor_id -> protected_summary row (last four and flags only)
let writes=0;                         // counts changes that a refresh already under way may have missed. A change that is
                                      // read back counts twice: when the database accepts it, and when S is up to date
const wrote=()=>{writes++;emit();};
const emit=()=>listeners.forEach(f=>{try{f();}catch(e){console.error(e);}});

const rowKey=(t,r)=>(ROW_KEY[t]||(x=>x.id))(r);
function fillTable(t,rows){S[t]=new Map((rows||[]).map(r=>[rowKey(t,r),r]));}
function clean(table,row){
  const out=Object.assign({},row);
  SERVER_COLS["*"].concat(SERVER_COLS[table]||[]).forEach(k=>delete out[k]);
  return out;
}
/* An error that keeps the database's code, for the callers that need to tell one refusal from another. Without a code
   it is a permission refusal; "" means no database code applies. */
const refuse=(msg,code="42501")=>Object.assign(new Error(msg),{code});
const dbError=e=>Object.assign(new Error(e.message),{code:e.code||""});   // no code: it never reached the database
const STALE_MOVE="Someone else moved this actor. Check the board and try again.";
const NO_CASTING="No such casting.";   // the database's own words (008)
/* The rules hold these rows back without saying why (0 rows removed), or with a foreign key error. */
const BLOCKED={production_days:"This day has answers or messages. Removing it needs the Delete permission.",
  production_roles:"This role still has actors on it. Move or remove them first."};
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
  TABLES.forEach(t=>S[t].forEach(r=>fillDefaults(t,r)));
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

/* ---------- casting rows: what follows a change. The database does the same (008); these keep S right without
   reading everything again, so they run in live mode too. ---------- */
const same=(a,b)=>(a==null?null:a)===(b==null?null:b);
/* table -> [table, column] of the rows that go with it, and of the rows that stay with the column emptied */
const GOES_WITH={productions:[["castings","production_id"],["production_days","production_id"],["production_roles","production_id"]],
  production_days:[["role_days","day_id"],["casting_days","day_id"]],production_roles:[["role_days","role_id"]],
  castings:[["casting_days","casting_id"],["casting_checks","casting_id"],["casting_events","casting_id"],["casting_snoozes","casting_id"],["costume_photos","casting_id"]]};
const LETS_GO={productions:[["grades","production_id"]],production_days:[["messages","day_id"]],castings:[["messages","casting_id"]],
  locations:[["production_days","location_id"]],team:[["productions","producer_id"],["productions","director_id"],["productions","casting_director_id"]]};
function dropRow(table,key){
  if(table==="role_days"&&S.role_days.has(key))untickRole(S.role_days.get(key).role_id);   // the role lost a day, or the day was deleted
  S[table].delete(key);
  (GOES_WITH[table]||[]).forEach(([t,col])=>[...S[t]].forEach(([k,r])=>{if(r[col]===key)dropRow(t,k);}));
  (LETS_GO[table]||[]).forEach(([t,col])=>[...S[t]].forEach(([k,r])=>{
    if(r[col]!==key)return;
    const next=Object.assign({},r,{[col]:null});
    S[t].set(k,next);afterWrite(t,r,next);
  }));
}
/* A put-off of the shoot details ends too, tick or no tick: it was pressed before this change (008 does the same). */
function untickLocation(castingId){S.casting_checks.delete(castingId+"|location");S.casting_snoozes.delete(castingId+"|details");}
function untickRole(roleId){S.castings.forEach(c=>{if(c.role_id===roleId)untickLocation(c.id);});}
function untickDay(dayId){S.castings.forEach(c=>{if(c.role_id&&S.role_days.has(c.role_id+"|"+dayId))untickLocation(c.id);});}
/* This day's details have changed: the actors needed that day must be told again. The time is only a mark of which details are
   the newest, so it always moves on. In live mode it's a guess until the day is read again, which is done before any message. */
function detailsChanged(dayId){
  const d=S.production_days.get(dayId), was=Date.parse(d.details_changed_at||0);
  S.production_days.set(dayId,Object.assign({},d,{details_changed_at:new Date(Math.max(Date.now(),was+1)).toISOString()}));
  untickDay(dayId);
}
/* old: the row before, or undefined for a new one */
function afterWrite(table,old,row){
  const changed=(...cols)=>old&&cols.some(k=>!same(old[k],row[k]));
  if(table==="production_days"&&changed("date","call_time","location_id")){if(changed("details_changed_at"))untickDay(row.id);else detailsChanged(row.id);}
  if(table==="locations"&&changed("address","map_link"))[...S.production_days.values()].forEach(d=>{if(d.location_id===row.id)detailsChanged(d.id);});
  if(table==="castings"&&changed("role_id"))untickLocation(row.id);
  if(table==="role_days"&&!old)untickRole(row.role_id);
  if(table==="messages"&&!old&&row.template_key==="shoot_details"&&row.casting_id&&!S.casting_checks.has(row.casting_id+"|location")&&!stillWaiting(row))
    S.casting_checks.set(row.casting_id+"|location",{casting_id:row.casting_id,item:"location",done_by:row.sent_by,done_at:row.sent_at});
}
/* Whether a shoot details message, which is in S already, leaves them waiting for the details of another day, or for newer ones
   (008's messages_tick_location). The very first message ticks Location on its own. */
function stillWaiting(m){
  const {changed,unsent}=C.detailsOwed(S.castings.get(m.casting_id)||{id:m.casting_id},S,new Date());
  return changed.length>0||unsent.length>0&&[...S.messages.values()].some(x=>x.id!==m.id&&x.casting_id===m.casting_id&&x.template_key==="shoot_details");
}
/* As erase_actor in 009: messages and unfinished castings go. Wrapped ones stay, with only the production, role, step and dates. */
function eraseCastings(actorId){
  [...S.messages.values()].forEach(m=>{if(m.actor_id===actorId)S.messages.delete(m.id);});
  [...S.castings.values()].filter(c=>c.actor_id===actorId).forEach(c=>{
    if(c.stage!=="wrapped"){dropRow("castings",c.id);return;}
    ["casting_days","casting_checks","casting_snoozes","costume_photos"].forEach(t=>[...S[t]].forEach(([k,r])=>{if(r.casting_id===c.id)S[t].delete(k);}));
    S.casting_events.forEach((e,k)=>{if(e.casting_id===c.id&&e.reason!=null)S.casting_events.set(k,Object.assign({},e,{reason:null}));});
    S.castings.set(c.id,Object.assign({},c,{leave_reason:null,tape_due:null,tape_link:null,tape_received:false}));
  });
}

/* ---------- demo stand-ins for 008's rules: the same checks, in the same order, with the same messages ---------- */
const STAGES=["shortlisted","contacted","auditioning","selected","confirmed","ready","wrapped","not_selected"];
const CHECK_ITEMS=["meal","payment","costume","location"];
const LEAVE_REASONS=["not_chosen","declined","unavailable","dropped_out"];
const DNC_REFUSED="This actor is marked Do not cast. Check with a producer first.";
/* column defaults, required columns, check constraints and links to other tables, by table */
const DEFAULTS={productions:{status:"planning"},castings:{stage:"shortlisted",tape_received:false},production_days:{location_ok:false},
  production_roles:{plays:[],languages:[],sort:0},messages:{to_guardian:false},costume_photos:{chosen:false},casting_events:{missing:[]},
  templates:{subject:"",body:"",body_guardian:"",money:false}};
const NEEDS={productions:["title","status"],castings:["actor_id","production_id","stage","tape_received"],production_days:["production_id","kind","date","location_ok"],
  production_roles:["production_id","name","plays","languages","sort"],casting_days:["answer"],casting_checks:["item"],casting_events:["casting_id","to_stage","missing"],
  casting_snoozes:["what","until"],messages:["actor_id","template_key","channel","to_guardian"],templates:["key","label","subject","body","body_guardian","money"],
  costume_photos:["casting_id","path","chosen"]};
/* Columns that refuse an empty string, which is what an empty form field gives: send null instead. Columns that point at
   another table are ids and refuse it too. */
const TYPES={castings:{tape_due:"date",role_id:"uuid"},production_days:{date:"date",call_time:"time",hours:"numeric"},
  production_roles:{age_min:"integer",age_max:"integer",sort:"integer"},casting_snoozes:{until:"date"}};
const isIn=(list,v)=>v==null||list.includes(v), within=(v,lo,hi)=>v==null||(v>=lo&&v<=hi);
const CHECKS={
  actors:{known_as:r=>[...(r.known_as||"")].length<=60},
  productions:{type:r=>isIn(["standard","sponsored"],r.type),status:r=>isIn(["planning","casting","shooting","wrapped","cancelled"],r.status)},
  castings:{stage:r=>isIn(STAGES,r.stage),leave_reason:r=>isIn(LEAVE_REASONS,r.leave_reason)},
  production_days:{kind:r=>isIn(["shoot","rehearsal"],r.kind),hours:r=>r.hours==null||(r.hours>0&&r.hours<=24)},
  production_roles:{tier:r=>isIn(["lead","small","veteran"],r.tier),age_min:r=>within(r.age_min,0,120),age_max:r=>within(r.age_max,0,120),
    plays:r=>(r.plays||[]).every(x=>["male","female","any","other"].includes(x)),"":r=>r.age_min==null||r.age_max==null||r.age_min<=r.age_max},
  casting_days:{answer:r=>isIn(["yes","no","unsure"],r.answer)},
  casting_checks:{item:r=>isIn(CHECK_ITEMS,r.item)},
  messages:{channel:r=>isIn(["whatsapp","email"],r.channel)}};
const LINKS={productions:{producer_id:"team",director_id:"team",casting_director_id:"team"},castings:{actor_id:"actors",production_id:"productions"},
  production_days:{production_id:"productions",location_id:"locations"},production_roles:{production_id:"productions"},
  casting_checks:{casting_id:"castings"},casting_events:{casting_id:"castings"},casting_snoozes:{casting_id:"castings"},
  messages:{actor_id:"actors",casting_id:"castings",day_id:"production_days",template_key:"templates"},costume_photos:{casting_id:"castings"}};
function fillDefaults(table,row){
  Object.entries(DEFAULTS[table]||{}).forEach(([k,v])=>{if(row[k]==null)row[k]=Array.isArray(v)?v.slice():v;});
  return row;
}
function demoCheckTypes(table,row){
  Object.keys(row).forEach(k=>{
    const type=(TYPES[table]||{})[k]||((LINKS[table]||{})[k]&&k!=="template_key"?"uuid":"");
    if(type&&row[k]==="")throw refuse("invalid input syntax for type "+type+': ""',type==="date"||type==="time"?"22007":"22P02");
  });
}
/* The rules that hold for everyone, a restore included. */
function demoCheckRow(table,row){
  if(table==="castings"&&row.role_id){
    const role=S.production_roles.get(row.role_id);
    if(!role||role.production_id!==row.production_id)throw refuse("That role is in another production.","22023");
  }
  if(table==="role_days"||table==="casting_days"){
    const owner=table==="role_days"?S.production_roles.get(row.role_id):S.castings.get(row.casting_id), day=S.production_days.get(row.day_id);
    if(!owner||!day||owner.production_id!==day.production_id)throw refuse("That day is in another production.","22023");
  }
  (NEEDS[table]||[]).forEach(k=>{if(row[k]==null)throw refuse('null value in column "'+k+'" of relation "'+table+'" violates not-null constraint',"23502");});
  Object.entries(CHECKS[table]||{}).forEach(([k,good])=>{
    if(!good(row))throw refuse('new row for relation "'+table+'" violates check constraint "'+table+(k?"_"+k:"")+'_check"',"23514");
  });
  if(table==="castings"&&row.role_id&&[...S.castings.values()].some(c=>c.id!==row.id&&c.actor_id===row.actor_id&&c.role_id===row.role_id))
    throw refuse('duplicate key value violates unique constraint "castings_actor_role_key"',"23505");
  Object.entries(LINKS[table]||{}).forEach(([k,t])=>{
    if(row[k]!=null&&!S[t].has(row[k]))throw refuse('insert or update on table "'+table+'" violates foreign key constraint "'+table+"_"+k+'_fkey"',"23503");
  });
}
const tidyName=v=>String(v==null?"":v).replace(/\s+/g," ").trim()||null;   // as 008's actors_known_as()
/* The full row a signed-in person's insert (no old) or update leaves behind, or an error. */
function demoWrite(table,row,old){
  if(table==="casting_events"||(table==="messages"&&old)||(table==="templates"&&!old))throw refuse("permission denied for table "+table);
  demoCheckTypes(table,row);
  const next=old?Object.assign({},old,row):Object.assign(JSON.parse(JSON.stringify(DEFAULTS[table]||{})),row);
  const me=S.me&&S.me.id||null, now=new Date().toISOString();
  const changed=(...cols)=>cols.some(k=>!same(old[k],next[k]));
  const dncRefused=()=>(S.actors.get(next.actor_id)||{}).standing==="dnc"&&!S.perms.has("decide_dnc");
  if(table==="castings"&&!old){
    const past=next.stage==="wrapped"&&next.role_id==null&&(S.productions.get(next.production_id)||{}).status==="wrapped";
    if(next.stage!=="shortlisted"&&!past)throw refuse("New actors start as Shortlisted.");
    if(dncRefused())throw refuse(DNC_REFUSED);
    Object.assign(next,{stage_at:now,stage_by:me,leave_reason:null});
  }else if(table==="castings"){
    if(changed("stage","stage_at","stage_by","leave_reason"))throw refuse("An actor's step is changed with move_casting.");
    if(changed("actor_id","production_id"))throw refuse("A casting can't be given to another actor or production. Add a new one.");
    if(next.role_id!=null&&changed("role_id")&&dncRefused())throw refuse(DNC_REFUSED);
  }
  if(table==="actors"&&"known_as" in next)next.known_as=tidyName(next.known_as);
  if((table==="production_days"||table==="production_roles")&&old&&changed("production_id"))
    throw refuse("A day or role can't be moved to another production. Add a new one.","22023");
  if(table==="production_days"&&/^\d\d:\d\d$/.test(next.call_time||""))next.call_time+=":00";   // as the database gives it back
  if(table==="casting_checks")Object.assign(next,{done_by:me,done_at:now});
  if(table==="messages"){
    const c=next.casting_id&&S.castings.get(next.casting_id);
    if(next.day_id!=null&&next.casting_id==null)throw refuse("A message about a day needs a casting.","22023");
    if(next.casting_id!=null){
      if(!c||c.actor_id!==next.actor_id)throw refuse("That casting is for another actor.","22023");
      if(next.day_id!=null&&(S.production_days.get(next.day_id)||{}).production_id!==c.production_id)throw refuse("That day is in another production.","22023");
    }
    Object.assign(next,{sent_by:me,sent_at:now});
  }
  if(table==="templates"){
    if(!S.perms.has("edit_templates")||(old.money&&!S.perms.has("see_fees")))throw refuse("Not allowed.");
    if(changed("key","money"))throw refuse("Only a template's wording can be changed.");
    Object.assign(next,{updated_by:me,updated_at:now});
  }
  demoCheckRow(table,next);
  return next;
}
function demoRemove(table,id){
  if(table==="casting_events"||table==="templates")throw refuse("permission denied for table "+table);
  const any=t=>[...S[t].values()];
  const free=table==="costume_photos"||
    (table==="production_days"&&!any("casting_days").some(r=>r.day_id===id)&&!any("messages").some(r=>r.day_id===id))||
    (table==="production_roles"&&!any("castings").some(r=>r.role_id===id));
  if(!free&&!S.perms.has("delete"))throw refuse(BLOCKED[table]||"Not allowed.");
  if(table==="production_roles"&&!free)throw refuse(BLOCKED[table],"23503");
  const p=table==="productions"&&S.productions.get(id);
  if(p)demoAudit("production.delete","productions",id,{title:p.title});
}
/* move_casting (008) */
function demoMove(a){
  const c=S.castings.get(a.p_casting), to=a.p_to;
  if(!STAGES.includes(to))throw refuse("Unknown step.","22023");
  if(to==="not_selected"&&!LEAVE_REASONS.includes(a.p_reason))throw refuse("Choose why they're not selected.","22023");
  if(!c)throw refuse(NO_CASTING,"22023");
  if(!same(c.stage,a.p_from))throw refuse(STALE_MOVE,"PT409");
  if(to!=="not_selected"&&to!=="wrapped"&&(S.actors.get(c.actor_id)||{}).standing==="dnc"&&!S.perms.has("decide_dnc"))throw refuse(DNC_REFUSED);
  if(to===c.stage)throw refuse("The actor is already at that step.","22023");
  const missing=to==="ready"?CHECK_ITEMS.filter(k=>!S.casting_checks.has(c.id+"|"+k)):[];
  if(missing.length&&!a.p_anyway)return missing;
  const reason=to==="not_selected"?a.p_reason:null, by=S.me&&S.me.id||null, at=new Date().toISOString(), id=uuid();
  S.castings.set(c.id,Object.assign({},c,{stage:to,stage_at:at,stage_by:by,leave_reason:reason}));
  S.casting_events.set(id,{id,casting_id:c.id,from_stage:c.stage,to_stage:to,missing:missing.slice(),reason,by_user:by,at});
  if(missing.length)demoAudit("casting.early_ready","castings",c.id,{from:c.stage,missing:missing.slice()});
  return missing;
}

/* Demo audit entry: newest first, like the screen shows them. Entries hold flags, never values. */
function demoAudit(action,table,target,detail){
  S.audit.unshift({id:Date.now()*1000+S.audit.length,at:new Date().toISOString(),actor_user:S.me&&S.me.id,action,target_table:table,target_id:String(target),detail:detail||{}});
}
/* 007 and 009: who wrote, moved, ticked, sent or changed something is kept only when that person has a profile here. */
function knownPeople(row){
  ["author_id","decided_by","stage_by","done_by","by_user","sent_by","updated_by"].forEach(k=>{if(row[k]!=null&&!S.profiles.has(row[k]))row[k]=null;});
  return row;
}
/* A backup row as 009 puts it back. From before 008: a production that is 'past' or has no status, and a casting with no step, are 'wrapped'. */
function demoRestored(table,row){
  const out=Object.assign({},row);
  if(table==="productions"&&(out.status==null||out.status==="past"))out.status="wrapped";
  if(table==="castings"&&out.stage==null)out.stage="wrapped";
  if(table==="actors"&&"known_as" in out)out.known_as=tidyName(out.known_as);
  return knownPeople(fillDefaults(table,out));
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
  if(name==="move_casting")return demoMove(a);
  if(name==="erase_actor"){   // as 009: children go; a stub stays when there are wrapped castings
    need("delete");
    const x=actor(), nm=x.full_name;
    if([...S.costume_photos.values()].some(p=>(S.castings.get(p.casting_id)||{}).actor_id===x.id))
      throw refuse("This actor still has costume photos, so they haven't been erased. Reload Cassey and try again.");
    ["guardians","notes","grades"].forEach(t=>[...S[t].values()].forEach(r=>{if(r.actor_id===x.id)S[t].delete(r.id);}));
    demoIdentity.delete(x.id);demoProtected.delete(x.id);S.dnc.delete(x.id);
    eraseCastings(x.id);
    if([...S.castings.values()].some(c=>c.actor_id===x.id)){
      const keep={id:x.id,full_name:x.full_name,created_at:x.created_at};
      S.actors.set(x.id,Object.assign(keep,{screen_name:null,dob:null,phones:[],email:null,socials:null,tag_ok:null,instagram:null,plays:[],
        height_cm:null,build:null,hair:null,eyes:null,skin_tone:null,tattoos:null,piercings:null,languages:[],skills:[],playing_age_min:null,
        playing_age_max:null,area:null,experience:null,past_work_links:[],headshot_path:null,headshot_link:null,media_links:[],standing:"active",
        dietary:null,meal_pref:null,source:"erased",import_ref:null,known_as:null}));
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
    if(/^(protected|backup|identity)\./.test(act)||["standing.decide","actor.erase","people.change","people.rename","permission.change","casting.early_ready","production.delete"].includes(act))throw new Error("That audit action is reserved.");
    const d=a.detail==null?{}:a.detail;   // 007: an object, at most 4 KB, never tagged as restored
    if(typeof d!=="object"||Array.isArray(d))throw new Error("Audit details must be a JSON object.");
    if(new TextEncoder().encode(JSON.stringify(d)).length>4096)throw new Error("Audit details are too long.");
    const kept=Object.assign({},d);delete kept.restored;delete kept.orig_id;
    demoAudit(String(a.action).trim(),a.target_table,a.target_id,kept);return null;
  }
  /* backups: same rules as 002, 005, 007 and 009. Demo "encrypted" columns are invented hex stand-ins, not real ciphertext. */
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
    if(["actors","productions","locations","team","production_days","production_roles","castings","messages"].some(t=>S[t].size))throw new Error("Restore only works on an empty Cassey.");
    const p=a.p||{}, rows=t=>Array.isArray(p[t])?p[t]:[], counts={};
    if(!rows("actors").length)throw new Error("This backup has no actors in it.");
    const before={};Object.values(DEMO_BACKUP).forEach(t=>{before[t]=S[t];});
    Object.keys(DEMO_BACKUP).forEach(t=>{
      const own=DEMO_BACKUP[t], keep=t==="templates"?[...S.templates.values()]:[];   // 009: templates are replaced by key, the others stay
      fillTable(own,keep.concat(rows(t).map(r=>demoRestored(t,r))));counts[t]=rows(t).length;
    });
    try{Object.keys(NEEDS).concat("role_days","actors").forEach(t=>S[t].forEach(r=>{demoCheckTypes(t,r);demoCheckRow(t,r);}));}
    catch(e){Object.assign(S,before);throw e;}   // one bad row undoes everything, as in the database
    demoIdentity=new Map(rows("actor_identity").map(r=>[r.actor_id,r.gender_identity]));
    demoProtected=new Map(rows("actor_protected").map(r=>[r.actor_id,{actor_id:r.actor_id,nic:r.nic_enc?unhex(r.nic_enc):null,
      account:r.bank_account_enc?unhex(r.bank_account_enc):null,account_name:r.account_name||null,bank:r.bank||null,branch:r.branch||null}]));
    S.dnc=new Map(rows("actor_dnc").map(r=>[r.actor_id,knownPeople(Object.assign({},r))]));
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
/* Removes files, headshots unless another bucket is named. Live: Storage API (003 lets 'delete' remove any; 006 lets staff remove replaced files). */
/* Returns how many were removed: the Storage API answers without an error when the rules hold a file back. */
async function removeFiles(paths,bucket=BUCKET){
  paths=[...new Set(paths.filter(Boolean))];if(!paths.length)return 0;
  let n;
  if(S.mode==="live"){const r=await sb.storage.from(bucket).remove(paths);if(r.error)throw new Error(r.error.message);n=(r.data||[]).length;}
  else{n=0;paths.forEach(p=>{const k=bucket+"/"+p,u=demoPictures.get(k);if(u){try{URL.revokeObjectURL(u);}catch(e){}n++;}demoPictures.delete(k);});}
  paths.forEach(p=>signed.delete(bucket+"/"+p));
  return n;
}
/* True only when storage says the file isn't there. */
async function fileGone(bucket,path){
  if(S.mode!=="live")return !demoPictures.has(bucket+"/"+path);
  const at=path.lastIndexOf("/"), name=path.slice(at+1);
  try{
    const r=await sb.storage.from(bucket).list(path.slice(0,Math.max(at,0)),{limit:1000,search:name});
    return !r.error&&Array.isArray(r.data)&&!r.data.some(o=>o&&o.name===name);
  }catch(e){return false;}
}
/* Adds a file. Never overwrites one, except when a restore puts headshots back. */
async function putFile(bucket,path,blob,type,upsert){
  if(S.mode==="live"){
    const r=await sb.storage.from(bucket).upload(path,blob,{contentType:type,upsert:!!upsert});
    if(r.error)throw new Error(r.error.message);
  }else demoPictures.set(bucket+"/"+path,URL.createObjectURL(blob));
}
function cachedFile(bucket,path){
  const k=bucket+"/"+path, c=signed.get(k);
  if(c&&c.until>Date.now())return c.url;
  return S.mode==="demo"?(demoPictures.get(k)||null):null;
}
/* A link to a private file that lasts an hour, or null. */
async function fileUrl(bucket,path){
  if(!path)return null;
  const c=cachedFile(bucket,path);if(c||S.mode==="demo")return c;
  const r=await sb.storage.from(bucket).createSignedUrl(path,SIGNED_FOR);
  if(r.error||!r.data)return null;
  signed.set(bucket+"/"+path,{url:r.data.signedUrl,until:Date.now()+(SIGNED_FOR-300)*1000});
  return r.data.signedUrl;
}
async function fileBytes(bucket,path){
  try{
    if(S.mode==="live"){
      const r=await sb.storage.from(bucket).download(path);
      if(r.error||!r.data)return null;
      return new Uint8Array(await r.data.arrayBuffer());
    }
    const u=demoPictures.get(bucket+"/"+path);if(!u)return null;
    return new Uint8Array(await (await fetch(u)).arrayBuffer());
  }catch(e){return null;}
}
const FILES_LEFT="Some photo files couldn't be removed.";
/* The files in one folder: an actor's headshots, or a casting's costume photos. */
async function folderFiles(bucket,folder){
  if(S.mode!=="live")return [...demoPictures.keys()].filter(k=>k.startsWith(bucket+"/"+folder+"/")).map(k=>k.slice(bucket.length+1));
  const r=await sb.storage.from(bucket).list(folder,{limit:1000});
  if(r.error)throw new Error(r.error.message);
  return (r.data||[]).filter(o=>o&&o.name&&o.id).map(o=>folder+"/"+o.name);
}
/* Every file stored for one actor: their folder, plus the current headshot wherever it is. */
async function actorFiles(id,current){
  const paths=await folderFiles(BUCKET,id);
  return current?paths.concat(current):paths;
}

/* Makes sure Costume isn't ticked if this photo is the only one marked to use. Returns whether it is. */
async function untickCostume(photo){
  const id=photo.casting_id, others=[...S.costume_photos.values()].some(x=>x.casting_id===id&&x.id!==photo.id&&x.chosen);
  if(!photo.chosen||others)return false;
  if(S.casting_checks.has(id+"|costume"))await Store.setLink("casting_checks",{casting_id:id,item:"costume"},false);
  return true;
}

/* Deletes one row. When the rules hold it back the API answers without an error and with no rows, so look again:
   still there means refused, gone means someone else removed it first. Someone deactivated since they signed in sees
   nothing at all, so that is ruled out before a row counts as gone. Returns whether this call removed it. */
async function liveDelete(table,match){
  const where=q=>Object.entries(match).reduce((x,[c,v])=>x.eq(c,v),q), cols=Object.keys(match).join(",");
  const r=await where(sb.from(table).delete()).select(cols);
  if(r.error)throw r.error.code==="23503"&&BLOCKED[table]?refuse(BLOCKED[table],"23503"):dbError(r.error);
  if((r.data||[]).length)return true;
  const left=await where(sb.from(table).select(cols));
  if(left.error)throw dbError(left.error);
  if((left.data||[]).length)throw refuse(BLOCKED[table]||"Not allowed.");
  if(await Store.rpc("is_staff")!==true)throw refuse("Not allowed.");
  return false;
}
/* Tables whose rows are only there or not there: one that is there already is left as it is, so who ticked it first is kept. */
const ON_OFF=["casting_checks","role_days"];
/* Writes one row of a two-part-key table. S may be out of date, so the database is always asked.
   Returns {row, added}; added is false when an on/off row was already there. */
async function liveLink(table,row){
  const keys=LINK_KEYS[table], onConflict=keys.join(",");
  if(!ON_OFF.includes(table)){
    const r=await sb.from(table).upsert(row,{onConflict}).select().single();
    if(r.error)throw dbError(r.error);
    return {row:r.data,added:false};
  }
  const r=await sb.from(table).upsert(row,{onConflict,ignoreDuplicates:true}).select();
  if(r.error)throw dbError(r.error);
  if((r.data||[]).length)return {row:r.data[0],added:true};
  const had=await keys.reduce((q,c)=>q.eq(c,row[c]),sb.from(table).select("*")).maybeSingle();
  if(had.error)throw dbError(had.error);
  return {row:had.data,added:false};
}

const Store={
  S, uuid, PERMS, TABLES, DNC_REFUSED, clean, fillTable,
  on(f){listeners.push(f);},
  can(p){return S.perms.has(p);},
  /* Asks the server again before something that can't be undone: the permission may have gone since sign-in. */
  async requirePerm(p){
    if(S.mode==="live")S.perms=new Set(await Store.rpc("my_perms")||[]);
    if(!S.perms.has(p))throw refuse("Not allowed.");
  },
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
    if(LINK_KEYS[table])throw new Error(table+" rows are switched on and off with setLink.");
    row=clean(table,row);
    const key=idCol(table), isNew=!row[key]||!S[table].has(row[key]);
    if(!row[key])row[key]=uuid();
    const old=isNew?undefined:S[table].get(row[key]);
    const writer={grades:"reviewer",notes:"author"}[table];
    if(writer&&S.mode!=="live"){   // 006 and 007 stamp these from the signed-in profile and refuse changes; demo does the same
      const mine=S.me&&S.me.id||null;
      if(isNew){row[writer]=S.me&&S.me.name||null;row.author_id=mine;}
      else if(!mine||S[table].get(row.id).author_id!==mine)throw new Error("Only the person who wrote a note or grade can change it.");
      else if(writer in row&&row[writer]!==S[table].get(row.id)[writer])throw new Error("Who wrote a note or grade can't be changed.");
    }
    if(S.mode==="live"){
      const q=isNew?sb.from(table).insert(row):sb.from(table).update(row).eq(key,row[key]);
      const r=await q.select().single();
      if(r.error)throw table==="templates"&&r.error.code==="PGRST116"?refuse("Not allowed."):dbError(r.error);   // PGRST116: the rules let no row through
      row=r.data;
    }else{
      row=demoWrite(table,row,old);
      if(isNew&&table!=="messages")row.created_at=new Date().toISOString();
    }
    const saved=Object.assign({},old,row);
    S[table].set(row[key],saved);afterWrite(table,old,saved);
    wrote();return saved;
  },
  /* Switches a row of a two-part-key table on (insert, or update its other columns) or off (delete). */
  async setLink(table,row,on){
    const keys=LINK_KEYS[table];if(!keys)throw new Error(table+" rows are saved one at a time.");
    row=clean(table,row);
    const k=rowKey(table,row), old=S[table].get(k);
    if(on){
      if(S.mode==="live"){
        const {row:saved,added}=await liveLink(table,row);
        if(!saved){S[table].delete(k);wrote();throw refuse("Someone else just changed this. Try again.","");}   // removed between the two calls
        S[table].set(k,saved);afterWrite(table,added?undefined:saved,saved);
      }else if(!old||!ON_OFF.includes(table)){
        const saved=demoWrite(table,row,old);
        S[table].set(k,saved);afterWrite(table,old,saved);
      }
    }else{
      const removed=S.mode==="live"?await liveDelete(table,Object.fromEntries(keys.map(c=>[c,row[c]]))):!!old;
      S[table].delete(k);
      if(removed&&table==="role_days")untickRole(row.role_id);
    }
    wrote();
  },
  async remove(table,id){
    if(table==="actors")throw new Error("Actors are erased from the admin screen, not deleted here.");
    if(S.mode==="live")await liveDelete(table,{[idCol(table)]:id});else demoRemove(table,id);
    dropRow(table,id);wrote();
  },
  async rpc(name,args){
    if(S.mode==="demo")return demoRpc(name,args);
    if(args&&args.p_actor&&(name==="set_protected"||name==="erase_actor"))psum.delete(args.p_actor);
    const r=await sb.rpc(name,args||{});
    if(r.error)throw dbError(r.error);
    return r.data;
  },
  /* ---------- casting ---------- */
  /* Moves an actor to another step. missing: the checks not ticked yet, for 'ready' only; without anyway they stop the move.
     from: the step the screen showed, when that may be older than S. */
  async moveCasting(id,to,{reason,anyway,from}={}){
    const c=S.castings.get(id);
    let missing;
    try{
      if(!c)throw refuse(NO_CASTING,"22023");
      missing=await Store.rpc("move_casting",{p_casting:id,p_from:from||c.stage,p_to:to,p_reason:reason||null,p_anyway:!!anyway})||[];
    }catch(e){
      const gone=e.message===NO_CASTING;
      if(e.code!=="PT409"&&!gone)throw e;   // both of these mean that S is out of date
      try{await Store.refreshCasting();}catch(x){console.warn("Refresh failed:",x&&x.message||x);}
      throw gone?e:refuse(STALE_MOVE,"PT409");
    }
    writes++;
    missing.forEach(k=>S.casting_checks.delete(id+"|"+k));   // the database says these aren't ticked, whatever S had
    const moved=!missing.length||!!anyway;
    if(moved&&S.mode==="live"){
      // it has moved: if reading it back fails, show the move anyway (its event comes with the next refresh)
      const [row,events]=await Promise.all([sb.from("castings").select("*").eq("id",id).maybeSingle(),sb.from("casting_events").select("*").eq("casting_id",id)]);
      S.castings.set(id,row.data||Object.assign({},c,{stage:to,stage_at:new Date().toISOString(),stage_by:S.me&&S.me.id||null,
        leave_reason:to==="not_selected"?reason:null}));
      (events.data||[]).forEach(e=>S.casting_events.set(e.id,e));
    }
    wrote();return {moved,missing};
  },
  /* The message templates the signed-in person may use: the money one needs see_fees. The database leaves it out in live
     mode; demo's S.templates holds all nine, so screens use this and not S.templates. */
  templates(){return [...S.templates.values()].filter(t=>!t.money||S.perms.has("see_fees"));},
  /* Records that a message was sent: which template, to whom and how. Never the words.
     id: made by the caller, so that trying again can't record the same message twice (23505).
     details_as_of: for shoot details, the day's details_changed_at when the message was opened, if it has one. */
  async logMessage({id,actor_id,casting_id,day_id,template_key,channel,to_guardian,details_as_of}){
    return Store.save("messages",Object.assign({id:id||uuid(),actor_id,casting_id:casting_id||null,day_id:day_id||null,template_key,channel,to_guardian:!!to_guardian},
      details_as_of?{details_as_of}:{}));
  },
  /* Reads the casting tables again. S changes only when all of them have arrived, and not if something was saved
     meanwhile: what was read may be older than that, so it reads again, three times at most.
     lists: the places and team contacts too, for the forms that choose from them.
     grades: the audition grades too, for the shortlist sheet.
     quiet: nothing is drawn; the caller does that.
     Returns false if S was left as it is. */
  async refreshCasting({lists,grades,quiet}={}){
    const tables=CASTING_TABLES.concat(lists?["locations","team"]:[],grades?["grades"]:[]);
    let read=S.mode!=="live";
    for(let i=0;S.mode==="live"&&i<3;i++){
      const seen=writes, all=await Promise.all(tables.map(t=>selectAll(t,"*",SORT_BY[t]||"id")));
      if(writes!==seen)continue;
      tables.forEach((t,n)=>fillTable(t,all[n]));
      writes++;read=true;break;
    }
    if(!quiet)emit();
    return read;
  },
  /* Pictures of an actor's own clothes: private bucket, one folder for each casting. */
  async addCostumePhoto(castingId,blob){
    if(!S.castings.has(castingId))throw refuse(NO_CASTING,"22023");
    const path=castingId+"/"+uuid()+".jpg";
    await putFile(COSTUMES,path,blob,"image/jpeg");
    try{return await Store.save("costume_photos",{casting_id:castingId,path});}
    catch(e){try{if(await removeFiles([path],COSTUMES)<1)console.warn(FILES_LEFT);}catch(x){console.warn(FILES_LEFT);}throw e;}   // no row would point at the file
  },
  /* The file first. While it is still in storage, or that can't be found out, the row stays, because nothing else says
     where the file is; warning says so. A file that is already gone needs no warning. */
  async removeCostumePhoto(id){
    const p=S.costume_photos.get(id);if(!p)return {warning:null};
    const n=await removeFiles([p.path],COSTUMES);
    if(n<1&&!await fileGone(COSTUMES,p.path)){console.warn(FILES_LEFT);return {warning:FILES_LEFT};}
    try{await Store.remove("costume_photos",id);}
    catch(e){throw Object.assign(e,{partly:n>0});}   // the picture has gone, though its row hasn't
    return {warning:null};
  },
  cachedCostume(path){return cachedFile(COSTUMES,path);},
  async costumeUrl(path){return fileUrl(COSTUMES,path);},
  /* The Costume check goes with the photos marked to use: the first ticks it, and it goes with the last. 008 leaves this to
     the app. Both of these read again first, because a colleague may have marked another photo.
     Taken away before the mark is, so that a failure part-way never leaves a tick with no photo behind it.
     unticked: that was the last one marked, so Costume isn't ticked now. */
  async chooseCostumePhoto(id,on){
    await Store.refreshCasting({quiet:true});
    const p=S.costume_photos.get(id);if(!p)throw refuse("No such photo.","PGRST116");
    if(!on){
      const had=S.casting_checks.has(p.casting_id+"|costume"), unticked=await untickCostume(p);
      try{await Store.save("costume_photos",{id,chosen:false});}
      catch(e){
        if(!unticked)throw e;
        throw refuse((had?"The Costume tick was removed, but the photo is still marked to use.":"The photo is still marked to use, though Costume isn't ticked.")+" Try again.","");
      }
      return {unticked};
    }
    await Store.save("costume_photos",{id,chosen:true});
    try{await Store.setLink("casting_checks",{casting_id:p.casting_id,item:"costume"},true);}
    catch(e){throw refuse("The photo is marked to use, but Costume couldn't be ticked. Tick it by hand.","");}
    return {unticked:false};
  },
  /* For one photo taken off a board. When a whole casting or production goes, removeCostumePhoto is enough. */
  async discardCostumePhoto(id){
    await Store.refreshCasting({quiet:true});
    const p=S.costume_photos.get(id), {warning}=await Store.removeCostumePhoto(id);
    if(!p||warning)return {warning,unticked:false};
    try{return {warning,unticked:await untickCostume(p)};}
    catch(e){throw refuse("The photo was removed, but the Costume tick couldn't be. Remove the tick by hand.","");}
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
    wrote();
  },
  /* Headshots: private bucket, shown through signed links that last an hour. */
  async uploadHeadshot(actorId,blob){
    const path=actorId+"/"+uuid()+".jpg", old=(S.actors.get(actorId)||{}).headshot_path;
    await putFile(BUCKET,path,blob,"image/jpeg");
    const saved=await Store.save("actors",{id:actorId,headshot_path:path});
    // the replaced file is no longer anyone's headshot: remove it (006 lets staff remove replaced files only)
    if(old&&old!==path){try{if(await removeFiles([old])<1)console.warn(FILES_LEFT);}catch(e){console.warn(FILES_LEFT);}}
    return saved;
  },
  cachedHeadshot(path){return cachedFile(BUCKET,path);},
  async headshotUrl(path){return fileUrl(BUCKET,path);},
  async headshotUrls(paths){
    paths=[...new Set(paths.filter(p=>p&&!Store.cachedHeadshot(p)))];
    if(S.mode!=="live"||!paths.length)return;
    const r=await sb.storage.from(BUCKET).createSignedUrls(paths,SIGNED_FOR);
    (r.data||[]).forEach(x=>{if(x.signedUrl&&x.path)signed.set(BUCKET+"/"+x.path,{url:x.signedUrl,until:Date.now()+(SIGNED_FOR-300)*1000});});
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
  /* A photo file's bytes from its private bucket, or null when it can't be read: a file that isn't there and a failed download look the same. */
  async headshotBytes(path){return fileBytes(BUCKET,path);},
  async costumeBytes(path){return fileBytes(COSTUMES,path);},
  /* Puts a headshot file back at its old path (restore). */
  async putHeadshot(path,bytes){
    const type=typeOf(path);
    await putFile(BUCKET,path,new Blob([bytes],{type}),type,true);
  },
  /* The same for a costume photo. 008 lets nobody overwrite one; a file that is there already has a name used only once, so
     it is the same photo. */
  async putCostume(path,bytes){
    const type=typeOf(path);
    try{await putFile(COSTUMES,path,new Blob([bytes],{type}),type);}
    catch(e){if(!/already exists/i.test(e.message))throw e;}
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
     permission, read through the audited functions. Audited 'actor.export' with counts only.
     photos_missing: how many photos couldn't be read, so the file doesn't pass for complete. */
  async exportActor(id){
    await Store.requirePerm("export");
    if(!await Store.refreshCasting({quiet:true}))throw refuse("Couldn't read this actor's latest details, so nothing was exported. Try again.","");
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
    const mine=new Set(rows.castings.map(c=>c.id)), from=(t,f)=>copy([...S[t].values()].filter(f||(r=>mine.has(r.casting_id))));
    CASTING_CHILDREN.forEach(t=>{rows[t]=from(t);});
    rows.messages=from("messages",r=>r.actor_id===id);
    // the roles and days these rows point to: what and when only, because the rest is about the production
    const dayIds=new Set(rows.castings.flatMap(c=>C.castingDays(c,S).map(d=>d.id)).concat(rows.casting_days.concat(rows.messages).map(r=>r.day_id)));
    const roleIds=new Set(rows.castings.map(c=>c.role_id));
    rows.production_roles=from("production_roles",r=>roleIds.has(r.id)).map(({id,production_id,name})=>({id,production_id,name}));
    rows.production_days=from("production_days",d=>dayIds.has(d.id)).map(({id,production_id,kind,date,call_time})=>({id,production_id,kind,date,call_time:call_time||null}));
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
    for(const p of out.costume_photos){
      const bytes=await Store.costumeBytes(p.path);
      Object.assign(p,{content_type:typeOf(p.path),base64:bytes?toBase64(bytes):null});
    }
    out.photos_missing=out.costume_photos.filter(p=>!p.base64).length+(a.headshot_path&&!out.headshot?1:0);
    const counts={actors:1};
    ["guardians","notes","grades","castings","messages",...CASTING_CHILDREN,"actor_dnc","actor_identity","actor_protected"].forEach(t=>{if(out[t])counts[t]=out[t].length;});
    counts.headshot=out.headshot?1:0;
    await Store.rpc("audit",{action:"actor.export",target_table:"actors",target_id:id,detail:counts});
    return out;
  },
  /* Erase (needs delete): the actor's photo files first, through Storage, then erase_actor. A stub stays
     when they have wrapped castings (009); part 1c keeps their signed documents too.
     The costume photos come before everything else, because only the castings' rows say where they are: if one stays, nothing
     is erased. An error says how far it got: partly when some photos have gone, unsure when the answer to erase_actor was
     lost. unsure is false once the newest data has shown
     the actor still there, and isn't set at all by a try that failed before that: such a try settles nothing.
     Doing it again carries on from there, also when it turns out to be done already. */
  async eraseActor(id){
    await Store.requirePerm("delete");
    if(!S.actors.has(id))throw new Error("No such actor.");
    if(!await Store.refreshCasting({quiet:true}))throw refuse("Couldn't check for their latest photos. Try again.","");
    const a=S.actors.get(id);
    const forget=()=>{
      ["guardians","notes","grades"].forEach(t=>[...S[t].values()].forEach(r=>{if(r.actor_id===id)S[t].delete(r.id);}));
      eraseCastings(id);
      S.dnc.delete(id);psum.delete(id);
    };
    if(!a){forget();wrote();return {actor:null,warning:null};}   // erased already, by a colleague or by a try whose answer was lost
    let warning=null, partly=false, asked=false;
    try{
      const mine=new Set([...S.castings.values()].filter(c=>c.actor_id===id).map(c=>c.id)), left="Some of their costume photos couldn't be removed. Try again, or tell the admin.";
      for(const p of [...S.costume_photos.values()].filter(p=>mine.has(p.casting_id))){
        if((await Store.removeCostumePhoto(p.id)).warning)throw refuse(left,"");
        partly=true;
      }
      // files no row points to: an upload that failed half way
      const loose=[];for(const c of mine)loose.push(...await folderFiles(COSTUMES,c));
      for(const path of loose){
        const n=await removeFiles([path],COSTUMES);
        if(n<1&&!await fileGone(COSTUMES,path))throw refuse(left,"");
        if(n)partly=true;
      }
      const files=[...new Set(await actorFiles(id,a.headshot_path))];
      const removed=await removeFiles(files);   // a failed storage call stops the erase here
      if(removed)partly=true;
      // files the rules held back are reported, and the erase goes on; one that had gone already isn't
      if(removed<files.length&&(await Promise.all(files.map(p=>fileGone(BUCKET,p)))).includes(false)){warning=FILES_LEFT;console.warn(FILES_LEFT);}
      asked=true;await Store.rpc("erase_actor",{p_actor:id});
    }catch(e){throw Object.assign(e,{partly:partly||!!e.partly,unsure:asked&&!e.code});}
    writes++;
    forget();
    if(S.mode==="live"){
      const r=await sb.from("actors").select("*").eq("id",id).maybeSingle();
      if(r.data)S.actors.set(id,r.data);else S.actors.delete(id);
    }
    wrote();return {actor:S.actors.get(id)||null,warning};
  },
  /* After a restore: read everything again (demo already holds the restored rows). */
  async reload(){if(S.mode==="live")return Store.boot();emit();},
  async signIn(){if(sb)await sb.auth.signInWithOAuth({provider:"azure",options:{scopes:"email",redirectTo:location.href.split("#")[0]}});},
  async signOut(){if(sb)await sb.auth.signOut();location.reload();}
};
window.CStore=Store;
})();
