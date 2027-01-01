/* Cassey's shortlist sheet: one role's actors on a page to print or save as a PDF. It goes to people outside the team, so it is
   built only from the facts picked in factsOf, never from a whole actor or from pieces drawn for the team's own screens. */
(function(){
"use strict";
const S=CStore.S, App=CApp, esc=C.esc;
const {tapeUrl,plural,initials}=App.kit;
const {rolesOf,drawLater,drawAgain,freshen}=CCasting.kit;
const MONTHS=["January","February","March","April","May","June","July","August","September","October","November","December"];
const AGAIN_MS=1000;   // a second press this soon after printing is a double-click

/* App.ui on this page: printing, true from a press until just after it has printed; step, what is awaited meanwhile: "board" or
   "photos"; unchecked, true if the board couldn't be read, so nothing was printed; missed, how many photos have still not come
   since it was printed without them, or null if it had them all. */

/* ---------- what may be on the sheet ---------- */
/* Everything the sheet says about one actor. Standing, contacts, notes, fees and the step they are at must never be added here.
   The tape is the casting's, the one sent for this role. The links on the profile are for the team: they may be other clients'. */
function factsOf(c){
  const a=S.actors.get(c.actor_id), age=C.age(a.dob), height=Number(a.height_cm);
  const grade=C.gradeAverages([...S.grades.values()].filter(g=>g.actor_id===a.id)).overall;
  return {name:a.full_name, photo:a.headshot_path||"",
    age:age===null||C.dobUnclear(a)?"Not known":String(age),
    height:height>0?height+" cm":"Not recorded",
    languages:(a.languages||[]).join(", ")||"Not recorded",
    grade:grade===null?"Not graded yet":grade.toFixed(1)+" / 5",
    tape:tapeUrl(c.tape_link)};
}
/* Who goes on it, in the board's order. Anyone marked Do not cast is left off, and so is anyone whose record isn't here to check. */
function peopleOn(p,role){
  const cast=CCasting.board.inOrder(p,role), on=cast.filter(c=>S.actors.has(c.actor_id)&&S.actors.get(c.actor_id).standing!=="dnc");
  return {on,left:cast.length-on.length};
}

/* ---------- the page ---------- */
const longDate=d=>{const [y,m,n]=d.split("-").map(Number);return n+" "+MONTHS[m-1]+" "+y;};
function actorHtml(f){
  const fact=(label,html)=>'<dt>'+label+'</dt><dd>'+html+'</dd>';
  return '<li class="sactor"><div class="polaroid"><span class="photo"><span class="initials" aria-hidden="true">'+esc(initials(f.name))+'</span>'+
      (f.photo?'<img alt="" data-photo="'+esc(f.photo)+'" hidden>':'<span class="nophoto">No photo yet</span>')+'</span></div>'+
    '<div class="sfacts"><h2>'+esc(f.name)+'</h2><dl class="facts">'+fact("Age",esc(f.age))+fact("Height",esc(f.height))+fact("Languages",esc(f.languages))+
      fact("Audition grade",esc(f.grade))+fact("Self-tape",f.tape?'<a href="'+esc(f.tape)+'" target="_blank" rel="noopener noreferrer">'+esc(f.tape)+'</a>':"No link yet")+'</dl></div></li>';
}
const leftText=n=>n?plural(n,"actor is","actors are")+" left off this sheet. The board has the full list.":"";
function statusText(){
  const {step,unchecked,missed}=App.ui;
  if(step)return step==="board"?"Checking the board…":"Getting the photos ready…";
  if(unchecked)return "Couldn't check the board, so nothing was printed. Check your connection and try again.";
  if(missed===0)return "The photos are all here now. Print again to include them.";
  return missed?plural(missed,"photo","photos")+" didn't load, so initials are shown instead. Press the button to try again.":"";
}
/* The button and the notes beside it, which are never printed. drawBar fills in the rest. */
const barHtml=left=>'<div class="sheetbar"><button type="button" class="primary" data-act="sheet-print">Print or save as PDF</button><span role="status"></span>'+
  (left?'<p>'+leftText(left)+'</p>':"")+'<p class="muted small">For a clean page, turn off headers and footers in the print window.</p></div>';
function html(p,roleId){
  freshen(App.ui,drawAgain,{grades:true});
  const back='#production-'+esc(p.id), role=rolesOf(p).find(r=>r.id===roleId);
  if(!role)return '<h1 class="page-title">Role not found</h1><p>It may have been removed from '+esc(p.title)+'. <a href="'+back+'">Back to the board</a></p>';
  const crumb='<p class="crumb"><a href="'+back+'">← '+esc(p.title)+'</a></p>', {on,left}=peopleOn(p,role);
  if(!on.length)return crumb+'<h1 class="page-title">'+esc(role.name)+'</h1><p class="empty">'+(left?'There is nobody to put on this sheet. <span class="sleft">'+leftText(left)+'</span>':"No actors on this role yet. Add them from the board first.")+'</p>';
  App.pageTitle="Shortlist for "+role.name+", "+p.title;
  Promise.resolve().then(()=>{drawBar();loadPhotos();});
  return crumb+barHtml(left)+'<article class="sheet"><header><p class="skick"><span>Kehelmala Productions</span><span>'+longDate(C.slDate(new Date()))+'</span></p>'+
    '<h1>'+esc(role.name)+'</h1><p class="scount">Shortlist for '+esc(p.title)+' · '+plural(on.length,"actor","actors")+'</p></header>'+
    '<ul class="slist">'+on.map(c=>actorHtml(factsOf(c))).join("")+'</ul></article>';
}

/* ---------- photos ----------
   All of them are asked for as soon as the page is drawn, for anyone who prints from the browser's own menu. Until one has
   loaded, and if it can't be, the initials show. */
const loads=new WeakMap();   // picture -> a promise of whether it loaded; forgotten if it didn't, so that it can be tried again
const photosHere=()=>[...App.root.querySelectorAll(".sheet img[data-photo]")];
const show=img=>new Promise(done=>{
  const url=CStore.cachedHeadshot(img.dataset.photo);
  if(!url)return done(false);
  img.onload=()=>{
    img.hidden=false;done(true);
    if(App.ui.missed&&img.isConnected){App.ui.missed=photosHere().filter(x=>x.hidden).length;drawBar();}   // too late for that printing
  };
  img.onerror=()=>done(false);
  img.src=url;
});
function loadPhotos(){
  const imgs=photosHere(), fresh=imgs.filter(x=>!loads.has(x));
  if(fresh.length){
    const links=CStore.headshotUrls(fresh.map(x=>x.dataset.photo)).catch(()=>{});
    fresh.forEach(x=>loads.set(x,links.then(()=>show(x)).then(ok=>{if(!ok)loads.delete(x);})));
  }
  return Promise.all(imgs.map(x=>loads.get(x)));
}

/* ---------- printing ---------- */
function drawBar(){
  const bar=App.root.querySelector(".sheetbar");
  if(!bar)return;
  bar.querySelector("[role=status]").textContent=statusText();   // the element stays, or screen readers wouldn't say it
  bar.querySelector("button").setAttribute("aria-disabled",String(!!App.ui.step));
}
/* What p comes to, or false after ms. */
const within=(ms,p)=>Promise.race([p,new Promise(r=>setTimeout(r,ms,false))]);
/* Reads the board again and draws the page from it, since someone may have come off it. False if the read never settled. */
async function checkBoard(ui){
  if(!await CStore.refreshCasting({grades:true,quiet:true}))return false;
  if(ui===App.ui)await new Promise(r=>drawLater(ui,()=>{drawAgain();r();}));
  return true;
}
async function photosReady(ui){
  let imgs;
  do{imgs=photosHere();await loadPhotos();}while(ui===App.ui&&imgs.some(x=>!x.isConnected));   // the page was drawn again meanwhile
}
/* Nothing is printed unless the board could be read again: the page may show someone who must not be on it any more. A photo
   is worth waiting for, but it can be done without. */
async function print(){
  const ui=App.ui, live=S.mode==="live";
  if(ui.printing)return;
  Object.assign(ui,{printing:true,step:live?"board":"photos",unchecked:false,missed:null});
  drawBar();
  let printed=false;
  try{
    if(live){
      const checked=await within(CCasting.sheet.CHECK_MS,checkBoard(ui)).catch(e=>{console.warn("Refresh failed:",e&&e.message||e);return false;});
      if(ui!==App.ui)return;
      if(!checked){ui.unchecked=true;return;}
      ui.step="photos";drawBar();
    }
    await within(CCasting.sheet.WAIT_MS,photosReady(ui));
    if(ui!==App.ui||!App.root.querySelector(".sheet"))return;
    ui.missed=photosHere().filter(x=>x.hidden).length||null;
    ui.step="";drawBar();
    printed=true;window.print();
  }finally{
    ui.step="";
    if(ui===App.ui)drawBar();
    setTimeout(()=>{ui.printing=false;},printed?AGAIN_MS:0);
  }
}
/* A Sinhala or Tamil layout gives its own letter for the P key, so there the key itself counts. */
const isP=e=>/^\p{Script=Latin}$/u.test(e.key)?e.key.toLowerCase()==="p":e.code==="KeyP";
/* Command+P or Ctrl+P does what the button does: always in live mode, where the board must be checked, and in demo while photos
   are still coming. Nothing can do that for the browser's own menu. */
document.addEventListener("keydown",e=>{
  if(!(e.metaKey||e.ctrlKey)||e.altKey||e.shiftKey||!isP(e)||!App.root||!App.root.querySelector(".sheet"))return;
  if(S.mode!=="live"&&!App.ui.step&&!photosHere().some(x=>x.hidden&&loads.has(x)))return;
  e.preventDefault();
  App.run("sheet-print");
});
CCasting.sheet={html,print,CHECK_MS:15000,WAIT_MS:15000};
})();
