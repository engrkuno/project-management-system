/* auth.js — accounts, roles, cloud sync and session security (Supabase)
   Real access control lives in the database (Row Level Security, see supabase_setup.sql).
   This file is the sign-in screen + the client side of it. */
(()=>{"use strict";
const CFG = {
    url: "https://wherrxgfvqeecdaqdqgc.supabase.co",
    key: "sb_publishable_Y9RVVxja1RZ0S8zeVex6lw_SptFYl0B",
    idleMinutes: 30,
    minPassword: 10,
    pollMs: 15000
};
if(top!==self){document.documentElement.style.display="none";return}          // refuse to run inside someone else's frame
const $a=s=>document.querySelector(s),h=esc;
const ROLE={admin:"Administrator",manager:"Manager",member:"Member",viewer:"Viewer (read-only)"};
let sb,ME=null,REV=0,tmr,idle,pushing=false,pend=false,fails=0,lockUntil=0;
const tfNote=()=>{try{return sessionStorage.getItem("tf_note")}catch(e){return null}};
const canEdit=()=>!!ME&&["admin","manager","member"].includes(ME.role);
const gate=document.createElement("div");gate.id="auth";document.body.appendChild(gate);
const card=x=>{gate.innerHTML=`<div class="ac"><div class="brand"><i>◆</i><b>Taskflow</b></div>${x}</div>`};
const msg=(t,ok)=>{const m=$a("#am");if(m){m.textContent=t;m.className=ok?"ok":"er"}};
function toast(t){const e=document.createElement("div");e.className="toast";e.textContent=t;document.body.appendChild(e);setTimeout(()=>e.classList.add("hide"),3200);setTimeout(()=>e.remove(),3700)}
function dlg(x){const o=document.createElement("div");o.className="ov";o.innerHTML=`<div class="ac dl">${x}</div>`;o.onclick=e=>{if(e.target===o)o.remove()};document.body.appendChild(o);return o}

/* ---------- screens ---------- */
function login(note){try{sessionStorage.removeItem("tf_note")}catch(e){}
 card(`<h2>Sign in</h2><p class="sub">Use the account your administrator created for you.</p><div id="am" class="${note?"ok":""}">${h(note||"")}</div>
 <label>Email<input id="ae" type="email" autocomplete="username" spellcheck="false"></label>
 <label>Password<input id="ap" type="password" autocomplete="current-password"></label>
 <button class="btn p" id="ab">Sign in</button><a class="fgt" id="af" tabindex="0" role="button">Forgot password?</a>`);
 const go=async()=>{
  if(Date.now()<lockUntil)return msg(`Too many attempts. Try again in ${Math.ceil((lockUntil-Date.now())/1000)}s.`);
  const e=$a("#ae").value.trim(),p=$a("#ap").value;if(!e||!p)return msg("Enter your email and password.");
  $a("#ab").disabled=true;
  const {data,error}=await sb.auth.signInWithPassword({email:e,password:p});
  if(error||!data||!data.session){if(++fails>=5){lockUntil=Date.now()+60000;fails=0}$a("#ab").disabled=false;$a("#ap").value="";return msg("Invalid email or password.")}
  fails=0;enter(data.session)};
 $a("#ab").onclick=go;gate.onkeydown=e=>{if(e.key==="Enter"&&e.target.tagName==="INPUT")go()};
 $a("#af").onclick=async()=>{const e=$a("#ae").value.trim();if(!e)return msg("Type your email above first.");try{await sb.auth.resetPasswordForEmail(e,{redirectTo:location.origin+location.pathname})}catch(x){}msg("If that account exists, a reset link has been sent.",1)};
 $a("#ae").focus()}
function recover(){card(`<h2>Set a new password</h2><div id="am"></div><label>New password<input id="n1" type="password" autocomplete="new-password"></label><label>Repeat password<input id="n2" type="password" autocomplete="new-password"></label><button class="btn p" id="nb">Save password</button>`);
 $a("#nb").onclick=async()=>{const a=$a("#n1").value;if(a.length<CFG.minPassword)return msg(`Use at least ${CFG.minPassword} characters.`);if(a!==$a("#n2").value)return msg("Passwords do not match.");
  const {error}=await sb.auth.updateUser({password:a});if(error)return msg("Could not update the password. Request a new reset link.");
  history.replaceState(null,"",location.pathname);const {data}=await sb.auth.getSession();enter(data.session)}}
function blocked(t){card(`<h2>Access pending</h2><p class="sub">${h(t)}</p><button class="btn" id="ao">Sign out</button>`);$a("#ao").onclick=()=>out()}

/* ---------- session ---------- */
async function enter(session){
 if(!session)return login();
 card(`<p class="sub">Loading your workspace…</p>`);
 const pr=await sb.from("taskflow_profiles").select("id,email,full_name,role,active").eq("id",session.user.id).maybeSingle();
 if(pr.error||!pr.data)return blocked("This account has no access to Taskflow. Ask an administrator.");
 if(!pr.data.active)return blocked("Your account is waiting for activation by an administrator.");
 ME=pr.data;
 const r=await sb.from("taskflow_state").select("data,rev").eq("id","main").maybeSingle();
 if(r.error||!r.data){ME=null;return blocked("Could not load the workspace. Check your connection and try again.")}
 REV=r.data.rev;const remote=norm((r.data.data||{}).projects),local=S.projects.length;
 if(!remote.length&&local&&canEdit()&&confirm(`The cloud workspace is empty. Upload the ${local} project(s) saved on this device?`)){S.projects=norm(S.projects);await push()}
 else{S.projects=remote}
 if(S.open&&!S.projects.some(p=>p.id===S.open)){S.open=null;S.view="dash"}
 LS.set("taskflow",JSON.stringify(S));
 document.body.classList.remove("locked");document.body.classList.toggle("ro",!canEdit());
 userBox();render();arm();setInterval(poll,CFG.pollMs);document.addEventListener("visibilitychange",poll)}
async function out(note){try{await sb.auth.signOut()}catch(e){}
 try{localStorage.removeItem("taskflow");sessionStorage.setItem("tf_note",note||"You have been signed out.")}catch(e){}
 ME=null;location.reload()}
function arm(){clearTimeout(idle);idle=setTimeout(()=>out(`You were signed out after ${CFG.idleMinutes} minutes of inactivity.`),CFG.idleMinutes*60000)}
["pointerdown","keydown","scroll","touchstart"].forEach(v=>addEventListener(v,()=>{if(ME)arm()},{passive:true}));

/* ---------- cloud sync (optimistic concurrency via `rev`) ---------- */
async function push(){
 if(!canEdit())return;if(pushing){pend=true;return}pushing=true;pend=false;
 const {data,error}=await sb.from("taskflow_state").update({data:{projects:S.projects}}).eq("id","main").eq("rev",REV).select("rev");
 pushing=false;
 if(error){toast("Could not save to the cloud. Your change is kept on this device; retrying…");tmr=setTimeout(push,8000);return}
 if(!data||!data.length){await pull(true);toast("Someone saved a newer version first, so the latest was loaded. Please repeat your last edit.");return}
 REV=data[0].rev;if(pend)push()}
window.onSave=()=>{if(!ME||!canEdit())return;pend=true;clearTimeout(tmr);tmr=setTimeout(push,700)};
async function pull(force){
 const r=await sb.from("taskflow_state").select("data,rev").eq("id","main").maybeSingle();
 if(r.error||!r.data||(!force&&r.data.rev<=REV))return;
 REV=r.data.rev;S.projects=norm((r.data.data||{}).projects);
 if(S.open&&!S.projects.some(p=>p.id===S.open)){S.open=null;S.view="dash"}
 LS.set("taskflow",JSON.stringify(S));keep(()=>{})}
function poll(){if(!ME||pushing||pend||document.hidden||/^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement||{}).tagName))return;pull(false)}

