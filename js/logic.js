/* Cassey pure functions. Later tasks add age, phone, search, filters, standing, grades, summary and permissions. */
(function(){
"use strict";
const C=window.C=window.C||{};
/* Escapes user text for safe use in HTML: & < > " and ' (as &#39;). */
C.esc=function(s){
  return String(s==null?"":s).replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
};
/* Age in whole years on `today` from "YYYY-MM-DD". Missing or invalid date gives null (shown as "Age unknown"). */
C.age=function(dob,today){
  const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob==null?"":dob).trim());
  if(!m)return null;
  const y=+m[1],mo=+m[2],d=+m[3];
  if(mo<1||mo>12||d<1||d>31)return null;
  const t=today instanceof Date&&!isNaN(today)?today:new Date();
  let a=t.getFullYear()-y;
  if(t.getMonth()+1<mo||(t.getMonth()+1===mo&&t.getDate()<d))a--;
  return a<0?null:a;
};
/* Under 18. An unknown age is not a minor. */
C.isMinor=function(actor,today){
  const a=C.age(actor&&actor.dob,today);
  return a!==null&&a<18;
};
/* Possibly under 18: came from the workbook's minors tab and has no date of birth yet. Entering one settles it either way. */
C.maybeMinor=function(actor){
  return !!actor&&!actor.dob&&(/^MIN-/.test(actor.import_ref||"")||/minor actors sheet/i.test(actor.source||""));
};
/* Sri Lankan numbers become +94XXXXXXXXX. Anything else is kept as typed, spaces (and dashes, dots, brackets) removed. */
C.normPhone=function(s){
  const raw=String(s==null?"":s).replace(/[\s\-.()]/g,"");
  if(!raw)return "";
  const plus=raw[0]==="+", digits=raw.replace(/\D/g,"");
  if(/\D/.test(raw.slice(plus?1:0)))return raw;          // letters etc: keep as typed
  if(plus)return digits.startsWith("94")&&/^940?\d{9}$/.test(digits)?"+94"+digits.slice(-9):raw;
  if(/^0\d{9}$/.test(digits))return "+94"+digits.slice(1);
  if(/^94\d{9}$/.test(digits))return "+"+digits;
  if(/^7\d{8}$/.test(digits))return "+94"+digits;
  return raw;
};
/* Search form: NFKC, lower-case, punctuation/symbols/separators removed. Combining marks are kept so Sinhala and Tamil vowel signs survive. */
C.norm=function(s){
  return String(s==null?"":s).normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}\p{Z}]/gu,"");
};
/* Every whitespace-separated query word must be found in the text, in any order. */
C.matches=function(text,query){
  const words=String(query==null?"":query).split(/\s+/).map(C.norm).filter(Boolean);
  const t=C.norm(text);
  return words.every(w=>t.includes(w));
};
C.STANDING_LABELS={active:"Active",develop:"Develop",dnc:"Do not cast",needs_review:"Needs review"};
C.standingLabel=function(v){return C.STANDING_LABELS[v]||String(v==null?"":v);};
/* Staff may move only between active and develop. Moving to or from dnc or needs_review needs decide_dnc (matches SQL set_standing). */
C.canSetStanding=function(perms,from,to){
  if(from===to)return true;
  const gated=v=>v==="dnc"||v==="needs_review";
  if(gated(from)||gated(to))return !!(perms&&perms.has&&perms.has("decide_dnc"));
  return true;
};
C.DEFAULT_STANDINGS=["active","develop","needs_review"];
/* Actor search and filters. Age uses the playing age range when set, else the real age; unknown ages are left out unless includeUnknownAge.
   Several languages/skills must all match. standing defaults to everything except dnc. Sorted by name.
   Grades: rows {actor_id, acting, presence, naturalness, range}; castings: rows {actor_id}. */
