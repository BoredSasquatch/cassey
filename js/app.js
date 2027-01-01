/* Cassey screens. Every user value goes through esc() before it reaches HTML. */
(function(){
"use strict";
const S=CStore.S, esc=C.esc;
const NAV=[["todo","To do"],["actors","Actors"],["productions","Productions"],["people","Team"],["templates","Templates"],["backup","Backup"]];
const MORE=[["audit","Audit log"],["import","Import"],["settings","Settings"]];
const LANGS=["Sinhala","Tamil","English"];
const PLAYS=["male","female","any","other"];
const STANDINGS=["active","develop","needs_review","dnc"];
const GUIDE="Write as if the actor could read this.";
const NOTE_LABELS=["","Feedback","Audition","Logistics"];
const DOC_KINDS=["Offer letter","Consent form","Call sheet","Voucher"];
const PAGE=60;
const BK_LABELS=[["actors","Actors"],["actor_guardians","Guardians"],["actor_identity","Gender identity rows"],["actor_protected","Bank and ID rows"],
  ["actor_dnc","Do not cast and review reasons"],["actor_notes","Notes"],["productions","Productions"],["grades","Audition grades"],["castings","Castings"],
  ["production_days","Rehearsal and shoot days"],["production_roles","Roles"],["role_days","Days each role is needed"],["casting_days","Availability answers"],
  ["casting_checks","Coordinator checks ticked"],["casting_events","Moves on the board"],["casting_snoozes","To-do reminders put off"],["messages","Messages sent"],
  ["templates","Message templates"],["costume_photos","Costume photos"],
  ["locations","Locations"],["team_contacts","Team contacts"],["audit_log","Audit log entries"],["settings","Settings"]];
const IN_COSTUMES="costumes/";   // where a backup file keeps costume photos; a headshot's path starts with the actor's id
const photoCount=(heads,costumes)=>plural(heads,"headshot file","headshot files")+(costumes?" and "+plural(costumes,"costume photo","costume photos"):"");
const BK_MIN=12, WRONG_PASS="That passphrase doesn't open this backup.", NOT_EMPTY="Restore only works on an empty Cassey.";
const PERM_LABELS={see_fees:"See fees and payments",edit_fees:"Edit fees",send_money_docs:"Send money documents",see_bank_id:"See bank and ID",
  edit_bank_id:"Edit bank and ID",approve_vouchers:"Approve vouchers",mark_paid:"Mark vouchers paid",see_gender_identity:"See gender identity",
  read_dnc_reason:"Read Do not cast reasons",decide_dnc:"Decide Do not cast",edit_templates:"Edit templates",export:"Export",
  delete:"Delete and erase",manage_people:"Manage people",backup:"Back up and restore (includes every bank, ID and private detail)"};
const sameName=(x,y)=>{const n=v=>String(v==null?"":v).normalize("NFC").trim().replace(/\s+/g," ").toLowerCase();return n(x)!==""&&n(x)===n(y);};
const PROT_FIELDS=[["nic","NIC","p_nic"],["bank_account","Account number","p_account"],["account_name","Account name","p_account_name"],["bank","Bank","p_bank"],["branch","Branch","p_branch"]];

const MEALS=[["","Not asked yet"],["Full meal","Full meal"],["Something lighter","Something lighter"]];
const unread=(n,one,many)=>n?" "+plural(n,one,many)+" couldn't be read, so "+(n===1?"it isn't":"they aren't")+" in the backup.":"";   // gone, or the download failed: nobody knows which
/* Takes a path off the list of the ones a backup's own rows name, once each. One that could lead somewhere else never counts. */
const isNamed=(paths,path)=>!/[\\?#%]/.test(path)&&path.split("/").every(x=>x&&x!=="."&&x!=="..")&&paths.delete(path);
const mealChoices=v=>!v||MEALS.some(([k])=>k===v)?MEALS:MEALS.concat([[v,v]]);   // an answer that isn't one of the choices is kept and shown

/* ---------- small helpers ---------- */
const blankFilters=()=>({q:"",ageMin:"",ageMax:"",includeUnknownAge:false,plays:"",heightMin:"",heightMax:"",languages:"",skills:"",
  standing:C.DEFAULT_STANDINGS.slice(),gradeMin:"",workedBefore:"",area:"",noHeadshot:false,minors:false});
const list=v=>String(v==null?"":v).split(/[,;\n]+/).map(x=>x.trim()).filter(Boolean);
const lines=v=>String(v==null?"":v).split(/\n+/).map(x=>x.trim()).filter(Boolean);
const txt=v=>{const t=String(v==null?"":v).trim();return t||null;};
const int=v=>{const t=String(v==null?"":v).trim();if(!t)return null;const n=Number(t);return Number.isInteger(n)?n:NaN;};
const MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function parseDate(s){
  const m=/^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(String(s||""));
  if(!m)return null;
  const d=m[4]?new Date(s):new Date(+m[1],+m[2]-1,+m[3]);
  return isNaN(d)?null:d;
}
const fmtDate=s=>{const d=parseDate(s);return d?d.getDate()+" "+MONTHS[d.getMonth()]+" "+d.getFullYear():"";};
const fmtMonth=s=>{const d=parseDate(s);return d?MONTHS[d.getMonth()]+" "+d.getFullYear():"";};
function fmtPhone(p){
  const m=/^\+94(\d{2})(\d{3})(\d{4})$/.exec(String(p||""));
  return m?"+94 "+m[1]+" "+m[2]+" "+m[3]:String(p||"");
}
const safeUrl=u=>/^https?:\/\/[^\s"'<>]+$/i.test(String(u||"").trim())?String(u).trim():null;
/* The address of a self-tape, or null. A WhatsApp link isn't one: it has someone's phone number in it. */
function tapeUrl(u){
  const s=safeUrl(u);
  try{return s&&!/(^|\.)(wa\.me|whatsapp\.com)\.?$/i.test(new URL(s).hostname)?s:null;}catch(e){return null;}
}
const extLink=(u,label)=>{const s=safeUrl(u);return s?'<a href="'+esc(s)+'" target="_blank" rel="noopener noreferrer">'+esc(label||s)+'</a>':esc(label||u);};
function initials(name){
  const w=String(name||"").replace(/[<>]/g," ").trim().split(/\s+/).filter(Boolean);
  return w.slice(0,2).map(x=>Array.from(x)[0]).join("").toUpperCase()||"?";
}
const playsText=a=>{
  const p=(a.plays||[]);
  if(!p.length)return "";
  if(p.includes("any"))return "Plays any role";
  return "Plays "+p.join(", ");
};
const playRange=a=>{
  const lo=a.playing_age_min, hi=a.playing_age_max;
  if(lo==null&&hi==null)return "";
  if(lo!=null&&hi!=null)return lo===hi?String(lo):lo+"–"+hi;
  return lo!=null?lo+"+":"up to "+hi;
};
const ageText=a=>{const n=C.age(a.dob);return n===null?"Age unknown":String(n);};
const minorBadge=(a,short)=>C.isMinor(a)?'<span class="badge minor">Under 18</span>':C.maybeMinor(a)?'<span class="badge minor">Under 18?'+(short?"":" Check age")+'</span>':"";
const pill=(standing)=>'<span class="pill st-'+esc(standing)+'">'+esc(C.standingLabel(standing))+'</span>';
const gated=s=>s==="dnc"||s==="needs_review";
const plural=(n,one,many)=>n+" "+(n===1?one:many);

/* A picture slot: initials underneath, the signed-link image on top once it arrives. */
function picture(a,cls){
  const path=a.headshot_path;
  const url=path?CStore.cachedHeadshot(path):null;
  return '<span class="'+cls+'"><span class="initials" aria-hidden="true">'+esc(initials(a.full_name))+'</span>'+
    (path?'<img alt="" data-headshot="'+esc(path)+'"'+(url?' src="'+esc(url)+'"':' hidden')+'>':"")+'</span>';
}

/* On a profile: the action, and where the keyboard goes when the button that was pressed has gone. */
const press=k=>'[data-act="'+k+'"]', PROT_OPEN=[press("protected-hide"),press("protected-reveal")];
const NEXT={"guardian-add":['[name="g_name"]'],"guardian-cancel":[press("guardian-add")],"guardian-save":[press("guardian-add")],
  "note-cancel":[press("note-add")],"note-save":[press("note-add")],"grade-cancel":[press("grade-add")],"grade-save":[press("grade-add")],
  "identity-show":[press("identity-edit")],"identity-edit":['[name="gender_identity"]'],"identity-cancel":[press("identity-edit")],"identity-save":[press("identity-edit")],
  "protected-reveal":PROT_OPEN,"protected-hide":[press("protected-reveal")],"protected-edit":['[name="p_nic"]'],"protected-cancel":PROT_OPEN,"protected-save":PROT_OPEN,
  "standing-set":[press("standing-set")+":not([disabled])"],"erase-cancel":[press("erase-open")]};

/* ---------- the app ---------- */
const App={
  root:null, current:"", busy:Promise.resolve(),
  filters:blankFilters(), shown:PAGE, ui:{},
  erasing:{},   // by actor: what an unfinished erase left behind {unsure, partly}. Kept when the page is left, until a try settles it
  pageTitle:"",   // set by a page that needs its own title while it is drawn: browsers name a PDF after it (sheet.js)
  /* The to-do list, worked out each time a page is drawn, for the menu's number and the To do screen: C.todo's rows, or null if
     that failed. dueOn: the date in Sri Lanka it was worked out for. */
  due:[], dueOn:"",
  readDue(){
    const now=new Date();App.dueOn=C.slDate(now);
    try{App.due=C.todo(S,now);}catch(e){console.error("The to-do list failed:",e);App.due=null;}   // the other pages still work without it
    return App.due;
  },
  todoLabel(){
    const n=(App.due||[]).length;
    return "To do"+(n?'<span class="navn" aria-hidden="true">'+n+'</span><span class="sr">, '+plural(n,"thing","things")+' to do</span>':"");
  },
  picked:new Set(), addTo:{},   // actors ticked in the search results, and the board they're for (board.js)
  /* Revealed bank and ID values live only here, for one actor, until PROT_MS passes or the page changes. */
  prot:{id:null,values:null,edit:false,timer:null}, last4:{}, PROT_MS:60000, auditF:{action:"",person:""},
  token:0, lastRendered:null,   // token changes whenever revealed values are cleared: late answers from before are dropped
  hideProtected(){
    App.token++;clearTimeout(App.prot.timer);
    App.prot={id:null,values:null,edit:false,timer:null};
  },
  showProtected(id,values){
    clearTimeout(App.prot.timer);
    const acct=String(values&&values.bank_account||"").replace(/\D/g,"");
    if(acct.length>=4)App.last4[id]=acct.slice(-4);
    App.prot={id,values:Object.assign({},values),edit:false,timer:null};
    App.armProtected();
  },
  /* the hide timer; not started while the edit form is open (leaving the page, Cancel and Save still hide) */
  armProtected(){
    clearTimeout(App.prot.timer);
    App.prot.timer=setTimeout(()=>{if(App.prot.edit)return;App.hideProtected();App.render();},App.PROT_MS);
  },
  onVisibility(){if(document.visibilityState==="hidden"&&App.prot.values&&!App.prot.edit){App.hideProtected();App.render();}},
  psumBusy:{}, psumFailed:{},
  reset(){App.psumBusy={};App.psumFailed={};App.imp=null;App.bk=null;App.hideProtected();App.lastRendered=null;App.auditF={action:"",person:""};App.last4={};App.filters=blankFilters();App.shown=PAGE;App.picked=new Set();App.addTo={};App.ui={};App.erasing={};App.current="";App.busy=Promise.resolve();},
  start(root){
    App.root=root||document.getElementById("app");
    document.addEventListener("visibilitychange",()=>App.onVisibility());
    window.addEventListener("pagehide",()=>App.hideProtected());
    window.addEventListener("hashchange",()=>{
      const pressed=App.pressed===location.hash;App.pressed="";
      if((location.hash||"#actors")===App.current)return;
      App.render(location.hash||"#actors");App.toHeading();   // no #: the first screen

      if(pressed)window.scrollTo(0,0);   // going back is left to the browser, which knows where they were
    });
    CStore.on(()=>App.render());
    CStore.boot();
  },
  go(hash){
    App.ui={};App.hideProtected();
    if(location.hash!==hash){App.current=hash;location.hash=hash;}
    App.render(hash);App.toHeading();
    window.scrollTo&&window.scrollTo(0,0);
  },
  pressed:"",   // the link just pressed, until its page opens
  /* On a new page the keyboard starts at its heading, and screen readers say it: the link or button pressed has gone. */
  toHeading(){
    const h=App.root.querySelector("main h1");
    if(h){h.tabIndex=-1;h.focus({preventScroll:true});}
  },
  /* Scrolls just enough that what the keyboard is on isn't behind the menu, or behind the bar that stays at the foot of the
     screen. What is out of sight altogether is left alone: they have scrolled away from it. */
  uncover(el){
    const doc=el.ownerDocument, win=doc.defaultView, menu=doc.querySelector(".topbar"), bars=[...doc.querySelectorAll(".savebar,.addbar")];
    if(menu&&menu.contains(el))return;
    const at=x=>x.getBoundingClientRect(), r=at(el.closest(".msent")||/^(checkbox|radio|file)$/.test(el.type)&&el.closest("label")||el);
    if(r.bottom<=0||r.top>=win.innerHeight)return;
    const top=(menu?at(menu).bottom:0)+8, foot=Math.min(win.innerHeight,...bars.filter(b=>el.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING).map(b=>at(b).top))-8;
    if(r.bottom>foot&&r.top>top){if(!bars.some(b=>b.contains(el)))win.scrollBy(0,Math.min(r.bottom-foot,r.top-top));}
    else if(r.top<top&&r.bottom<foot)win.scrollBy(0,r.top-top);
  },
  render(hash){
    const root=App.root||document.getElementById("app");if(!root)return;
    if(App.imp&&App.imp.running&&!App.imp.paint)return;   // a running import repaints itself every few steps, not on every save
    App.bind(root);
    const h=hash||App.current||location.hash||"#actors";
    if(h!==App.lastRendered){
      if(h==="#audit")S.auditLoaded=false;   // reload the log on every entry, however we got here
      if(App.lastRendered==="#import"&&App.imp&&!App.imp.running)App.imp=null;   // the picked files hold personal data: drop them on leaving
      if(App.lastRendered==="#backup"&&App.bk&&!App.bk.busy)App.bk=null;          // so does a picked backup file
      if(App.lastRendered==="#actors")delete App.addTo.back;   // the search was for that board on this visit only
      if(App.lastRendered!==null){App.ui={};App.hideProtected();}
    }
    App.lastRendered=h;
    App.current=h;App.pageTitle="";
    try{root.innerHTML=App.html(h);}
    catch(e){console.error(e);root.innerHTML='<main><div class="card">Something went wrong. Reload the page and try again.</div></main>';}
    document.title=App.pageTitle||"Cassey";
    App.fillPictures(root);
  },
  html(hash){
    if(S.error)return '<main><div class="card">Something went wrong: '+esc(S.error)+'</div></main>';
    if(!S.loaded)return '<div class="center muted">Opening Cassey…</div>';
    if(!S.me)return '<div class="center signin"><img src="img/logo-colour.png" alt="Kehelmala Productions" class="signin-logo"><h1>Cassey<span class="dot">.</span></h1><p class="muted">Kehelmala Productions casting</p><button class="primary" onclick="CStore.signIn()">Sign in with Microsoft</button></div>';
    if(S.me.pending)return '<div class="center signin"><img src="img/logo-colour.png" alt="Kehelmala Productions" class="signin-logo"><h1>Waiting for approval</h1><p class="muted">You\'re signed in as '+esc(S.me.email||S.me.name)+'. The admin needs to approve your account before you can use Cassey. Once they have, reload this page.</p><button type="button" onclick="CStore.signOut()">Sign out</button></div>';
    const route=hash.replace(/^#/,"")||"actors";
    App.readDue();
    return App.topbar(route)+'<main class="'+(route.startsWith("actor-")?"wide":"")+'">'+App.screen(route)+"</main>";
  },
  topbar(route){
    const isOn=k=>route===k||(k==="actors"&&route.startsWith("actor-"))||(k==="productions"&&route.startsWith("production-"));
    const nav=NAV.map(([k,l])=>'<a href="#'+k+'"'+(isOn(k)?' class="on" aria-current="page"':"")+'>'+(k==="todo"?App.todoLabel():l)+'</a>').join("");
    const more=MORE.map(([k,l])=>'<a href="#'+k+'">'+l+'</a>').join("")+(S.mode==="live"?'<button type="button" class="linkish" onclick="CStore.signOut()">Sign out</button>':"");
    return '<header class="topbar"><a class="brand" href="#actors" aria-label="Cassey, actors"><img src="img/logo-colour.png" alt="Kehelmala Productions" class="logo"><span class="word">Cassey<span class="dot">.</span></span></a>'+
      '<nav class="nav" aria-label="Main">'+nav+'</nav>'+
      (route==="actors"?"":'<form class="search" data-form="search" role="search"><input name="search" type="search" placeholder="Search actors" aria-label="Search actors" autocomplete="off"></form>')+
      '<details class="me"><summary>'+(S.mode==="demo"?'<span class="pill demo">Demo</span>':"")+'<span class="me-name">'+esc(S.me.name)+'</span> ▾</summary><div class="me-menu">'+more+'</div></details></header>';
  },
  screen(route){
    if(route==="actors")return App.listScreen();
    if(route.startsWith("actor-"))CCasting.enter(route);   // its forms keep what is typed
    if(route==="actor-new")return App.editScreen(null);
    if(route.startsWith("actor-")){
      const edit=route.endsWith("/edit"), id=route.slice(6).replace(/\/edit$/,"");
      const a=S.actors.get(id);
      if(!a)return '<h1>Actor not found</h1><p><a href="#actors">Back to actors</a></p>';
      return edit?App.editScreen(a):App.profileScreen(a);
    }
    if(route==="audit")return App.auditScreen();
    if(route==="import")return App.importScreen();
    if(route==="backup")return App.backupScreen();
    if(route==="people")return App.peopleScreen();
    const casting=CCasting.screen(route);if(casting!==undefined)return casting;
    const all=NAV.concat(MORE), r=all.find(x=>x[0]===route);
    if(r)return '<h1 class="page-title">'+r[1]+'</h1><p class="muted">There are no settings to change in Cassey.</p>';
    return '<h1 class="page-title">Not found</h1><p><a href="#actors">Back to actors</a></p>';
  },

  /* ---------- bank and ID (see_bank_id) ---------- */
  protectedSection(a){
    if(!CStore.can("see_bank_id"))return "";
    const P=App.prot, mine=P.id===a.id&&P.values, canEdit=CStore.can("edit_bank_id");
    let body;
    if(mine&&P.edit){
      body='<div class="inline-form stack" data-panel="protected">'+PROT_FIELDS.map(([k,l,n])=>'<label>'+l+'<input name="'+n+'" value="'+esc(P.values[k]||"")+'" autocomplete="off"></label>').join("")+
        '<div class="factions"><button type="button" class="primary" data-act="protected-save" data-id="'+esc(a.id)+'">Save</button><button type="button" data-act="protected-cancel">Cancel</button><span class="form-error" role="alert"></span></div></div>';
    }else if(mine){
      const rows=PROT_FIELDS.filter(f=>P.values[f[0]]).map(([k,l])=>'<dt>'+l+'</dt><dd class="pbank">'+esc(P.values[k])+'</dd>').join("");
      body=(rows?'<dl class="facts">'+rows+'</dl>':'<p class="muted">Nothing recorded yet.</p>')+
        '<p class="muted small">Hides again after a minute, or when you leave this page.</p>'+
        '<div class="row-acts"><button type="button" class="linkish" data-act="protected-hide">Hide</button>'+(canEdit?'<button type="button" class="linkish" data-act="protected-edit" data-id="'+esc(a.id)+'">Edit</button>':"")+'</div>';
    }else{
      const sum=CStore.protectedSummary(a.id);
      if(sum===undefined&&!App.psumFailed[a.id])App.fetchSummary(a.id);
      const l4=(sum&&sum.bank_account_last4)||App.last4[a.id];
      const onFile=sum&&sum.has_nic&&sum.has_account&&!l4?"NIC and account on file":sum&&sum.has_account&&!l4?"Account on file":sum&&sum.has_nic?"NIC on file":"";
      const glance=l4?'<span class="mask">'+esc(C.mask(l4))+'</span>'+(onFile?' <span class="muted small">· '+onFile+'</span>':"")
        :onFile?'<span class="muted">'+onFile+'</span>'
        :sum?'<span class="muted">Nothing recorded yet.</span>'
        :App.psumFailed[a.id]?'<span class="muted">Couldn\'t check what is on file. Use Show.</span>':'<span class="muted">Checking…</span>';
      body='<p class="pmask">'+glance+'</p>'+
        '<div class="row-acts"><button type="button" class="linkish" data-act="protected-reveal" data-id="'+esc(a.id)+'">Show</button>'+(canEdit?'<button type="button" class="linkish" data-act="protected-edit" data-id="'+esc(a.id)+'">Edit</button>':"")+'</div>'+
        '<p class="muted small">Showing or editing is recorded in the audit log.</p>';
    }
    return '<section class="block protected"><h2>Bank and ID</h2>'+body+'</section>';
  },

  /* last four and flags, fetched once per actor in live mode; the screen repaints when they arrive */
  fetchSummary(id){
    if(App.psumBusy[id])return;
    App.psumBusy[id]=true;
    CStore.loadProtectedSummary(id).then(()=>{delete App.psumBusy[id];if(App.current==="#actor-"+id)App.render();},
      ()=>{delete App.psumBusy[id];App.psumFailed[id]=true;if(App.current==="#actor-"+id)App.render();});
  },

  /* ---------- privacy tools on the profile (export, delete) ---------- */
  privacySection(a){
    const canX=CStore.can("export"), canD=CStore.can("delete");
    if(!canX&&!canD)return "";
    const ui=App.ui;
    let out='<section class="block privacy" data-panel="privacy"><h2>Privacy</h2>';
    if(canX)out+='<div class="prow"><button type="button" data-act="actor-export" data-id="'+esc(a.id)+'">Export my data</button>'+
      '<p class="muted small">Everything Cassey holds about this actor, as one file, for a request to see their data. Recorded in the audit log.</p></div>';
    if(canD){
      if(ui.eraseOpen)out+='<div class="erasebox" data-panel="erase"><p><strong>Erase this actor.</strong> Their contact details, photos, grades, notes, preferences, message records, bank and ID details, media links and any unfinished casting are deleted for good. '+
        'If they have worked on a production, their name stays on that record.</p>'+
        '<label>Type the actor\'s full name to confirm<input name="erase_name" autocomplete="off" spellcheck="false" value="'+esc(ui.eraseName)+'"></label>'+
        '<div class="factions"><button type="button" class="danger" data-act="erase-confirm" data-id="'+esc(a.id)+'">Erase for good</button><button type="button" data-act="erase-cancel">Cancel</button><span class="form-error" role="alert">'+esc(ui.eraseError)+'</span></div></div>';
      else out+='<div class="prow"><button type="button" class="danger-ghost" data-act="erase-open">Erase…</button><p class="muted small">For a request to be forgotten. Can\'t be undone.</p></div>';
    }
    return out+'</section>';
  },

  /* ---------- team: people and the permission matrix (manage_people) ---------- */
  peopleScreen(){
    const head='<h1 class="page-title">Team</h1>';
    if(!CStore.can("manage_people"))return head+'<p class="muted">Only the admin can manage the team.</p>';
    const roles=[...S.roles.values()].sort((x,y)=>{const o=["admin","producer","casting_director","casting","accounts"];const i=o.indexOf(x.key),j=o.indexOf(y.key);return (i<0?99:i)-(j<0?99:j)||String(x.label).localeCompare(String(y.label));});
    const roleLabel=k=>{const r=S.roles.get(k);return r?r.label||r.key:"No role";};
    const roleSel=(p,dis)=>'<select name="role-'+esc(p.id)+'" data-act="person-role" data-id="'+esc(p.id)+'" aria-label="Role for '+esc(p.name||p.email||"")+'"'+(dis?" disabled":"")+'>'+
      (p.role?"":'<option value="">Choose a role</option>')+roles.map(r=>'<option value="'+esc(r.key)+'"'+(r.key===p.role?" selected":"")+'>'+esc(r.label||r.key)+'</option>').join("")+'</select>';
    const all=[...S.profiles.values()].sort((x,y)=>String(x.name||x.email||"").localeCompare(String(y.name||y.email||"")));
    const pending=all.filter(p=>!p.role&&!p.active), people=all.filter(p=>!(!p.role&&!p.active));
    const who=p=>'<span class="pwho"><strong>'+esc(p.name||p.email||"Unnamed")+'</strong>'+(p.email&&p.email!==p.name?'<span class="muted small">'+esc(p.email)+'</span>':"")+'</span>';
    let out=head+'<p class="muted">Approve new sign-ins, give each person a role, and choose what each role may do. Every change is recorded in the audit log. <button type="button" class="linkish" data-act="people-refresh">Refresh</button></p>';
    out+='<section class="block" data-panel="pending"><h2>Waiting for approval</h2>'+(pending.length?'<ul class="peoplelist">'+pending.map(p=>'<li class="prow-person">'+who(p)+
      '<span class="pacts">'+roleSel(p)+'<button type="button" class="primary small" data-act="person-approve" data-id="'+esc(p.id)+'">Approve</button></span></li>').join("")+'</ul>'
      :'<p class="muted">Nobody is waiting. New people appear here after their first sign-in.</p>')+'<span class="form-error" role="alert"></span></section>';
    out+='<section class="block" data-panel="people"><h2>People</h2><ul class="peoplelist">'+people.map(p=>'<li class="prow-person'+(p.active?"":" off")+'">'+who(p)+
      '<span class="pacts">'+(p.active?"":'<span class="pill">Deactivated</span>')+roleSel(p)+
      '<button type="button" class="small" data-act="person-active" data-id="'+esc(p.id)+'">'+(p.active?"Deactivate":"Reactivate")+'</button></span></li>').join("")+'</ul>'+
      '<span class="form-error" role="alert"></span></section>';
    const grid='<div class="matrixwrap"><table class="matrix"><thead><tr><th scope="col">Permission</th>'+roles.map(r=>'<th scope="col">'+esc(r.label||r.key)+'</th>').join("")+'</tr></thead><tbody>'+
      CStore.PERMS.map(k=>'<tr><th scope="row">'+esc(PERM_LABELS[k]||k)+' <span class="mono small muted">'+esc(k)+'</span></th>'+roles.map(r=>{
        const on=S.role_permissions.has(r.key+"|"+k);
        return '<td><input type="checkbox" data-act="perm-toggle" data-role="'+esc(r.key)+'" data-perm="'+esc(k)+'"'+(on?" checked":"")+' aria-label="'+esc(roleLabel(r.key))+': '+esc(PERM_LABELS[k]||k)+'"></td>';
      }).join("")+'</tr>').join("")+'</tbody></table></div>';
    out+='<section class="block" data-panel="matrix"><h2>Roles and permissions</h2><p class="muted small">Tick a box to let everyone with that role do it. Someone must always keep Manage people.</p>'+grid+'<span class="form-error" role="alert"></span></section>';
    return out;
  },

  /* Runs one Team change, repaints, and shows a refusal (for example the keep-a-manager rule) in that panel. */
  async teamChange(panel,fn,done){
    try{await fn();}
    catch(e){
      App.render();
      const out=App.root.querySelector('[data-panel="'+panel+'"] .form-error');
      if(out){out.textContent=e&&e.message||String(e);return;}
      throw e;
    }
    App.render();
    if(done)App.toast(done);
  },

  /* ---------- import (manage_people: the admin) ---------- */
  importScreen(){
    const head='<h1 class="page-title">Import</h1>';
    if(!CStore.can("manage_people"))return head+'<p class="muted">Only the admin can import.</p>';
    const I=App.imp=App.imp||{names:[],ignored:0,files:{},plan:null,running:false,progress:null,result:null,error:""};
    const intro='<p class="muted">Load the CSV files the converter made. Importing again updates people by their import reference and never adds them twice. Re-importing updates an actor\'s own name, contact and experience fields from the files. A date of birth is only filled in where there is none: one already on the profile is never changed. An actor who already has a guardian keeps them as they are and isn\'t given another. Standing, bank and identity of existing actors are left alone. Nothing is shown here but counts.</p>';
    const picker='<div class="importpick"><label>CSV files<input type="file" name="import_files" multiple accept=".csv,text/csv" data-act="import-files"'+(I.running?" disabled":"")+'></label></div>';
    let body="";
    const unsavedMsg=l=>l&&l.length?'Bank or identity details were not saved for: '+l.map(esc).join(", ")+'. Enter these by hand on each profile.':"";
    if(I.error)body+='<p class="form-error" role="alert">'+esc(I.error)+'</p>';
    if(I.error&&I.unsaved&&I.unsaved.length)body+='<p class="form-error" role="alert">'+unsavedMsg(I.unsaved)+'</p>';
    const p=I.plan;
    if(p&&!I.result){
      const C2=p.counts, names=(I.names||[]).map(esc).join(", ");
      const row=(k,v)=>'<tr><th scope="row">'+esc(k)+'</th><td>'+esc(v)+'</td></tr>';
      body+='<p class="small muted">Files read: '+(names||"none")+(I.ignored?" · "+plural(I.ignored,"file","files")+" not recognised":"")+'</p>'+
        '<table class="importcounts"><tbody>'+
        row("Actors in the file",C2.actors)+row("New actors",p.create)+row("Existing, to update",p.update)+row("Existing, unchanged",p.skip)+
        row("Notes",C2.notes)+row("Guardians",C2.guardians)+row("Gender identity rows to add",p.identityRows)+row("Bank detail rows to add",p.protectedRows)+
        row("Past productions to add",p.productions)+row("Production history rows",C2.history)+row("Locations",C2.locations)+row("Team contacts",C2.team)+
        '</tbody></table>'+
        '<h2 class="importh">Needs a look</h2>'+
        (Object.keys(p.reviewKinds).length?'<ul class="reviewkinds">'+Object.keys(p.reviewKinds).sort().map(k=>'<li><span>'+esc(k)+'</span> <b>'+esc(p.reviewKinds[k])+'</b></li>').join("")+'</ul><p class="small muted">The converter did not merge these. Check them in the spreadsheet after the import.</p>':'<p class="muted">Nothing flagged.</p>')+
        '<div class="savebar"><button type="button" class="primary" data-act="import-run"'+(I.running?" disabled":"")+'>'+(I.running?"Importing…":"Import")+'</button>'+
        '<span class="form-error" role="alert"></span></div>';
    }
    if(I.running&&I.progress){
      const pr=I.progress;
      body+='<div class="importprogress" role="status"><progress max="'+esc(pr.total||1)+'" value="'+esc(pr.done)+'"></progress> <span class="small muted">'+esc(pr.done)+' of '+esc(pr.total)+'</span></div>';
    }
    if(I.result){
      const r=I.result,n=r.failed.length,differ=r.differ||[],dobs=r.dobs||[],broken=r.failed.some(f=>!f.check);   // check: nothing went wrong, but a person has to look
      body+='<div class="card importdone"><h2>'+(n?"Imported, with "+plural(n,"problem","problems"):"Imported")+'</h2>'+
        '<p class="muted">'+esc(r.done)+' steps done. '+esc(r.counts.actors_created)+' new actors, '+esc(r.counts.actors_updated)+' updated, '+esc(r.counts.actors_skipped)+' unchanged.</p>'+
        (n?'<ul class="importfail">'+r.failed.map(f=>'<li><span class="mono">'+esc(f.import_ref)+'</span> '+esc(f.why)+'</li>').join("")+'</ul>'+(broken?'<p class="small muted">Fix the cause, then import the same files again. Bank and identity details are only added for new actors, so enter any listed above by hand.</p>':""):"")+
        (differ.length?'<p>'+esc(plural(r.counts.guardians_differ,"guardian is","guardians are"))+' different in the files. Cassey kept what is on the profiles, so check: '+differ.map(esc).join(", ")+'.</p>':"")+
        (dobs.length?'<p>'+esc(plural(dobs.length,"date of birth is","dates of birth are"))+' different in the files. Cassey kept what is on the profiles, so check: '+dobs.map(esc).join(", ")+'.</p>':"")+
        (r.unsaved&&r.unsaved.length?'<p class="form-error" role="alert">'+unsavedMsg(r.unsaved)+'</p>':"")+
        '<button type="button" data-act="import-clear">Import more files</button></div>';
    }
    return head+intro+(I.result?"":picker)+body;
  },

  /* ---------- backup and restore (backup permission) ---------- */
  backupScreen(){
    const head='<h1 class="page-title">Backup</h1>';
    if(!CStore.can("backup"))return head+'<p class="muted">Only the admin can back up or restore Cassey.</p>';
    if(!CStore.canBackup())return head+'<p class="muted">A backup holds every bank and ID number, gender identity and Do not cast reason. Your role also needs See bank and ID, See gender identity and Read Do not cast reasons before you can back up or restore. Ask the admin.</p>';
    const B=App.bk=App.bk||{file:null,name:"",busy:"",error:"",errorAt:"",msg:"",check:null,result:null};
    const last=S.settings&&S.settings.last_backup_at;
    const dis=B.busy?" disabled":"";
    const err=at=>'<span class="form-error" role="alert">'+(B.errorAt===at?esc(B.error):"")+'</span>';
    const counts=c=>'<table class="importcounts"><tbody>'+BK_LABELS.filter(([k])=>c[k]!=null).map(([k,l])=>'<tr><th scope="row">'+esc(l)+'</th><td>'+esc(c[k])+'</td></tr>').join("")+'</tbody></table>';
    let out=head+'<p class="muted">'+(last?"Last backup: "+esc(fmtDate(last))+".":"No backup yet.")+(C.backupDue(last)?' <strong>A backup is due.</strong>':"")+'</p>';
    if(B.busy)out+='<p class="bkbusy" role="status">'+esc(B.busy)+'</p>';
    if(B.msg)out+='<div class="card bkdone" role="status">'+esc(B.msg)+'</div>';
    out+='<section class="card bkpanel" data-panel="backup-make"><h2>Back up now</h2>'+
      '<p class="muted">Makes one encrypted file with every actor, casting, note, grade, photo, message record and audit entry. Bank and ID numbers stay encrypted inside it. '+
      'Choose a passphrase of at least '+BK_MIN+' characters and keep it somewhere safe: without it the file can\'t be opened, and nobody can reset it.</p>'+
      '<div class="frow"><label>Passphrase<input type="password" name="bk_pass" autocomplete="new-password"'+dis+'></label>'+
      '<label>Passphrase again<input type="password" name="bk_pass2" autocomplete="new-password"'+dis+'></label></div>'+
      '<div class="factions"><button type="button" class="primary" data-act="backup-run"'+dis+'>Back up now</button>'+err("make")+'</div></section>';
    out+='<section class="card bkpanel" data-panel="backup-open"><h2>Restore or check a backup</h2>'+
      '<p class="muted">Checking a file opens it and shows what it holds, without changing anything. Restore only works on an empty Cassey.</p>'+
      '<div class="importpick"><label>Backup file<input type="file" name="bk_file" accept=".cassey" data-act="backup-file"'+dis+'></label>'+
      (B.file?'<span class="small muted">'+esc(B.name)+'</span>':"")+'</div>'+
      '<label>Passphrase<input type="password" name="bk_rpass" autocomplete="off"'+dis+'></label>'+
      '<div class="factions"><button type="button" data-act="backup-check"'+dis+'>Check a backup file</button>'+
      '<button type="button" class="primary" data-act="backup-restore"'+dis+'>Restore</button>'+err("open")+'</div>';
    if(B.check){
      const k=B.check;
      out+='<div class="bkcheck"><h3>This backup opens.</h3><p class="small muted">'+(k.made_at?"Made "+esc(fmtDate(k.made_at))+". ":"")+
        esc(photoCount(k.files,k.costumes))+". "+(k.hasKey?"Holds the data key.":"Has no data key: its bank and ID numbers could not be read after a restore.")+'</p>'+counts(k.counts)+'</div>';
    }
    if(B.result){
      const r=B.result;
      out+=(r.warn?'<p class="form-error" role="alert">'+esc(r.warn)+'</p>':"")+'<div class="bkcheck"><h3>Restored.</h3><p class="small muted">'+esc(photoCount(r.files,r.costumes))+' put back'+
        (r.failed?", "+esc(r.failed)+" not put back":"")+'. People sign in again and the admin approves them on the Team screen.</p>'+counts(r.counts)+'</div>';
    }
    return out+'</section>';
  },
  saveFile(name,bytes){
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));
    const a=document.createElement("a");a.href=url;a.download=name;a.rel="noopener";
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  },
  /* Reads and clears the passphrase fields. The passphrase is kept only by the caller, for one operation. */
  takePass(names){
    return names.map(n=>{const el=App.root.querySelector('[name="'+n+'"]');const v=el?String(el.value||""):"";if(el)el.value="";return v;});
  },
  bkNotEmpty(){return S.actors.size>0||S.productions.size>0||S.locations.size>0||S.team.size>0;},
  async bkOpen(B,pass){
    let data;
    try{data=CBackup.unpack(await CBackup.decrypt(B.file,pass));}
    catch(e){throw Object.assign(new Error(WRONG_PASS),{at:"open"});}
    return data;
  },
  async backupAct(name){
    const B=App.bk;if(!B||B.busy||!CStore.canBackup())return;
    const stop=(msg,at)=>{throw Object.assign(new Error(msg),{at});};
    B.error="";B.errorAt="";B.msg="";
    try{
      if(name==="backup-run"){
        const [p1,p2]=App.takePass(["bk_pass","bk_pass2"]);
        if(p1.length<BK_MIN)stop("The passphrase needs at least "+BK_MIN+" characters.","make");
        if(p1!==p2)stop("The two passphrases don't match. Type them again.","make");
        B.check=null;B.result=null;B.busy="Making the backup…";App.render();
        const key=await CStore.rpc("backup_key");
        const tables=await CStore.rpc("backup_export");
        const files=[];let missing=0, missingCostumes=0;
        for(const a of (tables&&tables.actors)||[]){
          if(!a.headshot_path)continue;
          const bytes=await CStore.headshotBytes(a.headshot_path);
          if(bytes)files.push({path:a.headshot_path,bytes});else missing++;
        }
        for(const p of (tables&&tables.costume_photos)||[]){
          const bytes=await CStore.costumeBytes(p.path);
          if(bytes)files.push({path:IN_COSTUMES+p.path,bytes});else missingCostumes++;
        }
        B.busy="Encrypting…";App.render();
        const enc=await CBackup.encrypt(CBackup.pack(tables,files,key),p1);
        const d=new Date(), name="cassey-backup-"+d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")+".cassey";
        App.saveFile(name,enc);
        await CStore.markBackedUp(d.toISOString());
        B.msg="Backup made: "+name+". Check the file was saved, then store it in the restricted OneDrive folder."+unread(missing,"headshot file","headshot files")+unread(missingCostumes,"costume photo","costume photos")+
          (missing+missingCostumes?" Back up again to try to include them.":"");
      }else if(name==="backup-check"||name==="backup-restore"){
        const [pass]=App.takePass(["bk_rpass"]);
        const restore=name==="backup-restore";
        B.check=null;B.result=null;
        if(restore&&App.bkNotEmpty())stop(NOT_EMPTY+" This one already holds actors or productions.","open");
        if(!B.file)stop("Choose a backup file first.","open");
        if(!pass)stop("Type the backup's passphrase.","open");
        B.busy="Opening the backup…";App.render();
        const data=await App.bkOpen(B,pass);
        const counts={};Object.keys(data.tables||{}).forEach(t=>{counts[t]=Array.isArray(data.tables[t])?data.tables[t].length:0;});
        const costumes=data.files.filter(f=>f.path.startsWith(IN_COSTUMES)).length;
        if(!restore){B.check={counts,files:data.files.length-costumes,costumes,hasKey:!!data.data_key,made_at:data.made_at};return;}
        if(!data.data_key)stop("This backup has no data key, so its bank and ID numbers could not be read. Nothing was restored.","open");
        B.busy="Restoring…";App.render();
        await CStore.rpc("restore_key",{k:data.data_key});
        const done=await CStore.rpc("backup_import",{p:data.tables});
        // the tables are in now: from here on it is a restore, whatever else goes wrong
        B.file=null;B.name="";
        const R=B.result={counts:done||counts,files:0,costumes:0,failed:0,warn:""};let failedCostumes=0, refused=0;
        const paths=(t,k)=>new Set((data.tables[t]||[]).map(r=>r[k]).filter(Boolean)), heads=paths("actors","headshot_path"), clothes=paths("costume_photos","path");
        try{
          B.busy="Putting the photos back…";App.render();
          for(const f of data.files){
            if(!(f.path.startsWith(IN_COSTUMES)?isNamed(clothes,f.path.slice(IN_COSTUMES.length)):isNamed(heads,f.path))){R.failed++;refused++;continue;}
            if(f.path.startsWith(IN_COSTUMES)){try{await CStore.putCostume(f.path.slice(IN_COSTUMES.length),f.bytes);R.costumes++;}catch(e){R.failed++;failedCostumes++;}}
            else try{await CStore.putHeadshot(f.path,f.bytes);R.files++;}catch(e){R.failed++;}
          }
          await CStore.rpc("backup_restore_files",{p_files:R.files+R.costumes,p_failed:R.failed});
          await CStore.reload();
        }catch(e){R.unfinished=true;}
        const lost=R.failed-refused;
        R.warn=[lost?"Restored, but the photos didn't all upload ("+lost+" missing). "+(!failedCostumes?"Add them on each profile.":
          (failedCostumes<lost?"Add headshots again on each profile, and costume photos":"Add costume photos again")+" on the production's board."):"",
          refused?plural(refused,"file","files")+" in the backup "+(refused===1?"doesn't":"don't")+" match any photo in its records, so "+(refused===1?"it wasn't":"they weren't")+" put back.":"",
          R.unfinished?(R.failed?"":"Restored, but the last steps didn't finish. ")+"Reload the page to see everything.":""].filter(Boolean).join(" ");
      }
    }catch(e){
      B.error=e&&e.message||String(e);B.errorAt=e&&e.at||(name==="backup-run"?"make":"open");
    }finally{
      B.busy="";App.render();
    }
  },

  /* ---------- audit log (manage_people) ---------- */
  auditScreen(){
    if(!CStore.can("manage_people"))return '<h1 class="page-title">Audit log</h1><p class="muted">Only the admin can see this.</p>';
    if(!S.auditLoaded&&!App.auditBusy){S.auditError=false;App.auditBusy=CStore.loadAudit().catch(e=>{console.warn("Audit log load failed:",e&&e.message||e);S.auditError=true;S.auditLoaded=true;CStore.emit();}).then(()=>{App.auditBusy=null;});}
    const F=App.auditF;
    const who=id=>{const p=S.profiles.get(id)||S.team.get(id);return p&&p.name?p.name:(id?"Someone who has left":"The system");};
    const mail=id=>{const p=S.profiles.get(id);return p&&p.email&&p.email!==p.name?p.email:"";};   // names can be changed; the sign-in email can't
    const what=r=>{
      if(!r.target_id)return "";
      if(["actors","actor_protected","actor_identity","actor_dnc"].includes(r.target_table)){const x=S.actors.get(r.target_id);return x?x.full_name:"an actor";}
      return r.target_table||"";
    };
    const actions=[...new Set(S.audit.map(r=>r.action))].sort();
    const people=[...new Set(S.audit.map(r=>r.actor_user).filter(Boolean))].sort((x,y)=>who(x).localeCompare(who(y)));
    const rows=S.audit.filter(r=>(!F.action||r.action===F.action)&&(!F.person||r.actor_user===F.person));
    const fmtAt=t=>{const d=new Date(t);return isNaN(d)?"":d.getDate()+" "+MONTHS[d.getMonth()]+" "+d.getFullYear()+", "+String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0");};
    return '<h1 class="page-title">Audit log</h1><p class="muted">Who did what, and when. Entries never hold the details themselves. Showing the newest 500 entries. <button type="button" class="linkish" data-act="audit-refresh">Refresh</button></p>'+
      '<div class="auditfilters"><label>Action<select name="audit_action" data-audit="action"><option value="">All actions</option>'+actions.map(x=>'<option value="'+esc(x)+'"'+(x===F.action?" selected":"")+'>'+esc(x)+'</option>').join("")+'</select></label>'+
      '<label>Person<select name="audit_person" data-audit="person"><option value="">Everyone</option>'+people.map(x=>'<option value="'+esc(x)+'"'+(x===F.person?" selected":"")+'>'+esc(who(x)+(mail(x)?" ("+mail(x)+")":""))+'</option>').join("")+'</select></label></div>'+
      (S.auditError?'<p class="form-error" role="alert">Couldn\'t load the audit log. Try Refresh.</p>':rows.length?'<ul class="auditlist">'+rows.map(r=>'<li class="auditrow"><span class="aat">'+esc(fmtAt(r.at))+'</span><span class="aaction">'+esc(r.action)+(r.detail&&r.detail.restored===true?' <span class="restored">restored</span>':"")+'</span><span class="awho">'+esc(who(r.actor_user))+(mail(r.actor_user)?' <span class="muted small">'+esc(mail(r.actor_user))+'</span>':"")+'</span><span class="awhat">'+esc(what(r))+'</span></li>').join("")+'</ul>'
        :'<p class="muted">'+(S.auditLoaded?"No entries match.":"Loading…")+'</p>');
  },

  /* ---------- actor list ---------- */
  query(){
    const f=App.filters;
    return Object.assign({},f,{plays:f.plays?[f.plays]:[],languages:list(f.languages),skills:list(f.skills)});
  },
  listScreen(){
    const f=App.filters;
    const found=C.filterActors([...S.actors.values()],App.query(),{grades:S.grades,castings:S.castings});
    const shown=found.slice(0,App.shown);
    const v=k=>' name="'+k+'" value="'+esc(f[k])+'"';
    const opt=(val,label,cur)=>'<option value="'+esc(val)+'"'+(String(cur)===String(val)?" selected":"")+'>'+esc(label)+'</option>';
    const chip=(name,value,label,checked)=>'<label class="chip"><input type="checkbox" form="filters" data-autoapply name="'+name+'"'+(value?' value="'+value+'"':"")+(checked?" checked":"")+'><span>'+label+'</span></label>';
    const panel='<aside class="filters"><details'+(window.innerWidth>720||!window.innerWidth?" open":"")+'><summary>Filters</summary>'+
      '<form id="filters" data-form="filters" autocomplete="off">'+
      '<div class="frow"><label>Age from<input type="number" min="0" max="120" inputmode="numeric"'+v("ageMin")+'></label><label>to<input type="number" min="0" max="120" inputmode="numeric"'+v("ageMax")+'></label></div>'+
      '<label class="check"><input type="checkbox" name="includeUnknownAge"'+(f.includeUnknownAge?" checked":"")+'> Include unknown ages</label>'+
      '<label>Plays<select name="plays">'+opt("","Any",f.plays)+PLAYS.map(p=>opt(p,p[0].toUpperCase()+p.slice(1),f.plays)).join("")+'</select></label>'+
      '<div class="frow"><label>Height from<input type="number" min="30" max="260" inputmode="numeric"'+v("heightMin")+'></label><label>to (cm)<input type="number" min="30" max="260" inputmode="numeric"'+v("heightMax")+'></label></div>'+
      '<label>Languages<input'+v("languages")+' placeholder="e.g. Sinhala, English"></label>'+
      '<label>Skills<input'+v("skills")+' placeholder="e.g. dance, driving"></label>'+
      '<label>Area<input'+v("area")+' placeholder="e.g. Colombo"></label>'+
      '<label>Audition grade at least<select name="gradeMin">'+opt("","Any",f.gradeMin)+[2,3,3.5,4,4.5].map(n=>opt(n,n+" / 5",f.gradeMin)).join("")+'</select></label>'+
      '<label>Worked with us<select name="workedBefore">'+opt("","Either",f.workedBefore)+opt("yes","Yes",f.workedBefore)+opt("no","Not yet",f.workedBefore)+'</select></label>'+
      '<div class="factions"><button type="button" class="primary" data-act="filter-apply">Apply</button><button type="button" data-act="filter-clear">Clear</button></div>'+
      '</form></details></aside>';
    const rows=shown.map((a,i)=>{
      const mb=minorBadge(a,true);
      const sub=[a.known_as?"known as "+a.known_as:"",a.screen_name?"“"+a.screen_name+"”":"",a.area||""].filter(Boolean).map(esc).join(" · ");
      return '<li class="pickrow">'+(C.isErased(a)?'<span></span>':'<label class="pick"><input type="checkbox" data-change="pick" value="'+esc(a.id)+'"'+(App.picked.has(a.id)?" checked":"")+' aria-label="Choose '+esc(a.full_name)+'"></label>')+'<a class="arow" href="#actor-'+esc(a.id)+'">'+picture(a,"thumb t"+(i%3))+
        '<span class="who"><strong class="name">'+esc(a.full_name)+'</strong>'+(sub?'<span class="sub">'+sub+'</span>':"")+'</span>'+
        '<span class="age">'+esc(ageText(a))+(mb?" "+mb:"")+'</span>'+
        '<span class="plays">'+esc([playsText(a),playRange(a)].filter(Boolean).join(" · "))+'</span>'+
        '<span class="st">'+pill(a.standing)+'</span></a></li>';
    }).join("");
    const more=found.length>shown.length?'<button type="button" class="more" data-act="show-more">Show '+Math.min(PAGE,found.length-shown.length)+' more</button>':"";
    const banner=CStore.canBackup()&&C.backupDue(S.settings&&S.settings.last_backup_at)?
      '<div class="banner" role="status"><strong>Time to back up Cassey.</strong> '+(S.settings&&S.settings.last_backup_at?"The last backup is more than a week old.":"There is no backup yet.")+' <a href="#backup">Back up now</a></div>':"";
    /* a name search says when a standing that is switched off hides someone, so nobody is added twice */
    const hid=C.hiddenByStanding([...S.actors.values()],f), kinds=STANDINGS.filter(s=>hid.some(a=>a.standing===s));
    const hidden=hid.length?'<p class="hidden-match" role="status"><strong>'+esc(plural(hid.length,"hidden match","hidden matches"))+':</strong> '+
      kinds.map(s=>esc(C.standingLabel(s))+(kinds.length>1?" ("+hid.filter(a=>a.standing===s).length+")":"")).join(", ")+
      ' <button type="button" class="linkish" data-act="show-hidden">Show</button></p>':"";
    return '<div class="list-layout">'+panel+'<section class="results">'+banner+
      '<div class="list-head"><h1 class="page-title">Actors</h1><span class="count" aria-live="polite">'+esc(plural(found.length,"actor","actors"))+'</span><button type="button" class="primary" data-act="actor-new">＋ New actor</button></div>'+
      '<div class="bigsearch"><input name="q" form="filters" type="search" value="'+esc(f.q)+'" placeholder="Search by name or screen name" aria-label="Search actors by name" autocomplete="off"></div>'+
      '<div class="chips" aria-label="Standing">'+STANDINGS.map(s=>chip("standing",s,esc(C.standingLabel(s)),f.standing.includes(s))).join("")+
      '<span class="chip-gap"></span>'+chip("noHeadshot","","No headshot yet",f.noHeadshot)+chip("minors","","Under 18",f.minors)+'</div>'+
      hidden+(shown.length?'<ol class="actor-list">'+rows+'</ol>'+more:hidden?"":'<p class="empty">No actors match. Try fewer filters.</p>')+CCasting.addBar()+
      '</section></div>';
  },
  readFilters(){
    const form=App.root.querySelector('[data-form="filters"]');if(!form)return blankFilters();
    const el=form.elements, val=k=>el[k]?String(el[k].value||"").trim():"";
    const box=k=>{const x=el[k];return !!(x&&x.checked);};
    const standing=[...App.root.querySelectorAll('input[name="standing"]')].filter(x=>x.checked).map(x=>x.value);
    return {q:val("q"),ageMin:val("ageMin"),ageMax:val("ageMax"),includeUnknownAge:box("includeUnknownAge"),plays:val("plays"),
      heightMin:val("heightMin"),heightMax:val("heightMax"),languages:val("languages"),skills:val("skills"),
      standing:standing.length?standing:C.DEFAULT_STANDINGS.slice(),gradeMin:val("gradeMin"),workedBefore:val("workedBefore"),
      area:val("area"),noHeadshot:box("noHeadshot"),minors:box("minors")};
  },

  /* ---------- profile ---------- */
  profileScreen(a){
    const ui=App.ui, minor=C.isMinor(a), maybe=C.maybeMinor(a);
    const castings=[...S.castings.values()].filter(c=>c.actor_id===a.id).sort((x,y)=>String(y.created_at||"").localeCompare(String(x.created_at||"")));
    const guardians=[...S.guardians.values()].filter(g=>g.actor_id===a.id);
    const caption=a.screen_name||String(a.full_name||"").trim().split(/\s+/)[0]||"";

    /* left column */
    const badges=[pill(a.standing),minorBadge(a),
      (playsText(a)||playRange(a))?'<span class="badge">'+esc([playsText(a),playRange(a)].filter(Boolean).join(" · "))+'</span>':""].join("");
    let flag="";
    if(gated(a.standing)){
      const d=CStore.can("read_dnc_reason")?S.dnc.get(a.id):null;
      flag='<div class="flag" role="note"><strong>Check with a producer first</strong>'+
        (d&&d.reason?'<p class="reason">'+esc(d.reason)+'</p>':"")+
        (d&&d.decided_at?'<p class="muted small">Decided '+esc(fmtDate(d.decided_at))+'</p>':"")+'</div>';
    }
    const facts=[["Age",esc(ageText(a))+(a.dob?' <span class="muted">· born '+esc(fmtDate(a.dob))+'</span>':"")],
      ["Height",a.height_cm!=null?esc(a.height_cm)+" cm":""],
      ["Languages",esc((a.languages||[]).join(", "))],
      ["Skills",esc((a.skills||[]).join(", "))],
      ["Area",esc(a.area||"")],
      ["Phone",(a.phones||[]).map(p=>esc(fmtPhone(p))).join("<br>")],
      ["Email",!a.email?"":C.contactFor(a,S.guardians).guardian||S.mode!=="live"?esc(a.email):'<a href="mailto:'+esc(a.email)+'">'+esc(a.email)+'</a>'],   // a child's guardian gets the message, and the demo's addresses are invented
      ["Instagram",a.instagram?esc(a.instagram)+(a.tag_ok===true?' <span class="muted">· happy to be tagged</span>':a.tag_ok===false?' <span class="muted">· don’t tag</span>':""):""],
      ["Socials",esc(a.socials||"")]];
    let dl=facts.filter(f=>f[1]).map(f=>'<dt>'+f[0]+'</dt><dd>'+f[1]+'</dd>').join("");
    if(CStore.can("see_gender_identity")){
      let v;
      if(ui.identityEdit)v='<span class="inline-form" data-panel="identity"><input name="gender_identity" value="'+esc(ui.identity||"")+'" aria-label="Gender identity" placeholder="Leave blank to clear">'+
        '<button type="button" class="small primary" data-act="identity-save">Save</button><button type="button" class="small" data-act="identity-cancel">Cancel</button><span class="form-error" role="alert"></span></span>';
      else v=(ui.identityShown?(ui.identity?esc(ui.identity):'<span class="muted">Not recorded</span>'):'<span class="muted">Private</span>')+
        ' <span class="row-acts">'+(ui.identityShown?"":'<button type="button" class="linkish" data-act="identity-show">Show</button>')+'<button type="button" class="linkish" data-act="identity-edit">Edit</button></span>';
      dl+='<dt>Gender identity</dt><dd>'+v+'</dd>';
    }
    const menu=ui.menu?'<div class="menu" role="menu" aria-label="'+(ui.menu==="whatsapp"?"WhatsApp":"Email")+' templates">'+CCasting.messages.menu(a.id,ui.menu)+'</div>':"";
    const wa='<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1.3-3.9A8 8 0 1 1 8 19.1L4 20z"/></svg>';
    const msg=C.isErased(a)?"":'<div class="msg" data-menu-root><button type="button" class="wa" data-act="msg-menu" data-kind="whatsapp" aria-haspopup="menu" aria-expanded="'+(ui.menu==="whatsapp")+'">'+wa+'WhatsApp ▾</button>'+
      '<button type="button" class="em" data-act="msg-menu" data-kind="email" aria-haspopup="menu" aria-expanded="'+(ui.menu==="email")+'">Email ▾</button>'+menu+'</div>';
    const shot=(!a.headshot_path&&safeUrl(a.headshot_link))?'<a class="orig" href="'+esc(safeUrl(a.headshot_link))+'" target="_blank" rel="noopener noreferrer">Open original</a>':"";
    const side='<section class="side">'+
      '<figure class="polaroid">'+picture(a,"photo")+'<figcaption>'+esc(caption)+'</figcaption></figure>'+
      '<div class="shot-acts"><label class="linkish upload">'+(a.headshot_path?"Replace headshot":"Upload headshot")+'<input type="file" accept="image/*" data-act="headshot-upload" data-id="'+esc(a.id)+'" hidden></label>'+shot+'</div>'+
      '<h1 class="name">'+esc(a.full_name)+'</h1>'+(a.known_as?'<p class="screen">Known as '+esc(a.known_as)+'</p>':"")+(a.screen_name?'<p class="screen">“'+esc(a.screen_name)+'”</p>':"")+
      '<div class="badges">'+badges+'</div>'+flag+
      '<dl class="facts">'+dl+'</dl>'+msg+
      '<button type="button" class="edit" data-act="actor-edit" data-id="'+esc(a.id)+'">Edit details</button></section>';

    /* right column: summary */
    const sum=C.actorSummary(a.id,S,S.perms);
    const fees=CStore.can("see_fees");
    const stat=(label,value,cls)=>'<div class="stat'+(cls?" "+cls:"")+'"><div class="slabel">'+label+'</div><div class="svalue">'+value+'</div></div>';
    const stats='<div class="stats">'+stat("Productions with us",esc(sum.productions))+stat("Last worked",sum.lastWorked?esc(fmtMonth(sum.lastWorked)):"—")+
      stat("Audition grade",sum.gradeAvg!==null?esc(sum.gradeAvg.toFixed(1))+'<span class="of"> / 5</span>':"—")+
      (fees?stat("Total paid",'—<span class="of">Payments aren\'t kept in Cassey yet</span>',"hint"):"")+'</div>';
    const prow=castings.map((c,i)=>{
      const r=sum.rows[i];
      const docs='<span class="dchip none">No documents yet</span>'+
        '<span class="docwrap" data-menu-root><button type="button" class="docbtn" data-act="doc-menu" data-id="'+esc(c.id)+'" aria-haspopup="menu" aria-expanded="'+(ui.docMenu===c.id)+'">＋ Document ▾</button>'+
        (ui.docMenu===c.id?'<div class="menu small" role="menu" aria-label="Add a document">'+DOC_KINDS.map(d=>'<button type="button" role="menuitem" disabled>'+d+'</button>').join("")+'<p class="soon">Documents can\'t be made in Cassey yet.</p></div>':"")+'</span>';
      return '<tr><td class="pname" data-label="Production">'+esc(r.production||"Unknown production")+'</td><td data-label="Role">'+esc(r.role)+'</td>'+
        '<td data-label="Step">'+esc(C.stageLabel(r.stage))+(r.inCasting?' <span class="pill ps-casting">In casting</span>':"")+'</td><td data-label="Dates">'+(r.days.length?esc(CCasting.kit.dateRun(r.days)):"—")+'</td>'+
        (fees?'<td data-label="Fee">—</td><td data-label="Paid">—</td>':"")+'<td data-label="Consent">—</td><td data-label="Voucher">—</td><td class="docs" data-label="Documents">'+docs+'</td></tr>';
    }).join("");
    const ptable='<section class="block"><h2>Productions</h2>'+(castings.length?'<table class="ptable"><thead><tr><th>Production</th><th>Role</th><th>Step</th><th>Dates</th>'+(fees?"<th>Fee</th><th>Paid</th>":"")+'<th>Consent</th><th>Voucher</th><th>Documents</th></tr></thead><tbody>'+prow+'</tbody></table>':'<p class="empty">No productions with Kehelmala yet.</p>')+CCasting.addOne(a.id)+'</section>';

    /* standing */
    let st='<section class="block standing" data-panel="standing"><h2>Standing</h2>'+(gated(a.standing)?'<div class="st-now">'+pill(a.standing)+'</div>':"");
    if(!gated(a.standing))st+='<div class="seg" role="group" aria-label="Set standing">'+["active","develop"].map(s=>'<button type="button" data-act="standing-set" data-value="'+s+'" aria-pressed="'+(a.standing===s)+'"'+(a.standing===s?" disabled":"")+'>'+C.standingLabel(s)+'</button>').join("")+'</div>';
    else if(!CStore.can("decide_dnc"))st+='<p class="muted">Only a producer or admin can change this.</p>';
    if(CStore.can("decide_dnc")){
      const cur=gated(a.standing)?a.standing:"dnc";
      st+='<details class="decide"'+(gated(a.standing)||ui.decideOpen?" open":"")+'><summary>'+(gated(a.standing)?"Change this decision":"Do not cast or Needs review")+'</summary>'+
        '<label>New standing<select name="dnc_standing">'+STANDINGS.map(s=>'<option value="'+s+'"'+(s===cur?" selected":"")+'>'+C.standingLabel(s)+'</option>').join("")+'</select></label>'+
        '<label>Reason<textarea name="dnc_reason" rows="3" placeholder="Needed for Do not cast, optional for Needs review. Only producers and admins read it."></textarea></label>'+
        '<div class="factions"><button type="button" class="primary" data-act="dnc-decide" data-id="'+esc(a.id)+'">Save decision</button><span class="form-error" role="alert"></span></div></details>';
    }
    st+='<span class="form-error" role="alert"></span></section>';

    /* What is typed in these forms is kept when the page is drawn again: see formTag in casting.js. */
    const keptForm=kind=>CCasting.kit.formTag(kind,'subform" data-panel="'+kind+'-form');
    /* guardians: what is missing or wrong can be put right here, because messages go to them and greet them by name */
    const guardianForm=g=>{
      if((ui.guardianSeen||{}).id!==g.id)ui.guardianSeen=g;   // to tell whether a colleague has changed them meanwhile
      const inp=CCasting.kit.inp, row={guardian_name:g.name,guardian_relationship:g.relationship,guardian_phone:g.phone,guardian_email:g.email};
      return CCasting.kit.formTag("guardianname","gname",g.id)+inp(row,"guardian_name","Name")+inp(row,"guardian_relationship","Relationship")+inp(row,"guardian_phone","Phone","tel")+inp(row,"guardian_email","Email","email")+
        '<div class="factions"><button type="button" class="primary" data-act="guardian-name-save" data-id="'+esc(g.id)+'">Save details</button>'+
        '<button type="button" data-act="guardian-name-cancel" data-id="'+esc(g.id)+'">Cancel</button><span class="form-error" role="alert"></span></div></form>';
    };
    const guardianCard=g=>'<div class="gcard"><strong>'+(g.name?esc(g.name):'<span class="muted">Name not given</span>')+'</strong>'+(ui.guardianName===g.id?guardianForm(g)
      :(g.relationship?'<span class="muted">'+esc(g.relationship)+'</span>':"")+(g.phone?'<span>'+esc(fmtPhone(g.phone))+'</span>':"")+(g.email?'<span>'+esc(g.email)+'</span>':"")+
        '<button type="button" class="linkish" data-act="guardian-name" data-id="'+esc(g.id)+'">'+(g.name?'Edit details<span class="sr"> of '+esc(g.name)+'</span>':"Add name or edit details")+'</button>')+'</div>';
    let gb="";
    if(minor||maybe||guardians.length||ui.guardianForm){
      gb='<section class="block guardians" data-panel="guardian"><h2>Guardian</h2>'+
        (minor&&!guardians.length?'<p class="warn">This actor is under 18. Add a guardian before sending anything.</p>':"")+
        (maybe?'<p class="warn">This actor may be under 18. Check their age and add the date of birth. Until then, contact only a parent or guardian.</p>':"")+
        '<div class="gcards">'+guardians.map(guardianCard).join("")+'</div>'+
        (ui.guardianForm?keptForm("guardian")+'<div class="frow"><label>Name<input name="g_name"></label><label>Relationship<input name="g_relationship" placeholder="Mother, uncle…"></label></div>'+
          '<div class="frow"><label>Phone<input name="g_phone" type="tel"></label><label>Email<input name="g_email" type="email"></label></div>'+
          '<div class="factions"><button type="button" class="primary" data-act="guardian-save" data-id="'+esc(a.id)+'">Save guardian</button><button type="button" data-act="guardian-cancel">Cancel</button><span class="form-error" role="alert"></span></div></form>'
          :'<button type="button" class="addbtn" data-act="guardian-add">＋ Add guardian</button>')+'</section>';
    }

    /* other details */
    const dd=(k,v)=>v?'<dt>'+k+'</dt><dd>'+v+'</dd>':"";
    const looks=dd("Build",esc(a.build||""))+dd("Hair",esc(a.hair||""))+dd("Eyes",esc(a.eyes||""))+dd("Skin tone",esc(a.skin_tone||""))+dd("Tattoos",esc(a.tattoos||""))+dd("Piercings",esc(a.piercings||""));
    const media=(a.media_links||[]).map(m=>'<li>'+extLink(m.url,m.label||m.url)+(m.checked_on?' <span class="muted">· checked '+esc(fmtDate(m.checked_on))+'</span>':"")+'</li>').join("");
    const past=(a.past_work_links||[]).map(u=>'<li>'+extLink(u)+'</li>').join("");
    const exp=dd("Experience",a.experience?'<span class="pre">'+esc(a.experience)+'</span>':"")+dd("Past work",past?'<ul class="links">'+past+'</ul>':"")+dd("Audition and self-tapes",media?'<ul class="links">'+media+'</ul>':"");
    const prefs=dd("Dietary",esc(a.dietary||""))+dd("Meal",esc(a.meal_pref||""))+dd("Source",esc(a.source||""));
    const details=(looks||exp||prefs)?'<section class="block"><h2>Details</h2><dl class="facts wide">'+looks+exp+prefs+'</dl></section>':"";

    /* feedback and notes, newest first */
    const items=sum.feedback.map(n=>n.isGrade
      ?{at:n.created_at,head:["Audition grade",n.production,n.overall!=null?n.overall.toFixed(1)+" / 5":"",n.author].filter(Boolean).join(" · "),body:n.body||""}
      :{at:n.created_at||"",head:[n.author,n.label,fmtDate(n.created_at)].filter(Boolean).join(" · "),body:n.body||""});
    const notesHtml=items.map(n=>'<article class="postit'+(n.body.length>180?" long":"")+'"><span class="tape" aria-hidden="true"></span><div class="phead">'+esc(n.head)+'</div><div class="pbody">'+esc(n.body)+'</div></article>').join("");
    const noteForm=ui.noteForm?keptForm("note")+'<p class="guide">'+GUIDE+'</p><label>Note<textarea name="body" rows="4"></textarea></label>'+
      '<label>Label<select name="label">'+NOTE_LABELS.map(l=>'<option value="'+l+'">'+(l||"General")+'</option>').join("")+'</select></label>'+
      '<div class="factions"><button type="button" class="primary" data-act="note-save" data-id="'+esc(a.id)+'">Save note</button><button type="button" data-act="note-cancel">Cancel</button><span class="form-error" role="alert"></span></div></form>'
      :'<button type="button" class="addbtn" data-act="note-add">＋ Add note</button>';
    const scoreField=k=>'<label>'+k.charAt(0).toUpperCase()+k.slice(1)+' (1 to 5)<input type="number" name="g_'+k+'" min="1" max="5" step="1" inputmode="numeric"></label>';
    const prodOpts=[...S.productions.values()].sort((x,y)=>String(x.title||"").localeCompare(String(y.title||""))).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.title||"")+'</option>').join("");
    const gradeForm=ui.gradeForm?keptForm("grade")+'<p class="guide">'+GUIDE+'</p>'+
      '<div class="gscores">'+C.GRADE_KEYS.map(scoreField).join("")+'</div>'+
      '<label>Production<select name="g_production"><option value="">Open audition or none</option>'+prodOpts+'</select></label>'+
      '<label>Comment<textarea name="g_comment" rows="3"></textarea></label>'+
      '<div class="factions"><button type="button" class="primary" data-act="grade-save" data-id="'+esc(a.id)+'">Save grade</button><button type="button" data-act="grade-cancel">Cancel</button><span class="form-error" role="alert"></span></div></form>'
      :'<button type="button" class="addbtn" data-act="grade-add">＋ Add audition grade</button>';
    const feedback='<section class="block"><h2>Feedback and notes</h2>'+(notesHtml?'<div class="postits">'+notesHtml+'</div>':'<p class="empty">No feedback or notes yet.</p>')+'<div class="addrow">'+noteForm+gradeForm+'</div></section>';

    const main='<section class="pmain">'+CCasting.messageTo(a.id)+stats+ptable+gb+st+feedback+details+App.protectedSection(a)+App.privacySection(a)+'</section>';
    return '<p class="crumb"><a href="#actors">← Actors</a></p><div class="profile">'+side+main+'</div>';
  },

  /* ---------- add / edit ---------- */
  /* ui.actorForm: seen, the answers when the page was opened, and drawn, the ones the form was last drawn with. */
  editScreen(a){
    const drawn=App.actorRow(a);
    App.ui.actorForm={seen:(App.ui.actorForm||{seen:drawn}).seen,drawn};
    return App.actorFormHtml(a);
  },
  /* An actor's answers as the form gives them back, to compare with what is in the form. */
  actorRow(a){
    const d=document.createElement("div");d.innerHTML=App.actorFormHtml(a);
    return App.readActorForm(d.querySelector("form")).row;
  },
  actorFormHtml(a){
    const isNew=!a;a=a||{};
    const v=k=>esc(a[k]==null?"":a[k]);
    const inp=(k,label,type,extra)=>'<label>'+label+'<input name="'+k+'" type="'+(type||"text")+'" value="'+v(k)+'"'+(extra||"")+'></label>';
    const langsOther=(a.languages||[]).filter(l=>!LANGS.includes(l)).join(", ");
    const media=App.mediaText(a.media_links);
    const tag=a.tag_ok===true?"yes":a.tag_ok===false?"no":"";
    const sel=(k,opts,cur)=>'<select name="'+k+'">'+opts.map(([val,l])=>'<option value="'+esc(val)+'"'+(String(cur)===val?" selected":"")+'>'+esc(l)+'</option>').join("")+'</select>';
    return '<p class="crumb"><a href="'+(isNew?"#actors":"#actor-"+esc(a.id))+'">← '+(isNew?"Actors":esc(a.full_name))+'</a></p>'+
      CCasting.kit.formTag("actor","editform",a.id||"")+'<h1 class="page-title">'+(isNew?"New actor":"Edit details")+'</h1>'+
      '<fieldset><legend>Identity</legend><div class="grid2">'+inp("full_name","Full name *","text",' required')+
        '<label>Known as<input name="known_as" type="text" value="'+v("known_as")+'"><span class="muted small">The name they go by. Messages greet them by it.</span></label>'+inp("screen_name","Preferred or screen name")+
        inp("dob","Date of birth","date",' max="9999-12-31"')+'<label>Phone numbers<textarea name="phones" rows="2" placeholder="One per line">'+esc((a.phones||[]).join("\n"))+'</textarea></label>'+
        inp("email","Email","email")+inp("socials","Social handles")+inp("instagram","Instagram")+
        '<label>Happy to be tagged in our videos'+sel("tag_ok",[["","Not asked yet"],["yes","Yes"],["no","No"]],tag)+'</label></div></fieldset>'+
      '<fieldset><legend>Roles open to playing</legend><div class="checks">'+PLAYS.map(p=>'<label class="check"><input type="checkbox" name="plays" value="'+p+'"'+((a.plays||[]).includes(p)?" checked":"")+'> '+p[0].toUpperCase()+p.slice(1)+'</label>').join("")+'</div>'+
        '<p class="muted small">Search uses this.'+(CStore.can("see_gender_identity")?" Gender identity is private and set on the profile.":"")+'</p></fieldset>'+
      '<fieldset><legend>Role fit</legend><div class="grid2">'+inp("height_cm","Height (cm)","number",' min="30" max="260" inputmode="numeric"')+inp("build","Build")+inp("hair","Hair colour")+inp("eyes","Eye colour")+
        inp("skin_tone","Skin tone")+inp("tattoos","Tattoos")+inp("piercings","Piercings")+inp("area","Location or area")+
        '<div class="frow">'+inp("playing_age_min","Playing age from","number",' min="0" max="120" inputmode="numeric"')+inp("playing_age_max","to","number",' min="0" max="120" inputmode="numeric"')+'</div></div>'+
        '<div class="checks"><span class="clabel">Languages</span>'+LANGS.map(l=>'<label class="check"><input type="checkbox" name="languages" value="'+l+'"'+((a.languages||[]).includes(l)?" checked":"")+'> '+l+'</label>').join("")+'</div>'+
        '<div class="grid2"><label>Other languages<input name="languages_other" value="'+esc(langsOther)+'" placeholder="Hindi, French"></label>'+
        '<label>Skills<input name="skills" value="'+esc((a.skills||[]).join(", "))+'" placeholder="Dance, singing, voice work, driving"></label></div></fieldset>'+
      '<fieldset><legend>Experience and media</legend><label>Experience and credits<textarea name="experience" rows="3">'+v("experience")+'</textarea></label>'+
        '<div class="grid2"><label>Links to past work<textarea name="past_work_links" rows="3" placeholder="One link per line">'+esc((a.past_work_links||[]).join("\n"))+'</textarea></label>'+
        '<label>Audition and self-tape links<textarea name="media_links" rows="3" placeholder="link | label | date checked (YYYY-MM-DD), one per line; leave a slot empty if unknown">'+esc(media)+'</textarea></label></div></fieldset>'+
      '<fieldset><legend>Preferences</legend><div class="grid2">'+inp("dietary","Dietary restrictions and preferences")+
        '<label>Meal preference'+sel("meal_pref",mealChoices(a.meal_pref),a.meal_pref||"")+'</label>'+inp("source","Where they came from")+'</div></fieldset>'+
      '<p class="muted small">Bank and ID details are on the profile, for the people allowed to see them.</p>'+
      '<div class="savebar"><button type="button" class="primary" data-act="actor-save">'+(isNew?"Add actor":"Save changes")+'</button><a href="'+(isNew?"#actors":"#actor-"+esc(a.id))+'">Cancel</a><span class="form-error" role="alert"></span></div></form>';
  },
  /* Audition/self-tape links as text, one per line: "url | label | date", empty slots kept so the
     positions never shift. Parsing: the url is before the first "|"; with three or more parts the date
     is after the last "|" and everything between (a label may contain "|") is the label. */
  mediaText(links){
    return (links||[]).map(m=>(String(m.url||"")+" | "+String(m.label||"")+" | "+String(m.checked_on||"")).trimEnd()).join("\n");
  },
  parseMedia(text){
    return lines(text).map(l=>{
      const p=l.split("|");
      const m={url:p[0].trim()};
      let label="",date="";
      if(p.length>=3){date=p[p.length-1].trim();label=p.slice(1,-1).join("|").trim();}
      else if(p.length===2){const x=p[1].trim();if(/^\d{4}-\d{2}-\d{2}$/.test(x))date=x;else label=x;}
      if(label)m.label=label;
      if(date)m.checked_on=date;
      return m;
    }).filter(m=>m.url);
  },
  /* Saves only the answers the person changed on the form (row). The database is read again first: if one of those is newer
     there, nothing is saved and the newer answer is shown, so nobody's work is lost without a word. */
  async saveActor(form,row,ui){
    const {need,GONE}=CCasting.kit, id=form.dataset.about, st=ui.actorForm, same=(x,y)=>JSON.stringify(x)===JSON.stringify(y), AGES=["playing_age_min","playing_age_max"];
    need(await CStore.refreshCasting({quiet:true}),"Couldn't check for newer answers, so nothing was saved. Try again.");
    const a=S.actors.get(id);
    need(a,GONE);
    const now=App.actorRow(a), typed=Object.keys(row).filter(k=>!same(row[k],st.drawn[k])&&!same(row[k],now[k]));
    need(a.source!=="erased"||st.seen.source==="erased","This actor has been erased, so nothing was saved.");
    const newer=typed.filter(k=>(AGES.includes(k)?AGES:[k]).some(x=>!same(now[x],st.seen[x])));
    if(newer.length){
      const told=[...new Set(newer.map(k=>App.answerText(form,k,now)))];
      st.seen=now;
      if(ui===App.ui)App.render();
      throw new Error("Someone else has changed "+(told.length>1?"these":"this")+" since you opened this page, so nothing was saved: "+told.join(", ")+
        ". What you typed is still in the form. Change it if you need to, then save again.");
    }
    return typed.length?CStore.save("actors",Object.assign({id},...typed.map(k=>({[k]:row[k]})))):a;
  },
  /* 'Hair colour is now "Black"', with the form's own words. The whole answer: the next save replaces all of it. */
  answerText(form,k,row){
    const v=row[k], age=k.startsWith("playing_age"), el=form.querySelector('[name="'+k+'"]');
    const label=age?"Playing age":{plays:"Roles open to playing",languages:"Languages"}[k]||(el?el.closest("label").firstChild.textContent.replace(" *",""):k);
    let text=age?[row.playing_age_min,row.playing_age_max].map(n=>n==null?"any":n).join(" to "):k==="media_links"?App.mediaText(v):Array.isArray(v)?v.join(", "):v===true?"Yes":v===false?"No":String(v==null?"":v);
    text=text.replace(/\s+/g," ").trim();
    return label+(text?" is now “"+text+"”":" is now empty");
  },
  readActorForm(form){
    const el=form.elements, val=k=>el[k]?el[k].value:"";
    const checked=k=>[...form.querySelectorAll('input[name="'+k+'"]')].filter(x=>x.checked).map(x=>x.value);
    const row={
      full_name:txt(val("full_name")), known_as:txt(val("known_as").replace(/\s+/g," ")), screen_name:txt(val("screen_name")), dob:txt(val("dob")),
      phones:lines(val("phones").replace(/[,;]/g,"\n")).map(C.normPhone).filter(Boolean),
      email:txt(val("email")), socials:txt(val("socials")), instagram:txt(val("instagram")),
      tag_ok:val("tag_ok")==="yes"?true:val("tag_ok")==="no"?false:null,
      plays:checked("plays"),
      height_cm:int(val("height_cm")), build:txt(val("build")), hair:txt(val("hair")), eyes:txt(val("eyes")),
      skin_tone:txt(val("skin_tone")), tattoos:txt(val("tattoos")), piercings:txt(val("piercings")), area:txt(val("area")),
      playing_age_min:int(val("playing_age_min")), playing_age_max:int(val("playing_age_max")),
      languages:[...new Set(checked("languages").concat(list(val("languages_other"))))],
      skills:list(val("skills")),
      experience:txt(val("experience")),
      past_work_links:lines(val("past_work_links")),
      media_links:App.parseMedia(val("media_links")),
      dietary:txt(val("dietary")), meal_pref:txt(val("meal_pref")), source:txt(val("source"))
    };
    let err="";
    if(!row.full_name)err="Add a name.";
    else if([...(row.known_as||"")].length>60)err="Known as can have up to 60 letters.";
    else if(Number.isNaN(row.height_cm)||(row.height_cm!=null&&(row.height_cm<30||row.height_cm>260)))err="Height should be a whole number of centimetres, 30 to 260.";
    else if([row.playing_age_min,row.playing_age_max].some(n=>Number.isNaN(n)||(n!=null&&(n<0||n>120))))err="Playing age should be whole years, 0 to 120.";
    else if(row.playing_age_min!=null&&row.playing_age_max!=null&&row.playing_age_min>row.playing_age_max)err="Playing age: the first age should not be above the second.";
    else if(row.dob&&(!/^\d{4}-\d\d-\d\d$/.test(row.dob)||!parseDate(row.dob)))err="Date of birth should be a date.";
    else if(row.dob&&row.dob>C.slDate(new Date()))err="Date of birth can't be in the future. Check the year.";
    else if(row.media_links.some(m=>m.checked_on&&!parseDate(m.checked_on)))err="Link checked dates should look like 2026-12-14.";
    return {row,err};
  },

  /* ---------- events ---------- */
  bind(root){
    if(root._casseyBound)return;root._casseyBound=true;
    /* once the browser has done its own scrolling. Not for a mouse press: the page would move under it.
       Chrome doesn't call a date or time :focus-visible when it is reached backwards, at its calendar button */
    root.addEventListener("focusin",e=>{const el=e.target;setTimeout(()=>{if(document.activeElement===el&&(el.matches(":focus-visible")||/^(date|time)$/.test(el.type)))App.uncover(el);},0);});
    root.addEventListener("click",e=>{
      const link=e.target.closest('a[href^="#"]');App.pressed=link?link.getAttribute("href"):"";
      const el=e.target.closest("[data-act]");
      if(el&&el.tagName==="INPUT"&&el.type==="file")return;
      if(el&&el.tagName==="SELECT")return;   // selects act on change
      if(!el){
        if((App.ui.menu||App.ui.docMenu)&&!e.target.closest("[data-menu-root]")){App.ui.menu=null;App.ui.docMenu=null;App.render();}
        return;
      }
      e.preventDefault();
      App.run(el.dataset.act,el);
    });
    root.addEventListener("change",e=>{
      const el=e.target;
      if(el.dataset&&el.dataset.act==="headshot-upload")App.run("headshot-upload",el);
      else if(el.dataset&&el.dataset.act==="import-files")App.run("import-files",el);
      else if(el.dataset&&el.dataset.act==="backup-file")App.run("backup-file",el);
      else if(el.dataset&&el.dataset.act==="person-role")App.run("person-role",el);
      else if(el.dataset&&el.dataset.audit){App.auditF[el.dataset.audit]=el.value;App.render();}
      else if(el.hasAttribute&&el.hasAttribute("data-autoapply"))App.run("filter-apply",el);
      else if(el.dataset&&el.dataset.change)App.busy=Promise.resolve().then(()=>CCasting.change(el)).catch(err=>App.fail(el,err&&err.message||String(err)));
    });
    root.addEventListener("submit",e=>{
      e.preventDefault();
      const f=e.target;
      if(f.dataset.form==="filters")App.run("filter-apply",f);
      else if(f.dataset.form==="search"){App.filters=blankFilters();App.filters.q=String(f.elements.search.value||"").trim();App.shown=PAGE;App.go("#actors");}
    });
    /* the filters form has no submit button, so browsers don't submit it on Return: do it here.
       isComposing: Return that only finishes a word typed with a Sinhala or Tamil keyboard is left alone. */
    const applyFrom=el=>{const q=el.name==="q";App.run("filter-apply",el).then(()=>{
      const t=q&&App.root.querySelector('[name="q"]');if(t&&t.focus){t.focus();if(t.setSelectionRange)t.setSelectionRange(t.value.length,t.value.length);}});};
    root.addEventListener("search",e=>{if(e.target.name==="q"&&!e.target.value&&App.filters.q)applyFrom(e.target);},true);   // the box's own clear button
    root.addEventListener("keydown",e=>{
      const t=e.target;
      if(e.key==="Enter"&&!e.isComposing&&t.tagName==="INPUT"&&t.type!=="checkbox"&&t.form&&t.form.id==="filters"){e.preventDefault();applyFrom(t);return;}
      if(e.key==="Escape"&&(App.ui.menu||App.ui.docMenu)){App.ui.menu=null;App.ui.docMenu=null;App.render();}
    });
  },
  run(name,el){
    App.busy=Promise.resolve().then(()=>App.act(name,el)).then(()=>{
      if(NEXT[name]&&document.activeElement===document.body)CCasting.kit.focusOn(...NEXT[name]);
    }).catch(err=>App.fail(el,err&&err.message||String(err)));
    return App.busy;
  },
  fail(el,msg){
    const box=el&&el.closest&&(el.closest("[data-panel]")||el.closest("form"));
    const out=box&&box.querySelector(".form-error");
    if(out&&App.root.contains(out)){out.textContent=msg;return;}
    App.toast(msg,true);
  },
  toast(msg,bad){
    const t=document.getElementById("toasts");if(!t)return;
    const d=document.createElement("div");d.className="toast"+(bad?" bad":"");d.textContent=msg;t.appendChild(d);
    setTimeout(()=>d.remove(),4000);
  },
  async act(name,el){
    const ui=App.ui, id=el&&el.dataset&&el.dataset.id;
    const actorId=()=>id||(App.current.match(/^#actor-([^/]+)/)||[])[1];
    switch(name){
      case "filter-apply":App.filters=App.readFilters();App.shown=PAGE;return App.render();
      case "filter-clear":App.filters=blankFilters();App.shown=PAGE;return App.render();
      case "show-more":App.shown+=PAGE;return App.render();
      case "show-hidden":{
        const f=App.filters, off=C.hiddenByStanding([...S.actors.values()],f).map(a=>a.standing);
        App.filters=Object.assign(blankFilters(),{q:f.q,standing:STANDINGS.filter(s=>f.standing.includes(s)||off.includes(s))});
        App.shown=PAGE;return App.render();
      }
      case "actor-new":return App.go("#actor-new");
      case "actor-edit":return App.go("#actor-"+actorId()+"/edit");
      case "actor-save":return CCasting.kit.saving(el,async form=>{
        const {row,err}=App.readActorForm(form), existing=form.dataset.about;
        CCasting.kit.need(!err,err);
        const saved=await (existing?App.saveActor(form,row,ui):CStore.save("actors",Object.assign(row,{standing:"active"})));
        App.toast(existing?"Saved.":"Actor added.");
        if(ui===App.ui)App.go("#actor-"+saved.id);
      });
      case "guardian-add":ui.guardianForm=true;return App.render();
      case "guardian-cancel":ui.guardianForm=false;return App.render();
      case "guardian-name":CCasting.kit.waiting(name);CCasting.kit.nothingTyped();ui.guardianName=id;App.render();return CCasting.kit.focusOn('[name="guardian_name"]');
      case "guardian-name-cancel":CCasting.kit.waiting(name);ui.guardianName=ui.guardianSeen=null;App.render();return CCasting.kit.focusOn('[data-act="guardian-name"][data-id="'+id+'"]');
      case "guardian-name-save":return CCasting.kit.saving(el,async form=>{
        const {need,GONE,saveChanges,touched,focusOn}=CCasting.kit, val=k=>form.elements["guardian_"+k].value;
        const all={name:txt(val("name")),relationship:txt(val("relationship")),phone:C.normPhone(val("phone"))||null,email:txt(val("email"))};
        const typed=touched(form).map(x=>x.name.replace("guardian_","")), row=Object.fromEntries(typed.map(k=>[k,all[k]]));
        need(await CStore.refreshCasting({quiet:true}),"Couldn't check for newer details, so nothing was saved. Try again.");
        const now=S.guardians.get(id), seen=ui.guardianSeen;
        need(now,GONE);
        if(typed.some(k=>(now[k]||null)!==(seen[k]||null)&&(now[k]||null)!==row[k])){
          ui.guardianSeen=now;
          if(ui===App.ui)App.render();
          throw new Error("Someone else has changed this guardian's details since you opened them, so nothing was saved. On file now: "+
            ([now.name,now.relationship,now.phone&&fmtPhone(now.phone),now.email].filter(Boolean).join(", ")||"nothing")+". Check yours, then save again.");
        }
        const next=Object.assign({},now,row);
        need(next.name||next.relationship||next.phone||next.email,"Add a name or a way to reach them.");
        need(next.name||typed.length&&!now.name,"Write the guardian's name first.");
        await saveChanges("guardians",id,row);
        ui.guardianName=ui.guardianSeen=null;App.toast("Guardian saved.");
        if(ui===App.ui){App.render();focusOn('[data-act="guardian-name"][data-id="'+id+'"]');}
      });
      case "guardian-save":{
        const box=el.closest("[data-panel]"), val=k=>box.querySelector('[name="'+k+'"]').value;
        const g={actor_id:actorId(),name:txt(val("g_name")),relationship:txt(val("g_relationship")),phone:C.normPhone(val("g_phone"))||null,email:txt(val("g_email"))};
        if(!g.name&&!g.relationship&&!g.phone&&!g.email)throw new Error("Add a name or a way to reach them.");
        await CStore.save("guardians",g);
        ui.guardianForm=false;
        return App.render();
      }
      case "note-add":ui.noteForm=true;App.render();{const t=App.root.querySelector('[name="body"]');t&&t.focus&&t.focus();}return;
      case "note-cancel":ui.noteForm=false;return App.render();
      case "grade-add":ui.gradeForm=true;App.render();{const t=App.root.querySelector('[name="g_acting"]');t&&t.focus&&t.focus();}return;
      case "grade-cancel":ui.gradeForm=false;return App.render();
      case "grade-save":{
        const box=el.closest("[data-panel]"), val=k=>box.querySelector('[name="'+k+'"]').value;
        const g={actor_id:actorId(),production_id:val("g_production")||null,reviewer:S.me&&S.me.name||"",comment:txt(val("g_comment"))};
        for(const k of C.GRADE_KEYS){
          const n=int(val("g_"+k));
          if(n===null||isNaN(n)||n<1||n>5)throw new Error("Every score is a whole number from 1 to 5.");
          g[k]=n;
        }
        await CStore.save("grades",g);
        ui.gradeForm=false;
        return App.render();
      }
      case "note-save":{
        const box=el.closest("[data-panel]");
        const body=txt(box.querySelector('[name="body"]').value);
        if(!body)throw new Error("Write the note first.");
        await CStore.save("notes",{actor_id:actorId(),body,label:txt(box.querySelector('[name="label"]').value),author:S.me&&S.me.name||""});
        ui.noteForm=false;
        return App.render();
      }
      case "standing-set":{
        const aid=actorId();
        await CStore.rpc("set_standing",{p_actor:aid,p_standing:el.dataset.value});
        await CStore.refreshActor(aid);return App.render();
      }
      case "dnc-decide":{
        const box=el.closest("[data-panel]");
        const to=box.querySelector('[name="dnc_standing"]').value, reason=txt(box.querySelector('[name="dnc_reason"]').value);
        if(to==="dnc"&&!reason){ui.decideOpen=true;throw new Error("Add a reason. Do not cast needs one.");}
        const aid=actorId();
        await CStore.rpc("decide_dnc",{p_actor:aid,p_standing:to,p_reason:reason});
        ui.decideOpen=false;
        await CStore.refreshActor(aid);return App.render();
      }
      case "identity-show":{
        const r=await CStore.rpc("reveal_identity",{p_actor:actorId()});
        ui.identity=Array.isArray(r)&&r[0]?r[0].gender_identity||"":"";ui.identityShown=true;return App.render();
      }
      case "identity-edit":{
        if(!ui.identityShown){const r=await CStore.rpc("reveal_identity",{p_actor:actorId()});ui.identity=Array.isArray(r)&&r[0]?r[0].gender_identity||"":"";ui.identityShown=true;}
        ui.identityEdit=true;return App.render();
      }
      case "identity-cancel":ui.identityEdit=false;return App.render();
      case "identity-save":{
        const v=txt(el.closest("[data-panel]").querySelector('[name="gender_identity"]').value);
        await CStore.rpc("set_identity",{p_actor:actorId(),p_gender_identity:v||""});
        ui.identity=v||"";ui.identityEdit=false;ui.identityShown=true;return App.render();
      }
      case "protected-reveal":{
        const aid=actorId(), tok=App.token;
        const r=await CStore.rpc("reveal_protected",{p_actor:aid});
        if(App.token!==tok)return;   // the user has moved on: keep nothing
        App.showProtected(aid,Array.isArray(r)&&r[0]||{});return App.render();
      }
      case "protected-hide":App.hideProtected();return App.render();
      case "protected-edit":{
        const aid=actorId(), tok=App.token;
        if(App.prot.id!==aid||!App.prot.values){const r=await CStore.rpc("reveal_protected",{p_actor:aid});if(App.token!==tok)return;App.showProtected(aid,Array.isArray(r)&&r[0]||{});}
        if(App.token!==tok)return;
        clearTimeout(App.prot.timer);App.prot.edit=true;return App.render();
      }
      case "protected-cancel":App.prot.edit=false;App.armProtected();return App.render();
      case "audit-refresh":S.auditLoaded=false;return App.render();
      case "import-files":{
        const I=App.imp;if(!I||I.running||!CStore.can("manage_people"))return;
        I.files={};I.names=[];I.ignored=0;I.error="";I.plan=null;I.unsaved=[];
        for(const f of [...(el.files||[])]){
          const k=String(f.name||"").toLowerCase().replace(/\.csv$/,"");
          if(CImport.FILE_KEYS.includes(k)&&!I.files[k]){I.files[k]=await f.text();I.names.push(k+".csv");}else I.ignored++;
        }
        if(!I.files.actors)I.error="actors.csv is needed. Pick it along with the other files.";
        else I.plan=CImport.plan(I.files,S);
        return App.render();
      }
      case "import-run":{
        const I=App.imp;
        if(!I||!I.plan||I.running||!CStore.can("manage_people"))return;
        I.running=true;I.error="";I.progress={done:0,total:1};I.paint=true;try{App.render();}finally{I.paint=false;}
        let res=null;
        try{
          res=await CImport.apply(I.plan,p=>{I.progress=p;if(p.done%10===0||p.done>=p.total){I.paint=true;try{App.render();}finally{I.paint=false;}}});
        }catch(e){
          console.warn("Import stopped.");
          I.error=e&&e.shown?e.message:"The import stopped. Run it again to add the rest.";   // any other message could quote a row
          I.unsaved=[...new Set((I.unsaved||[]).concat(e&&e.unsaved||I.plan.unsaved||[]))];
        }
        I.running=false;I.progress=null;
        if(res){res.unsaved=[...new Set((I.unsaved||[]).concat(res.unsaved||[]))];I.result=res;I.files={};I.plan=null;}   // clear the files only after a completed run
        return App.render();
      }
      case "import-clear":App.imp=null;return App.render();
      case "people-refresh":return CStore.reload();
      case "perm-toggle":{
        const role=el.dataset.role, perm=el.dataset.perm;
        return App.teamChange("matrix",()=>CStore.setPermission(role,perm,!S.role_permissions.has(role+"|"+perm)));
      }
      case "person-approve":{
        const sel=App.root.querySelector('[name="role-'+CSS.escape(id)+'"]'), role=sel&&sel.value;
        if(!role)throw new Error("Choose a role first.");
        return App.teamChange("pending",()=>CStore.setProfile(id,{role,active:true}),"Approved.");
      }
      case "person-role":{
        const p=S.profiles.get(id);if(!p||!el.value)return;
        if(!p.active&&!p.role)return;   // pending: the role is applied with Approve
        return App.teamChange("people",()=>CStore.setProfile(id,{role:el.value}),"Role changed.");
      }
      case "person-active":{
        const p=S.profiles.get(id);if(!p)return;
        return App.teamChange("people",()=>CStore.setProfile(id,{active:!p.active}));
      }
      case "actor-export":{
        const data=await CStore.exportActor(id);
        App.saveFile("cassey-actor-"+id+".json",new TextEncoder().encode(JSON.stringify(data,null,2)));
        const gone=data.photos_missing;
        return App.toast("Export saved. "+(gone?plural(gone,"photo","photos")+" couldn't be read, so "+(gone===1?"it isn't":"they aren't")+" in the file. ":"")+"Send it to the actor through a private channel, then delete your copy.");
      }
      case "erase-open":ui.eraseOpen=true;App.render();{const t=App.root.querySelector('[name="erase_name"]');t&&t.focus&&t.focus();}return;
      case "erase-cancel":if(CCasting.kit.waiting(name))return;ui.eraseOpen=false;ui.eraseName=ui.eraseError="";return App.render();
      case "erase-confirm":{
        const a=S.actors.get(id);if(!a)return;
        const typed=el.closest("[data-panel]").querySelector('[name="erase_name"]').value;
        if(!sameName(typed,a.full_name))throw new Error("Type the actor's full name exactly as it is shown to erase them.");
        return CCasting.kit.alone(name,async()=>{
          ui.eraseName=typed;ui.eraseError="";
          let res;
          try{res=await CStore.eraseActor(id);}
          catch(e){
            // the page may have been drawn again since the click, so the message is put in the box that is there now
            // a try that stopped before it could look (unsure not set) leaves an earlier doubt as it was
            const was=App.erasing[id]||{}, now=App.erasing[id]={unsure:e.unsure==null?!!was.unsure:e.unsure,partly:!!(was.partly||e.partly)};
            const who=a.full_name, m=ui.eraseError=CCasting.kit.plain(e)+((S.actors.get(id)||a).source==="erased"?" "+who+" has been erased already, but this last check didn't finish. Press Erase for good again to finish.":now.unsure?" "+who+" may or may not have been erased. Press Erase for good again to be sure.":
              now.partly?" "+who+" hasn't been erased, but some of their photos have been removed. Press Erase for good again to finish.":" "+who+" hasn't been erased.");
            const box=ui===App.ui&&App.root.querySelector('[data-panel="erase"] .form-error');
            if(box)box.textContent=m;else App.toast(m,true);
            return;
          }
          delete App.erasing[id];
          App.toast(res.warning?"Erased. "+res.warning:"Erased.");
          if(ui===App.ui)App.go("#actors");
        });
      }
      case "backup-run":case "backup-check":case "backup-restore":return App.backupAct(name);
      case "backup-file":{
        const B=App.bk, f=el.files&&el.files[0];if(!B||B.busy||!f)return;
        B.file=new Uint8Array(await f.arrayBuffer());B.name=f.name||"";B.check=null;B.result=null;B.error="";B.msg="";
        return App.render();
      }
      case "protected-save":{
        const box=el.closest("[data-panel]"), v=n=>txt(box.querySelector('[name="'+n+'"]').value);
        const args={p_actor:actorId(),p_nic:v("p_nic"),p_account:v("p_account"),p_account_name:v("p_account_name"),p_bank:v("p_bank"),p_branch:v("p_branch")};
        const tok=App.token;
        await CStore.rpc("set_protected",args);
        if(App.token!==tok)return;
        App.showProtected(args.p_actor,{nic:args.p_nic,bank_account:args.p_account,account_name:args.p_account_name,bank:args.p_bank,branch:args.p_branch});
        if(!App.last4[args.p_actor]||!args.p_account)delete App.last4[args.p_actor];
        App.toast("Bank and ID saved.");return App.render();
      }
      case "msg-menu":ui.docMenu=null;ui.menu=ui.menu===el.dataset.kind?null:el.dataset.kind;return App.render();
      case "doc-menu":ui.menu=null;ui.docMenu=ui.docMenu===id?null:id;return App.render();
      case "headshot-upload":{
        const f=el.files&&el.files[0];if(!f)return;
        if(f.type&&!/^image\//.test(f.type))throw new Error("Choose a picture file.");
        App.toast("Uploading the headshot…");
        await App.uploadHeadshot(id,f);
        App.toast("Headshot saved.");
        return App.render();
      }
      default:return CCasting.act(name,el);
    }
  },

  /* ---------- headshots ---------- */
  async resizeImage(blob,max){
    let bmp;
    try{bmp=await createImageBitmap(blob);}
    catch(e){throw new Error("This photo format can't be read here. Save it as JPG or PNG and try again.");}
    const k=Math.min(1,max/Math.max(bmp.width,bmp.height));
    const w=Math.round(bmp.width*k), h=Math.round(bmp.height*k);
    const c=document.createElement("canvas");c.width=w;c.height=h;
    const g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,w,h);g.drawImage(bmp,0,0,w,h);
    bmp.close&&bmp.close();
    return new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error("That picture could not be read.")),"image/jpeg",0.85));
  },
  async uploadHeadshot(actorId,file){
    const small=await App.resizeImage(file,1200);
    return CStore.uploadHeadshot(actorId,small);
  },
  fillPictures(root){
    const imgs=[...root.querySelectorAll("img[data-headshot]")];
    const set=()=>imgs.forEach(img=>{const u=CStore.cachedHeadshot(img.dataset.headshot);if(u&&img.getAttribute("src")!==u){img.src=u;img.hidden=false;}});
    set();
    const missing=imgs.filter(i=>!i.getAttribute("src")).map(i=>i.dataset.headshot);
    if(missing.length&&S.mode==="live")CStore.headshotUrls(missing).then(set).catch(()=>{});
    root.querySelectorAll("img[data-costume]").forEach(img=>App.fillCostume(img));
  },
  costumeLinks:new Map(),   // path -> the request for its signed link, while it is on its way
  /* A costume photo, over the words that hold its place. Its link is never logged. */
  async fillCostume(img){
    const path=img.dataset.costume, words=img.previousElementSibling, failed=()=>{img.hidden=true;words.hidden=false;words.textContent="Couldn't load this photo.";};
    const show=u=>{img.onerror=failed;img.src=u;img.hidden=false;words.hidden=true;};
    const had=CStore.cachedCostume(path);if(had)return show(had);
    // the page may be drawn again before the link comes: the pictures drawn meanwhile wait for the same one
    if(!App.costumeLinks.has(path))App.costumeLinks.set(path,CStore.costumeUrl(path).catch(()=>null).finally(()=>App.costumeLinks.delete(path)));
    const u=await App.costumeLinks.get(path);
    if(u)show(u);else failed();
  }
};
App.kit={txt,int,list,safeUrl,tapeUrl,extLink,plural,sameName,initials,picture,pill,fmtPhone,LANGS,PLAYS,mealChoices};   // for casting.js and the files after it
window.CApp=App;
})();
