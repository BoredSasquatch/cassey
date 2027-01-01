/* Demo data: invented people only. None of these are real. Shown when config.js has no Supabase details. */
(function(){
"use strict";
const yr=new Date().getFullYear();
/* Rows use the actors columns from 001-schema.sql only. plays is "roles open to playing" (search uses it). */
const A=(n,full,dob,plays,standing,phone,extra)=>Object.assign({id:"demo-actor-"+n,full_name:full,dob,plays:[plays],standing,phones:[phone],email:"",created_at:"2026-01-01T00:00:00Z"},extra||{});
/* Dates in "Invented Rain Film" are counted from today in Sri Lanka (UTC+5:30), so its board is always mid-casting. */
const DAY=86400000;
const day=n=>new Date(Date.now()+5.5*3600000+n*DAY).toISOString().slice(0,10);
const at=n=>new Date(Date.now()+n*DAY).toISOString();
/* One of its castings: n is the number in the row's id, actor the demo actor's, moved the day of the last move. */
const cast=(n,actor,role,stage,moved,extra)=>Object.assign({id:"demo-casting-"+n,created_at:at(-9),actor_id:"demo-actor-"+actor,production_id:"demo-prod-3",
  role_id:"demo-role-"+role,role_name:null,tier:null,stage,stage_at:at(moved),stage_by:"demo-me",leave_reason:null,tape_due:null,tape_link:null,tape_received:false},extra||{});
const move=(n,from,to,moved,reason)=>({id:"demo-event-"+n,casting_id:"demo-casting-"+n,from_stage:from,to_stage:to,missing:[],reason:reason||null,by_user:"demo-me",at:at(moved)});
const msg=(id,actor,n,key,sent,day_id)=>({id:"demo-message-"+id,actor_id:"demo-actor-"+actor,casting_id:"demo-casting-"+n,day_id:day_id||null,template_key:key,
  channel:"whatsapp",to_guardian:false,sent_by:"demo-me",sent_at:at(sent)});
const tick=(n,item)=>({casting_id:"demo-casting-"+n,item,done_by:"demo-me",done_at:at(-1)});
const answer=(n,d)=>({casting_id:"demo-casting-"+n,day_id:"demo-day-"+d,answer:"yes"});

/* The original wording of the nine message templates: the same text as 008-casting.sql, and the only copy in the app. */
window.CASSEY_TEMPLATES=[
 {key:"availability",label:"Availability check",subject:"Availability for [Production]",money:false,
body:`Hi [Name],

This is [Your name] from Kehelmala Productions. We're casting [Production] and would love to consider you for the role of [Character].

The dates are: [Date]

Could you let us know if you're free? If you are, we may ask you for a short self-tape next.

Warm wishes,
[Your name]
Kehelmala Productions`,
body_guardian:`Hi [Name],

This is [Your name] from Kehelmala Productions. We're casting [Production] and would love to consider [Actor] for the role of [Character].

The dates are: [Date]

Could you let us know if [Actor] is free, and if you're happy for them to take part? If so, we may ask for a short self-tape next.

Warm wishes,
[Your name]
Kehelmala Productions`},
 {key:"self_tape",label:"Self-tape instructions",subject:"Self-tape for [Production]",money:false,
body:`Hi [Name],

Thank you for your interest in [Production]. We'd love to see a self-tape from you for the role of [Character].

A few tips:
- Film somewhere quiet
- Wear a plain outfit in a neutral colour
- No make-up or jewellery, please
- Ask someone off camera to read the other lines
- Keep your acting natural and subtle

Please send it to us by [Tape due]. If you have any questions, just ask.

Warm wishes,
[Your name]
Kehelmala Productions`,
body_guardian:`Hi [Name],

Thank you for your interest in [Production]. We'd love to see a self-tape from [Actor] for the role of [Character].

A few tips for filming it together:
- Film somewhere quiet
- Dress [Actor] in a plain outfit in a neutral colour
- No make-up or jewellery, please
- Ask someone off camera to read the other lines
- Encourage [Actor] to keep it natural and subtle

Please send it to us by [Tape due]. If you have any questions, just ask.

Warm wishes,
[Your name]
Kehelmala Productions`},
 {key:"tape_followup",label:"Self-tape follow-up",subject:"The self-tape for [Production]",money:false,
body:`Hi [Name],

We're still finalising the cast for [Production] and would love to see your self-tape for [Character]. We need it by [Tape due].

Are you still able to send it? If anything is making it difficult, let us know.

Warm wishes,
[Your name]
Kehelmala Productions`,
body_guardian:`Hi [Name],

We're still finalising the cast for [Production] and would love to see [Actor]'s self-tape for [Character]. We need it by [Tape due].

Are you still able to send it? If anything is making it difficult, let us know.

Warm wishes,
[Your name]
Kehelmala Productions`},
 {key:"regret",label:"Not selected this time",subject:"Thank you from [Production]",money:false,
body:`Hi [Name],

Thank you for your time and the effort you put in for [Production]. We've chosen another actor for the role of [Character] this time.

We really enjoyed getting to know your work, and we hope to work together in the future.

Warm wishes,
[Your name]
Kehelmala Productions`,
body_guardian:`Hi [Name],

Thank you for your time, and please thank [Actor] for the effort they put in for [Production]. We've chosen another actor for the role of [Character] this time.

We really enjoyed getting to know [Actor]'s work, and we hope to work together in the future.

Warm wishes,
[Your name]
Kehelmala Productions`},
 {key:"shoot_details",label:"Shoot details",subject:"Shoot details for [Production]",money:false,
body:`Hi [Name],

We're looking forward to having you with us as [Character] in [Production]. Here are the details:

Date: [Day], [Date]
Call time: [Call time]
Location: [Location]
Map: [Location link]
Duration: [Duration]
Costume: [Costume]

For your clothes, please avoid visible logos, black or white, and stripes or patterns.

Please know your script well before the day. Also, are you happy for us to tag you when we post about the production?

Please reply to confirm you've got this.

Warm wishes,
[Your name]
Kehelmala Productions`,
body_guardian:`Hi [Name],

We're looking forward to having [Actor] with us as [Character] in [Production]. Here are the details:

Date: [Day], [Date]
Call time: [Call time]
Location: [Location]
Map: [Location link]
Duration: [Duration]
Costume: [Costume]

For [Actor]'s clothes, please avoid visible logos, black or white, and stripes or patterns.

Please help [Actor] get to know the script well before the day. Also, are you happy for us to tag [Actor] when we post about the production?

Please reply to confirm you've got this.

Warm wishes,
[Your name]
Kehelmala Productions`},
 {key:"payment",label:"Payment details for a new actor",subject:"Payment for [Production]",money:true,
body:`Hi [Name],

A quick note about payment for your role as [Character] in [Production].

Our team will confirm your fee and how it will be paid with you directly. If you have any questions about it, just reply here.

Warm wishes,
[Your name]
Kehelmala Productions`,
body_guardian:`Hi [Name],

A quick note about payment for [Actor]'s role as [Character] in [Production].

Our team will confirm [Actor]'s fee and how it will be paid with you directly. If you have any questions about it, just reply here.

Warm wishes,
[Your name]
Kehelmala Productions`},
 {key:"reminder_24h",label:"24-hour reminder",subject:"See you tomorrow for [Production]",money:false,
body:`Hi [Name],

A quick reminder that we'll see you tomorrow for [Production].

Call time: [Call time]
Location: [Location]
Map: [Location link]
Costume: [Costume]

If anything has changed, please let us know straight away. See you there!

Warm wishes,
[Your name]
Kehelmala Productions`,
body_guardian:`Hi [Name],

A quick reminder that we'll see you and [Actor] tomorrow for [Production].

Call time: [Call time]
Location: [Location]
Map: [Location link]
Costume: [Costume]

If anything has changed, please let us know straight away. See you there!

Warm wishes,
[Your name]
Kehelmala Productions`},
 {key:"morning_checkin",label:"Morning check-in",subject:"See you today for [Production]",money:false,
body:`Good morning [Name],

We're looking forward to seeing you today for [Production]. Are you on your way?

Warm wishes,
[Your name]
Kehelmala Productions`,
body_guardian:`Good morning [Name],

We're looking forward to seeing you and [Actor] today for [Production]. Are you both on your way?

Warm wishes,
[Your name]
Kehelmala Productions`},
 {key:"thank_you",label:"Thank you",subject:"Thank you from [Production]",money:false,
body:`Hi [Name],

Thank you for today. It was lovely having you on set for [Production], and we really appreciate the work you put into [Character].

We hope to work with you again soon.

Warm wishes,
[Your name]
Kehelmala Productions`,
body_guardian:`Hi [Name],

Thank you for today. It was lovely having [Actor] on set for [Production], and we really appreciate the work they put into [Character]. Thank you for your support too.

We hope to work with you both again soon.

Warm wishes,
[Your name]
Kehelmala Productions`}
];

window.CASSEY_DEMO={
  me:{id:"demo-me",name:"Demo Admin",email:"demo@example.invalid",role:"admin"},
  actors:[
    A(1,"Imaginary Aruni Test",(yr-29)+"-03-14","female","active","+94770000001",{languages:["Sinhala","English"],skills:["Dance","Singing"],height_cm:160,area:"Colombo",headshot_path:"demo/1.jpg"}),
    A(2,"Pretend Nuwan Sample",(yr-41)+"-07-02","male","active","+94770000002",{languages:["Sinhala"],skills:["Driving"],height_cm:175,area:"Kandy",screen_name:"Nuwi"}),
    A(3,"Fiction Kavindi Example",(yr-15)+"-05-20","female","active","+94770000003",{languages:["Sinhala","English"],skills:["Swimming"],playing_age_min:18,playing_age_max:22,height_cm:155,area:"Colombo"}),
    A(4,"Sample Dilan Nodob",null,"male","develop","+94770000004",{languages:["English"],area:"Galle",headshot_link:"https://drive.google.com/file/d/invented-demo-file/view"}),
    A(5,"සමත් ආදර්ශ",(yr-34)+"-11-09","male","active","+94770000005",{languages:["Sinhala"],skills:["Voice work"],height_cm:178,area:"Colombo"}),
    A(6,"Tamil Sample Priya",(yr-27)+"-01-30","female","needs_review","+94770000006",{languages:["Tamil","English"],skills:["Dance"],height_cm:162,area:"Jaffna"}),
    A(7,"Fake O'Brien Sample",(yr-52)+"-09-17","male","active","+94770000007",{languages:["English"],height_cm:182,area:"Negombo"}),
    A(8,"Invented Dnc Person",(yr-38)+"-02-11","male","dnc","+94770000008"),
    A(9,"Mock Tharushi Demo",(yr-22)+"-06-25","female","develop","+94770000009",{languages:["Sinhala","English"],skills:["Singing"],height_cm:158,area:"Galle",headshot_path:"demo/9.jpg"}),
    A(10,"Example Rohan Placeholder",(yr-46)+"-12-03","male","active","+94770000010"),
    A(11,"Test <b>Markup</b> Name",(yr-31)+"-04-08","other","needs_review","+94770000011"),
    A(12,"Sample Sithara Fiction",(yr-19)+"-08-21","female","active","+94770000012",{languages:["Sinhala","English"],height_cm:165,area:"Colombo"}),
    A(13,"Dummy Chamara Case",(yr-60)+"-10-10","male","active","+94770000013")
  ],
  guardians:[{id:"demo-guardian-1",actor_id:"demo-actor-3",name:"Imaginary Guardian Test",relationship:"Mother",phone:"+94770000099",email:""}],
  notes:[
    {id:"demo-note-1",actor_id:"demo-actor-1",body:"Invented demo note. Very natural on camera and took direction quickly.",author:"Demo Admin",author_id:"demo-me",label:"Feedback",created_at:"2026-06-16T10:00:00Z"},
    {id:"demo-note-2",actor_id:"demo-actor-1",body:"Invented demo note. Arrived early and brought three costume options.",author:"Demo Casting",author_id:null,label:"",created_at:"2026-03-02T09:00:00Z"}
  ],
  /* private: only through the reveal_identity / set_identity stand-ins in store.js */
  identity:[{actor_id:"demo-actor-11",gender_identity:"Invented identity value"}],
  /* Do not cast / Needs review reasons (actor_dnc), readable with read_dnc_reason */
  dnc:[
    {actor_id:"demo-actor-8",reason:"Invented demo reason: missed two call times without notice.",decided_by:"demo-me",decided_at:"2026-02-01T00:00:00Z"},
    {actor_id:"demo-actor-6",reason:"Invented demo reason: imported as EXCOMMUNICADO, to be looked at.",decided_by:"demo-me",decided_at:"2026-02-01T00:00:00Z"}
  ],
  productions:[{id:"demo-prod-1",title:"Imaginary Feature",status:"wrapped"},{id:"demo-prod-2",title:"Pretend Short Film",status:"wrapped"},
    {id:"demo-prod-3",title:"Invented Rain Film",type:"standard",status:"casting",client:null,producer_id:"demo-me",director_id:null,casting_director_id:null,notes:null}],
  /* the board mockup's roles, days and people: a rehearsal, then two shoot days, the first one tomorrow */
  production_days:[
    {id:"demo-day-1",production_id:"demo-prod-3",kind:"rehearsal",date:day(-2),call_time:"10:00:00",hours:3,location_id:"demo-loc-1",location_ok:true,note:null},
    {id:"demo-day-2",production_id:"demo-prod-3",kind:"shoot",date:day(1),call_time:"07:00:00",hours:10,location_id:"demo-loc-2",location_ok:true,note:null},
    {id:"demo-day-3",production_id:"demo-prod-3",kind:"shoot",date:day(2),call_time:"07:00:00",hours:8,location_id:"demo-loc-2",location_ok:false,note:null}
  ],
  production_roles:[
    {id:"demo-role-1",production_id:"demo-prod-3",name:"The Mother",description:"Invented demo role. Holds the family together.",tier:"lead",age_min:28,age_max:45,plays:["female"],languages:["Sinhala"],look:"Warm and tired",costume:"Cotton house dress",sort:1},
    {id:"demo-role-2",production_id:"demo-prod-3",name:"The Neighbour",description:"Invented demo role. Always at the gate.",tier:"small",age_min:35,age_max:50,plays:["male"],languages:["Sinhala"],look:null,costume:"Sarong and shirt",sort:2},
    {id:"demo-role-3",production_id:"demo-prod-3",name:"Shopkeeper",description:"Invented demo role. Has seen it all.",tier:"veteran",age_min:50,age_max:75,plays:["any"],languages:[],look:null,costume:"Plain shirt",sort:3}
  ],
  role_days:[{role_id:"demo-role-1",day_id:"demo-day-1"},{role_id:"demo-role-1",day_id:"demo-day-2"},{role_id:"demo-role-1",day_id:"demo-day-3"},
    {role_id:"demo-role-2",day_id:"demo-day-2"},{role_id:"demo-role-3",day_id:"demo-day-3"}],
  castings:[
    {id:"demo-casting-1",created_at:"2026-06-16T00:00:00Z",actor_id:"demo-actor-1",production_id:"demo-prod-1",role_name:"Lead",tier:"lead",stage:"wrapped"},
    {id:"demo-casting-2",created_at:"2026-03-02T00:00:00Z",actor_id:"demo-actor-1",production_id:"demo-prod-1",role_name:"Sister",tier:"small",stage:"wrapped"},
    {id:"demo-casting-3",created_at:"2025-11-11T00:00:00Z",actor_id:"demo-actor-1",production_id:"demo-prod-2",role_name:"Narrator",tier:"small",stage:"wrapped"},
    {id:"demo-casting-4",created_at:"2025-11-11T00:00:00Z",actor_id:"demo-actor-2",production_id:"demo-prod-2",role_name:"Driver",tier:"senior",stage:"wrapped"},
    {id:"demo-casting-5",created_at:"2026-06-16T00:00:00Z",actor_id:"demo-actor-9",production_id:"demo-prod-1",role_name:"Friend",tier:"small",stage:"wrapped"},
    cast(6,1,1,"confirmed",-3),
    cast(7,9,1,"auditioning",-3,{tape_due:day(1)}),
    cast(8,6,1,"shortlisted",-1),
    cast(9,2,2,"ready",-1),
    cast(10,10,2,"contacted",-2),
    cast(11,4,2,"shortlisted",-1),
    cast(12,7,3,"selected",-2),
    cast(13,13,3,"auditioning",-4,{tape_due:day(-1),tape_link:"https://example.invalid/invented-tape",tape_received:true}),
    cast(14,12,1,"not_selected",0,{leave_reason:"not_chosen"})
  ],
  casting_days:[answer(6,1),answer(6,2),answer(6,3),answer(7,2),answer(9,2),answer(12,3)],
  casting_checks:[tick(6,"meal"),tick(6,"payment"),tick(6,"location"),tick(9,"meal"),tick(9,"payment"),tick(9,"costume"),tick(9,"location")],
  /* the last move of each */
  casting_events:[move(6,"selected","confirmed",-3),move(7,"contacted","auditioning",-3),move(9,"confirmed","ready",-1),move(10,"shortlisted","contacted",-2),
    move(12,"auditioning","selected",-2),move(13,"contacted","auditioning",-4),move(14,"auditioning","not_selected",0,"not_chosen")],
  casting_snoozes:[],
  messages:[msg(1,1,6,"shoot_details",-1,"demo-day-2"),msg(2,9,7,"self_tape",-3),msg(3,2,9,"shoot_details",-1,"demo-day-2"),msg(4,10,10,"availability",-2),msg(5,13,13,"self_tape",-4)],
  templates:window.CASSEY_TEMPLATES,
  costume_photos:[],
  /* four scores 1-5: acting, presence, naturalness, range */
  grades:[
    {id:"demo-grade-1",actor_id:"demo-actor-1",production_id:"demo-prod-1",reviewer:"Demo Admin",author_id:"demo-me",acting:5,presence:4,naturalness:5,range:4,comment:"Invented demo grade."},
    {id:"demo-grade-2",actor_id:"demo-actor-1",production_id:"demo-prod-1",reviewer:"Demo Admin",author_id:"demo-me",acting:5,presence:4,naturalness:5,range:5,comment:"Invented demo grade."},
    {id:"demo-grade-3",actor_id:"demo-actor-2",production_id:"demo-prod-2",reviewer:"Demo Admin",author_id:"demo-me",acting:3,presence:3,naturalness:3,range:3,comment:"Invented demo grade."},
    {id:"demo-grade-4",actor_id:"demo-actor-9",production_id:"demo-prod-1",reviewer:"Demo Admin",author_id:"demo-me",acting:4,presence:4,naturalness:4,range:4,comment:"Invented demo grade."}
  ],
  /* invented bank and ID details, read only through reveal_protected */
  protectedDetails:[{actor_id:"demo-actor-1",nic:"DEMO-NIC-0001",account:"0012394821",account_name:"Imaginary Aruni Test",bank:"Demo Bank",branch:"Demo Branch"}],
  /* audit entries: flags only, never values */
  audit:[
    {id:3,at:"2026-12-01T09:30:00Z",actor_user:"demo-other",action:"protected.view",target_table:"actor_protected",target_id:"demo-actor-1",detail:{}},
    {id:2,at:"2026-11-28T14:05:00Z",actor_user:"demo-me",action:"decide_dnc",target_table:"actors",target_id:"demo-actor-8",detail:{}},
    {id:1,at:"2026-11-20T10:00:00Z",actor_user:"demo-other",action:"protected.edit",target_table:"actor_protected",target_id:"demo-actor-1",detail:{nic:true,bank_account:true}}
  ],
  locations:[{id:"demo-loc-1",name:"Demo Studio"},{id:"demo-loc-2",name:"Pretend House, Colombo",address:"Invented Lane, Colombo",map_link:"https://example.invalid/pretend-house"}],
  team:[{id:"demo-me",name:"Demo Admin",role:"admin"}],
  /* profiles, roles and role_permissions use the 001 columns; role_permissions holds the 002 starting grants */
  profiles:[{id:"demo-me",name:"Demo Admin",email:"demo@example.invalid",role:"admin",active:true},
    {id:"demo-other",name:"Demo Producer",email:"producer@example.invalid",role:"producer",active:true},
    {id:"demo-pending",name:"Demo Pending Person",email:"pending@example.invalid",role:null,active:false}],
  roles:[{key:"admin",label:"Admin"},{key:"producer",label:"Producer"},{key:"casting_director",label:"Casting Director"},{key:"casting",label:"Casting"},{key:"accounts",label:"Accounts"}],
  role_permissions:[].concat(
    ["see_fees","edit_fees","send_money_docs","see_bank_id","edit_bank_id","approve_vouchers","mark_paid","see_gender_identity","read_dnc_reason","decide_dnc","edit_templates","export","delete","manage_people","backup"].map(perm=>({role:"admin",perm})),
    ["see_fees","edit_fees","send_money_docs","see_bank_id","edit_bank_id","approve_vouchers","read_dnc_reason","decide_dnc","export"].map(perm=>({role:"producer",perm})),
    ["see_fees","edit_fees","send_money_docs"].map(perm=>({role:"casting_director",perm})),
    ["see_fees","send_money_docs","see_bank_id","edit_bank_id","mark_paid"].map(perm=>({role:"accounts",perm})))
};
})();
