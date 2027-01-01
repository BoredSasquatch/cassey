/* Cassey's To do screen: everything each actor needs today, across the productions, most urgent first. What is due and in what
   order comes only from C.todo, which app.js works out once each time a page is drawn (App.readDue), for the menu's number too. */
(function(){
"use strict";
const S=CStore.S, App=CApp, esc=C.esc;
const {plural,picture}=App.kit;
const {isPast,byText,actorName,notice,drawAgain,focusOn,nothingTyped,GONE,need,plain,alone,freshen}=CCasting.kit;
/* These are about one day, so by tomorrow it's too late for them. */
const TODAY_ONLY=["reminder_24h","morning_checkin"];
const GROUPS=[["now","Now"],["waiting","Waiting on a reply"],["team","For the team"]];

/* App.ui on this page: todoProduction, the one production shown ("" for all); sub, the open message (see messages.js), with
   row, the row it was opened from, and was {r, at}: that row as it last was, and its place in the list. */
const rowKey=r=>[r.casting.id,r.what,r.day_id||""].join("|");
const rowSel=key=>'[data-row="'+key+'"]';
const openMessage=()=>{const s=App.ui.sub;return s&&s.kind==="message"?s:null;};

function html(){
  freshen(App.ui,drawFresh);
  const lost=CCasting.messageLost();
  keepFocus(lost?['[data-panel="message"] button']:[]);
  if(!App.due){   // never "Nobody is waiting": that isn't known
    const sub=openMessage();
    return lost+'<h1 class="page-title" tabindex="-1">To do</h1><p class="warn" role="alert">Something went wrong, so the list can\'t be shown. Reload the page and try again.</p>'+(sub&&!lost?CCasting.messageFor(sub.id):"");
  }
  const due=App.due, title=id=>(S.productions.get(id)||{}).title||"", busy=new Set(due.map(r=>r.casting.production_id));
  const choices=[...S.productions.values()].filter(p=>!isPast(p)||busy.has(p.id)).sort(byText("title"));
  /* A production that has been deleted, or wrapped with nothing left to do, can't stay chosen. */
  const only=choices.some(p=>p.id===App.ui.todoProduction)?App.ui.todoProduction:"";
  const mine=due.filter(r=>!only||r.casting.production_id===only), {list,ended}=withOpenMessage(mine);
  const actors=new Set(mine.map(r=>r.casting.actor_id)).size;
  const chip=([v,l])=>'<label class="chip"><input type="radio" name="todo_production" data-change="todo-production" value="'+esc(v)+'"'+(v===only?" checked":"")+'><span>'+esc(l)+'</span></label>';
  return lost+'<div class="list-head"><h1 class="page-title" tabindex="-1">To do</h1>'+
      (actors?'<span class="count">'+plural(actors,"actor needs","actors need")+" "+(actors===mine.length?"something":plural(mine.length,"thing","things"))+'</span>':"")+'</div>'+
    notice("cast")+
    (choices.length>1?'<div class="chips" role="radiogroup" aria-label="Productions to show">'+[["","All productions"]].concat(choices.map(p=>[p.id,p.title])).map(chip).join("")+'</div>':"")+
    (list.length?GROUPS.map(([k,label])=>{
      const some=list.filter(r=>r.group===k);
      return some.length?'<h2 class="tg">'+label+' <span>'+some.filter(r=>r!==ended).length+'</span></h2><ul class="todo">'+some.map((r,i)=>rowHtml(r,i,r===ended)).join("")+'</ul>':"";
    }).join(""):'<p class="empty">'+(due.length?"Nobody is waiting on "+esc(title(only))+". There "+(due.length>1?"are ":"is ")+plural(due.length,"thing","things")+" to do on other productions.":"Nobody is waiting. Nice work.")+'</p>');
}
/* The open message shows in the row it was opened from. If that row is settled meanwhile, by a new date for the tape or by a
   colleague, it stays where it was until the message is closed: moving or closing it would lose their place, or their words. */
function withOpenMessage(mine){
  const list=mine.slice(), sub=openMessage();
  if(!sub||!S.castings.has(sub.id))return {list,ended:null};
  if(!sub.row){const first=list.find(r=>r.casting.id===sub.id);if(first)sub.row=rowKey(first);}
  const at=list.findIndex(r=>rowKey(r)===sub.row);
  if(at>=0){sub.was={r:list[at],at};return {list,ended:null};}
  if(!sub.was)return {list,ended:null};
  list.splice(sub.was.at,0,sub.was.r);
  return {list,ended:sub.was.r};
}
/* ended: this row is only here for its open message. */
function rowHtml(r,i,ended){
  const c=S.castings.get(r.casting.id), a=S.actors.get(c.actor_id)||{}, name=actorName(c), key=rowKey(r), sub=openMessage();
  const role=(S.production_roles.get(c.role_id)||{}).name||c.role_name, p=S.productions.get(c.production_id)||{};
  const attrs=' data-id="'+esc(c.id)+'" data-what="'+esc(r.what)+'"'+(r.day_id?' data-day="'+esc(r.day_id)+'"':"");   // an actor can have two rows
  const [,what,rest]=/^(.*?\.)( .*)$/.exec(r.text)||[0,r.text,""];
  return '<li data-casting="'+esc(c.id)+'" data-row="'+esc(key)+'" data-panel="row" tabindex="-1">'+picture(a,"thumb cthumb t"+(i%3))+
    '<div class="cmain">'+(a.id?'<a class="cname" href="#actor-'+esc(a.id)+'"'+attrs+'>'+esc(name)+'</a>':'<span class="cname">'+esc(name)+'</span>')+
      '<div class="csub muted small">'+(role?esc(role)+" · ":"")+'<a href="#production-'+esc(p.id)+'"'+attrs+'>'+esc(p.title)+'</a></div></div>'+
    (ended?'<div class="twhat muted">This is off the list now. Finish the message if they still need it, or close it.</div>'
      :'<div class="twhat"><strong>'+esc(what)+'</strong>'+esc(rest)+'</div>'+
        '<div class="tacts">'+(CCasting.messages.button(c,r)||'<button type="button" class="small" data-act="msg-compose" data-id="'+esc(c.id)+'" aria-label="'+esc("Message about "+name)+'">Message…</button>')+
          (TODAY_ONLY.includes(r.what)?"":'<button type="button" class="small" data-act="todo-later"'+attrs+' aria-label="'+esc("Tomorrow: put off "+name+", "+what)+'">Tomorrow</button>')+'</div>')+
    '<span class="form-error rowerr" role="alert"></span>'+(sub&&sub.row===key?CCasting.messageFor(c.id):"")+'</li>';
}

/* ---------- keeping their place ---------- */
/* When the row the keyboard is in goes, whoever settled it, the keyboard goes to the next row: to the row and not to a button in
   it, so a key pressed again does nothing. After the last row it goes to the heading. first: where to go before any of these. */
function keepFocus(first){
  const at=document.activeElement, main=App.root.querySelector("main"), li=main&&main.contains(at)&&at.closest("[data-row]");
  if(!li)return;
  const all=[...main.querySelectorAll("[data-row]")], after=first.concat(all.slice(all.indexOf(li)).map(x=>rowSel(x.dataset.row)),"h1");
  Promise.resolve().then(()=>{if(App.current==="#todo"&&document.activeElement===document.body)focusOn(...after);});   // after casting.js has tried the same button
}
/* Draws what was read on opening the page, or a new day's list. An open message is left alone: it reads everything again itself,
   and closing it draws the page. */
function drawFresh(){if(!App.ui.sub)drawAgain();}

/* ---------- a list left open ---------- */
/* Before a press on a row does anything: is it still on the list? The page may have been open since yesterday. If it isn't, the
   newest list is drawn and this throws. The row's own message closes too, unless something was typed in it. */
function stillThere(key){
  if((App.readDue()||[]).some(r=>rowKey(r)===key))return;
  const sub=openMessage();
  if(sub&&sub.row===key)try{nothingTyped();App.ui.sub=null;}catch(e){}   // half written or half sent: it stays, marked as off the list
  App.render();
  throw new Error("This list has changed. Check it and try again.");
}
/* Back to this tab on a new day in Sri Lanka. The list is left alone while a message is open or a search is being typed: closing
   the message draws it, and so does the next time back. On other pages only the menu's number changes. */
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState!=="visible"||!App.dueOn||App.dueOn===C.slDate(new Date()))return;
  if(App.current!=="#todo"){
    const link=App.root.querySelector('.nav a[href="#todo"]');
    App.readDue();if(link)link.innerHTML=App.todoLabel();
    return;
  }
  const at=document.activeElement;
  if(!(at&&at.name==="search"&&at.value))drawFresh();
});

