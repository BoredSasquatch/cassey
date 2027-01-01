/* Cassey pure functions. Text, ages, phones, search, standing, grades and summaries; then the casting rules. */
(function(){
"use strict";
const C=window.C=window.C||{};
/* Escapes user text for safe use in HTML: & < > " and ' (as &#39;). */
C.esc=function(s){
  return String(s==null?"":s).replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
};
/* Dates are Sri Lankan (UTC+5:30, no clock changes) and written "YYYY-MM-DD". The device's own time zone is never used.
   now: a Date, or a timestamp as the database gives it. */
C.slDate=function(now){return new Date(new Date(now).getTime()+330*60000).toISOString().slice(0,10);};
const dayNumber=d=>Date.parse(d+"T00:00:00Z")/86400000;
C.addDays=function(dateStr,n){return new Date((dayNumber(dateStr)+n)*86400000).toISOString().slice(0,10);};
/* Age in whole years on `today` (a Date; now if left out) from "YYYY-MM-DD". Missing or invalid date gives null (shown as "Age unknown"). */
C.age=function(dob,today){
  const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob==null?"":dob).trim());
  if(!m)return null;
  const y=+m[1],mo=+m[2],d=+m[3];
  if(mo<1||mo>12||d<1||d>31)return null;
  const [ty,tmo,td]=C.slDate(today instanceof Date&&!isNaN(today)?today:new Date()).split("-").map(Number);
  let a=ty-y;
  if(tmo<mo||(tmo===mo&&td<d))a--;
  return a<0?null:a;
};
/* Under 18. An unknown age is not a minor. */
C.isMinor=function(actor,today){
  const a=C.age(actor&&actor.dob,today);
  return a!==null&&a<18;
};
/* Possibly under 18: has no date of birth yet, and came from the workbook's minors tab or has a playing age that starts under 18.
   Entering a date of birth settles it either way. The list, the profile and contactFor all ask this one. */