C.GRADE_KEYS=["acting","presence","naturalness","range"];
C.filterActors=function(actors,f,ctx){
  f=f||{};ctx=ctx||{};
  const grades=ctx.grades?[...ctx.grades.values()]:[], castings=ctx.castings?[...ctx.castings.values()]:[];
  const num=v=>v===undefined||v===null||v===""||isNaN(+v)?null:+v;
  const ageMin=num(f.ageMin),ageMax=num(f.ageMax),hMin=num(f.heightMin),hMax=num(f.heightMax),gMin=num(f.gradeMin);
  const standing=f.standing&&f.standing.length?f.standing:C.DEFAULT_STANDINGS;
  const has=(list,wanted)=>{const set=new Set((list||[]).map(C.norm));return (wanted||[]).every(w=>set.has(C.norm(w)));};
  const gradeAvg={}, worked={};
  if(gMin!==null){
    const acc={};
    grades.forEach(g=>{const a=acc[g.actor_id]||(acc[g.actor_id]={t:0,n:0});C.GRADE_KEYS.forEach(k=>{const v=num(g[k]);if(v!==null){a.t+=v;a.n++;}});});
    Object.keys(acc).forEach(id=>{if(acc[id].n)gradeAvg[id]=acc[id].t/acc[id].n;});
  }
  if(f.workedBefore)castings.forEach(c=>{worked[c.actor_id]=true;});
  return (actors||[]).filter(a=>{
    if(f.q&&!C.matches((a.full_name||"")+" "+(a.screen_name||""),f.q))return false;
    if(!standing.includes(a.standing))return false;
    if(ageMin!==null||ageMax!==null){
      const pMin=num(a.playing_age_min),pMax=num(a.playing_age_max);
      let lo,hi;
      if(pMin!==null||pMax!==null){lo=pMin!==null?pMin:pMax;hi=pMax!==null?pMax:pMin;}
      else{const real=C.age(a.dob,ctx.today);if(real===null){if(!f.includeUnknownAge)return false;lo=hi=null;}else lo=hi=real;}
      if(lo!==null&&ageMax!==null&&lo>ageMax)return false;
      if(hi!==null&&ageMin!==null&&hi<ageMin)return false;
    }
    if(f.plays&&f.plays.length){
      const p=(a.plays||[]).map(C.norm);
      if(!(p.includes("any")||f.plays.some(x=>p.includes(C.norm(x)))))return false;
    }
    if(hMin!==null||hMax!==null){
      const h=num(a.height_cm);
      if(h===null||(hMin!==null&&h<hMin)||(hMax!==null&&h>hMax))return false;
    }
    if(f.languages&&f.languages.length&&!has(a.languages,f.languages))return false;
    if(f.skills&&f.skills.length&&!has(a.skills,f.skills))return false;
    if(gMin!==null&&!(gradeAvg[a.id]>=gMin))return false;
    if(f.workedBefore==="yes"&&!worked[a.id])return false;
    if(f.workedBefore==="no"&&worked[a.id])return false;
    if(f.area&&!C.matches(a.area,f.area))return false;
    if(f.noHeadshot&&a.headshot_path)return false;
    if(f.minors&&!C.isMinor(a,ctx.today)&&!C.maybeMinor(a))return false;
    return true;
  }).sort((x,y)=>String(x.full_name||"").localeCompare(String(y.full_name||""),undefined,{sensitivity:"base"}));
};
/* People whose name matches the search but whose standing is switched off in the filters (Do not cast by default).
   Only the name counts here: other filters are ignored, so a name search never hides that someone is already in Cassey. */
C.hiddenByStanding=function(actors,f){
  f=f||{};
  if(C.norm(f.q).length<2)return [];
  const on=f.standing&&f.standing.length?f.standing:C.DEFAULT_STANDINGS;
  return (actors||[]).filter(a=>!on.includes(a.standing)&&C.matches((a.full_name||"")+" "+(a.screen_name||""),f.q));
};
/* Grade averages. Grade rows use the grades table columns: acting, presence, naturalness, range (1 to 5 each).
   Each value is rounded to 1 decimal, or null with no scores. overall is the mean of every score given. */
C.gradeAverages=function(grades){
  const r1=x=>Math.round(x*10)/10, list=grades||[];
  const out={count:list.length};
  let t=0,n=0;
  C.GRADE_KEYS.forEach(k=>{
    let kt=0,kn=0;
    list.forEach(g=>{const v=g&&g[k]!=null&&g[k]!==""?Number(g[k]):NaN;if(!isNaN(v)){kt+=v;kn++;}});
    out[k]=kn?r1(kt/kn):null;t+=kt;n+=kn;
  });
  out.overall=n?r1(t/n):null;
  return {acting:out.acting,presence:out.presence,naturalness:out.naturalness,range:out.range,overall:out.overall,count:out.count};
};
/* Actor summary for the top of the profile (spec 6.2). S holds Maps: castings, productions, grades, notes.
   Money (totalPaid, fee, paid) is null without see_fees. Payments, consent and vouchers arrive in part 1c, so
   with see_fees totalPaid is 0 and fee/paid are null for now. feedback = notes plus grade comments, newest first. */
C.actorSummary=function(actorId,S,perms){
  const vals=m=>m&&m.values?[...m.values()]:[];
  const fees=!!(perms&&perms.has&&perms.has("see_fees"));
  const castings=vals(S.castings).filter(c=>c.actor_id===actorId).sort((x,y)=>String(y.created_at||"").localeCompare(String(x.created_at||"")));
  const grades=vals(S.grades).filter(g=>g.actor_id===actorId);
  const last=castings.map(c=>c.created_at).filter(Boolean).sort().pop();
  const rows=castings.map(c=>{
    const p=S.productions&&S.productions.get(c.production_id);
    return {production:p?p.title:"",role:c.role_name||"",dates:c.created_at||"",fee:null,paid:null,consent:null,voucher:null};
  });
  const feedback=vals(S.notes).filter(n=>n.actor_id===actorId)
    .concat(grades.filter(g=>String(g.comment||"").trim()).map(g=>{
      const p=S.productions&&S.productions.get(g.production_id);
      const a=C.gradeAverages([g]);
      return {id:g.id,actor_id:g.actor_id,body:g.comment,author:g.reviewer||"",label:"Audition grade",created_at:g.created_at||"",production:p?p.title:"",overall:a.overall,isGrade:true};
    })).sort((x,y)=>String(y.created_at||"").localeCompare(String(x.created_at||"")));
  return {productions:new Set(castings.map(c=>c.production_id)).size,lastWorked:last||null,gradeAvg:C.gradeAverages(grades).overall,
    totalPaid:fees?0:null,rows,feedback};
};
/* Masked bank/ID number: last four digits only. */
C.mask=function(last4){return "•••• "+String(last4==null?"":last4);};
/* A backup is due when there is none yet, the date can't be read, or the last one is more than 7 days old. */
C.backupDue=function(lastAt,now){
  if(!lastAt)return true;
  const t=new Date(lastAt).getTime();
  if(isNaN(t))return true;
  const n=now instanceof Date&&!isNaN(now)?now.getTime():Date.now();
  return n-t>7*24*60*60*1000;
};
})();
