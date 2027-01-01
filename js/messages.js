/* Cassey's messages: the panel that fills a template and opens it in WhatsApp or the person's own email, and the Templates
   screen. Cassey never sends anything itself, and only "Yes, sent" is recorded: which template, to whom and when, never the
   words. Who a message goes to comes from C.contactFor and nowhere else, so a child's message always goes to a guardian. */
(function(){
"use strict";
const {S,DNC_REFUSED}=CStore, App=CApp, esc=C.esc;
const {txt,safeUrl,fmtPhone}=App.kit;
const {rows,isPast,actorName,shortDate,itemName,inp,sel,area,formTag,problemLine,drawPanel,drawLater,redrawPart,touched,focusOn,nothingTyped,openSub,
  GONE,need,plain,waiting,alone,saving,saveChanges,readAgain,freshen}=CCasting.kit;
const GROUPS=[["Casting",["availability","self_tape","tape_followup","regret"]],["Shoot",["shoot_details","payment","reminder_24h","morning_checkin","thank_you"]]];
const LATER=["Profile form link","Document to sign"];
const CHANNELS={whatsapp:"WhatsApp",email:"Email"};
/* These are about one day, and these say the actor has the part. */
const ONE_DAY=["shoot_details","reminder_24h","morning_checkin"], HAS_PART=["shoot_details","payment","reminder_24h","morning_checkin","thank_you"];
const templatesIn=keys=>keys.map(k=>CStore.templates().find(t=>t.key===k)).filter(Boolean);
const today=()=>C.slDate(new Date());
/* The open message, or null: an old button can still be pressed just after the panel has closed. */
const openMsg=()=>{const s=App.ui.sub;return s&&s.kind==="message"?s:null;};
const ERASED="This actor has been erased, so there is nobody to message.";
const LOST="Someone else has just removed this, or something chosen here. The message wasn't recorded in Cassey.";

/* ---------- the message panel ----------
   App.ui.sub is {kind:"message", id, actorId, template, dayId, channel, many, opener, row} while it's open. id: the casting, or null
   until one is chosen; many: there is more than one to choose from; opener: the button to go back to; row: on the To do screen,
   the row it was opened from. Also:
   opened, once Open was pressed and until they say whether they sent it: the row to record, with name, who it was for;
   check: "busy" while the latest details are read, "failed" if they couldn't be; drawn: what the panel last showed;
   gone: "Yes, sent" couldn't be recorded, because the casting or the day was removed; html: the panel as last drawn;
   changed: the details are no longer what the edited words were based on; restarted: they were thrown away; problem. */
/* The castings a message could be about: those in a current production, and any that still need something. */
const currentOf=actorId=>rows("castings",c=>{
  const p=S.productions.get(c.production_id), next=p&&isPast(p)&&C.nextAction(c,S,new Date());
  return c.actor_id===actorId&&!!p&&!C.isErased(S.actors.get(actorId))&&(!isPast(p)||!!next&&next.due);
});
const roleOf=c=>S.production_roles.get(c.role_id)||{};
const castingLabel=c=>[roleOf(c).name||c.role_name||"No role yet",(S.productions.get(c.production_id)||{}).title].filter(Boolean).join(", ");
/* The days a message could be about. A reminder says "tomorrow" and a check-in "today", so only that day will do. */
function daysFor(c,key){
  const T=today(), all=C.castingDays(c,S);
  return all.filter(d=>key==="reminder_24h"?d.date===C.addDays(T,1):key==="morning_checkin"?d.date===T:d.date>=T);
}
const detailsOwed=c=>C.detailsOwed(c,S,new Date());
/* What the actor has had about a day already: " (sent before)", or that it's no longer right. */
function sentLabel(c,d){
  const {changed,unsent}=detailsOwed(c);
  return changed.some(x=>x.id===d.id)?" (changed since it was sent)":unsent.some(x=>x.id===d.id)?"":" (sent before)";
}
/* With several days, "[Day], [Date], [Call time]" would mix them up. So wording that uses any of these is about one day too. */
const isOneDay=t=>ONE_DAY.includes(t.key)||/\[(Day|Call time|Location|Location link|Duration)\]/.test([t.subject,t.body,t.body_guardian].join(" "));
/* A press on one of these opens the place where the gap can be filled: kind and id say which form (see fix). */
const fixLink=(kind,id,href,label)=>'<a href="'+esc(href)+'" data-act="msg-fix" data-kind="'+kind+'" data-id="'+esc(id)+'">'+esc(label)+'</a>';
const actorLink=(kind,a,label)=>fixLink(kind,a.id,"#actor-"+a.id+(kind==="guardian"?"":"/edit"),label);
/* What to say about each gap that fillTemplate names, as HTML. */
function gapHtml(label,{a,c,day,place,to}){
  const edit="#production-"+c.production_id+"/edit", theDay=()=>day?" "+fixLink("day",day.id,edit,"Open "+itemName("day",day)):"";
  const role=()=>c.role_id?" "+fixLink("role",c.role_id,edit,"Open "+roleOf(c).name):"";
  switch(label){
    case "Call time":return "Add the call time first."+theDay();
    case "Duration":return "Add how long the day is first."+theDay();
    case "Location":return "Choose the location first."+theDay();
    case "Location link":return place?"Add the map link first. "+fixLink("place",place.id,edit,"Open "+place.name):"";   // no place: Location says so
    case "Costume":return "Add the costume first."+role();
    case "Character":return "Give them a role on the board first. "+fixLink("board",c.id,"#production-"+c.production_id,"Open the board");
    case "Date":return "Add a day for this role first. "+fixLink("days",c.production_id,edit,"Open the days");
    case "Production":return "Give the production a title first. "+fixLink("days",c.production_id,edit,"Open it");
    case "Tape due date":return "Add the date you need the tape by first.";   // its box is in the panel
    case "Name":case "Guardian's name":{
      const g=to.guardian&&to.ok&&guardianOf(a,to);
      return g?"The guardian's name is missing. "+fixLink("guardian-name",g.id,"#actor-"+a.id,"Add their name"):to.ok?"The actor's name is missing. "+actorLink("contact",a,"Open the profile"):"";
    }   // nobody to write to is said already
    case "Actor's name":return "The actor's name is missing. "+actorLink("contact",a,"Open the profile");
    case "Your name":return "Your account has no name yet. Ask the admin to add it.";
    default:return "The wording needs putting right ("+esc(label)+"). ";
  }
}
const guardiansOf=a=>rows("guardians",g=>g.actor_id===a.id);
/* The guardian contactFor chose. It gives no id, so this asks it about each one alone. */
const guardianOf=(a,to)=>guardiansOf(a).find(g=>JSON.stringify(C.contactFor(a,[g]))===JSON.stringify(to));
/* The guardian whose number can't be dialled, which contactFor leaves out: it is there, but it needs its country code. */
const undialled=(a,to)=>{const g=to.ok?guardianOf(a,to):guardiansOf(a).find(x=>txt(x.phone));return to.guardian&&!to.phone&&g&&txt(g.phone)?g:null;};
const phoneLink=(a,g)=>fixLink("guardian-phone",g.id,"#actor-"+a.id,"Correct the number");
/* Why this channel can't be used for them, as HTML, or "". */
function channelGap(kind,{a,to,name}){
  const whose=to.guardian?to.name||"the guardian":name, bad=undialled(a,to);
  if(kind==="email")return to.email?"":esc("There is no email address for "+whose+".")+(to.guardian?"":" "+actorLink("contact",a,"Add one"));
  return C.waLink(to.phone,"")?"":esc(to.phone||bad?"The phone number for "+whose+" needs its country code before WhatsApp can use it.":"There is no phone number for "+whose+".")+
    " "+(bad?phoneLink(a,bad):to.guardian?actorLink("guardian",a,"Add guardian"):actorLink("contact",a,to.phone?"Put it right":"Add one"));
}
/* Things worth knowing before sending. They don't stop anyone. */
function cautions({a,c,t,to,name,owed}){
  const out=[], wait=c.stage!=="confirmed"&&c.stage!=="ready"&&c.stage!=="wrapped";
  if(!to.guardian&&C.age(a.dob)===null)out.push("Age unknown. Check they are 18 or over before you send.");
  if(a.standing==="dnc")out.push(CStore.can("decide_dnc")?"This actor is marked Do not cast.":DNC_REFUSED);
  if(HAS_PART.includes(t.key)&&wait)out.push(name+" isn't confirmed yet, and this message says they have the part.");
  if(owed&&owed.gone&&!S.casting_checks.has(c.id+"|location"))out.push(name+" was sent details for a day they aren't needed on any more. If they don't know yet, say so in this message.");
  if(t.key==="regret"&&c.stage!=="not_selected")out.push(name+" is still at "+C.stageLabel(c.stage)+" on the board. If they haven't got the part, move them to Not selected first.");
  if(t.key==="regret"&&c.stage==="not_selected"&&c.leave_reason!=="not_chosen")out.push(name+" left the casting themselves, so they don't need this message.");
  if(t.key==="thank_you"){
    const last=C.castingDays(c,S).filter(d=>d.kind==="shoot").pop();
    if(last&&last.date!==today())out.push("This says today, but their last shoot day "+(last.date<today()?"was ":"is ")+shortDate(last.date)+". Change the words if you need to.");
  }
  if(usesTape(t)&&c.tape_due&&c.tape_due<today())out.push("The date for the tape has gone. Give them a new one below, or change the words.");
  return out;
}
/* Who it goes to, by the full name for an actor: to.name is only what the message calls them. */
const recipient=({a,to})=>to.guardian?to.name:txt(a.full_name);
const usesTape=t=>/\[Tape due\]/.test([t.subject,t.body,t.body_guardian].join(" "));
/* Everything the panel shows, worked out from the newest data each time it's drawn and again when Open is pressed.
   blocks: why it can't be opened yet, as HTML. key: the same for as long as nothing that matters has changed. */
function view(sub){
  const a=S.actors.get(sub.actorId)||{}, c=sub.id?S.castings.get(sub.id):null, t=templatesIn([sub.template])[0]||null;
  const v={a,c,t,name:a.full_name||"An actor",to:C.contactFor(a,S.guardians),blocks:[],notes:[],days:[]};
  if(!c||!t)return v;
  const p=S.productions.get(c.production_id)||{}, one=isOneDay(t);
  if(one)v.days=daysFor(c,t.key);
  /* shoot details: the day that changed, or one they haven't been sent. If something changed and nothing shows which day it was
     about, the sender chooses: the wrong day would leave the actor with the old details. */
  const owed=v.owed=t.key==="shoot_details"?detailsOwed(c):null, unclear=!!owed&&owed.told&&!owed.day&&!S.casting_checks.has(c.id+"|location");
  v.day=v.days.find(d=>d.id===sub.dayId)||owed&&owed.day||!unclear&&v.days[0]||null;
  v.place=v.day&&S.locations.get(v.day.location_id)||null;
  const {day,place}=v, dates=one?day?[day.date]:[]:[...new Set(daysFor(c,t.key).map(d=>d.date))];
  const f=C.fillTemplate(t,{guardian:v.to.guardian,name:v.to.name,actor:a.full_name,your_name:S.me&&S.me.name,character:roleOf(c).name||c.role_name,production:p.title,
    dates,call_time:day&&day.call_time,hours:day&&day.hours,location:place&&place.name,location_link:place&&safeUrl(place.map_link),costume:roleOf(c).costume,tape_due:c.tape_due});
  Object.assign(v,{subject:f.subject,text:f.text});
  const bad=undialled(a,v.to);
  if(!v.to.ok)v.blocks.push(bad?"The guardian's phone number needs its country code. "+phoneLink(a,bad):esc(v.to.why)+" "+(v.to.guardian?actorLink("guardian",a,"Add guardian"):actorLink("contact",a,"Open the profile")));
  else{
    v.blocks.push(channelGap(sub.channel,v));
    v.notes.push(channelGap(sub.channel==="email"?"whatsapp":"email",v));
  }
  if(C.dobUnclear(a))v.blocks[v.to.ok?"push":"unshift"]("Check the date of birth. It doesn't give an age, so Cassey treats them as a child. "+actorLink("dob",a,"Open the profile"));
  const noDay=one&&!day&&(v.days.length?"Choose which day this message is about."
    :{reminder_24h:"This is for the day before, and none of their days is tomorrow.",morning_checkin:"This is for the day itself, and none of their days is today."}[t.key]);
  if(noDay)v.blocks.push(noDay);
  const ofDay=["Call time","Duration","Location","Location link"].concat(noDay?["Date"]:[]);   // with no day at all, that is what's missing
  if(one&&!day&&!noDay&&!f.missing.includes("Date"))f.missing.unshift("Date");
  f.missing.filter(m=>day||!one||!ofDay.includes(m)).forEach(m=>{
    const text=gapHtml(m,v);if(!text)return;
    v.blocks.push(/^(Unknown|Stray|Message)/.test(m)?text+fixLink("wording",t.key,"#templates","Open Templates"):text);
  });
  v.blocks=v.blocks.filter(Boolean);v.notes=v.notes.filter(Boolean);
  v.key=JSON.stringify([v.to,v.subject,v.text,v.blocks]);
  return v;
}
/* The words are kept through a redraw by their field's name. So it changes with whoever they're for and what they're about, and
   words written to an actor never end up in a message to a guardian. */
const wordsName=(sub,v)=>["words",sub.id,v.t.key,v.day?v.day.id:"",v.to.guardian?"guardian":"actor"].join("-");
/* Compares with the panel on screen, about to be drawn again. */
function noteChanges(sub,v){
  const form=App.root.querySelector('[data-form="message"]'), had=form&&form.querySelector("textarea");
  if(had&&touched(form).length&&sub.drawn!==undefined&&sub.drawn!==v.key){
    if(had.name===wordsName(sub,v))sub.changed=sub.changed||sub.filled!==v.subject+v.text;else{sub.restarted=true;sub.changed=false;}
  }
  sub.drawn=v.key;sub.filled=v.subject+v.text;
}
function panelHtml(sub){
  const v=view(sub), {a,c,t,to}=v;
  const wrap=html=>'<div class="cpanel msgpanel" data-panel="message" role="group" aria-label="'+esc("Message about "+v.name)+'">'+html+problemLine(sub)+'</div>';
  const close='<button type="button" data-act="sub-cancel">Close</button>';
  if(sub.gone||sub.id&&!c)return wrap('<p class="warn" role="alert">'+(sub.gone||sub.opened?LOST:GONE)+'</p><div class="factions">'+close+'</div>');
  if(C.isErased(a||S.actors.get(sub.actorId)))return wrap('<p class="warn" role="alert">'+ERASED+'</p><div class="factions">'+close+'</div>');
  const all=sub.many?currentOf(sub.actorId):[];
  if(!c&&!all.length)return wrap("<p>"+esc(v.name)+" isn't up for a role in a current production. Add them to a production first.</p>"+'<div class="factions">'+close+'</div>');
  const pick=(k,label,opts,cur)=>sel(k,label,opts,cur,' data-change="msg-pick"');
  const picks='<div class="mpicks">'+(all.length?pick("msg_casting","Which role is this about?",[["","Choose…"]].concat(all.map(x=>[x.id,castingLabel(x)])),sub.id):"")+
    pick("msg_template","Template",[["","Choose…"]].concat(templatesIn(GROUPS.flatMap(g=>g[1])).map(x=>[x.key,x.label])),t&&t.key)+
    (v.days.length?pick("msg_day","Day",(v.day?[]:[["","Choose…"]]).concat(v.days.map(d=>[d.id,itemName("day",d)+(v.owed?sentLabel(c,d):"")])),v.day?v.day.id:""):"")+'</div>';
  if(!c||!t)return wrap(picks+'<div class="factions">'+close+'</div>');
  noteChanges(sub,v);
  const via=sub.channel==="email"?to.email:fmtPhone(C.waLink(to.phone,"")?to.phone:"");
  const who=to.ok?'<p class="mto">To <strong>'+esc(recipient(v)||"no name yet")+'</strong>'+esc((to.guardian?", guardian of "+v.name:to.name!==recipient(v)?", known as "+to.name:"")+(via?" · "+via:""))+'</p>':"";
  const mail=sub.channel==="email";
  const seg='<div class="seg" role="group" aria-label="Send with">'+Object.entries(CHANNELS).map(([k,l])=>'<button type="button" data-act="msg-channel" data-kind="'+k+'" aria-pressed="'+(k===sub.channel)+'">'+l+'</button>').join("")+'</div>';
  const checking=sub.check==="busy"?'<p class="muted" role="status">Checking for the latest details…</p>'
    :sub.check?'<p class="mgap">Couldn\'t check for the latest details. <button type="button" class="linkish" data-act="msg-check">Check again</button></p>':"";
  const warn=cautions(v).concat(sub.changed?"The details have changed since you edited this. Check your words, or start again.":[],
    sub.restarted?"Who this goes to, or what it's about, has changed, so the message was started again.":[],
    sub.opened&&sub.opened.about!==v.key?"The details have changed since you opened this. It may need sending again.":[]);
  if(mail)Promise.resolve().then(noteLength);   // once what was typed is back in its box
  const name=wordsName(sub,v), off=v.blocks.length||sub.check;
  return wrap(who+warn.map(x=>'<p class="warn">'+esc(x)+'</p>').join("")+picks+
    v.blocks.map(x=>'<p class="mgap">'+x+'</p>').join("")+checking+
    (usesTape(t)?formTag("tapedue","mdate")+inp(c,"tape_due","When do you need the tape by?","date")+'<button type="button" data-act="tape-due-save">Save date</button><span class="form-error" role="alert"></span></form>':"")+
    seg+v.notes.map(x=>'<p class="muted small">'+x+'</p>').join("")+
    formTag("message","mform")+'<label'+(mail?"":" hidden")+'>Subject<input name="subject-'+esc(name)+'" value="'+esc(v.subject)+'"></label>'+
      '<label>Message<textarea name="'+esc(name)+'" rows="11">\n'+esc(v.text)+'</textarea></label>'+(mail?'<p class="warn mlong" role="status" hidden></p>':"")+(sub.changed?'<button type="button" class="linkish" data-act="msg-restart">Start again from the template</button>':"")+'</form>'+
    '<div class="factions"><button type="button" class="'+(mail?"primary":"wab")+'" data-act="msg-open"'+(off?" disabled":"")+'>Open '+(mail?"email":"WhatsApp")+'</button>'+close+'</div>'+
    (sub.opened?'<div class="msent"><p class="notice" tabindex="-1"><strong>Did you send it?</strong> '+esc(CHANNELS[sub.opened.row.channel]+" to "+sub.opened.name)+
        (S.mode==="live"?"":'<br>This is the demo, so nothing was opened and nobody gets a message. Choose Yes, sent to see what happens next.')+'</p>'+
      '<div class="factions"><button type="button" class="primary" data-act="msg-yes">Yes, sent</button><button type="button" data-act="msg-no">Not sent</button></div></div>':""));
}
/* Many email apps on Windows take a link of about 2,000 characters and can cut off the rest without a word. Each Sinhala or
   Tamil letter takes nine of them. */
const LONG_LINK=2000;
function noteLength(){
  const sub=openMsg(), form=App.root.querySelector('[data-form="message"]'), out=form&&form.querySelector(".mlong");
  if(!sub||!out)return;
  const {to}=view(sub), long=C.mailLink(to.email,form.querySelector("input").value,form.querySelector("textarea").value).length>LONG_LINK;
  if(out.hidden!==long)return;   // as it was
  out.hidden=!long;out.textContent=long?"This message is too long for some email apps, which may cut off the end. Check that all of it is there before you send it.":"";
}
document.addEventListener("input",e=>{if(e.target.closest&&e.target.closest('[data-form="message"]'))noteLength();});
/* Opens the panel for one casting, or for an actor's only current one, or else asks which. Any screen with this casting or actor
   on it shows the panel by calling CCasting.messageFor or messageTo where it should be. */
function compose({actorId,castingId,dayId,template,channel,opener,row}){
  const c=castingId&&S.castings.get(castingId), all=c||castingId?[]:currentOf(actorId), only=all.length===1?all[0]:null;
  const actor=c?c.actor_id:actorId, to=C.contactFor(S.actors.get(actor),S.guardians);
  const sub={kind:"message",id:castingId||(only?only.id:null),actorId:actor,template:template||"",dayId:dayId||null,many:all.length>1,opener,row,
    channel:channel||usable(to),opened:null,check:S.mode==="live"?"busy":""};
  openSub(sub,'[data-panel="message"] [name]','[data-panel="message"] button');
  check(App.ui,sub);
}
const usable=to=>!C.waLink(to.phone,"")&&to.email?"email":"whatsapp";
/* A colleague may have changed the guardian, the date of birth or the call time since Cassey read them: Open stays off until
   they have been read again. The places are read too: a wrong map would send someone to the wrong place. */
async function check(ui,sub){
  if(S.mode!=="live")return;
  sub.check="busy";
  let read=false;
  try{read=await CStore.refreshCasting({lists:true,quiet:true});}catch(e){console.warn("Refresh failed:",e&&e.message||e);}
  sub.check=read?"":"failed";
  if(ui.sub===sub)drawLater(ui,()=>drawNews(sub));
}
/* On a profile only the panel is drawn again, and only if it shows something new, so nothing half typed elsewhere on the page is
   lost. A board is drawn whole, because its rows may have changed too. */
function drawNews(sub){
  const el=App.root.querySelector('.pmain>[data-panel="message"]');
  if(!el||App.ui.sub!==sub)return App.render();
  const was=sub.html, html=drawn(sub);
  if(html===was)return;
  redrawPart(el,html);
  Promise.resolve().then(noteLength);   // again: what was typed is only now back in its box
}
/* Back from WhatsApp, or from anywhere else. */
document.addEventListener("visibilitychange",()=>{
  const sub=openMsg();
  if(document.visibilityState==="visible"&&sub&&!sub.gone)check(App.ui,sub);
});
/* The link for what the panel shows, or an error saying why not. */
function linkFor(sub,v){
  const form=App.root.querySelector('[data-form="message"]'), tape=App.root.querySelector('[data-form="tapedue"]');
  need(!sub.check,"Still checking for the latest details. Try again in a moment.");
  need(form&&v.key===sub.drawn,"Something here has changed. Check the message, then open it again.");
  need(!v.blocks.length,"This message isn't ready to open yet.");
  need(!tape||!touched(tape).length,"Save the date for the tape first.");
  const text=form.querySelector("textarea").value, subject=form.querySelector("input").value, mail=sub.channel==="email";
  need(text.trim(),"Write the message first.");
  const left=C.PLACEHOLDERS.find(k=>((mail?subject:"")+text).includes("["+k+"]"));
  need(!left,"Fill in ["+left+"], or take it out.");
  return mail?C.mailLink(v.to.email,subject,text):C.waLink(v.to.phone,text);
}
/* WhatsApp gets its own tab, which can't reach this one; a mail link leaves this page where it is. The demo opens nothing: its
   numbers are invented, but each could be somebody's. */
function openLink(...a){if(S.mode==="live")window.open(...a);}
/* Records nothing. */
function openMessage(){
  const ui=App.ui, sub=openMsg();
  if(!sub||waiting("msg-open"))return;
  sub.problem="";
  try{
    const v=view(sub), link=linkFor(sub,v);
    CCasting.messages.openLink(link,...(sub.channel==="email"?["_self"]:["_blank","noopener"]));
    /* the id is made here, so that pressing Yes again after a lost connection can't record it twice */
    sub.opened={about:v.key,name:recipient(v),row:{id:CStore.uuid(),actor_id:v.c.actor_id,casting_id:v.c.id,day_id:v.day?v.day.id:null,template_key:v.t.key,channel:sub.channel,to_guardian:v.to.guardian,
      details_as_of:v.owed&&v.day&&v.day.details_changed_at||null}};   // so a change made before they press Yes isn't taken as sent
  }catch(e){sub.problem=plain(e);}
  drawPanel(ui,sub);
  if(!sub.problem)focusOn(".msent .notice");
}
/* "Yes, sent". The database ticks Location for shoot details, unless a changed day is still to be sent. The store does the same here. */
async function sentIt(){
  const ui=App.ui, sub=openMsg();
  if(!sub||!sub.opened||waiting("msg-yes"))return;
  const {row}=sub.opened, c=S.castings.get(row.casting_id);
  if(C.isErased(S.actors.get(row.actor_id)))return App.render();   // the panel says so, and nothing is kept about them
  await alone("msg-yes",async()=>{
    sub.problem="";
    try{await CStore.logMessage(row);}
    catch(e){
      if(e.code==="23505")return;   // the first try did arrive
      if(/^That (casting is for another actor|day is in another production)\.$/.test(e.message)||plain(e)===GONE){sub.gone=true;await readAgain();}
      else sub.problem=plain(e);
    }
  });
  if(sub.gone){
    if(ui!==App.ui||ui.sub!==sub)return App.toast(LOST,true);
    App.render();return focusOn('[data-panel="message"] [data-act="sub-cancel"]');
  }
  if(sub.problem)return drawPanel(ui,sub);
  const here=()=>focusOn(...(sub.opener?[sub.opener]:[]),'[data-casting="'+row.casting_id+'"] .cacts button');
  if(ui.sub===sub)ui.sub=null;
  if(ui===App.ui&&!ui.sub){App.render();here();}   // closed before the wait, so none of its buttons can be pressed
  const at=document.activeElement;
  await readAgain();
  /* The details cover one day, so the days still to send are named: a changed one, one never sent, and this one if it changed
     between opening the message and pressing Yes. */
  const left=row.template_key==="shoot_details"&&c?detailsOwed(c):null, still=left?daysFor(c,"shoot_details").filter(d=>left.changed.concat(left.unsent).some(x=>x.id===d.id)):[];
  const stale=still.find(d=>d.id===row.day_id), others=still.filter(d=>d!==stale), days=ds=>C.andList(ds.map(d=>shortDate(d.date)));
  const more=!still.length?"":(stale?"The details for "+days([stale])+" changed after that message was opened, so "+actorName(c)+" has the old ones. ":"")+
    (others.length?actorName(c)+" is also needed on "+days(others)+". ":"")+"Send the details for "+(still.length>1?"those days":"that day")+(stale?" again":" too")+": "+
    (sub.row?S.casting_checks.has(c.id+"|location")?"open the production's board, choose More, then Message.":"they are still on this list.":"choose More, then Message.");
  App.toast("Marked as sent."+(more?" "+more:""));
  if(ui!==App.ui||ui.sub)return;
  if(more)ui.notice={at:"cast",text:more};
  const free=[at,document.body].includes(document.activeElement);   // they haven't gone on to something else
  App.render();
  if(more)focusOn(".notice");else if(free)here();
}
/* Another role, message, day or channel. What was typed is about this one, so it's never thrown away without a word. */
function pick(el){
  const sub=openMsg(), {name,value}=el, again=()=>{App.render();focusOn('[name="'+name+'"]');};
  if(!sub)return;
  try{nothingTyped();}catch(e){again();throw e;}
  if(name==="msg_casting")Object.assign(sub,{id:value||null,dayId:null});
  if(name==="msg_template")Object.assign(sub,{template:value,dayId:null});
  if(name==="msg_day")sub.dayId=value||null;
  Object.assign(sub,{changed:false,restarted:false,problem:""});
  if(!drawAround(el,sub))again();
}
/* Draws the panel again but for the list that was changed. Each letter typed on a list that is closed is a change, and a list
   that is drawn again, or moved, forgets the letters before it and picks the wrong one. False when the list isn't there now. */
function drawAround(el,sub){
  const label=el.closest(".mpicks label");
  if(!label||!App.root.contains(label))return false;
  const fresh=document.createElement("template");fresh.innerHTML=drawn(sub);
  const same=fresh.content.querySelector('.mpicks [name="'+el.name+'"]');
  if(!same)return false;
  const swap=(keep,now)=>{
    [...keep.parentElement.childNodes].forEach(n=>{if(n!==keep)n.remove();});
    let end=false;
    [...now.parentElement.childNodes].forEach(n=>{if(n===now)end=true;else if(end)keep.parentElement.append(n);else keep.before(n);});
  };
  swap(label.parentElement,same.closest(".mpicks"));swap(label,same.closest("label"));
  return true;
}
function setChannel(el){
  const sub=openMsg();
  if(!sub)return;
  need(!sub.opened,"First say whether you sent the message.");
  Object.assign(sub,{channel:el.dataset.kind,problem:""});
  App.render();focusOn('[data-act="msg-channel"][data-kind="'+sub.channel+'"]');
}
const saveTapeDue=async(form,ui)=>{
  const sub=ui.sub, date=txt(form.elements.tape_due.value);
  need(date&&/^20\d\d-/.test(date)&&date>=today(),"Choose today or later.");
  await saveChanges("castings",sub.id,{tape_due:date});
  App.toast("Date saved.");
  if(ui===App.ui)App.render();
};
/* The profile's form for a new guardian, or the one for the details of a guardian already there. */
function guardianBox(kind,id){
  if(kind==="guardian")App.ui.guardianForm=true;else App.ui.guardianName=id;
  App.render();focusOn(kind==="guardian"?'[name="g_name"]':'[name="'+kind.replace("-","_")+'"]');
}
/* Goes to where the gap can be filled, with that form open. */
function fix(el){
  const {kind,id}=el.dataset;
  waiting("msg-fix");
  if(kind.startsWith("guardian")&&el.getAttribute("href")===App.current){   // on this page already: only another guardian's form has to close
    if(kind!=="guardian"&&App.ui.guardianName!==id)nothingTyped("guardianname");
    return guardianBox(kind,id);
  }
  nothingTyped();
  App.go(el.getAttribute("href"));
  if(kind==="day"||kind==="role"||kind==="place")return CCasting.act(kind+"-edit",{dataset:{id}});
  if(kind==="wording"&&CStore.can("edit_templates"))return act("template-edit",{dataset:{id}});
  if(kind.startsWith("guardian"))return guardianBox(kind,id);
  if(kind==="contact")return focusOn('[name="phones"]');
  if(kind==="dob")return focusOn('[name="dob"]');
}
const attr=(k,v)=>v?' data-'+k+'="'+esc(v)+'"':"";
/* The button that opens the panel for a casting: next is what C.nextAction or a C.todo row gives. "" when it has no message, or
   when it's a reminder for a day that isn't tomorrow yet. */
function button(c,next){
  if(C.isErased(S.actors.get(c.actor_id)))return "";
  let key=next&&next.template;
  if(key==="reminder_24h"&&!daysFor(c,key).length)return "";
  /* the instructions come before chasing: C.nextAction can't tell that they haven't been sent */
  if(key==="tape_followup"&&!next.due&&!next.group&&!rows("messages",m=>m.casting_id===c.id&&m.template_key==="self_tape").length)key="self_tape";
  const t=templatesIn([key])[0];if(!t)return "";
  const kind=usable(C.contactFor(S.actors.get(c.actor_id),S.guardians)), label=CHANNELS[kind];
  return '<button type="button" class="small'+(kind==="whatsapp"?" wab":"")+'" data-act="msg-compose"'+attr("id",c.id)+attr("template",key)+attr("day",next.day_id)+attr("kind",kind)+
    ' aria-label="'+esc(label+" about "+actorName(c)+": "+t.label)+'">'+label+'</button>';
}
/* What the profile's WhatsApp and Email buttons open. */
const menu=(actorId,kind)=>GROUPS.map(([g,keys])=>'<div class="mgroup">'+g+'</div><div class="mgrid">'+templatesIn(keys).map(t=>
    '<button type="button" role="menuitem" data-act="msg-compose"'+attr("actor",actorId)+attr("kind",kind)+attr("template",t.key)+'>'+esc(t.label)+'</button>').join("")+'</div>').join("")+
  '<div class="mgroup">Forms and documents</div><div class="mgrid">'+LATER.map(l=>'<button type="button" role="menuitem" disabled>'+l+'</button>').join("")+'</div><p class="soon">Forms and documents can\'t be sent from Cassey yet.</p>';
function composeFrom(el){
  const d=el.dataset, li=el.closest("[data-row]"), row=li?li.dataset.row:undefined;   // on the To do screen an actor can have two rows
  if(row)CCasting.todo.stillThere(row);
  App.ui.menu=null;
  compose({actorId:d.actor,castingId:d.id,dayId:d.day,template:d.template,channel:d.kind,row,
    opener:row?'[data-row="'+row+'"] [data-act="msg-compose"]':d.actor?'[data-act="msg-menu"][data-kind="'+d.kind+'"]':d.template?'[data-act="msg-compose"][data-id="'+d.id+'"][data-template="'+d.template+'"]':'[data-act="cast-more"][data-id="'+d.id+'"]'});
}

/* ---------- the Templates screen ---------- */
/* The first thing wrong with some wording, or "". */
function wrongIn(text){
  const [first]=C.fillTemplate({subject:"",body:text},{}).missing.map(m=>/^Unknown placeholder: (.*)/.exec(m)||/^Stray/.exec(m)).filter(Boolean);
  return !first?"":first[1]===undefined?"There is a square bracket on its own. Finish it, or take it out.":"Cassey doesn't know ["+first[1]+"]. Check how it's spelt, or take it out.";
}
function templatesScreen(){
  freshen(App.ui);
  const may=CStore.can("edit_templates"), sub=App.ui.sub, keys=GROUPS.flatMap(g=>g[1]);
  const one=t=>{
    const open=sub&&sub.kind==="template"&&sub.id===t.key;
    return '<li'+(open?' class="open"':"")+'><div class="dwhere"><strong>'+esc(t.label)+'</strong><div class="muted small">'+esc(t.subject)+'</div></div>'+
      (open?may?templateForm(t):templateText(t):'<div class="row-acts"><button type="button" class="linkish" data-act="template-edit" data-id="'+esc(t.key)+'" aria-label="'+(may?"Edit ":"Read ")+esc(t.label)+'">'+(may?"Edit":"Read")+'</button></div>')+'</li>';
  };
  return '<h1 class="page-title">Templates</h1><p class="tintro">The words Cassey starts each WhatsApp message and email with. Whoever sends one can still change it first.'+
    (may?"":" Changing them here needs the Edit templates permission.")+'</p><ul class="editlist templatelist">'+templatesIn(keys).map(one).join("")+'</ul>';
}
const templateText=t=>'<div class="cpanel">'+[["To the actor",t.body],["To a guardian, when the actor is under 18",t.body_guardian]].map(([l,x])=>'<h3>'+l+'</h3><p class="pre">'+esc(x)+'</p>').join("")+
  '<div class="factions"><button type="button" data-act="sub-cancel">Close</button></div></div>';
function templateForm(t){
  return formTag("template","subform")+inp(t,"subject","Subject (for email) *")+
    '<div class="grid2">'+area(t,"body","To the actor *",16)+area(t,"body_guardian","To a guardian, when the actor is under 18 *",16)+'</div>'+
    '<p class="muted small">Cassey fills these in: '+C.PLACEHOLDERS.map(k=>"["+k+"]").join(" ")+'. [Name] is whoever receives the message, and [Actor] is the actor.</p>'+
    (t.money?'<p class="warn">Leave amounts out of this one. The team confirms the fee separately.</p>':"")+
    '<p class="small" role="status"></p><div class="factions"><button type="button" class="primary" data-act="template-save">Save</button><button type="button" data-act="template-original">Put back the original</button>'+
    '<button type="button" data-act="sub-cancel">Cancel</button><span class="form-error" role="alert"></span></div></form>';
}
/* Only the boxes that were changed are sent, so an older copy here can't undo a colleague's change to the others. */
const saveTemplate=async(form,ui)=>{
  const sub=ui.sub, value=k=>form.elements[k].value.trim(), row={key:sub.id};
  [["subject","Give the email a subject."],["body","Write the message to the actor."],["body_guardian","Write the message to a guardian."]].forEach(([k,empty])=>{
    need(value(k),empty);
    const wrong=wrongIn(value(k));need(!wrong,wrong);
  });
  touched(form).forEach(x=>{row[x.name]=x.value.trim();});
  if(Object.keys(row).length>1)await CStore.save("templates",row);
  if(ui.sub===sub)ui.sub=null;
  App.toast("Template saved.");
  if(ui===App.ui){App.render();focusOn('[data-act="template-edit"][data-id="'+row.key+'"]');}
};
/* Fills the boxes only. Nothing is replaced until Save, so a wrong press loses nothing. */
function putBackOriginal(el){
  const form=el.form, t=window.CASSEY_TEMPLATES.find(x=>x.key===App.ui.sub.id);
  waiting("template-original");
  need(t,"There is no original for this one.");
  ["subject","body","body_guardian"].forEach(k=>{form.elements[k].value=t[k];});
  form.querySelector(".form-error").textContent="";
  form.querySelector("[role=status]").textContent="The original wording is back in the boxes. Press Save to use it.";
}

/* ---------- what board.js, casting.js and app.js call ---------- */
function act(name,el){
  const id=el&&el.dataset&&el.dataset.id, sub=openMsg();
  switch(name){
    case "msg-compose":return composeFrom(el);
    case "msg-open":return openMessage();
    case "msg-yes":return sentIt();
    case "msg-no":if(!sub||waiting(name))return;Object.assign(sub,{opened:null,problem:""});App.render();return focusOn('[data-act="msg-open"]');
    case "msg-channel":return setChannel(el);
    case "msg-check":{if(!sub)return;const done=check(App.ui,sub);App.render();return done;}
    case "msg-restart":{
      if(!sub)return;
      touched(App.root.querySelector('[data-form="message"]')).forEach(x=>{x.value=x.defaultValue;});
      sub.changed=false;App.render();return focusOn('[data-form="message"] textarea');
    }
    case "msg-fix":return fix(el);
    case "tape-due-save":return saving(el,saveTapeDue);
    case "template-edit":return openSub({kind:"template",id},'.templatelist .open [name]','.templatelist .open button');
    case "template-save":return saving(el,saveTemplate);
    case "template-original":return putBackOriginal(el);
  }
}
const change=el=>el.dataset.change==="msg-pick"?pick(el):undefined;
const drawn=sub=>sub.html=panelHtml(sub);
const panelIf=test=>{const sub=openMsg();return sub&&test(sub)?drawn(sub):"";};
Object.assign(CCasting,{
  compose,
  messageFor:castingId=>panelIf(sub=>sub.id===castingId),   // under a casting's row
  messageLost:()=>panelIf(sub=>!!sub.id&&!S.castings.has(sub.id)),   // when its row has gone, to say so
  messageTo:actorId=>panelIf(sub=>sub.actorId===actorId),   // on a profile
  messages:{act,change,button,menu,openLink,screen:templatesScreen}
});
})();
