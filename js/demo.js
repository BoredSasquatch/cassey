/* Demo data: invented people only. None of these are real. Shown when config.js has no Supabase details. */
(function(){
"use strict";
const yr=new Date().getFullYear();
/* Rows use the actors columns from 001-schema.sql only. plays is "roles open to playing" (search uses it). */
const A=(n,full,dob,plays,standing,phone,extra)=>Object.assign({id:"demo-actor-"+n,full_name:full,dob,plays:[plays],standing,phones:[phone],email:"",created_at:"2026-01-01T00:00:00Z"},extra||{});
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
  productions:[{id:"demo-prod-1",title:"Imaginary Feature"},{id:"demo-prod-2",title:"Pretend Short Film"}],
  castings:[
    {id:"demo-casting-1",created_at:"2026-06-16T00:00:00Z",actor_id:"demo-actor-1",production_id:"demo-prod-1",role_name:"Lead",tier:"lead",stage:"signed"},
    {id:"demo-casting-2",created_at:"2026-03-02T00:00:00Z",actor_id:"demo-actor-1",production_id:"demo-prod-1",role_name:"Sister",tier:"small",stage:"signed"},
    {id:"demo-casting-3",created_at:"2025-11-11T00:00:00Z",actor_id:"demo-actor-1",production_id:"demo-prod-2",role_name:"Narrator",tier:"small",stage:"signed"},
    {id:"demo-casting-4",created_at:"2025-11-11T00:00:00Z",actor_id:"demo-actor-2",production_id:"demo-prod-2",role_name:"Driver",tier:"senior",stage:"signed"},
    {id:"demo-casting-5",created_at:"2026-06-16T00:00:00Z",actor_id:"demo-actor-9",production_id:"demo-prod-1",role_name:"Friend",tier:"small",stage:"signed"}
  ],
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
  locations:[{id:"demo-loc-1",name:"Demo Studio"}],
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