C.maybeMinor=function(actor){
  if(!actor||String(actor.dob||"").trim())return false;
  const plays=actor.playing_age_min==null?actor.playing_age_max:actor.playing_age_min;
  return (plays!=null&&plays!==""&&+plays<18)||/^MIN-/.test(actor.import_ref||"")||/minor actors sheet/i.test(actor.source||"");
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
   Grades: rows {actor_id, acting, presence, naturalness, range}; castings: rows {actor_id, stage}. "Worked with us" counts wrapped ones only. */
C.GRADE_KEYS=["acting","presence","naturalness","range"];
const allNames=a=>[a.full_name,a.known_as,a.screen_name].filter(Boolean).join(" ");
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
  if(f.workedBefore)castings.forEach(c=>{if(c.stage==="wrapped")worked[c.actor_id]=true;});
  return (actors||[]).filter(a=>{
    if(f.q&&!C.matches(allNames(a),f.q))return false;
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
  return (actors||[]).filter(a=>!on.includes(a.standing)&&C.matches(allNames(a),f.q));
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
/* Actor summary for the top of the profile (spec 6.2). S holds Maps: castings, productions, grades, notes, role_days, production_days.
   productions and lastWorked (the latest shoot day, or null) count wrapped castings only; rows has every casting, with the
   role's name (the old text for one from before part 1b), the days it is needed, and inCasting while it isn't finished.
   Money (totalPaid, fee, paid) is null without see_fees. Payments, consent and vouchers arrive in part 1c, so
   with see_fees totalPaid is 0 and fee/paid are null for now. feedback = notes plus grade comments, newest first. */
const vals=m=>m&&m.values?[...m.values()]:[];
C.actorSummary=function(actorId,S,perms){
  const fees=!!(perms&&perms.has&&perms.has("see_fees"));
  const castings=vals(S.castings).filter(c=>c.actor_id===actorId).sort((x,y)=>String(y.created_at||"").localeCompare(String(x.created_at||"")));
  const grades=vals(S.grades).filter(g=>g.actor_id===actorId);
  const wrapped=C.workedWith(actorId,S);
  const last=wrapped.flatMap(c=>shootDays(C.castingDays(c,S))).map(d=>d.date).sort().pop();
  const rows=castings.map(c=>{
    const p=S.productions&&S.productions.get(c.production_id), role=c.role_id&&S.production_roles&&S.production_roles.get(c.role_id);
    return {production:p?p.title:"",role:role?role.name:c.role_name||"",stage:c.stage,days:C.castingDays(c,S),
      inCasting:!!p&&!isOver(p)&&c.stage!=="wrapped"&&c.stage!=="not_selected",fee:null,paid:null,consent:null,voucher:null};
  });
  const feedback=vals(S.notes).filter(n=>n.actor_id===actorId)
    .concat(grades.filter(g=>String(g.comment||"").trim()).map(g=>{
      const p=S.productions&&S.productions.get(g.production_id);
      const a=C.gradeAverages([g]);
      return {id:g.id,actor_id:g.actor_id,body:g.comment,author:g.reviewer||"",label:"Audition grade",created_at:g.created_at||"",production:p?p.title:"",overall:a.overall,isGrade:true};
    })).sort((x,y)=>String(y.created_at||"").localeCompare(String(x.created_at||"")));
  return {productions:new Set(wrapped.map(c=>c.production_id)).size,lastWorked:last||null,gradeAvg:C.gradeAverages(grades).overall,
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
/* ---------- casting (part 1b). S holds Maps, keyed as in store.js: two-part keys look like "casting_id|day_id". ---------- */
const STAGE_LABELS={shortlisted:"Shortlisted",contacted:"Contacted",auditioning:"Auditioning",selected:"Selected",confirmed:"Confirmed",
  ready:"Ready to shoot",wrapped:"Wrapped",not_selected:"Not selected"};
const CHECK_LABELS={meal:"Meal",payment:"Payment",costume:"Costume",location:"Location"};
C.STAGES=Object.keys(STAGE_LABELS);
C.stageLabel=function(k){return STAGE_LABELS[k]||String(k==null?"":k);};
/* The step "Move on" goes to, or null at the end of the line and for Not selected. */
C.nextStage=function(k){
  const i=C.STAGES.indexOf(k);
  return i<0||i>=C.STAGES.indexOf("wrapped")?null:C.STAGES[i+1];
};
C.CHECKS=Object.keys(CHECK_LABELS);
C.checkLabel=function(k){return CHECK_LABELS[k]||String(k==null?"":k);};
const groupBy=(rows,col)=>{
  const out=new Map();
  rows.forEach(r=>{const had=out.get(r[col]);if(had)had.push(r);else out.set(r[col],[r]);});
  return out;
};
/* The rows the to-do rules look up for each casting, grouped once. Make a new one whenever S has changed. */
C.castingIndex=function(S){
  return {roleDays:groupBy(vals(S.role_days),"role_id"),messages:groupBy(vals(S.messages),"casting_id"),answers:groupBy(vals(S.casting_days),"casting_id")};
};
/* The days a casting's role is needed, by date and then call time. A day with no call time comes last on its date.
   index: from C.castingIndex(S), when asking about many castings. */
C.castingDays=function(casting,S,index){
  if(!casting||!casting.role_id)return [];
  const key=d=>d.date+" "+(d.call_time||"99");
  const needed=index?index.roleDays.get(casting.role_id)||[]:vals(S.role_days).filter(r=>r.role_id===casting.role_id);
  return needed.map(r=>S.production_days.get(r.day_id)).filter(Boolean)
    .sort((x,y)=>key(x)<key(y)?-1:key(x)>key(y)?1:0);
};
/* Which days to come this actor still needs the shoot details of. The database ticks Location by the same rule (008,
   messages_tick_location), so a change here needs one there.
   changed: days whose details have changed since any message about them was opened. unsent: days they were never sent.
   told: they have been sent some details. gone: some were for a day that has been deleted, or that the role isn't needed on.
   day: the one to send next, or null when nothing shows which it is, so the sender has to choose. */
C.detailsOwed=function(casting,S,now,index){
  const sent=(index?index.messages.get(casting.id)||[]:vals(S.messages).filter(m=>m.casting_id===casting.id)).filter(m=>m.template_key==="shoot_details");
  const days=C.castingDays(casting,S,index), today=C.slDate(now), next=days.filter(d=>d.date>=today);
  const about=d=>sent.filter(m=>m.day_id===d.id), changed=[], unsent=[];
  next.forEach(d=>{
    if(!about(d).length)unsent.push(d);
    else if(!about(d).some(m=>(m.details_as_of||null)===(d.details_changed_at||null)))changed.push(d);
  });
  return {changed,unsent,told:sent.length>0,gone:sent.some(m=>!days.some(d=>d.id===m.day_id)),
    day:changed[0]||unsent[0]||(next.length===1?next[0]:null)};
};
const shootDays=days=>days.filter(d=>d.kind==="shoot");
/* Erased, with only their name kept for past work. Nothing is done about them any more: no to-do row, message or move. */
C.isErased=a=>!!a&&a.source==="erased";
/* An actor's finished work with Kehelmala. */
C.workedWith=function(actorId,S){return vals(S.castings).filter(c=>c.actor_id===actorId&&c.stage==="wrapped");};
/* Other current productions where the actor is Selected, Confirmed or Ready to shoot on one of this casting's dates.
   One {production, date} for each, by date; production is the row. */
C.clashes=function(casting,S){
  const dates=new Set(C.castingDays(casting,S).map(d=>d.date)), found=new Map();
  vals(S.castings).forEach(c=>{
    if(c.actor_id!==casting.actor_id||c.production_id===casting.production_id||!["selected","confirmed","ready"].includes(c.stage))return;
    const production=S.productions.get(c.production_id);
    if(!production||isOver(production))return;
    C.castingDays(c,S).forEach(d=>{if(dates.has(d.date))found.set(d.date+"|"+production.id,{production,date:d.date});});
  });
  return [...found.values()].sort((x,y)=>x.date.localeCompare(y.date));
};
const isOver=p=>p.status==="wrapped"||p.status==="cancelled";
const isCast=stage=>stage==="confirmed"||stage==="ready";
/* Whether this actor is in a shoot that is still to come or under way, so must hear about its details and changes. */
C.inShoot=(casting,production)=>isCast(casting.stage)&&!!production&&!isOver(production);

/* A full international number, "+" and digits, or "". A leading 00 is read as + here and not in normPhone, whose
   results are saved and compared by the import. */
function dialable(phone){
  const typed=C.normPhone(phone), p=typed.startsWith("00")?C.normPhone("+"+typed.slice(2)):typed;
  return /^\+[1-9]\d{7,14}$/.test(p)?p:"";
}
/* Who a message to this actor goes to. Their own details are used only when they are known to be 18 or over, or when nothing
   suggests a child: no date of birth, no "Under 18?" flag and no guardian on file. Otherwise it's a guardian who has a phone
   number that can be dialled, or an email. A date of birth that gives no believable age is a typing mistake, so it counts as
   a possible child. name is for the greeting: the name the actor goes by when there is one, or the guardian's own.
   guardians: the rows, or the Map in S; other actors' are ignored. When ok is false, why says what to add. */
C.contactFor=function(actor,guardians,now){
  actor=actor||{};
  const text=v=>String(v==null?"":v).trim(), mail=v=>/^\S+@\S+$/.test(text(v))?text(v):"";
  const nobody=(guardian,why)=>({ok:false,guardian,name:"",phone:"",email:"",why});
  const theirs=(guardians&&guardians.values?[...guardians.values()]:guardians||[]).filter(g=>g.actor_id===actor.id);
  const age=C.age(actor.dob,now==null?undefined:new Date(now)), known=age!==null&&age<=120;
  if(known?age>=18:!text(actor.dob)&&!C.maybeMinor(actor)&&!theirs.length){
    const phones=(actor.phones||[]).map(C.normPhone).filter(Boolean), email=mail(actor.email);
    if(!phones.length&&!email)return nobody(false,"Add a phone number or email first.");
    return {ok:true,guardian:false,name:text(actor.known_as)||text(actor.full_name),phone:phones.map(dialable).find(Boolean)||phones[0]||"",email,why:""};
  }
  const list=theirs.map(g=>({ok:true,guardian:true,name:text(g.name),phone:dialable(g.phone),email:mail(g.email),why:""}));
  return list.find(g=>g.phone)||list.find(g=>g.email)||nobody(true,"Add a guardian with a phone number or email first.");
};
/* A date of birth that gives no believable age, so contactFor treats them as a child until it's put right. */
C.dobUnclear=function(actor,now){
  const age=C.age(actor&&actor.dob,now==null?undefined:new Date(now));
  return !!String(actor&&actor.dob||"").trim()&&(age===null||age>120);
};
/* A link that opens WhatsApp with the text ready, or null when the number has no country code. */
C.waLink=function(phone,text){
  const p=dialable(phone);
  return p?"https://wa.me/"+p.slice(1)+"?text="+encodeURIComponent(text==null?"":text):null;
};
/* A link that opens the person's own email with the message ready. New lines must be CRLF in a mailto link. */
C.mailLink=function(email,subject,body){
  const enc=s=>encodeURIComponent(String(s==null?"":s).replace(/\r?\n/g,"\r\n"));
  return "mailto:"+enc(String(email==null?"":email).trim()).replace("%40","@")+"?subject="+enc(subject)+"&body="+enc(body);
};

const MONTH_NAMES=["January","February","March","April","May","June","July","August","September","October","November","December"];
const DAY_NAMES=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const longDate=d=>{const [y,m,n]=d.split("-").map(Number);return n+" "+MONTH_NAMES[m-1]+" "+y;};
const weekday=d=>DAY_NAMES[(dayNumber(d)+4)%7];   // day 0, 1 January 1970, was a Thursday
/* "07:00:00" -> "7:00 am" */
function clock(t){
  const m=/^(\d\d):(\d\d)/.exec(t||"");
  return m?(+m[1]%12||12)+":"+m[2]+(+m[1]<12?" am":" pm"):"";
}
C.weekday=weekday;C.clock=clock;
C.andList=a=>a.length>1?a.slice(0,-1).join(", ")+" and "+a[a.length-1]:a.join("");
const andList=C.andList;
/* Placeholder -> [what a gap is called, the words from ctx]. Dates, times and hours come as the database has them. */
const PLACEHOLDERS={
  "Name":[c=>c.guardian?"Guardian's name":"Name",c=>c.name],
  "Actor":["Actor's name",c=>c.actor],
  "Your name":["Your name",c=>c.your_name],
  "Character":["Character",c=>c.character],
  "Production":["Production",c=>c.production],
  "Date":["Date",c=>andList((c.dates||[]).map(longDate))],
  "Day":["Date",c=>andList((c.dates||[]).map(weekday))],
  "Call time":["Call time",c=>clock(c.call_time)],
  "Location":["Location",c=>c.location],
  "Location link":["Location link",c=>c.location_link],
  "Duration":["Duration",c=>c.hours?+c.hours+(+c.hours===1?" hour":" hours"):""],
  "Costume":["Costume",c=>c.costume],
  "Tape due":["Tape due date",c=>c.tape_due?longDate(c.tape_due):""]
};
C.PLACEHOLDERS=Object.keys(PLACEHOLDERS);
/* Fills a template's [placeholders] from ctx: {guardian, name, actor, your_name, character, production, dates, call_time,
   location, location_link, hours, costume, tape_due}. name is whoever receives it. A gap is left empty in the text and named in missing.
   A bracket in the template that isn't part of a placeholder is taken out and named too; brackets in ctx are left alone.
   With ctx.guardian the guardian's wording is used, and never the actor's in its place. */
C.fillTemplate=function(template,ctx){
  const missing=[], gap=label=>{if(!missing.includes(label))missing.push(label);};
  const fill=s=>String(s==null?"":s).replace(/\[([^\[\]]*)\]|[\[\]]/g,(all,key)=>{
    if(key===undefined){gap("Stray square bracket");return "";}
    const p=C.PLACEHOLDERS.includes(key)&&PLACEHOLDERS[key];
    if(!p){gap("Unknown placeholder: "+key);return "";}
    const v=String(p[1](ctx)||"").trim();
    if(!v)gap(typeof p[0]==="function"?p[0](ctx):p[0]);
    return v;
  });
  const body=String((ctx.guardian?template.body_guardian:template.body)||"").trim();
  const out={subject:fill(template.subject),text:fill(body),missing};
  if(!body)gap("Message wording");
  return out;
};

/* ---------- the to-do list (design §6) ---------- */
/* Groups in the order they show; within "now", the order things matter in. */
const GROUPS=["now","waiting","team"];
const URGENCY=["morning_checkin","details","reminder_24h","regret","check","thank_you"];
/* "today", "tomorrow", "in 3 days", "2 days ago" */
function fromToday(date,today){
  const n=dayNumber(date)-dayNumber(today);
  return n===0?"today":n===1?"tomorrow":n===-1?"yesterday":n>0?"in "+n+" days":-n+" days ago";
}
/* What the rules need to know about one casting. */
function castingFacts(casting,S,now,index){
  const days=C.castingDays(casting,S,index), today=C.slDate(now), messages=index.messages.get(casting.id)||[];
  const latest=key=>messages.filter(m=>m.template_key===key).map(m=>m.sent_at).sort((x,y)=>new Date(x)-new Date(y)).pop();
  /* When we last asked for what this step waits for: the message or the move to the step, whichever is later. */
  const asked=[latest(casting.stage==="auditioning"?"self_tape":"availability"),casting.stage_at].filter(Boolean).map(t=>C.slDate(t)).sort().pop()||null;
  return {days,today,messages,latest,
    first:days.length?days[0].date:null, last:days.length?days[days.length-1].date:null,
    nextDay:days.find(d=>d.date>=today)||null,
    moved:casting.stage_at?C.slDate(casting.stage_at):null, asked,
    answered:index.answers.has(casting.id),
    unticked:C.CHECKS.filter(k=>!S.casting_checks.has(casting.id+"|"+k))};
}
/* Everything one casting needs today, most urgent first, put-off rows included (snoozed: true). */
function dueActions(casting,S,now,index){
  if(!casting.role_id&&!casting.stage_at)return [];   // imported past work
  if(C.isErased(S.actors.get(casting.actor_id)))return [];
  const production=S.productions.get(casting.production_id), stage=casting.stage;
  if(!production)return [];
  const f=castingFacts(casting,S,now,index), T=f.today, out=[];
  /* since: the date it's counted from. Within a kind, the earliest comes first. */
  const add=(what,group,text,since,template,day)=>{
    const snooze=S.casting_snoozes.get(casting.id+"|"+what);
    out.push({what,text,group,template:template||null,day_id:day?day.id:null,snoozed:!!snooze&&T<snooze.until,
      sort:[GROUPS.indexOf(group),Math.max(0,URGENCY.indexOf(what)),since,day&&day.call_time||""].join("|")});
  };
  /* Sent for this day on the right date. If the day moves after that, it's needed again. */
  const sentToday=(key,day)=>f.messages.some(m=>m.template_key===key&&m.day_id===day.id&&C.slDate(m.sent_at)===T);
  const called=(day,when)=>(day.kind==="rehearsal"?"Rehearsal ":"Shooting ")+when+(day.call_time?", "+clock(day.call_time):"");
  const firstDay=()=>"First day "+(f.first<T?"was ":"is ")+fromToday(f.first,T);
  const inShoot=C.inShoot(casting,production);

  if(stage==="not_selected"&&casting.leave_reason==="not_chosen"){
    const last=f.latest("regret");
    if(!last||(casting.stage_at&&new Date(last)<new Date(casting.stage_at)))
      add("regret","now","Tell them they weren't selected."+(f.moved?" Decided "+fromToday(f.moved,T):""),f.moved||"","regret");
  }
  if(stage==="wrapped"||(isCast(stage)&&production.status!=="cancelled")){   // a cancelled shoot may never have happened
    const shoots=shootDays(f.days), lastShoot=shoots.length?shoots[shoots.length-1].date:null;
    if(lastShoot&&T>=lastShoot&&T<C.addDays(lastShoot,7)&&!f.latest("thank_you"))
      add("thank_you","now","Say thank you. The last shoot day "+(lastShoot===T?"is ":"was ")+fromToday(lastShoot,T),lastShoot,"thank_you");
  }
  if(!isOver(production)){
    if(stage==="contacted"&&!f.answered&&f.asked&&T>=C.addDays(f.asked,2))
      add("availability","waiting","Chase availability. Asked "+fromToday(f.asked,T),f.asked,"availability");
    /* A follow-up sent since the move to this step gives them 3 days. */
    const chased=f.latest("tape_followup"), waiting=!!chased&&(!casting.stage_at||new Date(chased)>=new Date(casting.stage_at))&&T<C.addDays(C.slDate(chased),3);
    if(stage==="auditioning"&&!casting.tape_received&&!waiting){
      if(casting.tape_due){if(T>casting.tape_due)add("tape","waiting","Chase the tape. It was due "+fromToday(casting.tape_due,T),casting.tape_due,"tape_followup");}
      else if(f.asked&&T>=C.addDays(f.asked,3))add("tape","waiting","Chase the tape. Asked "+fromToday(f.asked,T),f.asked,"tape_followup");
    }
    if(stage==="selected"&&f.moved&&T>=C.addDays(f.moved,2))add("offer","team","Settle the offer. Selected "+fromToday(f.moved,T),f.moved);
    const checks=f.unticked.filter(k=>k!=="location");
    if(stage==="confirmed"&&checks.length&&f.first&&T>=C.addDays(f.first,-7)&&T<=f.last)
      add("check","now","Still missing: "+checks.map(C.checkLabel).join(", ")+". "+firstDay(),f.first);
    if(inShoot&&f.unticked.includes("location")){
      const {told,day}=C.detailsOwed(casting,S,now,index), over=!!f.last&&T>f.last;
      if(told&&!over)add("details","now","Tell them about the change. The shoot details they have are out of date",day?day.date:f.nextDay?f.nextDay.date:"","shoot_details",day);
      else if(f.first&&!over&&T>=C.addDays(f.first,-3))add("details","now","Send the shoot details. "+firstDay(),f.nextDay.date,"shoot_details",f.nextDay);
    }
    if(inShoot)f.days.forEach(d=>{
      if(d.date===C.addDays(T,1)&&!sentToday("reminder_24h",d))add("reminder_24h","now","24-hour reminder. "+called(d,"tomorrow"),d.date,"reminder_24h",d);
      if(d.date===T&&!sentToday("morning_checkin",d))add("morning_checkin","now","Morning check-in. "+called(d,"today"),d.date,"morning_checkin",d);
    });
  }
  return out.sort((x,y)=>x.sort<y.sort?-1:x.sort>y.sort?1:0);
}
/* What comes next when nothing is due yet, or null. */
function upcoming(casting,S,now,index){
  const production=S.productions.get(casting.production_id);
  if(!production||isOver(production))return null;
  const f=castingFacts(casting,S,now,index), T=f.today;
  const next=(what,text,template,day)=>({what,text,due:false,template:template||null,day_id:day?day.id:null});
  switch(casting.stage){
    case "shortlisted":return next("contact","Ask if they're available","availability");
    case "contacted":return f.answered?next("answered","They've replied: choose the next step"):next("availability","Waiting to hear if they're available","availability");
    case "auditioning":return casting.tape_received?next("review_tape","Tape received: review it")
      :next("tape",!casting.tape_due?"Waiting for the tape":casting.tape_due<T?"Waiting for the tape. It was due "+fromToday(casting.tape_due,T):"Tape due "+fromToday(casting.tape_due,T),"tape_followup");
    case "selected":return next("offer","Settle the offer");
    case "confirmed":case "ready":{
      if(f.last&&f.last<T)return next("wrap","The shoot is done: move to Wrapped");
      const checks=f.unticked.filter(k=>k!=="location");
      if(casting.stage==="confirmed"&&checks.length)return next("check","Still missing: "+checks.map(C.checkLabel).join(", "));
      if(f.unticked.includes("location"))return next("details","Shoot details still to send","shoot_details",f.nextDay);
      if(casting.stage==="confirmed")return next("ready","All checks done: move to Ready to shoot");
      const day=f.days.find(d=>d.date>C.addDays(T,1));
      return day?next("reminder_24h","24-hour reminder on "+longDate(C.addDays(day.date,-1)),"reminder_24h",day):null;
    }
  }
  return null;
}
/* What a casting needs next, for its row on the board: the most urgent thing due now, or else (due: false) one that was
   put off, or what comes next. null when there's nothing. A reminder is never next while the shoot details are still to be sent,
   even if they were put off: it would reach the actor first. For many rows, make one C.castingIndex(S) and pass it to each. */
C.nextAction=function(casting,S,now,index){
  if(C.isErased(S.actors.get(casting.actor_id)))return null;
  index=index||C.castingIndex(S);
  const all=dueActions(casting,S,now,index), first=all.find(x=>!x.snoozed)||all[0];
  const a=first&&first.what==="reminder_24h"&&all.find(x=>x.what==="details")||first;
  return a?{what:a.what,text:a.text,due:!a.snoozed,template:a.template,day_id:a.day_id}:upcoming(casting,S,now,index);
};
/* The to-do list: a row for each thing each casting needs today, most urgent first. sort puts rows in the same order. */
C.todo=function(S,now){
  const name=r=>String((S.actors.get(r.casting.actor_id)||{}).full_name||"");
  const index=C.castingIndex(S);
  return vals(S.castings).flatMap(casting=>dueActions(casting,S,now,index).filter(a=>!a.snoozed)
    .map(({what,text,group,template,day_id,sort})=>({casting,what,text,group,template,day_id,sort})))
    .sort((x,y)=>x.sort<y.sort?-1:x.sort>y.sort?1:name(x).localeCompare(name(y)));
};
})();
