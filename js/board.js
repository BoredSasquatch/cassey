/* Cassey's casting board: the actors up for each role of a production, moving them on, and adding and removing them. casting.js,
   loaded just before this file, draws the page around it and shares its helpers in CCasting.kit. */
(function(){
"use strict";
const {S,DNC_REFUSED}=CStore, App=CApp, esc=C.esc, andList=C.andList;
const {txt,plural,picture,pill,safeUrl,tapeUrl,mealChoices}=App.kit;
const {rows,byText,isPast,rolesOf,castOf,actorCount,actorName,shortDate,dateRun,roleMeta,roleNeeds,   // reading
  inp,sel,tickBox,formTag,formEnd,itemName,askPanel,problemLine,drawPanel,drawLater,touched,focusOn,nothingTyped,openSub,   // forms and the keyboard
  GONE,need,plain,waiting,alone,saving,saveChanges,noteTicks,readAgain,settle}=CCasting.kit;   // saving
const LEAVE={not_chosen:"Not chosen",declined:"They said no",unavailable:"Not available",dropped_out:"Dropped out"};
const ANSWERS={yes:"Free",no:"Not free",unsure:"Not sure"};

/* ---------- the casting board: a list of actors for each role ----------
   App.ui on this page: boardRole, the one role shown ("" for all, "none" for no role recorded); sub {kind:"cast", panel, id, from}
   is the one panel open under a row (panel: more, reason, missing, answers, tape, role, meal, photos or remove; from: the step
   it was opened at; for photos also: adding {at, of} during an upload, ask, the photo to be removed, and problem, what went wrong;
   for meal: seen, the answers it was opened with, and newer, true once a colleague has changed them since);
   notice {at:"cast", text}. A row's buttons carry data-id, the casting, and data-from, the step the row was showing. */
const roleName=c=>c.role_id&&S.production_roles.has(c.role_id)?S.production_roles.get(c.role_id).name:"";
const isDnc=c=>(S.actors.get(c.actor_id)||{}).standing==="dnc";
/* move_casting lets anyone move a Do not cast actor off the board, but nowhere else. */
const mayMove=(c,to)=>!isDnc(c)||CStore.can("decide_dnc")||to==="not_selected"||to==="wrapped";
const untickedOf=c=>C.CHECKS.filter(k=>!S.casting_checks.has(c.id+"|"+k));
/* What every row looks up, worked out once each time the board is drawn. last: each casting's latest move. */
function boardFacts(){
  const last=new Map();
  S.casting_events.forEach(e=>{const had=last.get(e.casting_id);if(!had||new Date(e.at)>=new Date(had.at))last.set(e.casting_id,e);});
  return {index:C.castingIndex(S),last,now:new Date()};
}
function boardHtml(p,roles){
  const facts=boardFacts(), noRole=castOf(p,null), out=c=>c.stage==="not_selected";
  const opts=roles.map(r=>[r.id,r.name]).concat(noRole.length?[["none","No role recorded"]]:[]);
  const only=opts.some(o=>o[0]===App.ui.boardRole)?App.ui.boardRole:"", shown=id=>!only||only===id;
  const left=rows("castings",c=>c.production_id===p.id&&out(c)&&shown(c.role_id||"none")).sort((x,y)=>actorName(x).localeCompare(actorName(y)));
  const chip=([v,l])=>'<label class="chip"><input type="radio" name="board_role" data-change="board-role" value="'+esc(v)+'"'+(v===only?" checked":"")+'><span>'+esc(l)+'</span></label>';
  return CCasting.messageLost()+(opts.length>1?'<div class="chips" role="radiogroup" aria-label="Roles to show">'+[["","All roles"]].concat(opts).map(chip).join("")+'</div>':"")+
    roles.filter(r=>shown(r.id)).map(r=>roleSection(p,r,facts)).join("")+
    (noRole.some(c=>!out(c))&&shown("none")?'<section class="role"><header><h2>No role recorded</h2><span class="muted">'+plural(actorCount(noRole.filter(c=>!out(c))),"actor","actors")+'</span></header>'+castSlot(p,null,facts)+'</section>':"")+
    (left.length?'<section class="role nsel"><header><h2>Not selected</h2></header><ul class="tl">'+left.map((c,i)=>castRow(p,c,i,facts)).join("")+'</ul></section>':"");
}
function roleSection(p,r,facts){
  const line=(label,v)=>v?'<p class="rline"><span class="muted">'+label+'</span> '+esc(v)+'</p>':"";
  return '<section class="role"><header><h2>'+esc(r.name)+'</h2><span class="muted">'+esc(roleMeta(r))+'</span><a class="slink" href="#production-'+esc(p.id)+'/sheet-'+esc(r.id)+'"'+labelled("Shortlist sheet for "+r.name)+'>Shortlist sheet</a></header>'+
    line("Needs",roleNeeds(r))+line("About",r.description)+line("Look",r.look)+line("Costume",r.costume)+castSlot(p,r,facts)+'</section>';
}
/* The castings of one role, furthest along first, or with role null, those with no role recorded. Without Not selected. */
function inOrder(p,role){
  const far=c=>C.STAGES.indexOf(c.stage);
  return castOf(p,role).filter(c=>c.stage!=="not_selected").sort((x,y)=>far(y)-far(x)||actorName(x).localeCompare(actorName(y)));
}
function castSlot(p,role,facts){
  const cast=inOrder(p,role);
  return '<div class="cast" data-cast="'+(role?esc(role.id):"")+'">'+(cast.length?'<ul class="tl">'+cast.map((c,i)=>castRow(p,c,i,facts)).join("")+'</ul>'
    :'<p class="muted">No actors yet.'+(isPast(p)?"":' <button type="button" class="linkish" data-act="actors-add" data-role="'+esc(role.id)+'">Add actors</button>')+'</p>')+'</div>';
}
/* "today", "yesterday" or the date, in Sri Lanka */
function dayText(at,now){
  const d=C.slDate(at), today=C.slDate(now);
  return d===today?"today":d===C.addDays(today,-1)?"yesterday":"on "+shortDate(d);
}
/* "Possible clash: also chosen for Pretend Tea Advert on Tue 12 Jan." */
function clashText(c){
  const by=new Map();
  C.clashes(c,S).forEach(x=>by.set(x.production,(by.get(x.production)||[]).concat({date:x.date})));
  return by.size?"Possible clash: also chosen for "+andList([...by].map(([p,days])=>p.title+" on "+dateRun(days)))+".":"";
}
function answersText(c,index){
  const days=C.castingDays(c,S,index);
  return Object.entries(ANSWERS).map(([v,l])=>{const some=days.filter(d=>(S.casting_days.get(c.id+"|"+d.id)||{}).answer===v);return some.length?l+" "+dateRun(some):"";}).filter(Boolean).join(" · ");
}
const aimed=c=>' data-id="'+esc(c.id)+'" data-from="'+esc(c.stage)+'"';
/* Only their name is left, so their row has nothing to press. */
const erased=c=>!!c&&C.isErased(S.actors.get(c.actor_id)), ERASED="This actor has been erased, so nothing was changed.";
/* One actor's row. Its parts share v, what the row is about: the casting (c), its production (p) and actor (a), and what is worked
   out from them. */
function castRow(p,c,i,{index,last,now}){
  const sub=App.ui.sub, v={p,c,index,now,erased:erased(c),a:S.actors.get(c.actor_id)||{},name:actorName(c),out:c.stage==="not_selected",
    left:untickedOf(c).length,moved:last.get(c.id),next:C.nextAction(c,S,now,index),open:!!sub&&sub.kind==="cast"&&sub.id===c.id};
  return '<li data-casting="'+esc(c.id)+'" data-panel="row">'+picture(v.a,"thumb cthumb t"+(i%3))+
    rowName(v)+rowStep(v)+rowNext(v)+rowButtons(v)+
    (isDnc(c)&&!CStore.can("decide_dnc")?'<p class="rowdnc warn small">'+DNC_REFUSED+'</p>':"")+
    '<span class="form-error rowerr" role="alert"></span>'+(v.open?castPanel(p,c,sub):"")+CCasting.messageFor(c.id)+'</li>';
}
const labelled=text=>' aria-label="'+esc(text)+'"';
function rowName({c,a,name,out}){
  const role=roleName(c), leave=out&&LEAVE[c.leave_reason];
  const under=[out?role||c.role_name:role?"":c.role_name,leave].filter(Boolean).join(" · ");
  const badge=a.standing==="dnc"||a.standing==="needs_review"?" "+pill(a.standing):"";
  return '<div class="cmain">'+
    (a.id?'<a class="cname" href="#actor-'+esc(a.id)+'">'+esc(name)+'</a>':'<span class="cname">'+esc(name)+'</span>')+badge+
    (under?'<div class="csub muted small">'+esc(under)+'</div>':"")+'</div>';
}
/* The step they are at, who moved them there, and the coordinator's checks. */
function rowStep(v){
  const needsReply=v.out&&v.next&&v.next.what==="regret";
  return '<div class="tr">'+(v.out?"":track(v))+(needsReply?'<span class="step">Needs a reply</span>':"")+whoLine(v)+(v.out||v.erased?"":checkList(v))+'</div>';
}
function track({c,left}){
  const step=C.STAGES.indexOf(c.stage), label=C.stageLabel(c.stage);
  const count=c.stage==="confirmed"||(c.stage==="ready"&&left)?" · "+(4-left)+" of 4 checks":"";
  const dots=C.STAGES.slice(0,7).map((s,n)=>'<i class="'+(n<step?"on":n===step?"now":"")+'"></i>').join("");
  return '<div class="track" role="img"'+labelled("Step "+(step+1)+" of 7: "+label)+'>'+dots+'</div><div class="cstep">'+esc(label+count)+'</div>';
}
const photosOf=c=>rows("costume_photos",x=>x.casting_id===c.id).sort((x,y)=>String(x.created_at||"").localeCompare(String(y.created_at||""))||byText("id")(x,y));
/* The coordinator's four checks, from Selected onwards. Payment is only ever a tick. Past work imported into Cassey has no
   role on it and no checks, so there they show only if something was recorded. */
function checkList({c,left,name,now}){
  const photos=photosOf(c).length, at=C.STAGES.indexOf(c.stage);
  if(at<C.STAGES.indexOf("selected")||(c.stage==="wrapped"&&!c.role_id&&left===C.CHECKS.length&&!photos))return "";
  const more={meal:["cast-meal","Answers","Meal answers of "+name],costume:["cast-photos",photos?"Photos ("+photos+")":"Add photos",(photos?"Photos ("+photos+")":"Add photos")+", costumes of "+name]};
  return '<ul class="cchecks">'+C.CHECKS.map(k=>{
    const done=S.casting_checks.get(c.id+"|"+k), by=done&&(S.profiles.get(done.done_by)||{}).name, label=C.checkLabel(k);
    return '<li><button type="button" class="tick'+(done?" on":"")+'" data-act="cast-check"'+aimed(c)+' data-item="'+k+'" data-on="'+(done?"no":"yes")+'" aria-pressed="'+!!done+'"'+
      labelled(label+": "+name)+'>'+(done?"✓ ":"○ ")+label+'</button>'+
      (more[k]?'<button type="button" class="linkish" data-act="'+more[k][0]+'"'+aimed(c)+labelled(more[k][2])+'>'+more[k][1]+'</button>':"")+
      (done?'<span class="tickwho muted">'+esc((by?"by "+by+" ":"")+dayText(done.done_at,now))+'</span>':"")+'</li>';
  }).join("")+'</ul>';
}
function whoLine({c,name,out,moved,now,erased}){
  const by=(S.profiles.get(c.stage_by)||{}).name, verb=out?"Decided":moved||c.stage!=="shortlisted"?"Moved":"Added";
  const who=c.stage_at?verb+(by?" by "+by:"")+" "+dayText(c.stage_at,now):"";
  const back=!erased&&moved&&moved.to_stage===c.stage&&moved.from_stage;
  const undo=back&&mayMove(c,back)?' <button type="button" class="linkish" data-act="cast-undo"'+aimed(c)+' data-to="'+esc(back)+'"'+
    labelled("Undo: move "+name+" back to "+C.stageLabel(back))+'>Undo</button>':"";
  return who||back?'<div class="cwho muted small">'+esc(who)+undo+'</div>':"";
}
/* From Auditioning on: the tape, as soon as there is a link to it. While they're auditioning, the form to record it too. */
function tapeLine(c,name,open){
  const link=tapeUrl(c.tape_link), form=c.stage==="auditioning"&&!open;
  if(C.STAGES.indexOf(c.stage)<C.STAGES.indexOf("auditioning")||!link&&!form)return "";
  return '<div class="tapeline">'+(link?'<a href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">Watch the tape<span class="sr"> from '+esc(name)+'</span></a>':"")+
    (!form?"":'<button type="button" class="linkish" data-act="cast-tape"'+aimed(c)+labelled((c.tape_received?"Tape details: ":"Record the tape from ")+name)+'>'+(c.tape_received?"Tape details":"Record the tape")+'</button>')+'</div>';
}
/* What to do next, their answers, and any clash. */
function rowNext({p,c,name,out,next,open,index}){
  const answers=out?"":answersText(c,index), clash=out||c.stage==="wrapped"||isPast(p)?"":clashText(c);
  const due=next&&next.due;
  return '<div class="cnext">'+
    (next&&!out?'<div class="nx'+(due?" due":"")+'">'+(due?'<span class="sr">Due now: </span>':"")+esc(next.text)+'</div>':"")+
    (answers?'<div class="canswers small">'+esc(answers)+'</div>':"")+
    (c.stage==="contacted"&&!open?'<button type="button" class="linkish" data-act="cast-answers"'+aimed(c)+labelled("Record the answer from "+name)+'>Record their answer</button>':"")+
    tapeLine(c,name,open)+
    (clash?'<div class="clash warn small">'+esc(clash)+'</div>':"")+'</div>';
}
function rowButtons({c,name,left,open,next,erased}){
  if(erased)return "";
  const to=C.nextStage(c.stage), sure=c.stage==="confirmed"&&!left;   // all four checks are done: offer the move
  const label=sure?"Move to Ready to shoot: "+name:"Move on: "+name+", to "+C.stageLabel(to);
  const on=to&&mayMove(c,to)?'<button type="button" class="'+(sure?"primary":"small")+'" data-act="cast-next"'+aimed(c)+' data-to="'+esc(to)+'"'+
    labelled(label)+'>'+(sure?"Move to Ready to shoot":"Move on")+'</button>':"";
  return '<div class="cacts">'+CCasting.messages.button(c,next)+on+
    '<button type="button" class="small" data-act="cast-more"'+aimed(c)+' aria-expanded="'+open+'"'+labelled("More for "+name)+'>More ▾</button></div>';
}
/* What is open under a row. The questions about a move go away if the actor has moved since. */
function castPanel(p,c,sub){
  if(erased(c))return "";
  const name=actorName(c), wrap=(html,cancel)=>'<div class="cpanel" data-panel="'+sub.panel+'">'+html+(cancel?'<button type="button" data-act="sub-cancel">Go back</button></div>':"")+'<span class="form-error" role="alert"></span></div>';
  const btn=(act,label,more)=>'<button type="button" class="small" data-act="'+act+'"'+aimed(c)+(more||"")+'>'+esc(label)+'</button>';
  if((sub.panel==="reason"||sub.panel==="missing")&&sub.from!==c.stage)return "";
  switch(sub.panel){
    case "more":return wrap('<div class="factions" role="group" aria-label="Move '+esc(name)+' to"><span class="clabel">Move to</span>'+
        C.STAGES.filter(k=>k!==c.stage&&mayMove(c,k)).map(k=>k==="not_selected"?btn("cast-leaving","Not selected…"):btn("cast-to",C.stageLabel(k),' data-to="'+k+'"')).join("")+'</div>'+
      '<div class="factions">'+btn("msg-compose","Message…")+btn("cast-answers","Availability…")+btn("cast-tape","Tape…")+(!isDnc(c)||CStore.can("decide_dnc")?btn("cast-role",roleName(c)?"Give another role…":"Give a role…"):"")+
        (CStore.can("delete")?btn("cast-remove","Remove from the board…"):"")+'</div>');
    case "reason":return wrap('<p>Why isn\'t '+esc(name)+' going further? Only Not chosen needs a message from us.</p><div class="factions">'+
      Object.entries(LEAVE).map(([k,l])=>btn("cast-leave",l,' data-reason="'+k+'"')).join(""),true);
    case "missing":{
      const left=untickedOf(c);
      return left.length?wrap('<p><strong>Still missing: '+esc(left.map(C.checkLabel).join(", "))+'.</strong></p><div class="factions"><button type="button" data-act="cast-anyway"'+aimed(c)+'>Move anyway</button>',true):"";
    }
    case "answers":{
      const days=C.castingDays(c,S);
      return wrap(days.length?formTag("answers","subform")+'<p>When is '+esc(name)+' free?</p><div class="grid2">'+
          days.map(d=>sel("answer-"+d.id,esc(itemName("day",d)),[["","No answer yet"]].concat(Object.entries(ANSWERS)),(S.casting_days.get(c.id+"|"+d.id)||{}).answer)).join("")+'</div>'+formEnd("answers-save","Save answers")
        :'<p>'+(c.role_id?"This role has no days yet. Add them on the Edit page first.":"Give them a role first, so Cassey knows which days to ask about.")+'</p><div class="factions">',!days.length);
    }
    case "tape":return wrap(formTag("tape","subform")+'<p>The self-tape from '+esc(name)+'</p>'+tickBox("tape_received","yes","Tape received",c.tape_received)+
      inp(c,"tape_link","Tape link","url",' placeholder="https://"')+formEnd("tape-save","Save"));
    case "role":{
      const has=new Set(rows("castings",x=>x.actor_id===c.actor_id&&x.role_id).map(x=>x.role_id)), free=rolesOf(p).filter(r=>!has.has(r.id));
      return wrap(free.length?formTag("castrole","subform")+sel("role_id","New role for "+esc(name),[["","Choose…"]].concat(free.map(r=>[r.id,r.name])),"")+formEnd("castrole-save","Give this role")
        :'<p>There is no other role to give them here.</p><div class="factions">',!free.length);
    }
    case "meal":{
      const a=S.actors.get(c.actor_id)||{};
      return wrap(formTag("meal","subform")+'<p>What did '+esc(name)+' say about food? This is kept on their profile, and ticks Meal here.</p>'+
        (sub.newer?'<p class="warn small">On their profile now: dietary, '+esc(a.dietary||"nothing noted")+'; meal, '+esc(a.meal_pref||"not asked yet")+'.</p>':"")+'<div class="grid2">'+
        inp(a,"dietary","Dietary restrictions and preferences")+sel("meal_pref","Meal preference",mealChoices(a.meal_pref),a.meal_pref)+'</div>'+formEnd("meal-save","Save answers"));
    }
    case "photos":return photoPanel(c,name,sub);
    case "remove":{
      const photos=rows("costume_photos",x=>x.casting_id===c.id).length;
      return '<div class="cpanel">'+askPanel("Remove "+name+" from "+(roleName(c)||p.title)+"? Their step, answers and checks here go too"+(photos?", with "+plural(photos,"costume photo","costume photos"):"")+
        ". The actor and the record of messages stay. It can't be undone.",true)+'</div>';
    }
  }
  return "";
}
/* Pictures of the actor's own clothes. The links to them are signed and fetched after the page is drawn (App.fillCostume). */
function photoPanel(c,name,sub){
  const photos=photosOf(c), {adding}=sub;
  const btn=(act,ph,cls,label,more)=>'<button type="button" class="'+cls+'" data-act="'+act+'"'+aimed(c)+' data-photo="'+esc(ph.id)+'"'+(more||"")+'>'+label+'</button>';
  const one=(ph,i)=>'<li><span class="cphoto"><span class="muted small">Loading…</span><img data-costume="'+esc(ph.path)+'" alt="'+esc("Costume photo "+(i+1)+" of "+name+(ph.chosen?", marked to use":""))+'" hidden></span>'+
    (sub.ask===ph.id?"<p>Remove this photo? It can't be undone.</p>"+'<div class="factions">'+btn("photo-remove-yes",ph,"small danger","Remove",labelled("Remove costume photo "+(i+1)+" for good"))+btn("photo-keep",ph,"small","Keep",labelled("Keep costume photo "+(i+1)))+'</div>'
      :'<div class="factions">'+btn("photo-choose",ph,"tick"+(ph.chosen?" on":""),(ph.chosen?"✓":"○")+" Use this",' data-on="'+(ph.chosen?"no":"yes")+'" aria-pressed="'+ph.chosen+'"'+labelled("Use this: costume photo "+(i+1)))+
        btn("photo-remove",ph,"linkish","Remove",labelled("Remove costume photo "+(i+1)))+'</div>')+'</li>';
  return '<div class="cpanel" data-panel="photos"><p>'+esc("Photos of "+name+"'s own clothes. Marking one to use ticks Costume.")+'</p>'+
    (photos.length?'<ul class="cphotos">'+photos.map(one).join("")+'</ul>':'<p class="muted">No photos yet.</p>')+
    '<div class="factions"><label class="btn upload">Add photos<input type="file" class="sr" name="costume_files" accept="image/*" multiple data-change="photos-add"'+aimed(c)+(adding?" disabled":"")+'></label>'+
      '<button type="button" data-act="sub-cancel">Close</button><span class="muted small" role="status">'+(adding?"Adding photo "+adding.at+" of "+adding.of+"…":"")+'</span></div>'+problemLine(sub)+'</div>';
}

/* ---------- adding actors: from the search results, a profile or the board ----------
   App.picked holds the actors ticked in the search results, and App.addTo the choice so far: {production, role, back}.
   back is the production whose board the search was opened from. */
const mayAdd=id=>S.actors.has(id)&&!C.isErased(S.actors.get(id));
function addForm(actorId){
  const to=App.addTo, ids=actorId?[actorId]:[...App.picked].filter(mayAdd);
  if(!ids.length&&!to.back)return "";
  const now=[...S.productions.values()].filter(p=>!isPast(p)).sort(byText("title"));
  const p=now.find(x=>x.id===to.production)||(now.length===1?now[0]:null), roles=p?rolesOf(p):[], r=roles.find(x=>x.id===to.role)||(roles.length===1?roles[0]:null);
  const marked=s=>ids.map(id=>S.actors.get(id)).filter(a=>a.standing===s).map(a=>a.full_name);
  const review=marked("needs_review"), dnc=marked("dnc");
  /* A long list of names scrolls in its own box, so the bar never covers a phone's screen. The keyboard can reach it to scroll. */
  const box=(names,label,cls,text)=>'<p class="addnames small'+cls+'"'+(names.length>3?' tabindex="0" role="group"'+labelled(label):"")+'>'+esc(text)+'</p>';
  const choose=(k,label,items,cur)=>sel(k,label,[["","Choose…"]].concat(items),cur?cur.id:"",' data-change="add-to"');
  const cancel='<button type="button" data-act="addto-cancel">Cancel</button><span class="form-error" role="alert"></span>';
  return '<form class="addform" data-form="addto" autocomplete="off">'+
    (actorId?"":'<strong>'+(ids.length?plural(ids.length,"actor","actors")+" chosen":"Tick the actors to add")+'</strong>')+
    (actorId||!ids.length?"":box(ids,"Actors chosen","",andList(ids.map(id=>S.actors.get(id).full_name))))+
    (review.length?box(review,"Marked Needs review"," warn",andList(review)+(review.length>1?" are":" is")+" marked Needs review. You can still add them."):"")+
    (dnc.length?box(dnc,"Marked Do not cast"," warn",andList(dnc)+": "+(CStore.can("decide_dnc")?"marked Do not cast.":DNC_REFUSED)):"")+
    (now.length?'<div class="addline">'+choose("add_production","Production",now.map(x=>[x.id,x.title]),p)+
        (p&&!roles.length?'<p class="small">This production has no roles yet. <a href="#production-'+esc(p.id)+'/edit">Add them</a></p>':choose("add_role","Role",roles.map(x=>[x.id,x.name]),r))+
        '<div class="factions"><button type="button" class="primary" data-act="addto-save">Add to the board</button>'+cancel+'</div></div>'
      :'<p>There are no current productions. <a href="#production-new">Add one</a></p><div class="factions">'+cancel+'</div>')+'</form>';
}
/* Draws only this form again, so filters typed but not applied yet stay as they are. */
function redrawAdd(){
  const at=App.root.querySelector("[data-addbar]");
  if(at)at.innerHTML=addForm(at.dataset.actor);
}
/* Adds each actor to a role as Shortlisted, one after another. already: names of those who were there; review: those added who are
   marked Needs review; refused: [{name, why}]. If the connection goes, failed says so and left holds the ids not added. */
async function addActors(productionId,roleId,actorIds){
  const role=S.production_roles.get(roleId), out={added:[],already:[],review:[],refused:[],left:[],failed:""}, ids=[...new Set(actorIds)];
  need(role&&role.production_id===productionId,GONE);
  for(const [i,actor_id] of ids.entries()){
    const a=S.actors.get(actor_id)||{}, name=a.full_name||"An actor";
    if(C.isErased(a)){out.refused.push({name,why:"They have been erased."});continue;}
    try{
      out.added.push(await CStore.save("castings",{actor_id,production_id:productionId,role_id:roleId}));
      if(a.standing==="needs_review")out.review.push(name);
    }catch(e){
      if(e.code==="23505")out.already.push(name);   // one casting for each actor and role
      else if(e.code)out.refused.push({name,why:plain(e)});
      else{out.failed=plain(e);out.left=ids.slice(i);break;}
    }
  }
  return out;
}
async function addChosen(el){
  const ui=App.ui, bar=el.closest("[data-addbar]"), actorId=bar.dataset.actor, form=el.closest("form").elements;
  await pressed(el,async()=>{
    const ids=actorId?[actorId]:[...App.picked].filter(mayAdd), pid=form.add_production.value, rid=form.add_role?form.add_role.value:"";
    need(ids.length,"Tick at least one actor.");need(pid,"Choose the production.");need(rid,"Choose the role.");
    const r=await addActors(pid,rid,ids), nameOf=id=>(S.actors.get(id)||{}).full_name||"An actor";
    const told=[r.already.length?andList(r.already)+(r.already.length>1?" were":" was")+" already there.":""].concat(r.refused.map(x=>x.name+" wasn't added. "+x.why),
      r.failed?andList(r.left.map(nameOf))+(r.left.length>1?" weren't":" wasn't")+" added. "+r.failed:"",
      r.review.length?andList(r.review)+(r.review.length>1?" are":" is")+" marked Needs review. Check with a producer.":"").filter(Boolean).join(" ");
    if(!r.added.length)throw new Error(told);
    if(!actorId)App.picked=new Set(r.left);
    App.addTo={production:pid,role:rid};
    App.toast(plural(r.added.length,"actor","actors")+" added.");
    if(ui!==App.ui)return told?App.toast(told,true):undefined;
    App.go("#production-"+pid);
    if(told){App.ui.notice={at:"cast",text:told};App.render();}
    focusOn(".notice",rowSel(r.added[0].id)+" [data-act]");
  });
}

/* ---------- moving and removing actors ---------- */
const rowSel=id=>'[data-casting="'+id+'"]';
/* To More and not to Move on, where Enter pressed once too often would move the actor. */
const focusRow=id=>focusOn(rowSel(id)+' [data-act="cast-more"]');
/* For an actor who may go from the board: call it before, and what it returns after, to put the keyboard on the next one. */
function nextRow(id){
  const li=App.root.querySelector(rowSel(id)), near=li&&(li.nextElementSibling||li.previousElementSibling);
  return ()=>{
    if(near)focusRow(near.dataset.casting);
    if(!App.root.contains(document.activeElement))focusOn('[data-act="actors-add"]');
  };
}
/* What tells one press from another: the button, the actor, and for checks and photos, which one. */
const pressKey=({dataset:d})=>[d.act,d.id||"",d.item||d.photo||""].join("|");
/* The coordinator's ticks and photos are pressed one after another. Being told to wait is a toast here, because the redraw that
   ends the press before would wipe it from the row. Returns true when this press must not go on. again: what to say when it
   is the same press again; without it nothing is said. */
function tooSoon(key,again){
  let same;
  try{same=waiting(key);}catch(e){App.toast(e.message,true);return true;}
  if(same&&again)App.toast(again,true);
  return same;
}
/* Runs what a button outside a form does, one at a time. If the page was drawn again meanwhile, a refusal shows in the
   actor's row, wherever that is now. */
async function pressed(el,fn){
  const ui=App.ui, id=el.dataset.id, toNext=nextRow(id);
  return alone(pressKey(el),async()=>{
    try{return await fn();}
    catch(e){
      const redrawn=ui===App.ui&&id&&!App.root.contains(el), line=redrawn&&App.root.querySelector(rowSel(id)+" .rowerr");
      if(redrawn&&!line)toNext();
      if(!line)throw new Error(plain(e));
      line.textContent=plain(e);focusRow(id);
    }
  });
}
/* Moves the actor from the step their row was showing, so an out-of-date board is refused. */
async function moveCast(el,to,{reason,anyway}={}){
  const ui=App.ui, {id,from}=el.dataset;
  const r=await pressed(el,()=>CStore.moveCasting(id,to,{reason,anyway,from}));
  if(!r)return;
  if(!r.moved)return ui===App.ui?openCast(el,"missing"):App.toast("Not moved. Still missing: "+r.missing.map(C.checkLabel).join(", ")+".",true);
  App.toast(actorName(S.castings.get(id)||{})+" moved to "+C.stageLabel(to)+".");
  if(ui!==App.ui)return;
  const sub=ui.sub;
  if(sub&&sub.kind==="cast"&&sub.id===id&&["more","reason","missing","remove"].includes(sub.panel))ui.sub=null;   // answers half typed stay open
  App.render();focusOn(rowSel(id)+' [data-act="cast-next"]',rowSel(id)+' [data-act="cast-more"]');
}
/* Back to the step before the last move. Not selected needs its reason again: the one from last time, if it's known. */
function undoMove(el){
  const {id,to}=el.dataset;
  if(to!=="not_selected")return moveCast(el,to);
  const last=rows("casting_events",e=>e.casting_id===id&&e.to_stage==="not_selected").sort((x,y)=>new Date(x.at)-new Date(y.at)).pop();
  return last&&last.reason?moveCast(el,to,{reason:last.reason}):openCast(el,"reason");
}
/* opener: the button to go back to, for a panel with its own button in the row. */
const openCast=(el,panel,opener)=>openSub({kind:"cast",panel,id:el.dataset.id,from:el.dataset.from,opener},
  rowSel(el.dataset.id)+' [data-panel="'+panel+'"] '+(panel==="missing"||panel==="remove"?'[data-act="sub-cancel"]':"button,"+rowSel(el.dataset.id)+' [data-panel="'+panel+'"] [name]'));
const saveAnswers=async(form,ui)=>{
  const sub=ui.sub, changed=touched(form).map(x=>[x.name.slice(7),x.value]);
  for(const [day_id,answer] of changed)await CStore.setLink("casting_days",{casting_id:sub.id,day_id,answer},!!answer);
  if(ui.sub===sub)ui.sub=null;
  App.toast("Answers saved.");
  if(ui===App.ui)App.render();
};
/* Only what was changed in the form is sent: a colleague may have saved the other part meanwhile. */
const saveTape=async(form,ui)=>{
  const sub=ui.sub, c=S.castings.get(sub.id), row={};
  need(c,GONE);
  touched(form).forEach(x=>{row[x.name]=x.type==="checkbox"?x.checked:txt(x.value);});
  if(row.tape_link){
    need(safeUrl(row.tape_link),"The tape link should start with https://");
    need(tapeUrl(row.tape_link),"A WhatsApp link can't be used, because it can show someone's phone number. Put the tape somewhere like Google Drive, then paste that link.");
  }
  const changed=Object.keys(row).length>0, saved=await saveChanges("castings",c.id,row);
  if(ui.sub===sub)ui.sub=null;
  if(changed)App.toast(row.tape_link&&!saved.tape_received&&saved.stage==="auditioning"?"Link saved. The tape isn't marked as received, so Cassey will still remind you to chase it.":"Tape details saved.");
  if(ui===App.ui)App.render();
};
const saveCastRole=async(form,ui)=>{
  const sub=ui.sub, c=S.castings.get(sub.id), role=S.production_roles.get(form.elements.role_id.value);
  need(c,GONE);need(form.elements.role_id.value,"Choose the role.");need(role,GONE);
  noteTicks(sub);
  try{await saveChanges("castings",c.id,{role_id:role.id});}
  catch(e){throw e.code==="23505"?new Error(actorName(c)+" is already up for "+role.name+"."):e;}
  await settle(ui,sub,actorName(c)+" is now up for "+role.name+".");
};
/* ---------- the four checks and costume photos ---------- */
/* What the button said is what happens, even if a colleague has ticked it since: the store asks the database. */
async function tickCheck(el){
  const ui=App.ui, {id,item,on}=el.dataset;
  if(tooSoon(pressKey(el)))return;
  const done=await pressed(el,async()=>{await CStore.setLink("casting_checks",{casting_id:id,item},on==="yes");return true;});
  if(!done||ui!==App.ui)return;
  App.render();focusOn(rowSel(id)+' [data-act="cast-check"][data-item="'+item+'"]');
  // the other ticks may be out of date; the next one can be pressed meanwhile, and if that was refused, why stays on show
  await readAgain();
  if(!App.root.querySelector(".rowerr:not(:empty)"))drawLater(ui);
}
const MEAL_KEYS=["dietary","meal_pref"];
const mealAnswers=castingId=>{const a=S.actors.get((S.castings.get(castingId)||{}).actor_id)||{};return Object.fromEntries(MEAL_KEYS.map(k=>[k,txt(a[k])]));};
/* An allergy a colleague has just recorded must not be written over, nor Meal ticked against an older answer. So the answers are
   read again first, and if they aren't the ones this form was opened with, nothing is saved: the new ones are shown to check. */
const saveMeal=async(form,ui,fix)=>{
  const sub=ui.sub, row=Object.fromEntries(MEAL_KEYS.map(k=>[k,txt(form.elements[k].value)]));
  need(await CStore.refreshCasting({quiet:true}),"Couldn't check for newer answers, so nothing was saved. Try again.");
  const c=S.castings.get(sub.id), now=mealAnswers(sub.id);
  need(c,GONE);
  if(MEAL_KEYS.some(k=>now[k]!==sub.seen[k])){
    const typed=touched(form).map(x=>x.name);
    MEAL_KEYS.filter(k=>!typed.includes(k)).forEach(k=>fix.set("meal|"+k,now[k]||""));   // a box nobody touched shows the newest
    Object.assign(sub,{seen:now,newer:true});
    if(ui===App.ui)App.render();
    throw new Error("Someone else has changed these answers since you opened them, so nothing was saved. Check them, then save again.");
  }
  need(row.dietary||row.meal_pref||now.dietary||now.meal_pref,"Add an answer first. If there's nothing to note, cancel and tick Meal instead.");
  await saveChanges("actors",c.actor_id,row);
  sub.seen=mealAnswers(sub.id);   // if the tick fails now, trying again must not take this for a colleague's change
  await CStore.setLink("casting_checks",{casting_id:c.id,item:"meal"},true);
  if(ui.sub===sub)ui.sub=null;
  await readAgain();
  App.toast("Meal answers saved.");
  if(ui===App.ui)App.render();
};
const photoSel=(id,act)=>'[data-act="'+act+'"][data-photo="'+id+'"]';
/* A press in the photos panel, one at a time. What went wrong shows in the panel. done: puts the keyboard back. */
async function photoPress(key,fn,done){
  const ui=App.ui, sub=ui.sub;
  if(tooSoon(key)||!sub)return;
  await alone(key,async()=>{
    sub.problem="";
    try{await fn(ui,sub);}catch(e){sub.problem=plain(e);}
  });
  const elsewhere=App.root.contains(document.activeElement);   // drawing the page gives that place the keyboard back
  drawPanel(ui,sub);
  if(ui===App.ui&&!elsewhere)done();
}
const UNTICKED="No photo is marked to use now, so Costume isn't ticked.";
const choosePhoto=el=>{
  const {photo,on}=el.dataset;
  return photoPress(pressKey(el),async()=>{if((await CStore.chooseCostumePhoto(photo,on==="yes")).unticked)App.toast(UNTICKED);},()=>focusOn(photoSel(photo,"photo-choose")));
};
const removePhoto=el=>photoPress(pressKey(el),async(ui,sub)=>{
  const {warning,unticked}=await CStore.discardCostumePhoto(el.dataset.photo);
  need(!warning,"This photo couldn't be removed, so it is still here. Try again, or tell the admin.");
  sub.ask=null;
  App.toast("Photo removed."+(unticked?" "+UNTICKED:""));
},()=>focusOn(photoSel(el.dataset.photo,"photo-keep"),'[data-act="photo-choose"]','[name="costume_files"]'));
/* Opens or closes the question before removing a photo. */
function askPhoto(el,ask){
  const {photo}=el.dataset;
  if(tooSoon(pressKey(el)))return;
  Object.assign(App.ui.sub,{ask,problem:""});
  App.render();focusOn(photoSel(photo,ask?"photo-keep":"photo-remove"));
}
/* Adds the photos chosen, one after another. Each is drawn again as a JPEG first, which is what leaves behind where it was
   taken: a file that can't be drawn is never sent as it is. One that fails doesn't stop the rest. */
async function addPhotos(el){
  const id=el.dataset.id, files=[...el.files], why=new Map();
  el.value="";   // so that the same photo can be chosen again
  if(!files.length)return;
  if(tooSoon("photos-add","Still adding the last photos. Choose more when they're done."))return;
  const fail=(list,m)=>{if(list.length)why.set(m,(why.get(m)||[]).concat(list.map(f=>f.name)));};
  await photoPress("photos-add",async(ui,sub)=>{
    let added=0;
    try{
      for(const [i,file] of files.entries()){
        sub.adding={at:i+1,of:files.length};if(ui===App.ui)App.render();
        try{await CStore.addCostumePhoto(id,await App.resizeImage(file,1600));added++;}
        catch(e){
          const m=plain(e), gone=m===GONE;
          fail(gone?files.slice(i):[file],m);
          if(gone)break;   // the actor is off the board, so the rest would fail too
        }
      }
    }finally{sub.adding=null;}
    if(added)App.toast(plural(added,"photo","photos")+" added.");
    need(!why.size,[...why].map(([m,names])=>andList(names)+(names.length>1?" weren't":" wasn't")+" added. "+m).join(" "));
  },()=>focusOn('[name="costume_files"]'));
}
async function saveCastForm(el,fn){
  const ui=App.ui, {id,opener}=ui.sub||{};
  await saving(el,fn);
  if(ui!==App.ui)return;
  if(ui.sub){if(!App.root.contains(document.activeElement))focusOn('[data-act="'+el.dataset.act+'"]');return;}   // not saved, and drawn again meanwhile
  if(ui.notice)focusOn(".notice");else focusOn(...(opener?[opener]:[]),rowSel(id)+' [data-act="cast-more"]');
}
/* "Demo Admin has moved Mock Actor to Selected since you opened this. Remove them all the same?" */
const movedText=c=>((S.profiles.get(c.stage_by)||{}).name||"Someone else")+" has moved "+actorName(c)+" to "+C.stageLabel(c.stage)+" since you opened this. Remove them all the same?";
/* The costume photos' files go before the casting: once its row has gone, nothing says where they are. */
async function removeCast(){
  const ui=App.ui, sub=ui.sub;
  if(!sub)return;
  const toNext=nextRow(sub.id), panel=rowSel(sub.id)+' [data-panel="remove"] ';
  const gone=await alone("remove-yes",async()=>{
    try{
      await CStore.requirePerm("delete");
      await CStore.refreshCasting({quiet:true});   // a photo added by someone else a moment ago counts too
      const c=S.castings.get(sub.id);
      need(c,GONE);
      if(c.stage!==sub.from){   // not the board this was decided on: show the new step and ask again
        sub.from=c.stage;
        if(ui===App.ui){App.render();focusOn(panel+'[data-act="sub-cancel"]');}
        throw new Error(movedText(c));
      }
      for(const ph of rows("costume_photos",x=>x.casting_id===c.id)){
        const {warning}=await CStore.removeCostumePhoto(ph.id);
        need(!warning,warning+" "+actorName(c)+" hasn't been removed. Try again, or tell the admin.");
      }
      await CStore.remove("castings",c.id);
      App.toast(actorName(c)+" removed from the board.");
      return true;
    }catch(e){
      const line=ui===App.ui&&App.root.querySelector(panel+".form-error");
      if(!line)throw new Error(plain(e));
      line.textContent=plain(e);
    }
  });
  if(!gone)return;
  if(ui.sub===sub)ui.sub=null;
  if(ui!==App.ui)return;
  App.render();toNext();
}

/* ---------- what casting.js and app.js call ---------- */
/* A press on [data-act] that casting.js doesn't know; messages.js gets what isn't known here. pid: the production on screen,
   if there is one. */
function act(name,el,pid){
  const ui=App.ui, id=el&&el.dataset&&el.dataset.id;
  if(/^(cast|photo)-/.test(name)&&erased(S.castings.get(id)))throw new Error(ERASED);   // a page from before they were erased
  switch(name){
    case "remove-yes":return removeCast();
    case "cast-next":case "cast-to":return moveCast(el,el.dataset.to);
    case "cast-anyway":return moveCast(el,"ready",{anyway:true});
    case "cast-leave":return moveCast(el,"not_selected",{reason:el.dataset.reason});
    case "cast-undo":return undoMove(el);
    case "cast-more":if(ui.sub&&ui.sub.kind==="cast"&&ui.sub.id===id){waiting(name);nothingTyped();ui.sub=null;App.render();return focusOn('[data-act="cast-more"][data-id="'+id+'"]');}return openCast(el,"more");
    case "cast-leaving":return openCast(el,"reason");
    case "cast-answers":return openCast(el,"answers",'[data-act="cast-answers"][data-id="'+id+'"]');
    case "cast-tape":return openCast(el,"tape",'[data-act="cast-tape"][data-id="'+id+'"]');
    case "cast-role":return openCast(el,"role");
    case "cast-remove":return openCast(el,"remove");
    case "cast-check":return tickCheck(el);
    case "cast-meal":openCast(el,"meal",'[data-act="cast-meal"][data-id="'+id+'"]');App.ui.sub.seen=mealAnswers(id);return;
    case "cast-photos":return openCast(el,"photos",'[data-act="cast-photos"][data-id="'+id+'"]');
    case "meal-save":return saveCastForm(el,saveMeal);
    case "photo-choose":return choosePhoto(el);
    case "photo-remove":return askPhoto(el,el.dataset.photo);
    case "photo-keep":return askPhoto(el,null);
    case "photo-remove-yes":return removePhoto(el);
    case "answers-save":return saveCastForm(el,saveAnswers);
    case "tape-save":return saveCastForm(el,saveTape);
    case "castrole-save":return saveCastForm(el,saveCastRole);
    case "actors-add":App.addTo={production:pid,role:el.dataset.role||ui.boardRole||"",back:pid};App.go("#actors");return focusOn('[name="q"]');
    case "addto-open":ui.addOpen=true;App.render();return focusOn('[name="add_production"]','[data-act="addto-cancel"]');
    case "addto-save":return addChosen(el);
    case "addto-cancel":{
      waiting(name);
      const back=App.addTo.back;App.addTo={};
      if(el.closest("[data-addbar]").dataset.actor){ui.addOpen=false;App.render();return focusOn('[data-act="addto-open"]');}
      App.picked.clear();
      if(back)return App.go("#production-"+back);
      App.render();return focusOn('[name="q"]');
    }
    default:return CCasting.messages.act(name,el);
  }
}
/* A change to a field with data-change. */
function change(el){
  switch(el.dataset.change){
    case "board-role":
      try{nothingTyped();App.ui.boardRole=el.value;}finally{App.render();focusOn('[name="board_role"]:checked');}
      return;
    case "photos-add":return addPhotos(el);
    case "pick":
      if(el.checked)App.picked.add(el.value);else App.picked.delete(el.value);
      return redrawAdd();
    case "add-to":
      if(el.name==="add_role"){App.addTo.role=el.value;return;}   // nothing else changes, and drawing the list again would stop someone typing a role's name
      Object.assign(App.addTo,{production:el.value,role:""});
      redrawAdd();return focusOn('[name="'+el.name+'"]');
    default:return CCasting.messages.change(el);
  }
}
CCasting.board={html:boardHtml,act,change,inOrder};
Object.assign(CCasting,{
  addActors,
  /* Under the search results: the ticked actors and where to add them. */
  addBar:()=>'<div class="addbar" data-addbar>'+addForm()+'</div>',
  /* On a profile. */
  addOne:id=>!mayAdd(id)?"":App.ui.addOpen?'<div data-addbar data-actor="'+esc(id)+'">'+addForm(id)+'</div>':'<button type="button" class="addbtn" data-act="addto-open">＋ Add to a production</button>'
});
})();