/* ---------- Tomorrow, and choosing a production ---------- */
/* Hides this need of this actor's, for the whole team, until the next day in Sri Lanka. */
async function later(el){
  const ui=App.ui, {id,what}=el.dataset, key=el.closest("[data-row]").dataset.row, name=actorName(S.castings.get(id)||{});
  await alone("todo-later|"+id+"|"+what,async()=>{
    need(!TODAY_ONLY.includes(what),"This is about one day, so it can't wait until tomorrow.");
    stillThere(key);
    const sub=openMessage();
    if(sub&&sub.row&&sub.row.startsWith(id+"|"+what+"|")){nothingTyped();ui.sub=null;App.render();}   // its message goes with it
    const told=ui.notice;ui.notice=null;
    try{
      need(S.castings.has(id),GONE);
      await CStore.setLink("casting_snoozes",{casting_id:id,what,until:C.addDays(C.slDate(new Date()),1)},true);
    }catch(e){
      ui.notice=told;
      const line=ui===App.ui&&App.root.querySelector(rowSel(key)+" .rowerr");
      if(line)line.textContent=plain(e);else App.toast(name+" wasn't put off. "+plain(e),true);
      return;
    }
    App.toast(name+": put off until tomorrow.");
  });
}
function choose(el){
  try{nothingTyped();Object.assign(App.ui,{sub:null,notice:null,todoProduction:el.value});}
  finally{App.render();focusOn('[name="todo_production"]:checked');}
}
CCasting.todo={html,later,choose,stillThere};
})();