/* ---------- sidebar user box, password, team ---------- */
function userBox(){const b=document.createElement("div");b.className="usr";
 b.innerHTML=`<div class="uc"><span class="av" style="background:var(--ac)">${h((ME.full_name||ME.email||"?").slice(0,2).toUpperCase())}</span><div><b>${h(ME.full_name||ME.email)}</b><small>${h(ROLE[ME.role])}</small></div></div><div class="ub">${ME.role==="admin"?'<button class="btn" id="ut">Team &amp; access</button>':""}<button class="btn" id="up">Password</button><button class="btn" id="uo">Sign out</button></div>`;
 $a("aside").appendChild(b);$a("#uo").onclick=()=>out();$a("#up").onclick=pwDialog;if($a("#ut"))$a("#ut").onclick=team;
 if(!canEdit()){const n=$a("#newb");if(n)n.hidden=true}}
function pwDialog(){const o=dlg(`<h2>Change password</h2><div id="dm"></div><label>New password<input id="d1" type="password" autocomplete="new-password"></label><label>Repeat password<input id="d2" type="password" autocomplete="new-password"></label><div class="ub"><button class="btn" id="dc">Cancel</button><button class="btn p" id="ds">Update</button></div>`);
 const m=(t,ok)=>{const x=o.querySelector("#dm");x.textContent=t;x.className=ok?"ok":"er"};
 o.querySelector("#dc").onclick=()=>o.remove();
 o.querySelector("#ds").onclick=async()=>{const a=o.querySelector("#d1").value;if(a.length<CFG.minPassword)return m(`Use at least ${CFG.minPassword} characters.`);if(a!==o.querySelector("#d2").value)return m("Passwords do not match.");
  const {error}=await sb.auth.updateUser({password:a});if(error)return m("Could not update the password. Sign in again and retry.");m("Password updated.",1);setTimeout(()=>o.remove(),900)}}
