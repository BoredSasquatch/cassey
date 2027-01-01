/* Cassey import: reads the CSVs the converter wrote, plans what will change, and applies it.
   Values stay raw here (no formula prefix): they are only ever shown escaped, and CSV neutralising belongs to files the app writes.
   Nothing in a failure message, an audit entry or the console is a personal value. */
(function(){
"use strict";
const BANK_NOTE="Bank details imported as text; please split into fields";
const FILE_KEYS=["actors","notes","guardians","identity","protected","history","locations","team","review"];
const STANDINGS=["active","develop","needs_review"];   // never dnc
const PLAYS=["male","female","any","other"];
const NOT_READ="Couldn't read the latest actors and guardians, so nothing was imported. Check your connection, then run it again.";
const isRef=v=>/^[A-Za-z0-9]+-\d+$/.test(v);

/* CSV text -> objects keyed by the header row. Handles quotes, "" and newlines inside quotes. */
function parse(text){
  text=String(text==null?"":text).replace(/^﻿/,"");
  const rows=[];let row=[],f="",q=false,i=0;
  const endField=()=>{row.push(f);f="";};
  const endRow=()=>{endField();if(row.some(x=>x!==""))rows.push(row);row=[];};
  for(;i<text.length;i++){
    const c=text[i];
    if(q){
      if(c==='"'){if(text[i+1]==='"'){f+='"';i++;}else q=false;}
      else f+=c;
    }else if(c==='"')q=true;
    else if(c===",")endField();
    else if(c==="\n")endRow();
    else if(c==="\r"){if(text[i+1]==="\n")i++;endRow();}
    else f+=c;
  }
  if(f!==""||row.length)endRow();
  if(!rows.length)return [];
  const head=rows[0].map(h=>h.trim().toLowerCase());
  return rows.slice(1).map(r=>{const o={};head.forEach((h,k)=>{o[h]=r[k]==null?"":r[k];});return o;});
}

const t=v=>String(v==null?"":v).trim();
const low=v=>t(v).toLowerCase();
const lines=v=>String(v==null?"":v).split(/\r?\n+/).map(x=>x.trim()).filter(Boolean);
function mediaLinks(text){
  return lines(text).map(l=>{
    const p=l.split("|"),m={url:p[0].trim()};
    let label="",date="";
    if(p.length>=3){date=p[p.length-1].trim();label=p.slice(1,-1).join("|").trim();}
    else if(p.length===2){const x=p[1].trim();if(/^\d{4}-\d{2}-\d{2}$/.test(x))date=x;else label=x;}
    if(label)m.label=label;
    if(date)m.checked_on=date;
    return m;
  }).filter(m=>m.url);
}
function phones(v){return [...new Set(String(v||"").split(";").map(C.normPhone).filter(Boolean))];}
function workLinks(v){
  const s=t(v);if(!s)return [];
  const toks=s.split(/[\s,;]+/).filter(Boolean);
  return toks.every(x=>/^https?:\/\//i.test(x))?toks:lines(s);
}

/* The columns an actors.csv row sets. Blank cells are left out. */
function actorFields(r){
  const o={},put=(k,v)=>{if(v!==""&&v!=null&&!(Array.isArray(v)&&!v.length))o[k]=v;};
  put("full_name",t(r.full_name));
  put("dob",/^\d{4}-\d{2}-\d{2}$/.test(t(r.dob))?t(r.dob):"");
  put("phones",phones(r.phones));
  put("email",t(r.email));
  put("socials",t(r.socials));
  put("experience",t(r.experience));
  put("past_work_links",workLinks(r.past_work_links));
  put("headshot_link",t(r.headshot_link));
  put("media_links",mediaLinks(r.media_links));
  put("plays",PLAYS.includes(low(r.plays))?[low(r.plays)]:[]);
  put("source",t(r.source));
  return o;
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const standingOf=r=>STANDINGS.includes(low(r.standing))?low(r.standing):"active";

function toRows(v){return Array.isArray(v)?v:parse(v);}

/* What an import would do. files: {actors, notes, ...} as CSV text (or parsed rows). */
function plan(files,S){
  S=S||CStore.S;files=files||{};
  const d={};FILE_KEYS.forEach(k=>{d[k]=files[k]==null?[]:toRows(files[k]);});
  const have=new Map();S.actors.forEach(a=>{if(a.import_ref)have.set(a.import_ref,a);});
  const seen=new Set();
  d.actors=d.actors.filter(r=>{const k=t(r.import_ref);if(!k||seen.has(k))return false;seen.add(k);return true;});
  let create=0,update=0,skip=0;
  d.actors.forEach(r=>{
    const ex=have.get(t(r.import_ref));
    if(!ex){create++;return;}
    const f=actorFields(r);
    if(ex.dob)delete f.dob;   // never changed: see applyInner
    const changed=Object.keys(f).some(k=>k==="phones"?!f.phones.every(p=>(ex.phones||[]).includes(p)):!same(f[k],ex[k]));
    if(changed)update++;else skip++;
  });
  const titles=new Set();S.productions.forEach(p=>titles.add(low(p.title)));
  const newTitles=new Set();
  d.history.forEach(r=>{const k=low(r.production_title);if(k&&!titles.has(k))newTitles.add(k);});
  const reviewKinds={};
  d.review.forEach(r=>{const k=t(r.kind)||"other";reviewKinds[k]=(reviewKinds[k]||0)+1;});
  const counts={};FILE_KEYS.forEach(k=>{counts[k]=d[k].length;});
  const isNew=r=>d.actors.length&&!have.has(t(r.import_ref))&&seen.has(t(r.import_ref));   // identity and bank go only to actors created by this run
  const identityRows=d.identity.filter(r=>t(r.gender_identity)&&isNew(r)).length;
  const protectedRows=d.protected.filter(r=>t(r.bank_raw)&&isNew(r)).length;
  return {create,update,skip,productions:newTitles.size,protectedRows,identityRows,
    review:d.review,reviewKinds,counts,data:d};
}

/* A safe reason: which step, and a generic cause. Never the database's own message (it can quote a row). */
function why(step,e){
  const m=String(e&&e.message||e||"");
  if(m==="no actor")return step+": actor row missing";
  return step+": "+(/not allowed|permission|42501|row-level/i.test(m)?"not allowed":"the database refused it");
}

async function apply(p,onProgress){
  const needs=new Map();   // created actors whose bank or identity step has not completed: ref -> step count left
  const list=()=>[...needs.keys()];
  p.unsaved=[];
  try{
    const r=await applyInner(p,onProgress,needs,()=>{p.unsaved=list();});
    r.unsaved=list();p.unsaved=r.unsaved;return r;
  }catch(e){
    p.unsaved=list();try{e.unsaved=list();}catch(x){/* not an object */}
    throw e;
  }
}

async function applyInner(p,onProgress,needs,sync){
  const S=CStore.S,d=p.data,failed=[],dobs=[];
  /* Cassey may have been open for hours. What a colleague has put right since then must be seen, or it would be written over. */
  let fresh=false;
  try{fresh=await CStore.refreshCasting({lists:true,quiet:true});}catch(e){console.warn("Refresh failed before the import.");}
  if(!fresh)throw Object.assign(new Error(NOT_READ),{shown:true});
  const total=d.actors.length+d.guardians.length+d.notes.length+d.identity.length+d.protected.length+d.history.length+d.locations.length+d.team.length+1;   // +1: the audit entry
  const created=new Set();   // refs of actors this run inserted
  let done=0,ok=0;
  const c={actors_created:0,actors_updated:0,actors_skipped:0,guardians:0,guardians_held:0,guardians_differ:0,dobs_differ:0,notes:0,identity:0,protected:0,productions:0,castings:0,locations:0,team:0,failed:0};
  const tick=stage=>{done++;if(onProgress)try{onProgress({done,total,stage});}catch(e){/* a screen error must not stop the import */}};
  const fail=(ref,step,e)=>{failed.push({import_ref:ref,why:why(step,e)});c.failed++;};
  const stepDone=ref=>{const n=(needs.get(ref)||0)-1;if(n<=0)needs.delete(ref);else needs.set(ref,n);sync();};
  const run=async(ref,step,fn)=>{try{await fn();ok++;}catch(e){fail(ref,step,e);}tick(step);};
  const ids=new Map();S.actors.forEach(a=>{if(a.import_ref)ids.set(a.import_ref,a.id);});
  const needActor=ref=>{const id=ids.get(t(ref));if(!id)throw new Error("no actor");return id;};

  // places and team first: no dependency on actors
  const locByName=new Map();S.locations.forEach(l=>locByName.set(low(l.name),l));
  for(const r of d.locations){
    await run("location","location",async()=>{
      const row={name:t(r.name),address:t(r.address)||null,map_link:t(r.map_link)||null};
      if(!row.name)throw new Error("blank");
      const ex=locByName.get(low(row.name));
      if(ex){if((ex.address||null)===row.address&&(ex.map_link||null)===row.map_link)return;await CStore.save("locations",Object.assign({id:ex.id},row));return;}
      locByName.set(low(row.name),await CStore.save("locations",row));c.locations++;
    });
  }
  const teamByName=new Map();S.team.forEach(m=>teamByName.set(low(m.name),m));
  for(const r of d.team){
    await run("team","team member",async()=>{
      const row={name:t(r.name),role_title:t(r.role_title)||null};
      if(!row.name)throw new Error("blank");
      const ex=teamByName.get(low(row.name));
      if(ex){if((ex.role_title||null)===row.role_title)return;await CStore.save("team",{id:ex.id,role_title:row.role_title});return;}
      teamByName.set(low(row.name),await CStore.save("team",row));c.team++;
    });
  }

  // actors, one at a time
  for(const r of d.actors){
    const ref=t(r.import_ref);
    await run(ref,"actor",async()=>{
      const f=actorFields(r);
      if(!f.full_name)throw new Error("no name");
      const id=ids.get(ref),ex=id&&S.actors.get(id);
      if(!ex){
        const saved=await CStore.save("actors",Object.assign({},f,{import_ref:ref,standing:standingOf(r)}));
        ids.set(ref,saved.id);created.add(ref);c.actors_created++;
        const n=(d.identity.some(x=>t(x.import_ref)===ref&&t(x.gender_identity))?1:0)+(d.protected.some(x=>t(x.import_ref)===ref&&t(x.bank_raw))?1:0);
        if(n){needs.set(ref,n);sync();}
        return;
      }
      /* The date of birth decides whether a message goes to a guardian. One that is there may have been put right, so it is never
         changed: where the file says something else, that is listed for a person to check. */
      if(ex.dob&&f.dob){if(f.dob!==ex.dob){c.dobs_differ++;dobs.push(ref);}delete f.dob;}
      const patch={};   // standing is never touched on a re-import: the team's decisions stand
      Object.keys(f).forEach(k=>{
        if(k==="phones"){const m=[...(ex.phones||[])];f.phones.forEach(x=>{if(!m.includes(x))m.push(x);});if(!same(m,ex.phones))patch.phones=m;}
        else if(!same(f[k],ex[k]))patch[k]=f[k];
      });
      if(Object.keys(patch).length){await CStore.save("actors",Object.assign({id},patch));c.actors_updated++;}else c.actors_skipped++;
    });
  }

  // children: skip a row that is already there
  const key=(...a)=>a.map(low).join("|");
  /* A guardian may have been put right on the profile since the last import. So each row in the file is matched with one guardian
     on file who isn't matched yet: first one that is the same, then one with the same phone number, then one with the same
     name. One each, so two people on one phone stay two. What is on file is never changed: where the file says something else,
     that is counted.
     Guardians are only added to an actor who had none before this import. For any other actor, a row with no match may be someone
     whose name and number were both put right: adding it would bring the old number back, and a message about a child could go
     to it. So it is listed for a person to check, whether or not it has a name. */
  const onFile=new Map();S.guardians.forEach(g=>onFile.set(g.actor_id,(onFile.get(g.actor_id)||[]).concat(g)));
  const gkey=g=>key(g.name,g.relationship,g.phone), inFile=new Map(), refOf=new Map();
  d.guardians.forEach(r=>{
    const actor_id=ids.get(t(r.import_ref)), row={actor_id,name:t(r.name)||null,relationship:t(r.relationship)||null,phone:C.normPhone(r.phone)||null};
    refOf.set(actor_id,t(r.import_ref));
    const had=inFile.get(actor_id)||new Map();inFile.set(actor_id,had);
    if(!had.has(gkey(row)))had.set(gkey(row),row);
  });
  const known=new Set(), held=new Set(), differ=[];
  const other=(row,g)=>(row.name&&low(row.name)!==low(g.name))||(row.relationship&&low(row.relationship)!==low(g.relationship))||(row.phone&&row.phone!==C.normPhone(g.phone));
  inFile.forEach((had,actor_id)=>{
    let free=onFile.get(actor_id)||[];
    [gkey,g=>low(g.phone),g=>low(g.name)].forEach(by=>had.forEach(row=>{
      const g=!known.has(row)&&by(row)&&free.find(x=>by(x)===by(row));
      if(!g)return;
      known.add(row);free=free.filter(x=>x!==g);
      if(other(row,g)){c.guardians_differ++;const ref=refOf.get(actor_id);if(!differ.includes(ref))differ.push(ref);}
    }));
    if(onFile.has(actor_id))had.forEach(row=>{if(!known.has(row))held.add(row);});
  });
  for(const r of d.guardians){
    await run(t(r.import_ref),"guardian",async()=>{
      const actor_id=needActor(r.import_ref);
      const row=inFile.get(actor_id).get(gkey({name:r.name,relationship:r.relationship,phone:C.normPhone(r.phone)}));
      if(known.has(row))return;
      if(held.has(row)){
        known.add(row);c.guardians_held++;
        failed.push({import_ref:t(r.import_ref),why:"guardian: not added, because this actor already has a guardian. Check the profile, and add them there if they are someone new",check:true});
        return;
      }
      await CStore.save("guardians",Object.assign({},row));known.add(row);c.guardians++;
    });
  }
  const nset=new Set();S.notes.forEach(n=>nset.add(key(n.actor_id,n.label,n.body)));
  const addNote=async(actor_id,label,body)=>{
    const k=key(actor_id,label,body);
    if(nset.has(k))return false;
    await CStore.save("notes",{actor_id,label:label||null,body,author:"Import"});nset.add(k);c.notes++;return true;
  };
  for(const r of d.notes){
    await run(t(r.import_ref),"note",async()=>{
      if(!t(r.body))return;
      await addNote(needActor(r.import_ref),t(r.label),String(r.body).replace(/\s+$/,""));
    });
  }
  for(const r of d.identity){
    await run(t(r.import_ref),"identity",async()=>{
      const actor=needActor(r.import_ref);
      if(!created.has(t(r.import_ref))||!t(r.gender_identity))return;   // existing actors keep what the team has set
      await CStore.rpc("set_identity",{p_actor:actor,p_gender_identity:t(r.gender_identity)});c.identity++;
      stepDone(t(r.import_ref));
    });
  }
  for(const r of d.protected){
    await run(t(r.import_ref),"bank details",async()=>{
      const actor=needActor(r.import_ref);
      if(!created.has(t(r.import_ref))||!t(r.bank_raw))return;   // set_protected overwrites every field: new actors only
      await CStore.rpc("set_protected",{p_actor:actor,p_nic:null,p_account:t(r.bank_raw),p_account_name:null,p_bank:null,p_branch:null});
      c.protected++;
      stepDone(t(r.import_ref));
      await addNote(actor,"",BANK_NOTE);
    });
  }

  // history: wrapped productions (no type) and a wrapped casting each
  const prodByTitle=new Map();S.productions.forEach(x=>prodByTitle.set(low(x.title),x));
  const cset=new Set();S.castings.forEach(x=>cset.add(key(x.actor_id,x.production_id)));
  for(const r of d.history){
    await run(t(r.import_ref),"history",async()=>{
      const actor_id=needActor(r.import_ref),title=t(r.production_title);
      if(!title)return;
      let pr=prodByTitle.get(low(title));
      if(!pr){pr=await CStore.save("productions",{title,type:null,status:"wrapped"});prodByTitle.set(low(title),pr);c.productions++;}
      const k=key(actor_id,pr.id);
      if(cset.has(k))return;
      await CStore.save("castings",{actor_id,production_id:pr.id,stage:"wrapped"});cset.add(k);c.castings++;
    });
  }

  try{await CStore.rpc("audit",{action:"import.run",target_table:"import",target_id:"import",detail:Object.assign({},c)});}
  catch(e){fail("(audit)","audit entry",e);}
  tick("audit");
  return {done:ok,failed,differ,dobs,counts:c};
}

window.CImport={parse,plan,apply,FILE_KEYS,BANK_NOTE};
})();
