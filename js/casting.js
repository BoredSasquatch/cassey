/* Cassey's casting screens: productions, their days and roles, and the page around each casting board. app.js sends it the
   routes, actions and changes it doesn't know itself, and it passes on to board.js what it doesn't know. Every value
   goes through esc() before it reaches HTML, and every link through safeUrl(). */
(function(){
"use strict";
const S=CStore.S, App=CApp, esc=C.esc;
const {txt,int,list,safeUrl,extLink,plural,sameName,LANGS,PLAYS}=App.kit;
const STATUS={planning:"Planning",casting:"Casting",shooting:"Shooting",wrapped:"Wrapped",cancelled:"Cancelled"};
const TIERS={lead:"Lead",small:"Small role",veteran:"Senior veteran"};
const KINDS={shoot:"Shoot",rehearsal:"Rehearsal"};
const TYPES={standard:"Standard",sponsored:"Sponsored"};
const PEOPLE=[["producer_id","Producer"],["director_id","Director"],["casting_director_id","Casting director"]];
const MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const rows=(t,f)=>[...S[t].values()].filter(f);
const byText=k=>(x,y)=>String(x[k]||"").localeCompare(String(y[k]||""));
const isPast=p=>p.status==="wrapped"||p.status==="cancelled";
const cap=t=>t.charAt(0).toUpperCase()+t.slice(1);
const andList=C.andList;

/* ---------- reading ---------- */
const dayKey=d=>d.date+" "+(d.call_time||"99");
const daysOf=p=>rows("production_days",d=>d.production_id===p.id).sort((x,y)=>dayKey(x)<dayKey(y)?-1:dayKey(x)>dayKey(y)?1:0);
const rolesOf=p=>rows("production_roles",r=>r.production_id===p.id).sort((x,y)=>x.sort-y.sort||byText("name")(x,y));
const placeOf=d=>d.location_id?S.locations.get(d.location_id):null;
const castOf=(p,role)=>rows("castings",c=>c.production_id===p.id&&(c.role_id||null)===(role?role.id:null));
const actorCount=castings=>new Set(castings.map(c=>c.actor_id)).size;
const actorName=c=>(S.actors.get(c.actor_id)||{}).full_name||"An actor";
/* "Tue 12 Jan", with the year when it isn't this one (in Sri Lanka) */
function dateParts(d){
  const [y,m,n]=d.split("-").map(Number);
  return {day:C.weekday(d).slice(0,3)+" "+n,month:" "+MONTHS[m-1]+(y===+C.slDate(new Date()).slice(0,4)?"":" "+y)};
}
const shortDate=d=>{const x=dateParts(d);return x.day+x.month;};
/* "Tue 12 and Wed 13 Jan", or first to last when there are many */
function dateRun(days){
  const dates=[...new Set(days.map(d=>d.date))];
  if(dates.length>4)return dates.length+" days, "+shortDate(dates[0])+" to "+shortDate(dates[dates.length-1]);
  const parts=dates.map(dateParts);
  return andList(parts.map((x,i)=>x.day+(parts[i+1]&&parts[i+1].month===x.month?"":x.month)));
}
function factsLine(days){
  const run=k=>{const some=days.filter(d=>d.kind===k);return some.length?KINDS[k]+" "+dateRun(some):"";};
  return [run("rehearsal"),run("shoot"),[...new Set(days.map(d=>(placeOf(d)||{}).name).filter(Boolean))].join(", ")].filter(Boolean).join(" · ");
}
const hoursText=h=>h==null?"":plural(+h,"hour","hours");
const statusPill=p=>'<span class="pill ps-'+esc(p.status)+'">'+esc(STATUS[p.status]||p.status)+'</span>';

/* ---------- form pieces, as on the actor form ---------- */
/* The latest date gives the year four figures: without one, typing straight on from the year makes it longer. */
const inp=(row,k,label,type,extra)=>'<label>'+label+'<input name="'+k+'" type="'+(type||"text")+'" value="'+esc(row[k])+'"'+(type==="date"?' max="9999-12-31"':"")+(extra||"")+'></label>';
const area=(row,k,label,lines)=>'<label>'+label+'<textarea name="'+k+'" rows="'+(lines||2)+'">'+esc(row[k])+'</textarea></label>';
const sel=(k,label,opts,cur,extra)=>'<label>'+label+'<select name="'+k+'"'+(extra||"")+'>'+opts.map(([v,l])=>'<option value="'+esc(v)+'"'+(String(cur==null?"":cur)===v?" selected":"")+'>'+esc(l)+'</option>').join("")+'</select></label>';
const tickBox=(k,v,label,on)=>'<label class="check"><input type="checkbox" name="'+k+'" value="'+esc(v)+'"'+(on?" checked":"")+'> '+esc(label)+'</label>';
/* Choices from saved rows. One that is chosen but not loaded yet stays in the list, so saving can't lose it. */
function rowOptions(table,none,cur,label){
  const out=[["",none]].concat([...S[table].values()].sort(byText("name")).map(r=>[r.id,label(r)]));
  if(cur&&!S[table].has(cur))out.push([cur,"Added recently (reload to see the name)"]);
  return out;
}
/* data-route: typed work is only ever put back on the page it was typed on. about: the row it's for, when the same form can open
   for another row while something typed is still being kept: it's put back only in the form for the same one. */
const formTag=(name,cls,about)=>'<form class="'+cls+'" data-form="'+name+'"'+(about?' data-about="'+esc(about)+'"':"")+' data-route="'+esc(route)+'" autocomplete="off">';
const formEnd=(act,label)=>'<div class="factions"><button type="button" class="primary" data-act="'+act+'">'+label+'</button><button type="button" data-act="sub-cancel">Cancel</button><span class="form-error" role="alert"></span></div></form>';

/* ---------- typed work survives a repaint ----------
   Any save, by any screen, draws the whole page again. What was typed and not saved yet is read just before that and put
   back just after, with the cursor. A field nobody touched shows the newest saved value. */
let route="", kept=null, busy=null;   // busy: {act, ui}, the action being saved now and the page visit it was pressed on
const isBox=x=>x.type==="checkbox";
const fields=form=>[...form.elements].filter(x=>x.name);
const formKey=({dataset:d})=>d.form+(d.about?"|"+d.about:"")+"|";
const fieldKey=x=>formKey(x.form)+x.name+(isBox(x)?"|"+x.value:"");
const valueOf=x=>isBox(x)?x.checked:x.value;
function drawnAs(x){
  if(isBox(x))return x.defaultChecked;
  if(x.tagName==="SELECT")return ([...x.options].find(o=>o.defaultSelected)||x.options[0]||{}).value;
  return x.defaultValue.replace(/\r\n?/g,"\n");
}
const touched=form=>fields(form).filter(x=>valueOf(x)!==drawnAs(x));
const readFields=xs=>new Map(xs.map(x=>[fieldKey(x),valueOf(x)]));
const formsHere=()=>[...App.root.querySelectorAll("form[data-route]")].filter(f=>f.dataset.route===route);
/* Where the keyboard can be, and what tells one such place from every other: its row or form, its name, its link and all
   its data but the step the row was showing. A row's name link and buttons are the same places after it has moved. */
const PLACES="[data-act],[name],a[href],.notice,h1";
function placeKey(el){
  const {from,...data}=el.dataset, row=el.closest("[data-casting]"), form=el.closest("form");
  return JSON.stringify([data,row&&row.dataset.casting,form&&form.dataset.form,el.name,/^(checkbox|radio)$/.test(el.type)?el.value:"",el.getAttribute("href"),el.matches(".notice")]);
}
/* samePage: the page is only being drawn again, so whatever had the keyboard gets it back. */
function hold(samePage){
  if(!kept||kept.route!==route)kept={route,values:new Map(),focus:null};
  const forms=formsHere(), at=document.activeElement;
  forms.forEach(f=>readFields(touched(f)).forEach((v,k)=>{if(!kept.values.has(k))kept.values.set(k,v);}));
  if(samePage&&at&&at.matches(PLACES)&&App.root.contains(at)){
    kept.focus={place:placeKey(at)};
    try{kept.focus.range=[at.selectionStart,at.selectionEnd];}catch(e){}
  }
  Promise.resolve().then(putBack);
}
function putBack(){
  if(!kept)return;
  const {values,focus}=kept, here=kept.route===route;kept=null;
  if(!here)return;
  formsHere().forEach(f=>{
    fields(f).forEach(x=>{const k=fieldKey(x);if(values.has(k)){if(isBox(x))x.checked=values.get(k);else x.value=values.get(k);}});
    showNewFields(f);
  });
  if(!focus||App.root.contains(document.activeElement))return;   // the keyboard has been put somewhere since
  const x=[...App.root.querySelectorAll(PLACES)].find(e=>placeKey(e)===focus.place);
  if(!x)return;   // it has gone, and another button could do something else
  if(x.tagName==="H1")x.tabIndex=-1;
  x.focus({preventScroll:true});
  if(focus.range&&focus.range[0]!=null)try{x.setSelectionRange(...focus.range);}catch(e){}
}
/* The boxes for a new place or person show only while "new" is chosen. */
function showNewFields(form){
  form.querySelectorAll("[data-new-for]").forEach(b=>{b.hidden=form.elements[b.dataset.newFor].value!=="new";});
}
/* The page was drawn again, so the button that was pressed is gone: put the keyboard somewhere sensible. */
function focusOn(...selectors){
  const el=selectors.map(s=>App.root.querySelector(s)).find(Boolean);
  if(el)el.focus();
}

/* ---------- productions list ---------- */
function listScreen(){
  const lastShoot=new Map();
  S.production_days.forEach(d=>{if(d.kind==="shoot"&&d.date>(lastShoot.get(d.production_id)||""))lastShoot.set(d.production_id,d.date);});
  const newest=(x,y)=>(lastShoot.get(y.id)||"").localeCompare(lastShoot.get(x.id)||"")||byText("title")(x,y);
  const all=[...S.productions.values()].sort(newest), now=all.filter(p=>!isPast(p)), past=all.filter(isPast);
  const row=p=>{
    const cast=actorCount(rows("castings",c=>c.production_id===p.id)), roles=rolesOf(p).length;
    const sub=[p.client,roles?plural(roles,"role","roles"):"",cast?plural(cast,"actor","actors"):""].filter(Boolean).join(" · ");
    return '<li><a class="prod-row" href="#production-'+esc(p.id)+'"><span class="who"><span class="name">'+esc(p.title)+'</span>'+(sub?'<span class="sub">'+esc(sub)+'</span>':"")+'</span>'+
      '<span class="when">'+esc(factsLine(daysOf(p)))+'</span><span class="st">'+statusPill(p)+'</span></a></li>';
  };
  const ul=ps=>'<ul class="prod-list">'+ps.map(row).join("")+'</ul>', open=!!App.ui.pastOpen;
  return '<div class="list-head"><h1 class="page-title">Productions</h1><button type="button" class="primary" data-act="production-new">＋ New production</button></div>'+
    (now.length?ul(now):'<p class="empty">No current productions. Add one to start casting.</p>')+
    (past.length?'<button type="button" class="pastbtn" data-act="production-past" aria-expanded="'+open+'">'+(open?"Hide":"Show")+' past productions ('+past.length+')</button>'+(open?ul(past):""):"");
}

/* ---------- one production ---------- */
const notFound=()=>'<h1 class="page-title">Production not found</h1><p><a href="#productions">Back to productions</a></p>';
function dayDetails(p,d){
  const place=placeOf(d), map=place&&safeUrl(place.map_link);
  const where=place?esc(place.name)+(map?' · '+extLink(map,"Map"):"")+(isPast(p)?"":' · <span class="'+(d.location_ok?"yes":"muted")+'">'+(d.location_ok?"✓ Available":"Availability not checked")+'</span>'):'<span class="muted">No place yet</span>';
  return '<div class="dwhen"><strong>'+esc(shortDate(d.date))+'</strong><span class="muted">'+esc(KINDS[d.kind]||d.kind)+'</span></div>'+
    '<div>'+(esc([C.clock(d.call_time),hoursText(d.hours)].filter(Boolean).join(" · "))||'<span class="muted">No call time yet</span>')+'</div>'+
    '<div class="dwhere">'+where+(place&&place.address?'<div class="muted small">'+esc(place.address)+'</div>':"")+(d.note?'<div class="small pre">'+esc(d.note)+'</div>':"")+'</div>';
}
function roleDaysText(role){
  const days=C.castingDays({role_id:role.id},S), n=k=>days.filter(d=>d.kind===k).length;
  return [n("shoot")?plural(n("shoot"),"shoot day","shoot days"):"",n("rehearsal")?plural(n("rehearsal"),"rehearsal","rehearsals"):""].filter(Boolean).join(", ")||"No days yet";
}
const agesText=r=>r.age_min==null&&r.age_max==null?"":"Age "+(r.age_max==null?r.age_min+" or over":r.age_min==null?"up to "+r.age_max:r.age_min===r.age_max?r.age_min:r.age_min+" to "+r.age_max);
const roleMeta=r=>[TIERS[r.tier],roleDaysText(r)].filter(Boolean).join(" · ");
const roleNeeds=r=>[agesText(r),(r.plays||[]).length?"Plays "+r.plays.join(", "):"",(r.languages||[]).join(", ")].filter(Boolean).join(" · ");
function productionScreen(p){
  freshen(App.ui);
  const days=daysOf(p), roles=rolesOf(p), person=id=>id&&S.team.has(id)?S.team.get(id).name:"";
  const about=[["Type",TYPES[p.type]],["Client or sponsor",p.client]].concat(PEOPLE.map(([k,l])=>[l,person(p[k])]),[["Notes",p.notes]]).filter(f=>f[1]);
  const edit='#production-'+esc(p.id)+'/edit', none=t=>isPast(p)?"":'<p class="empty">'+t+' <a href="'+edit+'">Add them</a></p>';
  return '<p class="crumb"><a href="#productions">← Productions</a></p>'+
    '<div class="prod-head"><h1 class="page-title">'+esc(p.title)+'</h1>'+statusPill(p)+'<div class="right"><a class="btn" href="'+edit+'">Edit</a>'+
      (roles.length&&!isPast(p)?'<button type="button" class="primary" data-act="actors-add">＋ Add actors</button>':"")+'</div></div>'+
    '<p class="prod-facts">'+esc(factsLine(days))+'</p>'+notice("cast")+
    (roles.length?"":none("No roles yet."))+CCasting.board.html(p,roles)+
    (days.length?'<section class="block prod-block"><h2>Days</h2><ul class="daylist">'+days.map(d=>'<li>'+dayDetails(p,d)+'</li>').join("")+'</ul></section>':none("No rehearsal or shoot days yet."))+
    (about.length?'<section class="block prod-block"><h2>Details</h2><dl class="facts wide prod-details">'+about.map(([k,v])=>'<dt>'+k+'</dt><dd class="pre">'+esc(v)+'</dd>').join("")+'</dl></section>':"");
}

/* ---------- add and edit ---------- */
/* App.ui on this page: sub {kind: day|role|place, id, remove} is the one form or question open below the details;
   notice {at, text} says whose Location tick a change removed; deleteOpen; fresh: read again since the page opened. */
function editScreen(p){
  const isNew=!p, ui=App.ui, back=isNew?"#productions":"#production-"+esc(p.id);
  freshen(ui);
  const row=p||{status:"planning"};   // the database's own starting status
  const person=m=>m.name+(m.role_title?" ("+m.role_title+")":"");
  const people=PEOPLE.map(([k,l])=>'<div class="person">'+sel(k,l,rowOptions("team","Not set",row[k],person).concat([["new","＋ Someone new…"]]),row[k],' data-change="new"')+
    '<div class="newplace" data-new-for="'+k+'" hidden>'+inp({},k+"_name","New "+l.toLowerCase()+"'s name *")+'</div></div>').join("");
  return '<p class="crumb"><a href="'+back+'">← '+(isNew?"Productions":esc(p.title))+'</a></p>'+
    formTag("production","editform")+'<h1 class="page-title">'+(isNew?"New production":"Edit production")+'</h1>'+
    '<fieldset><legend>Details</legend><div class="grid2">'+inp(row,"title","Title *","text"," required")+sel("status","Status",Object.entries(STATUS),row.status)+
      sel("type","Type",[["","Not set"]].concat(Object.entries(TYPES)),row.type)+inp(row,"client","Client or sponsor")+people+'</div>'+area(row,"notes","Notes",3)+'</fieldset>'+
    (isNew?'<p class="muted small">You can add the days and roles once it\'s saved.</p>':"")+
    '<div class="savebar"><button type="button" class="primary" data-act="production-save">'+(isNew?"Add production":"Save details")+'</button><a href="'+back+'">'+(isNew?"Cancel":"Back to the production")+'</a><span class="form-error" role="alert"></span></div></form>'+
    (isNew?"":costumesSection(p)+daysSection(p)+placesSection(p)+rolesSection(p)+deleteSection(p));
}
/* What went wrong in the open panel. Kept in sub.problem, so that drawing the page again doesn't lose it. */
const problemLine=sub=>'<span class="form-error" role="alert">'+esc(sub.problem||"")+'</span>';
/* Draws the page after a press in a panel that keeps its problem. When the panel has gone, a toast says it. */
function drawPanel(ui,sub){
  if(ui===App.ui)App.render();
  if(sub.problem&&!(ui===App.ui&&ui.sub===sub&&App.root.querySelector("[data-panel] .form-error:not(:empty)")))App.toast(sub.problem,true);
}
const notice=at=>{const n=App.ui.notice;return n&&n.at===at?'<p class="warn notice" tabindex="-1">'+esc(n.text)+'</p>':"";};
/* A list where one row at a time can turn into its form, or into the question before removing it. */
function subList(kind,items,show,form,ask){
  const sub=App.ui.sub, mine=x=>sub&&sub.kind===kind&&sub.id===x.id;
  return items.length?'<ul class="'+kind+'list editlist">'+items.map(x=>mine(x)?'<li class="open">'+(sub.remove?ask(x):form(x))+'</li>'
    :'<li>'+show(x)+'<div class="row-acts"><button type="button" class="linkish" data-act="'+kind+'-edit" data-id="'+esc(x.id)+'" aria-label="Edit '+esc(itemName(kind,x))+'">Edit</button>'+
      (ask?'<button type="button" class="linkish" data-act="'+kind+'-remove" data-id="'+esc(x.id)+'" aria-label="Remove '+esc(itemName(kind,x))+'">Remove</button>':"")+'</div></li>').join("")+'</ul>':"";
}
const itemName=(kind,x)=>kind==="day"?KINDS[x.kind]+" "+shortDate(x.date):x.name;
const adding=kind=>{const s=App.ui.sub;return !!s&&s.kind===kind&&!s.id;};
const askPanel=(text,can)=>'<div class="erasebox" data-panel="remove"><p>'+esc(text)+'</p><div class="factions">'+(can?'<button type="button" class="danger" data-act="remove-yes">Remove</button>':"")+
  '<button type="button" data-act="sub-cancel">'+(can?"Keep":"Close")+'</button><span class="form-error" role="alert"></span></div></div>';

function daysSection(p){
  const rolesOn=d=>rolesOf(p).filter(r=>S.role_days.has(r.id+"|"+d.id)).map(r=>r.name);
  const show=d=>{const on=rolesOn(d);return dayDetails(p,d)+(rolesOf(p).length?'<div class="small muted drole">'+(on.length?esc(on.join(", ")):"No roles on this day yet. Tick it on each role that's needed.")+'</div>':"");};
  return '<section class="block prod-block"><h2>Days</h2>'+notice("day")+(daysOf(p).length?"":'<p class="empty">No days yet.</p>')+subList("day",daysOf(p),show,dayForm,askDay)+
    (adding("day")?dayForm({location_ok:false}):'<button type="button" class="addbtn" data-act="day-add">＋ Add a day</button>')+'</section>';
}
const placeFields=l=>'<div class="grid2">'+inp(l,"place_name","Name of the place *")+inp(l,"place_address","Address")+inp(l,"place_map","Map link","url",' placeholder="https://"')+'</div>';
function dayForm(d){
  const places=rowOptions("locations","Not decided yet",d.location_id,l=>l.name).concat([["new","＋ A new place…"]]);
  return formTag("day","subform")+'<div class="grid2">'+sel("kind","Shoot or rehearsal *",[["","Choose…"]].concat(Object.entries(KINDS)),d.kind)+inp(d,"date","Date *","date")+
    '<label>Call time<input name="call_time" type="time" value="'+esc((d.call_time||"").slice(0,5))+'"></label>'+inp(d,"hours","How long (hours)","number",' min="0.5" max="24" step="any" inputmode="decimal"')+
    sel("location_id","Location",places,d.location_id,' data-change="new"')+'</div>'+
    '<div class="newplace" data-new-for="location_id" hidden>'+placeFields({})+'</div>'+
    tickBox("location_ok","yes","Location is available",d.location_ok)+area(d,"note","Note")+formEnd("day-save",d.id?"Save day":"Add day");
}
function askDay(d){
  const answers=rows("casting_days",x=>x.day_id===d.id).length, sent=rows("messages",m=>m.day_id===d.id).length;
  if((answers||sent)&&!CStore.can("delete"))return askPanel("This day has answers or messages. Removing it needs the Delete permission. Ask someone who has it, or change the day's date instead.",false);
  return askPanel("Remove "+itemName("day",d)+"? "+(answers?plural(answers,"actor has","actors have")+" answered for this day, and their answers go with it. ":"")+
    (sent?"The record of messages sent about it stays with each actor.":""),true);
}

/* The places this production uses. A new one is added from the day it's for. */
function placesSection(p){
  const places=[...new Set(daysOf(p).map(placeOf).filter(Boolean))].sort(byText("name"));
  if(!places.length)return "";
  const show=l=>'<div class="dwhere"><strong>'+esc(l.name)+'</strong>'+(safeUrl(l.map_link)?' · '+extLink(l.map_link,"Map"):' · <span class="muted">No map link yet</span>')+(l.address?'<div class="muted small">'+esc(l.address)+'</div>':"")+'</div>';
  const form=l=>{
    const others=[...new Set(rows("production_days",d=>d.location_id===l.id&&d.production_id!==p.id).map(d=>(S.productions.get(d.production_id)||{}).title).filter(Boolean))];
    return formTag("place","subform")+placeFields({place_name:l.name,place_address:l.address,place_map:l.map_link})+
      (others.length?'<p class="muted small">Also used by '+esc(andList(others))+'.</p>':"")+formEnd("place-save","Save place");
  };
  return '<section class="block prod-block"><h2>Places</h2>'+notice("place")+subList("place",places,show,form,null)+'</section>';
}

function rolesSection(p){
  const show=r=>'<div class="dwhere"><strong>'+esc(r.name)+'</strong><div class="muted small">'+esc([roleMeta(r),roleNeeds(r)].filter(Boolean).join(" · "))+'</div></div>';
  const form=r=>roleForm(p,r);
  return '<section class="block prod-block"><h2>Roles</h2>'+notice("role")+(rolesOf(p).length?"":'<p class="empty">No roles yet.</p>')+subList("role",rolesOf(p),show,form,askRole)+
    (adding("role")?form({}):'<button type="button" class="addbtn" data-act="role-add">＋ Add a role</button>')+'</section>';
}
function roleForm(p,r){
  const days=daysOf(p), langs=r.languages||[], on=d=>r.id?S.role_days.has(r.id+"|"+d.id):d.kind==="shoot";
  const age=' min="0" max="120" inputmode="numeric"';
  return formTag("role","subform")+'<div class="grid2">'+inp(r,"name","Character name *")+sel("tier","Size of role",[["","Not set"]].concat(Object.entries(TIERS)),r.tier)+'</div>'+
    area(r,"description","About the character")+
    '<div class="frow">'+inp(r,"age_min","Playing age from","number",age)+inp(r,"age_max","to","number",age)+'</div>'+
    '<div class="checks"><span class="clabel">Plays</span>'+PLAYS.map(x=>tickBox("plays",x,cap(x),(r.plays||[]).includes(x))).join("")+'</div>'+
    '<div class="checks"><span class="clabel">Languages</span>'+LANGS.map(l=>tickBox("languages",l,l,langs.includes(l))).join("")+'</div>'+
    '<label>Other languages<input name="languages_other" value="'+esc(langs.filter(l=>!LANGS.includes(l)).join(", "))+'" placeholder="Hindi, French"></label>'+
    area(r,"look","Look")+area(r,"costume","Costume direction")+
    '<div class="checks"><span class="clabel">Days needed</span>'+(days.map(d=>tickBox("days",d.id,itemName("day",d),on(d))).join("")||'<span class="muted">No days yet. Add them above, then tick them here.</span>')+'</div>'+
    formEnd("role-save",r.id?"Save role":"Add role");
}
function askRole(r){
  const names=[...new Set(rows("castings",c=>c.role_id===r.id).map(actorName))].sort();
  if(names.length)return askPanel(r.name+" still has "+plural(names.length,"actor","actors")+" on it: "+andList(names)+". Move or remove them first. Anyone marked Not selected counts too.",false);
  return askPanel("Remove "+r.name+"? Its description and directions go too.",true);
}

/* The costume photos of a production that is wrapped or cancelled aren't needed any more. Any staff member may delete them (008). */
const costumesOf=pid=>rows("costume_photos",x=>(S.castings.get(x.casting_id)||{}).production_id===pid);
const costumesText=n=>plural(n,"costume photo","costume photos");
function costumesSection(p){
  const n=costumesOf(p.id).length, sub=App.ui.sub;
  if(!isPast(p)||!n)return "";
  return '<section class="block prod-block"><h2>Costume photos</h2>'+(sub&&sub.kind==="costumes"?
    '<div class="erasebox" data-panel="remove"><p><strong>Delete '+costumesText(n)+' from '+esc(p.title)+"?</strong> The ticks and the rest of the casting record stay. It can't be undone.</p>"+
      '<div class="factions"><button type="button" class="danger" data-act="costumes-delete-yes">Delete photos</button><button type="button" data-act="sub-cancel">Keep them</button>'+problemLine(sub)+'</div></div>'
    :"<p>This production is "+STATUS[p.status].toLowerCase()+", so its costume photos aren't needed any more.</p>"+
      '<button type="button" class="danger-ghost" data-act="costumes-delete">Delete costume photos ('+n+')</button>')+'</section>';
}

function deleteSection(p){
  if(!CStore.can("delete"))return "";
  if(!App.ui.deleteOpen)return '<section class="block prod-block"><button type="button" class="danger-ghost" data-act="production-delete">Delete this production</button></section>';
  const ids=new Set(rows("castings",c=>c.production_id===p.id).map(c=>c.id)), photos=costumesOf(p.id).length;
  const goes=[[daysOf(p).length,"day","days"],[rolesOf(p).length,"role","roles"],[ids.size,"casting record","casting records"],[photos,"costume photo","costume photos"]].filter(x=>x[0]).map(x=>plural(...x));
  return '<section class="block prod-block">'+formTag("delete","erasebox")+'<p><strong>Delete this production?</strong> '+(goes.length?"This also deletes "+esc(andList(goes))+". ":"")+"The actors, their grades and the record of messages stay. It can't be undone.</p>"+
    '<label>Type the title to delete it: '+esc(p.title)+'<input name="delete_title"></label>'+
    '<div class="factions"><button type="button" class="danger" data-act="production-delete-yes">Delete production</button><button type="button" data-act="sub-cancel">Cancel</button><span class="form-error" role="alert"></span></div></form></section>';
}

/* The field a word is being composed in, with a Sinhala or Tamil keyboard. Drawing the page then would cut the word off. */
let composing=null;
document.addEventListener("compositionstart",e=>{composing=e.target;});
document.addEventListener("compositionend",()=>{composing=null;});
/* Draws the page once no word is being composed, unless they have left it: another page's typing may not be kept. */
function drawLater(ui,draw=()=>App.render()){
  if(ui!==App.ui)return;
  if(composing&&composing.isConnected)document.addEventListener("compositionend",()=>setTimeout(()=>drawLater(ui,draw),0),{once:true});
  else draw();
}
/* Draws the page again, keeping what is typed in the search box at the top. */
function drawAgain(){
  const typed=(App.root.querySelector('[name="search"]')||{}).value;
  App.render();
  const box=App.root.querySelector('[name="search"]');
  if(typed&&box)box.value=typed;
}
/* Draws one part of the page again and leaves the rest alone. */
function redrawPart(el,html){hold(true);el.outerHTML=html;}
/* Someone else may have changed things since Cassey was opened: read them again, once for each visit, then draw the page.
   more: what else to read, as refreshCasting takes it. */
function freshen(ui,draw,more){
  if(S.mode!=="live"||ui.fresh)return;
  ui.fresh=true;
  CStore.refreshCasting(Object.assign({lists:true,quiet:true},more)).then(()=>drawLater(ui,draw)).catch(e=>{console.warn("Refresh failed:",e&&e.message||e);if(ui===App.ui)App.toast("Couldn't load the latest changes. Reload the page before you edit.",true);});
}

/* ---------- saving ---------- */
const GONE="Someone else has just removed this, or something chosen here. Reload the page to see what's there now.";
function plain(e){
  const m=String(e&&e.message||e), code=e&&e.code;
  if(/failed to fetch|networkerror|load failed|network connection/i.test(m))return "Couldn't reach Cassey. Check your internet connection and try again.";
  if(code==="PGRST116"||m==="No such casting."||/foreign key/.test(m))return GONE;
  if(m==="Not allowed.")return "Your account isn't allowed to do that. Ask the admin.";
  return m;
}
/* True when this must not start: the button being saved, pressed again on the same page, is ignored; any other is told to
   wait. Cancel and the buttons that open a form ask too, so a form stays open until its save is done. */
function waiting(act){
  if(busy&&(busy.act!==act||busy.ui!==App.ui))throw new Error("Still saving. Try again in a moment.");
  return !!busy;
}
/* Runs fn, unless something is being saved already. */
async function alone(act,fn){
  if(waiting(act))return;busy={act,ui:App.ui};
  try{return await fn();}finally{busy=null;}
}
/* Runs one save at a time. If it fails, the form keeps what was typed and shows why, even when part of it was saved and
   the page was drawn again. fix: values to put in the form instead, for a part that did get saved (see instead). */
async function saving(el,fn){
  if(waiting(el.dataset.act))return;busy={act:el.dataset.act,ui:App.ui};
  const form=el.closest("form"), name=form.dataset.form, ui=App.ui, fix=new Map();
  /* In the bar at the foot of a long form this scrolls when it is long (app.css), so the keyboard must be able to reach it. */
  const say=(form,text)=>{
    const line=form.querySelector(".form-error");
    if(text&&line.closest(".savebar")){line.tabIndex=0;line.setAttribute("aria-label","What went wrong");}
    else{line.removeAttribute("tabindex");line.removeAttribute("aria-label");}
    line.textContent=text;
  };
  const typed=readFields(name==="actor"||name==="guardianname"?touched(form):fields(form));   // these two save all or nothing, so their other boxes show the newest answers
  try{
    const odd=fields(form).find(x=>x.validity&&x.validity.badInput);
    if(odd)throw new Error('Check "'+odd.closest("label").firstChild.textContent.replace(" *","")+'": it isn\'t complete.');
    say(form,"");
    await fn(form,ui,fix);
  }catch(e){
    if(ui!==App.ui)return App.toast(plain(e),true);   // they've left the page
    let now=form;
    if(!App.root.contains(form)){
      now=formsHere().find(f=>f.dataset.form===name);
      kept={route,values:new Map([...typed,...(now?readFields(touched(now)):[]),...fix]),focus:null};
      App.render();putBack();
      now=formsHere().find(f=>f.dataset.form===name);
    }
    if(now)say(now,plain(e));else App.toast(plain(e),true);
  }finally{busy=null;}
}
/* A new place or person has been saved: choose it in the form, so that saving again can't add it twice. */
function instead(fix,form,k,id){
  const name=formKey(form);
  fix.set(name+k,id);if(form.elements[k+"_name"])fix.set(name+k+"_name","");
  formsHere().forEach(f=>{fields(f).forEach(x=>{if(fix.has(fieldKey(x)))x.value=fix.get(fieldKey(x));});showNewFields(f);});
}
/* Only what was changed here is sent, so an older copy on this screen can't undo what someone else just saved. */
async function saveChanges(table,id,row){
  if(!id)return CStore.save(table,row);
  const old=S[table].get(id);
  need(old,GONE);   // saving it as new would bring back a copy
  const diff={}, same=(a,b)=>JSON.stringify(a==null?null:a)===JSON.stringify(b==null?null:b);
  Object.keys(row).forEach(k=>{if(!same(row[k],old[k]))diff[k]=row[k];});
  return Object.keys(diff).length?CStore.save(table,Object.assign(diff,{id})):old;
}
const locationTicks=()=>rows("casting_checks",k=>k.item==="location").map(k=>k.casting_id);
/* Notes who has the Location tick before a save. Trying again after a part-failed one adds to the first note. */
function noteTicks(sub){sub.had=[...new Set((sub.had||[]).concat(locationTicks()))];}
/* Reads the casting tables again after something was saved. It is saved all the same if this fails. */
async function readAgain(){try{await CStore.refreshCasting({quiet:true});}catch(e){console.warn("Refresh failed:",e&&e.message||e);}}
/* After the open form or question (sub) was saved: read the ticks again and say whose Location tick went, leaving out
   anyone no longer in the shoot. */
async function settle(ui,sub,done){
  if(ui.sub===sub)ui.sub=null;
  ui.notice=null;
  await readAgain();
  const here=(/^production-([^/]+)/.exec(route)||[])[1];
  const lost=sub.had.filter(id=>!S.casting_checks.has(id+"|location")).map(id=>S.castings.get(id)).filter(c=>c&&C.inShoot(c,S.productions.get(c.production_id))).map(c=>{
    return actorName(c)+(c.production_id===here?"":" ("+((S.productions.get(c.production_id)||{}).title||"another production")+")");});
  if(lost.length)ui.notice={at:sub.kind,text:"The shoot details have changed, so the Location tick was removed for "+andList(lost)+". Send them the details again."};
  App.toast(done+(lost.length?" "+plural(lost.length,"actor needs","actors need")+" the shoot details again.":""));
  if(ui===App.ui)App.render();
}
/* ---------- saving days, places, roles and the production ---------- */
const need=(ok,msg)=>{if(!ok)throw new Error(msg);};
const ticksIn=(form,k)=>[...form.querySelectorAll('input[name="'+k+'"]')].filter(x=>x.checked).map(x=>x.value);
function readPlace(form,id){
  const v=k=>txt(form.elements[k].value), row={name:v("place_name"),address:v("place_address"),map_link:v("place_map")};
  need(row.name,id?"Give the place a name.":"Give the new place a name.");
  need(!row.map_link||safeUrl(row.map_link),"The map link should start with https://");
  need(!rows("locations",l=>l.id!==id&&sameName(l.name,row.name)).length,'There is already a place called "'+row.name+'". '+(id?"Use another name.":"Choose it from the list."));
  return row;
}
const saveProduction=pid=>async(form,ui,fix)=>{
  const v=k=>txt(form.elements[k].value), row={};
  ["title","type","client","status","notes"].concat(PEOPLE.map(x=>x[0])).forEach(k=>{row[k]=v(k);});
  need(row.title,"Give the production a title.");
  const added=PEOPLE.filter(([k])=>row[k]==="new").map(([k,l])=>({k,l,name:v(k+"_name")}));
  added.forEach(x=>need(x.name,"Type the new "+x.l.toLowerCase()+"'s name."));
  for(const {k,name} of added){   // someone with that name already is chosen, not added again
    row[k]=([...S.team.values()].find(m=>sameName(m.name,name))||await CStore.save("team",{name})).id;
    instead(fix,form,k,row[k]);
  }
  const was=(S.productions.get(pid)||{}).status, saved=await saveChanges("productions",pid,row), over=!!pid&&row.status!==was&&isPast(row);
  if(over)await readAgain();   // for the offer to delete its costume photos: a colleague may have added some
  App.toast(pid?"Saved.":"Production added. Now add its days and roles.");
  if(ui!==App.ui)return;
  if(!pid)return App.go("#production-"+saved.id+"/edit");
  App.render();
  if(over)focusOn('[data-act="costumes-delete"]');
};
const saveDay=pid=>async(form,ui,fix)=>{
  const v=k=>txt(form.elements[k].value), sub=ui.sub, id=sub.id, time=v("call_time"), hours=v("hours");
  const row={kind:v("kind"),date:v("date"),call_time:time&&time.length===5?time+":00":time,hours:hours===null?null:Number(hours),
    location_id:v("location_id"),location_ok:form.elements.location_ok.checked,note:v("note")};
  need(row.kind,"Choose shoot or rehearsal.");
  need(row.date,"Choose the date.");
  need(/^20\d\d-\d\d-\d\d$/.test(row.date),"Check the year of the date.");
  need(row.hours===null||(row.hours>0&&row.hours<=24),"How long should be up to 24 hours.");
  need(row.location_id||!row.location_ok,"Choose the location first, or untick Location is available.");
  noteTicks(sub);
  if(row.location_id==="new"){
    const place=await CStore.save("locations",readPlace(form,null));
    row.location_id=place.id;instead(fix,form,"location_id",place.id);
  }
  if(!id)row.production_id=pid;
  await saveChanges("production_days",id,row);
  await settle(ui,sub,"Day saved.");
};
async function savePlace(form,ui){
  const sub=ui.sub, row=readPlace(form,sub.id);
  noteTicks(sub);
  await saveChanges("locations",sub.id,row);
  await settle(ui,sub,"Place saved.");
}
const saveRole=pid=>async(form,ui)=>{
  const v=k=>txt(form.elements[k].value), sub=ui.sub, id=sub.id, p=S.productions.get(pid);
  const row={name:v("name"),tier:v("tier"),description:v("description"),age_min:int(v("age_min")),age_max:int(v("age_max")),plays:ticksIn(form,"plays"),
    languages:[...new Set(ticksIn(form,"languages").concat(list(v("languages_other"))))],look:v("look"),costume:v("costume")};
  need(p,GONE);
  need(row.name,"Give the role a name.");
  need([row.age_min,row.age_max].every(n=>n===null||(n>=0&&n<=120)),"Playing age should be whole years, 0 to 120.");
  need(row.age_min===null||row.age_max===null||row.age_min<=row.age_max,"Playing age: the first age should not be above the second.");
  noteTicks(sub);
  const days=[...form.querySelectorAll('input[name="days"]')].map(x=>[x.value,x.checked]);
  if(!id)Object.assign(row,{production_id:p.id,sort:Math.max(0,...rolesOf(p).map(r=>r.sort))+1});
  const saved=await saveChanges("production_roles",id,row);
  sub.id=saved.id;   // if a day fails now, trying again must not add a second role
  for(const [day,on] of days)if(S.production_days.has(day)&&on!==S.role_days.has(saved.id+"|"+day))await CStore.setLink("role_days",{role_id:saved.id,day_id:day},on);
  await settle(ui,sub,"Role saved.");
};
const deleteProduction=pid=>async(form,ui)=>{
  const p=S.productions.get(pid);
  need(p,GONE);
  need(sameName(form.elements.delete_title.value,p.title),"Type the title in full, exactly as it is shown.");
  await CStore.requirePerm("delete");   // the photos go first, before the database would refuse
  await CStore.refreshCasting();   // a photo added by someone else a moment ago counts too
  let left=null;
  for(const ph of costumesOf(pid))left=(await CStore.removeCostumePhoto(ph.id)).warning||left;
  need(!left,left+" The production hasn't been deleted. Try again, or tell the admin.");
  await CStore.remove("productions",pid);
  App.toast("Production deleted.");
  if(ui===App.ui)App.go("#productions");
};
/* Deletes the costume photos of this production only. If there are now more or fewer than they were asked about, asks again. */
async function deleteCostumes(pid){
  const ui=App.ui, sub=ui.sub;if(waiting("costumes-delete-yes")||!sub)return;
  let gone=0;
  await alone("costumes-delete-yes",async()=>{
    sub.problem="";
    try{
      await CStore.refreshCasting({quiet:true});
      const p=S.productions.get(pid);need(p,GONE);
      need(isPast(p),"This production isn't wrapped or cancelled any more, so nothing was deleted.");
      const photos=costumesOf(pid), asked=sub.asked;sub.asked=photos.length;
      need(photos.length===asked,photos.length?"There "+(photos.length>1?"are":"is")+" now "+costumesText(photos.length)+". Delete "+(photos.length>1?"them":"it")+" all the same?":"Someone else has already deleted them.");
      let left=0;
      for(const ph of photos){if((await CStore.removeCostumePhoto(ph.id)).warning)left++;else gone++;}
      need(!left,costumesText(left)+" couldn't be deleted and "+(left>1?"are":"is")+" still there. Try again, or tell the admin.");
      App.toast(costumesText(gone)+" deleted.");
    }catch(e){
      sub.problem=(gone?costumesText(gone)+" deleted. ":"")+plain(e);
      sub.asked=costumesOf(pid).length;
    }
  });
  if(!sub.problem&&ui.sub===sub)ui.sub=null;
  drawPanel(ui,sub);
  if(ui===App.ui)focusOn('[data-panel="remove"] [data-act="sub-cancel"]','[data-act="production-save"]');
}
async function removeSub(el){
  const ui=App.ui, sub=ui.sub;if(waiting("remove-yes")||!sub)return;busy={act:"remove-yes",ui};
  try{
    noteTicks(sub);
    await CStore.remove(sub.kind==="day"?"production_days":"production_roles",sub.id);
    await settle(ui,sub,sub.kind==="day"?"Day removed.":"Role removed.");
  }catch(e){throw new Error(plain(e));}
  finally{busy=null;}
  if(ui===App.ui&&!ui.sub)focusOn('[data-act="'+sub.kind+'-add"]');
}
const SUB_FORMS={day:"day",role:"role",place:"place",answers:"answers",castrole:"new role",meal:"meal answers",tape:"tape details",template:"template",tapedue:"date for the tape",guardianname:"guardian's details"};
/* Refuses to go on while something here is half done. only: the one form that matters, when the others stay open. */
function nothingTyped(only){
  const typed=formsHere().filter(f=>touched(f).length&&(!only||f.dataset.form===only)), open=typed.find(f=>SUB_FORMS[f.dataset.form]);
  if(!only&&App.ui.sub&&App.ui.sub.opened&&App.root.querySelector(".msent"))throw new Error("First say whether you sent the message.");
  if(typed.some(f=>f.dataset.form==="message"))throw new Error("You've changed the message that's open. Send it or close it first.");
  if(open)throw new Error("Save or cancel the "+SUB_FORMS[open.dataset.form]+" you're working on first.");
}
/* One form at a time below the details, so nothing half typed is closed by opening another. */
function openSub(sub,...first){
  waiting("open");
  nothingTyped();
  App.ui.sub=sub;App.ui.notice=null;App.render();
  focusOn(...first,"[data-panel=remove] [data-act=sub-cancel]",'[data-form="'+sub.kind+'"] [name]');
}
/* Saves the open form, then goes back to its row's Edit button. */
async function saveSub(el,fn){
  const ui=App.ui, {kind,id}=ui.sub||{};
  await saving(el,fn);
  if(ui===App.ui&&!ui.sub)focusOn('[data-act="'+kind+'-edit"][data-id="'+id+'"]','[data-act="'+kind+'-add"]');
}

/* ---------- what app.js calls ---------- */
const parse=r=>{const m=/^production-([^/]+)(?:\/(.+))?$/.exec(r);return m?{id:m[1],page:m[2]||""}:null;};
const CCasting={
  /* A page of this route is about to be drawn: keeps what is typed in formTag's forms on it, and where the keyboard is. */
  enter(r){
    const samePage=route===r;
    route=r;
    hold(samePage);
  },
  /* The HTML for a route such as "production-<id>/edit", or undefined when it isn't one of these screens. */
  screen(r){
    CCasting.enter(r);
    if(r==="todo")return CCasting.todo.html();
    if(r==="templates")return CCasting.messages.screen();
    if(r==="productions")return listScreen();
    if(r==="production-new")return editScreen(null);
    const at=parse(r);if(!at)return undefined;
    const p=S.productions.get(at.id);
    if(!p)return notFound();
    if(at.page==="edit")return editScreen(p);
    if(at.page.startsWith("sheet-"))return CCasting.sheet.html(p,at.page.slice(6));
    return at.page?undefined:productionScreen(p);
  },
  /* A press on [data-act]. */
  act(name,el){
    const ui=App.ui, at=parse(route)||{}, pid=at.id, id=el&&el.dataset&&el.dataset.id;
    switch(name){
      case "production-new":return App.go("#production-new");
      case "production-past":ui.pastOpen=!ui.pastOpen;App.render();return focusOn('[data-act="production-past"]');
      case "production-save":return saving(el,saveProduction(pid==="new"?null:pid));
      case "day-add":case "role-add":return openSub({kind:name.split("-")[0],id:null});
      case "day-edit":case "role-edit":case "place-edit":return openSub({kind:name.split("-")[0],id});
      case "day-remove":case "role-remove":return openSub({kind:name.split("-")[0],id,remove:true});
      case "sub-cancel":{
        waiting(name);
        const sub=ui.sub, box=!!el.closest('[data-form="delete"]');
        if(box)ui.deleteOpen=false;else ui.sub=null;
        App.render();
        return !box&&sub?focusOn(...(sub.opener?[sub.opener]:[]),'[data-act="'+sub.kind+'-delete"]','[data-act="'+sub.kind+'-edit"][data-id="'+sub.id+'"]','[data-act="'+sub.kind+'-add"]','[data-act="cast-more"][data-id="'+sub.id+'"]'):focusOn('[data-act="production-delete"]');
      }
      case "day-save":return saveSub(el,saveDay(pid));
      case "place-save":return saveSub(el,savePlace);
      case "role-save":return saveSub(el,saveRole(pid));
      case "remove-yes":return ui.sub&&ui.sub.kind==="cast"?CCasting.board.act(name,el,pid):removeSub(el);
      case "costumes-delete":return openSub({kind:"costumes",asked:costumesOf(pid).length});
      case "costumes-delete-yes":return deleteCostumes(pid);
      case "production-delete":ui.deleteOpen=true;App.render();return focusOn('[name="delete_title"]');
      case "production-delete-yes":return saving(el,deleteProduction(pid));
      case "sheet-print":return CCasting.sheet.print();
      case "todo-later":return CCasting.todo.later(el);
      default:return CCasting.board.act(name,el,pid);
    }
  },
  /* A change to a field with data-change. */
  change(el){
    if(el.dataset.change==="todo-production")return CCasting.todo.choose(el);
    if(el.dataset.change==="new")showNewFields(el.form);
    if(el.name==="location_id")el.form.elements.location_ok.checked=false;   // the tick was about the other place
    return CCasting.board.change(el);
  }
};
/* All that board.js, messages.js, todo.js and sheet.js use from here. */
CCasting.kit={rows,byText,isPast,rolesOf,castOf,actorCount,actorName,shortDate,dateRun,roleMeta,roleNeeds,
  inp,sel,area,tickBox,formTag,formEnd,itemName,notice,askPanel,problemLine,drawPanel,drawLater,drawAgain,redrawPart,touched,focusOn,nothingTyped,openSub,
  GONE,need,plain,waiting,alone,saving,saveChanges,noteTicks,readAgain,settle,freshen};
window.CCasting=CCasting;
})();