async function team(){const o=dlg(`<h2>Team &amp; access</h2><p class="sub">New users appear here after you create them in Supabase. Activate them and choose a role.</p><div id="tl" class="tw">Loading…</div><div class="ub"><button class="btn" id="dc">Close</button></div>`);
 o.querySelector("#dc").onclick=()=>o.remove();
 const {data,error}=await sb.from("taskflow_profiles").select("id,email,full_name,role,active").order("email");const box=o.querySelector("#tl");
 if(error||!data)return box.textContent="Could not load users.";
 box.innerHTML=`<table class="dt"><thead><tr><th>User</th><th>Role</th><th>Active</th></tr></thead><tbody>${data.map(u=>`<tr data-u="${h(u.id)}"><td><b>${h(u.full_name||"")}</b><div class="sub">${h(u.email)}</div></td><td><select ${u.id===ME.id?"disabled":""}>${Object.keys(ROLE).map(r=>`<option value="${r}"${u.role===r?" selected":""}>${h(ROLE[r])}</option>`).join("")}</select></td><td><input type="checkbox" ${u.active?"checked":""} ${u.id===ME.id?"disabled":""}></td></tr>`).join("")}</tbody></table>`;
 box.onchange=async e=>{const tr=e.target.closest("tr[data-u]");if(!tr)return;const {error}=await sb.from("taskflow_profiles").update({role:tr.querySelector("select").value,active:tr.querySelector("input").checked}).eq("id",tr.dataset.u);toast(error?"Could not update that user.":"Saved.")}}

/* ---------- start ---------- */
if(!window.supabase||CFG.url.includes("YOUR-PROJECT")){card(`<h2>Setup needed</h2><p class="sub">${window.supabase?"Open <b>auth.js</b> and paste your Supabase Project URL and anon key into <b>CFG</b>.":"The sign-in library could not be loaded. Check your internet connection and reload."}</p>`)}
else{sb=supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 sb.auth.onAuthStateChange(ev=>{if(ev==="PASSWORD_RECOVERY")recover()});
 sb.auth.getSession().then(({data})=>{if(/type=recovery/.test(location.hash))return;data.session?enter(data.session):login(tfNote())})}
})();
