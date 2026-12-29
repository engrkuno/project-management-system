/* Taskflow — accounts, roles and cloud data (auth.js)
 *
 * Real access control is enforced by the database (Row Level Security, see supabase_setup.sql);
 * this file is the sign-in screen and the browser side of it.
 *
 * TABLE OF CONTENTS
 *   1. Setup            CFG (Supabase URL + publishable key), small helpers
 *   2. Sign-in screens  login, reset password, access pending
 *   3. Session          enter, sign out, idle timeout
 *   4. Cloud sync       projects / phases / tasks tables, live updates
 *   5. Avatars          photo or initials
 *   6. Settings menu    sidebar user box, profile, export backup
 *   7. Templates        save a project as a template, manage templates
 *   8. Presence         who is online (private Realtime channel) and last seen
 *   9. Account dialogs  Team & Access (everyone sees the team; admins edit roles), Change Password
 *  10. Start-up
 */

/* auth.js — accounts, roles, cloud sync and session security (Supabase)
   Real access control lives in the database (Row Level Security, see supabase_setup.sql).
   This file is the sign-in screen + the client side of it. */
(() => {
  "use strict";
  /* ---------- 1. Setup (settings and small helpers) ---------- */
  const CFG = {
    url: "https://wherrxgfvqeecdaqdqgc.supabase.co",
    key: "sb_publishable_Y9RVVxja1RZ0S8zeVex6lw_SptFYl0B",
    idleMinutes: 30,
    minPassword: 10,
    pollMs: 60000,
    demo: true, // shows "Try the demo" on the sign-in screen. Set to false for production.
  };
  if (top !== self) {
    document.documentElement.style.display = "none";
    return;
  } // refuse to run inside someone else's frame
  const $a = (s) => document.querySelector(s),
    h = esc;
  /* Database roles are unchanged. "manager" is the senior Project Manager (PM), "member" is the Junior Project Manager (JPM). */
  const ROLE = {
    admin: "Administrator",
    manager: "Project Manager (PM)",
    member: "Junior Project Manager (JPM)",
    viewer: "Viewer (read-only)",
  };
  const SHORT = { admin: "Admin", manager: "PM", member: "JPM", viewer: "Viewer" };
  let sb,
    ME = null,
    BASE = [new Map(), new Map(), new Map()],
    tmr,
    rtm,
    idle,
    pushing = false,
    pend = false,
    fails = 0,
    lockUntil = 0,
    retries = 0,
    ONLINE = new Set(),
    pch = null,
    PRES = "off";
  const tfNote = () => {
    try {
      return sessionStorage.getItem("tf_note");
    } catch (e) {
      return null;
    }
  };
  const canEdit = () => !!ME && ["admin", "manager", "member"].includes(ME.role);
  const applyRole = () => {
    document.body.classList.toggle("ro", !canEdit());
    document.body.classList.toggle("jpm", !!ME && ME.role === "member");
    document.body.classList.toggle("demo", !!(ME && ME.demo));
  };
  window.tfRole = () => (ME ? ME.role : "");
  window.tfWho = () => (ME ? ME.full_name || ME.email : "");
  window.tfAccount = () =>
    ME ? { name: ME.full_name || ME.email, email: ME.email || "", role: ROLE[ME.role], avatar: ava(ME, "xl"), demo: !!ME.demo } : null;
  window.tfRun = (k) => ({ pf: profile, tm: team, pw: pwDialog, tp: tplManager, ex: exportBackup, rs: demoReset, so: () => out() })[k]();
  window.tfToast = (t) => toast(t);
  const gate = document.createElement("div");
  gate.id = "auth";
  document.body.appendChild(gate);
  const card = (x) => {
    gate.innerHTML = `<div class="ac"><div class="brand"><i>◆</i><b>Taskflow</b></div>${x}</div>`;
  };
  const msg = (t, ok) => {
    const m = $a("#am");
    if (m) {
      m.textContent = t;
      m.className = ok ? "ok" : "er";
    }
  };
  function toast(t) {
    const e = document.createElement("div");
    e.className = "toast";
    e.textContent = t;
    document.body.appendChild(e);
    setTimeout(() => e.classList.add("hide"), 3200);
    setTimeout(() => e.remove(), 3700);
  }
  function dlg(x, c) {
    const o = document.createElement("div");
    o.className = "mdl";
    o.innerHTML = `<div class="ac dlg ${c || ""}">${x}</div>`;
    o.onclick = (e) => {
      if (e.target === o) o.remove();
    };
    document.body.appendChild(o);
    return o;
  }

  /* ---------- 2. Sign-in screens (login · reset password · access pending) ---------- */
  function login(note) {
    try {
      sessionStorage.removeItem("tf_note");
    } catch (e) {}
    card(`<h2>Sign In</h2><p class="sub">Use the account your administrator created for you.</p><div id="am" class="${note ? "ok" : ""}">${h(note || "")}</div>
 <label>Email<input id="ae" type="email" autocomplete="username" spellcheck="false"></label>
 <label>Password<input id="ap" type="password" autocomplete="current-password"></label>
 <button class="btn p" id="ab">Sign In</button><a class="fgt" id="af" tabindex="0" role="button">Forgot Password?</a>${CFG.demo ? `<div class="democ"><span>or</span><p class="sub">Explore Taskflow with 10 sample projects. No account needed, nothing is saved to the cloud.</p><div class="ub"><button class="btn" id="dp">Try with sample projects</button></div></div>` : ""}`);
    if (CFG.demo) {
      $a("#dp").onclick = () => demo("manager");
    }
    const go = async () => {
      if (Date.now() < lockUntil)
        return msg(`Too many attempts. Try again in ${Math.ceil((lockUntil - Date.now()) / 1000)}s.`);
      const e = $a("#ae").value.trim(),
        p = $a("#ap").value;
      if (!e || !p) return msg("Enter your email and password.");
      $a("#ab").disabled = true;
      const { data, error } = await sb.auth.signInWithPassword({ email: e, password: p });
      if (error || !data || !data.session) {
        if (++fails >= 5) {
          lockUntil = Date.now() + 60000;
          fails = 0;
        }
        $a("#ab").disabled = false;
        $a("#ap").value = "";
        return msg("Invalid email or password.");
      }
      fails = 0;
      enter(data.session);
    };
    $a("#ab").onclick = go;
    gate.onkeydown = (e) => {
      if (e.key === "Enter" && e.target.tagName === "INPUT") go();
    };
    $a("#af").onclick = async () => {
      const e = $a("#ae").value.trim();
      if (!e) return msg("Type your email above first.");
      try {
        await sb.auth.resetPasswordForEmail(e, { redirectTo: location.origin + location.pathname });
      } catch (x) {}
      msg("If that account exists, a reset link has been sent.", 1);
    };
    $a("#ae").focus();
  }
  function recover() {
    card(
      `<h2>Set a New Password</h2><div id="am"></div><label>New Password<input id="n1" type="password" autocomplete="new-password"></label><label>Repeat Password<input id="n2" type="password" autocomplete="new-password"></label><button class="btn p" id="nb">Save Password</button>`,
    );
    $a("#nb").onclick = async () => {
      const a = $a("#n1").value;
      if (a.length < CFG.minPassword) return msg(`Use at least ${CFG.minPassword} characters.`);
      if (a !== $a("#n2").value) return msg("Passwords do not match.");
      const { error } = await sb.auth.updateUser({ password: a });
      if (error) return msg("Could not update the password. Request a new reset link.");
      history.replaceState(null, "", location.pathname);
      const { data } = await sb.auth.getSession();
      enter(data.session);
    };
  }
  function blocked(t) {
    card(`<h2>Access Pending</h2><p class="sub">${h(t)}</p><button class="btn" id="ao">Sign Out</button>`);
    $a("#ao").onclick = () => out();
  }

  /* ---------- Demo mode: sample data on this device only, switch between JPM and PM ---------- */
  const DEMO_USERS = {
    manager: { id: "demo", email: "sample@demo.taskflow", full_name: "Sample User", role: "manager", active: true, avatar: null, demo: true },
  };
  const SEED_V = 4; /* raise this number to replace the sample projects saved in an earlier visit */
  function demoSeed() {
    const d = (n) => addD(TD, n),
      PEOPLE = ["Maria Santos", "Ben Cruz", "Lea Tan", "Joel Reyes", "Ana Lim", "Carlo Dizon", "Rina Flores", "Paolo Reyes"],
      /* pr(total, done, partial): first `done` tasks complete, the next one `partial` %, the rest not started */
      pr = (n, done, part) => Array.from({ length: n }, (_, i) => (i < done ? 100 : i === done ? part || 0 : 0)),
      mkp = (info, plan, pcts) => {
        const p = mk({ ...info }, { p: plan });
        p.tasks.forEach((t, i) => (t.pct = pcts[i] || 0));
        autoStatus(p);
        return p;
      },
      /* seq: sequential phases, each task [name, days, owner index] */
      seq = (info, phases, done, part) => {
        const plan = phases.map(([n, ts]) => [n, ts.map(([tn, days, w]) => [tn, days, null, PEOPLE[w % PEOPLE.length]])]);
        return mkp(info, plan, pr(plan.reduce((a, [, ts]) => a + ts.length, 0), done, part));
      };
    const out = [];
    /* 1 · medium · running slightly behind */
    out.push(
      mkp(
        { name: "Website Redesign", code: "PRJ-001", client: "Acme Corp", ctype: "Commercial", owner: "Maria Santos", pri: "High", start: d(-24) },
        [
          ["Discovery", [["Stakeholder interviews", 4, 0, "Maria Santos"], ["Requirements document", 5, 4, "Ben Cruz"]]],
          ["Design", [["Wireframes", 6, 9, "Lea Tan"], ["UI mockups", 7, 15, "Lea Tan"]]],
          ["Build", [["Frontend", 10, 22, "Ben Cruz"], ["Backend API", 10, 22, "Joel Reyes"]]],
          ["Launch", [["QA testing", 5, 32, "Ana Lim"], ["Go-live", 2, 37, "Maria Santos"]]],
        ],
        [100, 100, 100, 70, 30, 10, 0, 0],
      ),
    );
    /* 2 · small · in progress */
    out.push(
      mkp(
        { name: "Mobile App v2", code: "PRJ-002", client: "Internal", ctype: "Internal", owner: "Joel Reyes", pri: "Critical", start: d(-12) },
        [
          ["Planning", [["Scope and backlog", 4, 0, "Joel Reyes"], ["Architecture", 4, 4, "Ben Cruz"]]],
          ["Development", [["Login and profiles", 8, 8, "Ben Cruz"], ["Push notifications", 6, 16, "Joel Reyes"]]],
          ["Release", [["Beta test", 7, 22, "Ana Lim"]]],
        ],
        [100, 60, 20, 0, 0],
      ),
    );
    /* 3 · small · not started */
    out.push(
      seq(
        { name: "Office Relocation", code: "PRJ-003", client: "Operations", ctype: "Internal", owner: "Ana Lim", pri: "Low", start: d(7) },
        [
          ["Prepare", [["Choose new office", 5, 4], ["Plan the move", 4, 2], ["Book movers", 2, 4]]],
          ["Move", [["Pack and transfer", 3, 4], ["Set up workstations", 3, 5]]],
        ],
        0,
        0,
      ),
    );
    /* 4 · small · completed */
    out.push(
      seq(
        { name: "Brand Refresh Campaign", code: "PRJ-004", client: "Luzon Foods", ctype: "Commercial", owner: "Rina Flores", pri: "Medium", start: d(-32) },
        [
          ["Concept", [["Brand audit", 4, 6], ["Creative brief", 3, 6], ["Logo options", 5, 2]]],
          ["Rollout", [["Packaging update", 6, 2], ["Social media launch", 4, 6]]],
        ],
        5,
        0,
      ),
    );
    /* 5 · small · just started */
    out.push(
      seq(
        { name: "Staff Training Program", code: "PRJ-005", client: "Human Resources", ctype: "Internal", owner: "Paolo Reyes", pri: "Low", start: d(-6) },
        [
          ["Preparation", [["Training needs survey", 4, 7], ["Course outline", 3, 7], ["Book trainers", 2, 4]]],
          ["Delivery", [["Onboarding workshop", 3, 7], ["Skills sessions", 8, 7], ["Feedback review", 3, 4]]],
        ],
        1,
        50,
      ),
    );
    /* 6 · small-medium · individual client, on track */
    out.push(
      seq(
        { name: "Home Renovation", code: "PRJ-006", client: "Dela Cruz Family", ctype: "Individual", owner: "Carlo Dizon", pri: "Medium", start: d(-28) },
        [
          ["Planning", [["Site survey", 2, 5], ["Floor plan and permits", 6, 5]]],
          ["Construction", [["Demolition", 4, 5], ["Plumbing and electrical", 8, 5], ["Walls and ceiling", 7, 1]]],
          ["Finishing", [["Painting", 5, 1], ["Fixtures and cleanup", 4, 5]]],
        ],
        4,
        40,
      ),
    );
    /* 7 · medium · client portal, on track */
    out.push(
      seq(
        { name: "Customer Portal", code: "PRJ-007", client: "Globex Trading", ctype: "Commercial", owner: "Ben Cruz", pri: "High", start: d(-45) },
        [
          ["Discovery", [["User research", 6, 2], ["Process mapping", 5, 0], ["Requirements sign-off", 3, 0]]],
          ["Design", [["Prototype", 7, 2], ["Usability testing", 4, 2], ["Final design", 5, 2]]],
          ["Development", [["Account and login", 8, 1], ["Orders and invoices", 12, 3], ["Payment integration", 7, 3]]],
          ["Launch", [["User acceptance test", 6, 4], ["Training and go-live", 4, 0]]],
        ],
        8,
        30,
      ),
    );
    /* 8 · medium-large · government, behind plan */
    out.push(
      seq(
        { name: "City Library Digitization", code: "PRJ-008", client: "City Government", ctype: "Government", owner: "Lea Tan", pri: "High", start: d(-70) },
        [
          ["Assessment", [["Collection inventory", 8, 2], ["Scanning standards", 4, 2], ["Vendor selection", 6, 4]]],
          ["Setup", [["Procure scanners", 7, 4], ["Configure archive system", 9, 3], ["Staff training", 4, 2]]],
          ["Digitization", [["Scan rare books", 15, 2], ["Scan periodicals", 15, 6], ["Quality checks", 8, 4]]],
          ["Publishing", [["Metadata tagging", 10, 2], ["Public portal", 12, 3], ["Launch event", 3, 0]]],
        ],
        7,
        45,
      ),
    );
    /* 9 · large · community programme */
    out.push(
      seq(
        { name: "Community Health Outreach", code: "PRJ-009", client: "Barangay Health Alliance", ctype: "Non-Profit", owner: "Rina Flores", pri: "Medium", start: d(-35) },
        [
          ["Mobilization", [["Partner agreements", 5, 6], ["Volunteer recruitment", 8, 6], ["Budget approval", 4, 0]]],
          ["Training", [["Volunteer orientation", 3, 6], ["Health worker training", 6, 4], ["Materials printing", 5, 5]]],
          ["Field Delivery", [["Barangay A clinic days", 6, 6], ["Barangay B clinic days", 6, 6], ["Barangay C clinic days", 6, 6], ["Mobile screening", 8, 4]]],
          ["Monitoring", [["Data collection", 10, 5], ["Mid-programme review", 3, 0]]],
          ["Closing", [["Impact report", 6, 0], ["Donor presentation", 2, 0]]],
        ],
        6,
        50,
      ),
    );
    /* 10 · large · enterprise programme, critical */
    out.push(
      seq(
        { name: "ERP Migration", code: "PRJ-010", client: "Internal", ctype: "Internal", owner: "Carlo Dizon", pri: "Critical", start: d(-100) },
        [
          ["Initiation", [["Business case", 6, 5], ["Steering committee setup", 3, 0], ["Vendor contract", 8, 0]]],
          ["Analysis", [["Process review", 10, 5], ["Gap analysis", 8, 2], ["Data cleansing plan", 6, 4], ["Integration design", 9, 3]]],
          ["Build", [["Core configuration", 14, 3], ["Finance module", 12, 1], ["Inventory module", 12, 3], ["Reports and dashboards", 9, 2], ["Integrations", 10, 3]]],
          ["Testing", [["System testing", 10, 4], ["Data migration rehearsal", 7, 3], ["User acceptance test", 8, 0]]],
          ["Rollout", [["End-user training", 8, 7], ["Cutover weekend", 3, 3], ["Hypercare support", 10, 4]]],
        ],
        14,
        25,
      ),
    );
    /* where each sample project is, and its business partners (F = foreign, L = local) */
    const C = {
      mnl: ["Manila", "Philippines", 14.5995, 120.9842], qc: ["Quezon City", "Philippines", 14.676, 121.0437], mkt: ["Makati", "Philippines", 14.5547, 121.0244],
      dvo: ["Davao City", "Philippines", 7.1907, 125.4553], ceb: ["Cebu City", "Philippines", 10.3157, 123.8854], bag: ["Baguio", "Philippines", 16.4023, 120.596],
      ilo: ["Iloilo City", "Philippines", 10.7202, 122.5621], tac: ["Tacloban", "Philippines", 11.2543, 124.9632], sgp: ["Singapore", "Singapore", 1.3521, 103.8198],
      blr: ["Bengaluru", "India", 12.9716, 77.5946], cph: ["Copenhagen", "Denmark", 55.6761, 12.5683], syd: ["Sydney", "Australia", -33.8688, 151.2093],
      lon: ["London", "United Kingdom", 51.5074, -0.1278], muc: ["Munich", "Germany", 48.1351, 11.582], gva: ["Geneva", "Switzerland", 46.2044, 6.1432],
      sto: ["Stockholm", "Sweden", 59.3293, 18.0686], tyo: ["Tokyo", "Japan", 35.6762, 139.6503], pas: ["Pasig", "Philippines", 14.5764, 121.0851],
      gsc: ["General Santos", "Philippines", 6.1164, 125.1716], rox: ["Roxas City", "Philippines", 11.5853, 122.7511], orm: ["Ormoc", "Philippines", 11.0064, 124.6075],
      ltr: ["La Trinidad", "Philippines", 16.4558, 120.5906], tag: ["Taguig", "Philippines", 14.5176, 121.0509], akl: ["Auckland", "New Zealand", -36.8485, 174.7633],
      psy: ["Pasay", "Philippines", 14.5378, 121.0014],
    };
    const L = (k) => ({ n: C[k][0], c: C[k][1], lat: C[k][2], lng: C[k][3] }),
      B = (name, kind, k) => ({ id: uid(), name, kind: kind === "F" ? "Foreign" : "Local", loc: L(k) });
    const GEO = {
      "PRJ-001": ["mnl", [["Pixel Studio", "F", "sgp"], ["Cebu Web Works", "L", "ceb"]]],
      "PRJ-002": ["qc", [["AppForge Labs", "F", "blr"], ["Pasig Dev Collective", "L", "pas"]]],
      "PRJ-003": ["mkt", [["Metro Movers", "L", "psy"]]],
      "PRJ-004": ["dvo", [["Studio Nord", "F", "cph"], ["Mindanao Print Co", "L", "gsc"]]],
      "PRJ-005": ["ceb", [["Skillbridge Australia", "F", "syd"], ["Visayas Learning Hub", "L", "ilo"]]],
      "PRJ-006": ["bag", [["Cordillera Builders", "L", "ltr"]]],
      "PRJ-007": ["sgp", [["Orbit Payments", "F", "lon"], ["Lion City QA", "L", "sgp"]]],
      "PRJ-008": ["ilo", [["ScanTech GmbH", "F", "muc"], ["Panay Archives Guild", "L", "rox"]]],
      "PRJ-009": ["tac", [["Global Health Fund", "F", "gva"], ["Pacific Relief Network", "F", "akl"], ["Eastern Visayas Clinics", "L", "orm"]]],
      "PRJ-010": ["mkt", [["Nordic ERP Partners", "F", "sto"], ["Tokyo Systems Integration", "F", "tyo"], ["Ayala Data Services", "L", "tag"]]],
    };
    out.forEach((p) => {
      const g = GEO[p.code];
      if (g) {
        p.loc = L(g[0]);
        p.partners = g[1].map((x) => B(...x));
      }
    });
    return out;
  }
  function demo(role) {
    ME = { ...DEMO_USERS[role] };
    window.TF_DEMO = true;
    let saved = null;
    try {
      saved = JSON.parse(LS.get("taskflow_demo") || "null");
    } catch (e) {}
    S = Object.assign({ view: "dash", open: null, tab: "overview", q: "", fs: "" }, saved || {});
    if (saved && saved.seed !== SEED_V) saved = null; /* older sample data is replaced by the current set */
    S.seed = SEED_V;
    S.projects = norm(saved && Array.isArray(saved.projects) ? saved.projects : demoSeed());
    if (S.open && !S.projects.some((p) => p.id === S.open)) (S.open = null), (S.view = "dash");
    LS.set("taskflow_demo", JSON.stringify(S));
    document.body.classList.remove("locked");
    applyRole();
    userBox();
    render();
  }
  function demoReset() {
    if (!confirm("Reset the demo to its original sample data?")) return;
    S.projects = norm(demoSeed());
    S.seed = SEED_V;
    S.open = null;
    S.view = "dash";
    LS.set("taskflow_demo", JSON.stringify(S));
    render();
    toast("Demo data reset.");
  }

  /* ---------- 3. Session (enter · sign out · idle timeout) ---------- */
  async function enter(session) {
    if (!session) return login();
    card(`<p class="sub ldg"><i class="spn"></i>Loading your workspace…</p>`);
    const pr = await sb
      .from("taskflow_profiles")
      .select("id,email,full_name,role,active,avatar")
      .eq("id", session.user.id)
      .maybeSingle();
    if (pr.error || !pr.data) return blocked("This account has no access to Taskflow. Ask an administrator.");
    if (!pr.data.active) return blocked("Your account is waiting for activation by an administrator.");
    ME = pr.data;
    let rows;
    try {
      rows = await Promise.all(TB.map(all));
    } catch (e) {
      ME = null;
      return blocked("Could not load the workspace. Check your connection and try again.");
    }
    const remote = norm(unflat(rows)),
      local = S.projects.length;
    if (
      !remote.length &&
      local &&
      canEdit() &&
      confirm(`The cloud database is empty. Upload the ${local} project(s) saved on this device?`)
    ) {
      S.projects = norm(S.projects);
      await push();
    } else {
      S.projects = remote;
      BASE = maps(flat(remote));
    }
    if (S.open && !S.projects.some((p) => p.id === S.open)) {
      S.open = null;
      S.view = "dash";
    }
    LS.set("taskflow", JSON.stringify(S));
    await loadTpls();
    document.body.classList.remove("locked");
    applyRole();
    userBox();
    render();
    arm();
    setInterval(poll, CFG.pollMs);
    live();
    presenceStart();
    touch();
    setInterval(touch, 120000);
    document.addEventListener("visibilitychange", poll);
  }
  async function out(note) {
    try {
      await sb.auth.signOut();
    } catch (e) {}
    try {
      localStorage.removeItem("taskflow");
      sessionStorage.setItem("tf_note", note || "You have been signed out.");
    } catch (e) {}
    ME = null;
    location.reload();
  }
  function arm() {
    clearTimeout(idle);
    if (ME && ME.demo) return;
    idle = setTimeout(
      () => out(`You were signed out after ${CFG.idleMinutes} minutes of inactivity.`),
      CFG.idleMinutes * 60000,
    );
  }
  ["pointerdown", "keydown", "scroll", "touchstart"].forEach((v) =>
    addEventListener(
      v,
      () => {
        if (ME) arm();
      },
      { passive: true },
    ),
  );

  /* ---------- 4. Cloud sync (Supabase tables: only changed rows are sent) ---------- */
  const TB = ["taskflow_projects", "taskflow_phases", "taskflow_tasks"];
  const sk = (o) => Object.fromEntries(Object.entries(o || {}).sort(([x], [y]) => (x < y ? -1 : 1))),
    str = (v) => String(v == null ? "" : v),
    num = (v, d) => (Number.isFinite(+v) ? Math.trunc(+v) : d);
  function flat(ps) {
    const P = [],
      H = [],
      T = [];
    ps.forEach((p, i) => {
      const {
        id,
        name,
        code,
        client,
        ctype,
        owner,
        pri,
        status,
        start,
        remarks,
        desc,
        z,
        phases,
        tasks,
        ...ex
      } = p;
      P.push({
        id: str(id),
        name: str(name),
        code: str(code),
        client: str(client),
        ctype: str(ctype),
        owner: str(owner),
        pri: str(pri),
        status: str(status),
        start,
        remarks: str(remarks),
        descr: str(desc),
        z: num(z, 0),
        extra: sk(ex),
        sort: i,
      });
      (phases || []).forEach((h, j) => {
        const { id, name, color, ...x } = h;
        H.push({
          id: str(id),
          project_id: P[i].id,
          name: str(name),
          color: str(color),
          extra: sk(x),
          sort: j,
        });
      });
      (tasks || []).forEach((t, j) => {
        const { id, ph, name, asg, start, days, pStart, pDays, pct, ...x } = t;
        T.push({
          id: str(id),
          project_id: P[i].id,
          phase_id: str(ph),
          name: str(name),
          asg: str(asg),
          start,
          days: num(days, 1),
          p_start: pStart || null,
          p_days: pDays == null ? null : num(pDays, 1),
          pct: num(pct, 0),
          extra: sk(x),
          sort: j,
        });
      });
    });
    return [P, H, T];
  }
  function unflat([P, H, T]) {
    const by = (a, k) => a.reduce((m, r) => ((m[r[k]] = m[r[k]] || []).push(r), m), {}),
      hs = by(H, "project_id"),
      ts = by(T, "project_id");
    return P.map((r) => ({
      ...r.extra,
      id: r.id,
      name: r.name,
      code: r.code,
      client: r.client,
      ctype: r.ctype,
      owner: r.owner,
      pri: r.pri,
      status: r.status,
      start: r.start,
      remarks: r.remarks,
      desc: r.descr,
      z: r.z,
      phases: (hs[r.id] || []).map((h) => ({ ...h.extra, id: h.id, name: h.name, color: h.color })),
      tasks: (ts[r.id] || []).map((t) => ({
        ...t.extra,
        id: t.id,
        ph: t.phase_id,
        name: t.name,
        asg: t.asg,
        start: t.start,
        days: t.days,
        pStart: t.p_start || undefined,
        pDays: t.p_days == null ? undefined : t.p_days,
        pct: t.pct,
      })),
    }));
  }
  const maps = (f) => f.map((rows) => new Map(rows.map((r) => [r.id, JSON.stringify(r)])));
  const same = (a, b) =>
    a.every((m, i) => m.size === b[i].size && [...m].every(([k, v]) => b[i].get(k) === v));
  async function all(t) {
    let out = [];
    for (let i = 0; ; i += 1000) {
      const r = await sb
        .from(t)
        .select("*")
        .order("sort")
        .order("id")
        .range(i, i + 999);
      if (r.error) throw r.error;
      out = out.concat(r.data);
      if (r.data.length < 1000) return out;
    }
  }
  async function push() {
    if (!canEdit()) return;
    if (pushing) {
      pend = true;
      return;
    }
    pushing = true;
    pend = false;
    const f = flat(S.projects),
      cur = maps(f);
    let denied = false;
    try {
      for (let i = 0; i < 3; i++) {
        const up = f[i].filter((r) => BASE[i].get(r.id) !== cur[i].get(r.id));
        for (let j = 0; j < up.length; j += 500) {
          const { error } = await sb.from(TB[i]).upsert(up.slice(j, j + 500), { onConflict: "id" });
          if (error) throw error;
        }
      }
      for (let i = 2; i >= 0; i--) {
        const gone = [...BASE[i].keys()].filter((id) => !cur[i].has(id));
        if (gone.length) {
          const { data, error } = await sb.from(TB[i]).delete().in("id", gone).select("id");
          if (error) throw error;
          if (i === 0 && (data || []).length < gone.length) denied = true;
        }
      }
      BASE = cur;
      retries = 0;
    } catch (e) {
      pushing = false;
      if (++retries <= 3) {
        toast("Could not save to the cloud. Your change is kept on this device; retrying…");
        tmr = setTimeout(push, 8000);
      } else toast("Saving keeps failing. Check your connection or ask an administrator.");
      return;
    }
    pushing = false;
    if (denied) {
      toast("Only managers and administrators can delete projects.");
      await pull(true);
    } else if (pend) push();
  }
  window.onSave = () => {
    if (!ME || ME.demo || !canEdit()) return;
    pend = true;
    clearTimeout(tmr);
    tmr = setTimeout(push, 700);
  };
  async function pull(force) {
    let rows;
    try {
      rows = await Promise.all(TB.map(all));
    } catch (e) {
      return;
    }
    const ps = norm(unflat(rows)),
      m = maps(flat(ps));
    if (!force && same(m, BASE)) return;
    S.projects = ps;
    BASE = m;
    if (S.open && !S.projects.some((p) => p.id === S.open)) {
      S.open = null;
      S.view = "dash";
    }
    LS.set("taskflow", JSON.stringify(S));
    keep(() => {});
  }
  function poll() {
    if (
      !ME ||
      pushing ||
      pend ||
      document.hidden ||
      /^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName)
    )
      return;
    pull(false);
  }
  function live() {
    if (!sb.channel) return;
    const ch = sb.channel("tf"),
      rt = () => {
        clearTimeout(rtm);
        rtm = setTimeout(poll, 600);
      };
    TB.forEach((t) => ch.on("postgres_changes", { event: "*", schema: "public", table: t }, rt));
    ch.subscribe();
  }

  /* ---------- 5. Avatars (photo, or initials by default) ---------- */
  const hue = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const initials = (u) => {
    const n = (u.full_name || u.email || "?")
      .split("@")[0]
      .split(/[\s._-]+/)
      .filter(Boolean);
    return ((n[0] || "?")[0] + (n.length > 1 ? n[n.length - 1][0] : (n[0] || "").slice(1, 2))).toUpperCase();
  };
  const OKIMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  function ava(u, c) {
    const n = u.full_name || u.email || "?";
    return u.avatar && OKIMG.test(u.avatar)
      ? `<img class="pf ${c || ""}" src="${u.avatar}" alt="${h(n)}">`
      : `<span class="pf ${c || ""}" style="--h:${hue(n)}" aria-label="${h(n)}">${h(initials(u))}</span>`;
  }
  function fileToAvatar(f) {
    return new Promise((ok, no) => {
      if (!f || !/^image\/(jpeg|png|webp)$/.test(f.type)) return no("Choose a JPG, PNG or WebP image.");
      if (f.size > 8e6) return no("That image is too large (max 8 MB).");
      const r = new FileReader();
      r.onerror = () => no("Could not read that file.");
      r.onload = () => {
        const im = new Image();
        im.onerror = () => no("Could not open that image.");
        im.onload = () => {
          const s = Math.min(im.width, im.height),
            c = document.createElement("canvas");
          c.width = c.height = 192;
          const x = c.getContext("2d");
          if (!x) return no("Your browser cannot resize images.");
          x.drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, 0, 0, 192, 192);
          const d = c.toDataURL("image/jpeg", 0.85);
          d.length > 120000 ? no("That image is too detailed. Try another one.") : ok(d);
        };
        im.src = r.result;
      };
      r.readAsDataURL(f);
    });
  }

  /* ---------- 6. Sidebar user box + Settings menu (profile · export · sign out) ---------- */
  const GEAR =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
  const IC2 = {
    pf: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    tm: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0M17 4.5a3.5 3.5 0 0 1 0 7M22 20a7 7 0 0 0-4-6.3"/>',
    pw: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    tp: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    ex: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    so: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3"/>',
    rs: '<path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5"/>',
  };
  let MN = null;
  function menuClose() {
    if (MN) {
      MN.remove();
      MN = null;
    }
    const b = $a("#us");
    if (b) b.setAttribute("aria-expanded", "false");
  }
  function menuOpen() {
    menuClose();
    const b = $a("#us"),
      r = b.getBoundingClientRect(),
      it = (ME.demo
        ? [
            ["rs", "Reset Demo Data"],
            ["ex", "Export Backup"],
            ["so", "Exit Demo"],
          ]
        : [
            ["pf", "Profile"],
            ["tm", "Team & Access"],
            ["pw", "Change Password"],
            ["tp", "Manage Templates"],
            ["ex", "Export Backup"],
            ["so", "Sign Out"],
          ]);
    MN = document.createElement("div");
    MN.className = "umenu";
    MN.setAttribute("role", "menu");
    MN.style.left = Math.max(8, Math.min(r.left, innerWidth - 248)) + "px";
    MN.style.bottom = innerHeight - r.top + 10 + "px";
    MN.innerHTML =
      `<div class="uh">${ava(ME, "lg")}<div><b>${h(ME.full_name || ME.email)}</b><small>${h(ME.email || "")}</small></div></div>` +
      it
        .map(
          ([k, l]) =>
            `${k === "so" ? "<hr>" : ""}<button role="menuitem" class="mi${k === "so" ? " dg" : ""}" data-m="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${IC2[k]}</svg>${h(l)}${k === "tm" && ONLINE.size ? `<span class="bdg">${ONLINE.size} online</span>` : ""}</button>`,
        )
        .join("");
    document.body.appendChild(MN);
    b.setAttribute("aria-expanded", "true");
    MN.onclick = (e) => {
      const m = e.target.closest("[data-m]");
      if (!m) return;
      menuClose();
      ({ pf: profile, tm: team, pw: pwDialog, tp: tplManager, ex: exportBackup, rs: demoReset, so: () => out() })[
        m.dataset.m
      ]();
    };
    const f = MN.querySelector(".mi");
    if (f) f.focus({ preventScroll: true });
  }
  document.addEventListener("click", (e) => {
    if (MN && !e.target.closest(".umenu,#us")) menuClose();
  });
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && MN) {
      menuClose();
      const b = $a("#us");
      if (b) b.focus();
    }
  });
  function userBox() {
    const o = $a(".usr");
    if (o) o.remove();
    const b = document.createElement("div");
    b.className = "usr";
    b.innerHTML = `<div class="uc">${ava(ME)}<div><b>${h(ME.full_name || ME.email)}</b><small>${h(ROLE[ME.role])}</small></div></div><button class="btn usb" id="us" aria-haspopup="menu" aria-expanded="false">${GEAR}<span>Settings</span><svg class="cv" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button>`;
    $a("aside").appendChild(b);
    $a("#us").onclick = () => (MN ? menuClose() : menuOpen());
    if (!canEdit()) {
      const n = $a("#newb");
      if (n) n.hidden = true;
    }
  }
  function profile() {
    let av = ME.avatar || null;
    const o = dlg(
      `<h2>Profile</h2><div id="dm"></div><div class="pfx"><div id="pv"></div><div><button class="btn" id="pu">Upload Photo</button><button class="btn" id="pr">Remove Photo</button><p class="sub">JPG, PNG or WebP. Without a photo, your initials are shown.</p></div></div><label>Display Name<input id="pn" maxlength="80" autocomplete="name"></label><div class="ub"><button class="btn" id="dc">Cancel</button><button class="btn p" id="ds">Save</button></div><input type="file" id="pfile" accept="image/jpeg,image/png,image/webp" hidden>`,
    );
    const q = (s) => o.querySelector(s),
      m = (t, ok) => {
        const x = q("#dm");
        x.textContent = t;
        x.className = ok ? "ok" : "er";
      },
      draw = () => {
        q("#pv").innerHTML = ava({ ...ME, avatar: av, full_name: q("#pn").value || ME.full_name }, "xl");
      };
    q("#pn").value = ME.full_name || "";
    draw();
    q("#pn").oninput = () => {
      if (!av) draw();
    };
    q("#pu").onclick = () => q("#pfile").click();
    q("#pr").onclick = () => {
      av = null;
      draw();
    };
    q("#pfile").onchange = async (e) => {
      try {
        av = await fileToAvatar(e.target.files[0]);
        draw();
        m("");
      } catch (x) {
        m(String(x));
      }
    };
    q("#dc").onclick = () => o.remove();
    q("#ds").onclick = async () => {
      const n = q("#pn").value.trim();
      if (!n) return m("Enter your display name.");
      const { error } = await sb.rpc("tf_set_my_profile", { p_name: n, p_avatar: av });
      if (error) return m("Could not save your profile. Run the latest supabase_setup.sql first.");
      ME = { ...ME, full_name: n, avatar: av };
      userBox();
      toast("Profile updated.");
      o.remove();
    };
  }
  function exportBackup() {
    try {
      const b = new Blob(
          [JSON.stringify({ exported: new Date().toISOString(), projects: S.projects }, null, 2)],
          { type: "application/json" },
        ),
        a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = `taskflow-backup-${TD}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast("Backup downloaded.");
    } catch (e) {
      toast("Could not create the backup.");
    }
  }

  /* ---------- 7. Templates (shared; stored in Supabase) ---------- */
  async function loadTpls() {
    try {
      const r = await sb.from("taskflow_templates").select("id,name,data").order("name");
      TPLS = r.error ? [] : r.data || [];
    } catch (e) {
      TPLS = [];
    }
    fillTpl();
  }
  function saveTpl(id) {
    const p = S.projects.find((x) => x.id === id);
    if (!p) return;
    const o = dlg(
      `<h2>Save as Template</h2><p class="sub">Saves this project's phases, tasks and durations so you can start new projects from it.</p><div id="dm"></div><label>Template Name<input id="tn" maxlength="120"></label><label class="ck"><input type="checkbox" id="ti" checked> Include Assignees</label><div class="ub"><button class="btn" id="dc">Cancel</button><button class="btn p" id="ds">Save Template</button></div>`,
    );
    const q = (s) => o.querySelector(s);
    q("#tn").value = p.name + " Template";
    q("#tn").select();
    q("#dc").onclick = () => o.remove();
    q("#ds").onclick = async () => {
      const name = q("#tn").value.trim();
      if (!name) return;
      const inc = q("#ti").checked;
      const P = p.phases.map((ph) => [
        ph.name,
        p.tasks
          .filter((t) => t.ph === ph.id)
          .map((t) => [
            t.name,
            num(t.pDays || t.days, 1),
            Math.max(0, diff(p.start, t.pStart || t.start)),
            inc ? t.asg || "" : "",
          ]),
      ]);
      const row = { id: uid(), name, data: { p: P, z: p.z || 0 } },
        { error } = await sb.from("taskflow_templates").upsert(row, { onConflict: "id" });
      if (error) {
        const x = q("#dm");
        x.textContent = "Could not save the template. Run the latest supabase_setup.sql first.";
        x.className = "er";
        return;
      }
      TPLS.push(row);
      TPLS.sort((a, b) => a.name.localeCompare(b.name));
      fillTpl();
      toast("Template saved. Choose it under New Project.");
      o.remove();
    };
  }
  function tplManager() {
    const o = dlg(
      `<h2>Manage Templates</h2><p class="sub">Templates are shared with the team. Create one from any project with “Save as Template”.</p><div id="tl" class="tw"></div><div class="ub"><button class="btn" id="dc">Close</button></div>`,
    );
    const q = (s) => o.querySelector(s),
      paint = () => {
        q("#tl").innerHTML = TPLS.length
          ? `<table class="dt"><thead><tr><th>Template</th><th class="n">Phases</th><th class="n">Tasks</th><th></th></tr></thead><tbody>${TPLS.map(
              (t) => {
                const P = (t.data && t.data.p) || [];
                return `<tr><td><b>${h(t.name)}</b></td><td class="n">${P.length}</td><td class="n">${P.reduce((a, x) => a + (x[1] || []).length, 0)}</td><td class="n">${["admin", "manager"].includes(ME.role) ? `<button class="btn" data-dt="${h(t.id)}">Delete</button>` : ""}</td></tr>`;
              },
            ).join("")}</tbody></table>`
          : '<p class="sub">No templates yet.</p>';
      };
    paint();
    q("#dc").onclick = () => o.remove();
    q("#tl").onclick = async (e) => {
      const b = e.target.closest("[data-dt]");
      if (!b || !confirm("Delete this template? Projects already created from it are not affected.")) return;
      const { error } = await sb.from("taskflow_templates").delete().eq("id", b.dataset.dt);
      if (error) return toast("Could not delete that template.");
      TPLS = TPLS.filter((t) => t.id !== b.dataset.dt);
      fillTpl();
      paint();
    };
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-savetpl]");
    if (b && ME && !ME.demo && ["admin", "manager"].includes(ME.role) && S.open) saveTpl(S.open);
  });
  /* ---------- 8. Presence (who is online) ---------- */
  // A private Realtime channel: only signed-in, activated people can join (rules in supabase_setup.sql).
  async function presenceStart() {
    if (!sb.channel) return;
    try {
      await sb.realtime.setAuth();
    } catch (e) {}
    pch = sb.channel("tf-presence", { config: { private: true, presence: { key: ME.id } } });
    const sync = () => {
      ONLINE = new Set(Object.keys(pch.presenceState()));
      paintOnline();
    };
    pch.on("presence", { event: "sync" }, sync).subscribe(async (st) => {
      if (st === "SUBSCRIBED") {
        PRES = "on";
        await pch.track({ at: Date.now() });
        sync();
      } else if (st === "CHANNEL_ERROR" || st === "TIMED_OUT") {
        PRES = "off";
        paintOnline();
      }
    });
  }
  const touch = () => {
    if (ME && !document.hidden)
      sb.rpc("tf_touch").then(
        () => {},
        () => {},
      );
  };
  const ago = (ts) => {
    const s = Math.max(0, (Date.now() - new Date(ts)) / 1000);
    if (s < 90) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    if (s < 604800) return Math.round(s / 86400) + " d ago";
    return new Date(ts).toLocaleDateString();
  };
  function paintOnline() {
    const rows = [...document.querySelectorAll("tr[data-u]")];
    let n = 0;
    rows.forEach((tr) => {
      const on = tr.dataset.u === ME.id || ONLINE.has(tr.dataset.u);
      if (on) n++;
      tr.querySelector(".pwrap").dataset.on = on ? "1" : "0";
      tr.querySelector(".tst").innerHTML = on
        ? '<span class="onl">Online</span>'
        : h(tr.dataset.seen ? "Last seen " + ago(tr.dataset.seen) : "Offline");
    });
    const c = $a("#tcount");
    if (c)
      c.textContent =
        `${n} online · ${rows.length} ${rows.length === 1 ? "member" : "members"}` +
        (PRES === "on" ? "" : " · Live status unavailable, showing last seen");
  }

  /* ---------- 9. Account dialogs (Team & Access · Change Password) ---------- */
  const ROLEKEY = `<div class="rolekey"><div><b>Administrator</b><span>Everything, including this page</span></div><div><b>Project Manager (PM)</b><span>Edit, delete projects and phases, approve deletion requests</span></div><div><b>Junior PM (JPM)</b><span>Edit; deleting a project is a request the PM approves</span></div><div><b>Viewer</b><span>Read-only</span></div></div>`;
  async function team() {
    const adm = ME.role === "admin";
    const o = dlg(
      `<h2>Team &amp; Access</h2><p class="sub">${adm ? "Activate people and choose a role. Changes apply immediately." : "Everyone in your workspace. A green dot means online now."}</p><p class="tcount" id="tcount"></p><div id="tl" class="tmw">Loading…</div>${adm ? ROLEKEY : ""}<div class="ub"><button class="btn" id="dc">Close</button></div>`,
      "wide",
    );
    o.querySelector("#dc").onclick = () => o.remove();
    const { data, error } = await sb
        .from("taskflow_profiles")
        .select("id,email,full_name,role,active,avatar,last_seen")
        .order("email"),
      box = o.querySelector("#tl");
    if (error || !data) return (box.textContent = "Could not load users.");
    const roleCell = (u) =>
      adm
        ? `<select class="tsel">${Object.keys(ROLE)
            .map((r) => `<option value="${r}"${u.role === r ? " selected" : ""}>${h(ROLE[r])}</option>`)
            .join("")}</select>`
        : `<span class="rtag">${h(ROLE[u.role])}</span>`;
    box.innerHTML = `<table><thead><tr><th>User</th><th>Status</th><th>Role</th>${adm ? '<th class="tac">Active</th>' : ""}</tr></thead><tbody>${data
      .map(
        (u) =>
          `<tr data-u="${h(u.id)}" data-seen="${h(u.last_seen || "")}"><td><div class="tu"><span class="pwrap" data-on="0">${ava(u, "md")}<i class="pdot"></i></span><div class="tun"><b>${h(u.full_name || "")}</b><span>${h(u.email)}</span></div></div></td><td class="tst"></td><td>${roleCell(u)}</td>${adm ? `<td class="tac"><input type="checkbox" class="tg" aria-label="Active" ${u.active ? "checked" : ""} ${u.id === ME.id ? "disabled" : ""}></td>` : ""}</tr>`,
      )
      .join("")}</tbody></table>`;
    paintOnline();
    const iv = setInterval(() => (document.body.contains(o) ? paintOnline() : clearInterval(iv)), 30000);
    if (!adm) return;
    box.onchange = async (e) => {
      const tr = e.target.closest("tr[data-u]");
      if (!tr) return;
      const id = tr.dataset.u,
        sel = tr.querySelector("select"),
        chk = tr.querySelector("input"),
        prev = data.find((u) => u.id === id),
        role = sel.value;
      const { error } = await sb.from("taskflow_profiles").update({ role, active: chk.checked }).eq("id", id);
      if (error) {
        sel.value = prev.role;
        chk.checked = prev.active;
        return toast(
          /administrator/i.test(error.message || "")
            ? "At least one active administrator is required."
            : "Could not update that user.",
        );
      }
      prev.role = role;
      prev.active = chk.checked;
      if (id === ME.id) {
        ME = { ...ME, role };
        userBox();
        applyRole();
        o.remove();
        return toast(`Your role is now ${ROLE[role]}.`);
      }
      toast("Saved.");
    };
  }

  function pwDialog() {
    const o = dlg(
      `<h2>Change Password</h2><div id="dm"></div><label>New Password<input id="d1" type="password" autocomplete="new-password"></label><label>Repeat Password<input id="d2" type="password" autocomplete="new-password"></label><div class="ub"><button class="btn" id="dc">Cancel</button><button class="btn p" id="ds">Update</button></div>`,
    );
    const m = (t, ok) => {
      const x = o.querySelector("#dm");
      x.textContent = t;
      x.className = ok ? "ok" : "er";
    };
    o.querySelector("#dc").onclick = () => o.remove();
    o.querySelector("#ds").onclick = async () => {
      const a = o.querySelector("#d1").value;
      if (a.length < CFG.minPassword) return m(`Use at least ${CFG.minPassword} characters.`);
      if (a !== o.querySelector("#d2").value) return m("Passwords do not match.");
      const { error } = await sb.auth.updateUser({ password: a });
      if (error) return m("Could not update the password. Sign in again and retry.");
      m("Password updated.", 1);
      setTimeout(() => o.remove(), 900);
    };
  }

  /* ---------- 10. Start-up ---------- */
  if (!window.supabase || CFG.url.includes("YOUR-PROJECT")) {
    card(
      `<h2>Setup Needed</h2><p class="sub">${window.supabase ? "Open <b>auth.js</b> and paste your Supabase Project URL and publishable key into <b>CFG</b>." : "The sign-in library could not be loaded. Check your internet connection and reload."}</p>`,
    );
  } else {
    sb = supabase.createClient(CFG.url, CFG.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    sb.auth.onAuthStateChange((ev) => {
      if (ev === "PASSWORD_RECOVERY") recover();
    });
    sb.auth.getSession().then(({ data }) => {
      if (/type=recovery/.test(location.hash)) return;
      data.session ? enter(data.session) : login(tfNote());
    });
  }
})();
