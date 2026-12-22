/* Taskflow — application logic (script.js)
 *
 * TABLE OF CONTENTS
 *   1. Config & constants        colours, statuses, priorities, client types
 *   2. Helpers                   dates, DOM, escaping, formatting
 *   3. State & storage           app state (S), localStorage cache, data clean-up
 *   4. Project logic             progress, status, schedule maths, project factory
 *   5. Views                     5.1 Dashboard      5.2 Projects list   5.3 Overview tab
 *                                5.4 Board tab      5.5 Gantt & Tasks   5.6 Schedule metrics
 *                                5.7 Summary report (details, filters, charts) 5.8 Report tab
 *                                5.9 Project page + Gantt toolbar
 *   6. Rendering                 render(), sidebar, keeping scroll/focus on edits
 *   7. Events                    clicks, typing, changes, board drag-and-drop, theme
 *   8. Gantt Settings popover
 *   9. Motion                    view/tab transitions, tab indicator, KPI count-up, micro-interactions,
 *                                mobile slide-in sidebar and swipe gestures
 *  10. Print engine              Print / Save PDF sheets
 *  11. Drag to reorder           phases and tasks
 *  12. New Project dialog
 *  13. Start-up                  the first render is started by auth.js after sign-in
 *
 * Load order: script.js (this file) → auth.js (sign-in, Supabase sync, settings menu).
 */

/* ======================================================================
   1. CONFIG & CONSTANTS
   ====================================================================== */

const COL = [
  "#6366f1",
  "#0ea5e9",
  "#14b8a6",
  "#f59e0b",
  "#ec4899",
  "#8b5cf6",
  "#22c55e",
  "#ef4444",
  "#64748b",
];
const STATUS = ["Not Started", "In Progress", "On Hold", "At Risk", "Completed"],
  PRI = ["Low", "Medium", "High", "Critical"],
  CT = ["Commercial", "Individual", "Government", "Non-Profit", "Internal"];
const SC = {
  "Not Started": "#7c98b6",
  "In Progress": "#3b82f6",
  "On Hold": "#d97706",
  "At Risk": "#dc2626",
  Completed: "#16a34a",
};
const BLANK = [["Phase 1", [["Task 1", 3]]]];
let TPLS = [];
/* ======================================================================
   2. HELPERS
   Dates, DOM shortcuts, escaping, formatting.
   ====================================================================== */

const DAY = 864e5,
  lcl = (d) =>
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0"),
  TD = lcl(new Date());
const $ = (s) => document.querySelector(s);
const P = (s) => Date.parse(s + "T00:00:00Z"),
  F = (t) => new Date(t).toISOString().slice(0, 10),
  addD = (s, n) => F(P(s) + n * DAY),
  diff = (a, b) => Math.round((P(b) - P(a)) / DAY);
const uid = () => Math.random().toString(36).slice(2, 9);
const nextCode = () =>
  "PRJ-" +
  String(
    S.projects.reduce((m, p) => {
      const k = /^PRJ-(\d+)$/.exec(p.code || "");
      return k ? Math.max(m, +k[1]) : m;
    }, 0) + 1,
  ).padStart(3, "0");
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const fd = (s) =>
  new Date(P(s)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
const opts = (a, v) => a.map((x) => `<option${x === v ? " selected" : ""}>${x}</option>`).join("");
/* ======================================================================
   3. STATE & STORAGE
   S holds the open project, filters and projects. The local copy is only a cache; Supabase is the source of truth (see auth.js).
   ====================================================================== */

let S = { projects: [], view: "dash", open: null, tab: "overview", q: "", fs: "" };
const LS = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch (e) {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch (e) {}
  },
};
try {
  const r = LS.get("taskflow");
  if (r) S = Object.assign(S, JSON.parse(r));
} catch (e) {}
if (!Array.isArray(S.projects)) S.projects = [];
function norm(a) {
  a = (Array.isArray(a) ? a : []).filter(
    (p) => p && typeof p === "object" && Array.isArray(p.tasks) && Array.isArray(p.phases),
  );
  a.forEach((p) => {
    if (!PRI.includes(p.pri)) p.pri = "Medium";
    if (!CT.includes(p.ctype)) p.ctype = "Commercial";
    if (!STATUS.includes(p.status)) p.status = "Not Started";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.start || "")) p.start = TD;
    p.tasks.forEach((t) => {
      t.days = Math.max(1, parseInt(t.days) || 1);
      t.pct = Math.min(100, Math.max(0, parseInt(t.pct) || 0));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t.start || "")) t.start = p.start;
    });
  });
  a.forEach((p) =>
    p.tasks.forEach((t) => {
      if (!t.pStart) {
        t.pStart = t.start;
        t.pDays = t.days;
      }
    }),
  );
  return a;
}
S.projects = norm(S.projects);
const save = () => {
  LS.set(window.TF_DEMO ? "taskflow_demo" : "taskflow", JSON.stringify(S));
  if (window.onSave) onSave();
};
/* ---------- Roles: PM (senior) can delete and approve; JPM (junior) can edit and request ---------- */
const isPM = () => !!window.tfRole && ["admin", "manager"].includes(tfRole()),
  myName = () => (window.tfWho ? tfWho() : "A team member"),
  say = (t) => (window.tfToast ? tfToast(t) : alert(t)),
  pending = () => S.projects.filter((p) => p.delReq);
function approvals() {
  const L = pending();
  if (!L.length || !["dash", "proj"].includes(S.view)) return "";
  if (!isPM()) {
    const mine = L.filter((p) => p.delReq.by === myName());
    return mine.length
      ? `<div class="card apr"><h3>Waiting for PM approval</h3><p class="sub">${mine.length} deletion request${mine.length === 1 ? "" : "s"} sent to a Project Manager: ${mine.map((p) => esc(p.name)).join(", ")}.</p></div>`
      : "";
  }
  return `<div class="card apr"><h3>Approvals needed <span class="bdg">${L.length}</span></h3><p class="sub">Your Junior Project Managers asked to delete these projects.</p>${L.map(
    (p) =>
      `<div class="arow"><div><b>${esc(p.name)}</b><small>${esc(p.code)} · requested by ${esc(p.delReq.by)} on ${fd(p.delReq.at)}</small></div><div class="aact"><button class="btn" data-rej="${p.id}">Keep project</button><button class="btn p" data-appr="${p.id}">Approve delete</button></div></div>`,
  ).join("")}</div>`;
}
/* ======================================================================
   4. PROJECT LOGIC
   Progress, status, schedule maths and the project factory mk().
   ====================================================================== */

const cur = () => S.projects.find((p) => p.id === S.open);
const pS = (t) => t.pStart || t.start,
  pD = (t) => t.pDays || t.days,
  pE = (t) => addD(pS(t), Math.max(1, pD(t)) - 1),
  end = (t) => addD(t.start, Math.max(1, t.days) - 1),
  tstat = (t) => (t.pct >= 100 ? "Done" : t.pct > 0 ? "In Progress" : "To Do"),
  stOf = (p) => p.status || "Not Started";
const prog = (p) => {
  const w = p.tasks.reduce((a, t) => a + t.days, 0) || 1;
  return Math.round(p.tasks.reduce((a, t) => a + t.days * t.pct, 0) / w);
};
const span = (p) =>
  p.tasks.length
    ? [
        p.tasks.reduce((m, t) => (t.start < m ? t.start : m), p.tasks[0].start),
        p.tasks.reduce((m, t) => (end(t) > m ? end(t) : m), end(p.tasks[0])),
      ]
    : [p.start, p.start];
const phName = (p, id) => (p.phases.find((x) => x.id === id) || {}).name || "";
const curPhase = (p) => {
  for (const ph of p.phases) if (p.tasks.some((t) => t.ph === ph.id && t.pct < 100)) return ph.name;
  return p.tasks.length ? "All phases complete" : "—";
};
function autoStatus(p) {
  if (["Not Started", "In Progress", "Completed"].includes(stOf(p))) {
    const g = prog(p);
    p.status = g >= 100 ? "Completed" : g > 0 ? "In Progress" : "Not Started";
  }
}
const av = (n) =>
  n
    ? `<span class="av" title="${esc(n)}" style="background:${COL[[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % 9]}">${esc(
        n
          .split(/\s+/)
          .map((w) => w[0])
          .slice(0, 2)
          .join("")
          .toUpperCase(),
      )}</span>`
    : `<span class="av" style="background:var(--bd);color:var(--mu)">?</span>`;
function mk(d, tpl) {
  let c = d.start;
  const phases = [],
    tasks = [];
  ((tpl && tpl.p) || BLANK).forEach(([n, ts], i) => {
    const id = uid();
    phases.push({ id, name: n, color: COL[i % 9] });
    ts.forEach(([tn, days, off, asg]) => {
      const s = off == null ? c : addD(d.start, off);
      tasks.push({
        id: uid(),
        ph: id,
        name: tn,
        asg: asg || "",
        start: s,
        days,
        pStart: s,
        pDays: days,
        pct: 0,
      });
      if (off == null) c = addD(c, days);
    });
  });
  return {
    id: uid(),
    ...d,
    z: (tpl && tpl.z) || 0,
    status: "Not Started",
    remarks: "",
    desc: "",
    phases,
    tasks,
  };
}
S.projects.forEach((p) =>
  p.tasks.forEach((t) => {
    if (!t.pStart) {
      t.pStart = t.start;
      t.pDays = t.days;
    }
  }),
);

/* ======================================================================
   5. VIEWS
   Each view is a function that returns an HTML string for #app.
   ====================================================================== */
/* ---------- 5.1 Dashboard ---------- */

const HC = { Complete: "#16a34a", "On Track": "#3b82f6", Watch: "#d97706", Behind: "#dc2626" },
  HO = { Behind: 0, Watch: 1, "On Track": 2, Complete: 3 };
const IC = {
  fo: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  tr: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
  ck: '<path d="M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
  al: '<path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  sh: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  ca: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
};
const kx = (i, c, v, l, s, cl) =>
  `<div class="kx"><span class="ic" style="--c:${c}"><svg viewBox="0 0 24 24" aria-hidden="true">${IC[i]}</svg></span><b${cl ? ` class="${cl}"` : ""}>${v}</b><span>${l}</span><small>${s}</small></div>`;
const donut = (d, c, sub) => {
  const R = 52,
    C = 2 * Math.PI * R,
    tot = d.reduce((a, x) => a + x[1], 0) || 1;
  let o = 0;
  return `<svg viewBox="0 0 140 140" class="dnt"><circle cx="70" cy="70" r="${R}" fill="none" stroke="var(--bd)" stroke-width="12"/>${d
    .filter((x) => x[1])
    .map((x) => {
      const l = (x[1] / tot) * C,
        s = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${x[2]}" stroke-width="12" stroke-dasharray="${l} ${C - l}" stroke-dashoffset="${-o}" transform="rotate(-90 70 70)"><title>${x[0]}: ${x[1]}</title></circle>`;
      o += l;
      return s;
    })
    .join(
      "",
    )}<text x="70" y="68" text-anchor="middle" font-size="26" font-weight="600" fill="var(--tx)">${c}</text><text x="70" y="85" text-anchor="middle" font-size="10" fill="var(--mu)">${sub}</text></svg>`;
};
const lgl = (d) =>
  `<div class="lgl">${d.map((x) => `<div><i style="background:${x[2]}"></i>${x[0]}<b>${x[1]}</b></div>`).join("")}</div>`;
const when = (e) => {
  const d = diff(TD, e);
  return d < 0 ? `${-d}d late` : d === 0 ? "Today" : d === 1 ? "Tomorrow" : "in " + d + "d";
};
function dash() {
  if (!S.projects.length)
    return `<div class="card hero"><h3>Welcome to Taskflow</h3><p class="sub">You have no projects yet. Create one to track phases, tasks and progress on a Gantt chart.</p><button class="btn p" id="newb2">+ Create Your First Project</button></div>`;
  /* Layout: header → KPIs → [Today's Focus | Task Progress] → [Project Health | Progress Tracker | Upcoming Deadlines].
     Detailed tables and charts live in the Summary Report. */
  const ps = S.projects,
    M = ps.map(met),
    n = ps.length,
    all = M.flatMap((m) => m.open.map((t) => ({ t, p: m.p }))),
    srt = (a, b) => (end(a.t) < end(b.t) ? -1 : 1),
    od = all.filter((x) => end(x.t) < TD).sort(srt),
    act = M.filter((m) => m.act < 100),
    beh = M.filter((m) => m.h === "Behind"),
    wat = M.filter((m) => m.h === "Watch"),
    avg = Math.round(M.reduce((a, m) => a + m.act, 0) / n),
    avp = Math.round(M.reduce((a, m) => a + m.pl, 0) / n),
    dv = avg - avp,
    up = all.filter((x) => end(x.t) >= TD).sort(srt),
    d14 = up.filter((x) => end(x.t) <= addD(TD, 14)),
    odp = new Set(od.map((x) => x.p.id)).size,
    hr = new Date().getHours(),
    hl =
      beh.length || od.length
        ? `${beh.length} project${beh.length === 1 ? "" : "s"} behind plan and ${od.length} overdue task${od.length === 1 ? "" : "s"} need attention.`
        : "All projects are on track. Nothing overdue.",
    hs = [...M].sort((a, b) => HO[a.h] - HO[b.h] || (a.e0 < b.e0 ? -1 : 1));
  /* team avatars (people with open tasks) */
  const who = [...new Set(all.map((x) => x.t.asg).filter(Boolean))],
    stack = `<div class="avs">${who
      .slice(0, 4)
      .map((w) => av(w))
      .join("")}${who.length > 4 ? `<span class="more">+${who.length - 4}</span>` : ""}</div>`;
  /* Today's Focus: the three most urgent open tasks (overdue first) as pastel cards */
  const tints = ["#0b8bff", "#8b5cf6", "#d97706"],
    focus = [...od, ...up].slice(0, 3),
    cards = focus.length
      ? focus
          .map(
            (x, i) =>
              `<div class="tk" data-o="${x.p.id}" style="--t:${tints[i]}"><span class="chip">${esc(x.p.pri || "Normal")} Priority</span><h4>${esc(x.t.name)}</h4><small>${esc(x.p.name)} · ${end(x.t) < TD ? `<span class="od">${when(end(x.t))}</span>` : "Due " + fd(end(x.t))}</small><div class="tkf">${av(x.t.asg)}<div class="tkp"><i style="width:${+x.t.pct || 0}%"></i></div><b>${+x.t.pct || 0}%</b></div></div>`,
          )
          .join("")
      : '<p class="sub">No open tasks. 🎉</p>';
  /* Task Progress: three rings (done / in progress / backlog), share of all tasks */
  const tasks = ps.flatMap((p) => p.tasks),
    tt = tasks.length,
    pc = (k) => (tt ? Math.round((k / tt) * 100) : 0),
    done = pc(tasks.filter((t) => t.pct >= 100).length),
    prog = pc(tasks.filter((t) => t.pct > 0 && t.pct < 100).length),
    back = tt ? Math.max(0, 100 - done - prog) : 0,
    ring = (r, v, col) =>
      `<circle cx="100" cy="100" r="${r}" fill="none" stroke="var(--bd)" stroke-width="14"/>${v ? `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${col}" stroke-width="14" stroke-linecap="round" pathLength="100" stroke-dasharray="${v} ${100 - v}" transform="rotate(-90 100 100)"/>` : ""}`,
    legend = [
      ["Done", done, HC.Complete],
      ["In Progress", prog, "var(--ac)"],
      ["Backlog", back, "var(--mu)"],
    ];
  return `<div class="dsh"><div class="db-h"><div><h2>Good ${hr < 12 ? "morning" : hr < 18 ? "afternoon" : "evening"}</h2><p>${new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })} · ${hl}</p></div><div class="ba">${who.length ? stack : ""}<button class="btn" data-nav="summary">Summary Report</button></div></div>
 <div class="kpi">${kx("fo", "#6366f1", act.length, "Active Projects", `${n} total · ${n - act.length} completed`)}${kx("tr", "#16a34a", avg + "%", "Portfolio Progress", `Plan ${avp}% · <span class="${dv < 0 ? "dw" : "up"}">${dv >= 0 ? "▲ +" : "▼ "}${dv} pts</span>`)}${kx("al", "#dc2626", od.length, "Overdue Tasks", od.length ? `across ${odp} project${odp > 1 ? "s" : ""}` : "All clear", od.length ? "od" : "")}${kx("sh", "#d97706", beh.length, "Behind Plan", `${wat.length} on watch`, beh.length ? "od" : "")}${kx("ca", "#8b5cf6", d14.length, "Due in 14 Days", up.length ? "Next: " + fd(end(up[0].t)) : "Nothing upcoming")}</div>
 <div class="gA"><div class="card"><div class="ch"><h3>Today's Focus</h3><a class="sa" data-nav="summary">See All</a></div><div class="tkg">${cards}</div></div>
 <div class="card"><div class="ch"><h3>Task Progress</h3><span class="sub">Total tasks ${tt}</span></div><div class="rgw"><div class="rgl">${legend.map(([l, v, c]) => `<div class="rl"><span><i style="background:${c}"></i>${l}</span><b>${v}%</b></div>`).join("")}</div><svg class="rg" viewBox="0 0 200 200" role="img" aria-label="Task progress">${ring(86, done, legend[0][2])}${ring(64, prog, legend[1][2])}${ring(42, back, legend[2][2])}</svg></div></div></div>
 <div class="g3"><div class="card"><div class="ch"><h3>Project Health</h3><a class="sa" data-nav="proj">See All</a></div>${hs
   .slice(0, 4)
   .map(
     (m) =>
       `<div class="pl" data-o="${m.p.id}">${av(m.p.name)}<div><b>${esc(m.p.name)}</b><small>${esc(m.p.client || m.p.code)}</small></div><div class="pr"><b>${m.act}%</b><span class="fl" data-f="${m.h}">${m.h}</span></div></div>`,
   )
   .join("")}</div>
 <div class="card"><div class="ch"><h3>Progress Tracker</h3><a class="sa" data-nav="summary">See All</a></div><div class="lgp"><span><i style="background:var(--ac)"></i>Actual</span><span><i style="background:color-mix(in srgb,var(--mu) 45%,var(--card))"></i>Planned</span></div><div class="bars">${hs
   .slice(0, 6)
   .map(
     (m) =>
       `<div class="bg2" data-o="${m.p.id}" title="${esc(m.p.name)}: actual ${m.act}% · planned ${m.pl}%"><div class="bc"><i class="bp pln" style="--h:${m.pl}"></i></div><div class="bc"><i class="bp" style="--h:${m.act}"></i></div><span class="bnm">${esc(m.p.name)}</span></div>`,
   )
   .join("")}</div></div>
 <div class="card"><div class="ch"><h3>Upcoming Deadlines</h3><a class="sa" data-nav="summary">See All</a></div>${
   up
     .slice(0, 4)
     .map(
       (x) =>
         `<div class="li" data-o="${x.p.id}" style="cursor:pointer"><div class="dm" style="flex:none"><span>${new Date(P(end(x.t))).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}<b>${new Date(P(end(x.t))).getUTCDate()}</b></span></div><div><b>${esc(x.t.name)}</b><br><small>${esc(x.p.name)} · ${esc(x.t.asg || "Unassigned")}</small></div><span class="sub">${when(end(x.t))}</span></div>`,
     )
     .join("") || '<p class="sub">No upcoming deadlines.</p>'
 }</div></div></div>`;
}

/* ---------- 5.2 Projects list ---------- */

const prow = () =>
  S.projects
    .filter(
      (p) =>
        (!S.fs || stOf(p) === S.fs) &&
        [p.name, p.client, p.code, p.owner].join(" ").toLowerCase().includes(S.q.toLowerCase()),
    )
    .map(
      (p) =>
        `<tr class="row" data-o="${p.id}"><td><b>${esc(p.name)}</b><div class="sub">${esc(p.code)}</div></td><td>${esc(p.client || "—")}<div class="sub">${esc(p.ctype || "")}</div></td><td>${av(p.owner)} ${esc(p.owner || "—")}</td><td><div class="pw"><div class="pb"><i style="width:${prog(p)}%"></i></div><b>${prog(p)}%</b></div></td><td>${esc(curPhase(p))}</td><td><select class="pill" data-s="${p.pri}" data-hid="${p.id}" data-pf="pri">${opts(PRI, p.pri)}</select></td><td><select class="pill" data-s="${stOf(p)}" data-hid="${p.id}" data-pf="status">${opts(STATUS, stOf(p))}</select></td><td>${fd(span(p)[1])}</td><td><input data-hid="${p.id}" data-pf="remarks" value="${esc(p.remarks)}" placeholder="Add remarks…"></td><td class="dc">${p.delReq ? `<span class="rq" title="Requested by ${esc(p.delReq.by)}">Delete requested</span>` : `<button class="dl" data-del="${p.id}" title="${isPM() ? "Delete" : "Request deletion (needs PM approval)"}">✕</button>`}</td></tr>`,
    )
    .join("") ||
  `<tr><td colspan="10" class="emp">No projects found. Create one with “New Project”.</td></tr>`;
const plist = () =>
  `<div class="tool"><input id="q" placeholder="Search projects, clients, owners…" value="${esc(S.q)}"><select id="fs"><option value="">All Statuses</option>${opts(STATUS, S.fs)}</select></div><div class="gw"><table class="lt"><thead><tr><th>Project</th><th>Client</th><th>Owner</th><th>Progress</th><th>Current Phase</th><th>Priority</th><th>Status</th><th>Due</th><th>Remarks</th><th></th></tr></thead><tbody id="pl">${prow()}</tbody></table></div>`;

/* ---------- World Map data: where a project is, and which business partners work with it ---------- */
const GRP = (p) => (p.status === "Completed" || prog(p) >= 100 ? "complete" : (p.status === "Not Started" && prog(p) === 0) || p.start > TD ? "future" : "ongoing"),
  placeName = (l) => (l ? [l.n, l.c].filter(Boolean).join(", ") : "");
function mapItems() {
  const out = [],
    pt = new Map();
  S.projects.forEach((p) => {
    const l = p.loc;
    if (!l || typeof l.lat !== "number") return;
    const [a, b] = span(p),
      ps = (p.partners || []).filter((x) => x.loc && typeof x.loc.lat === "number"),
      it = {
        id: "p:" + p.id,
        kind: "project",
        pid: p.id,
        g: GRP(p),
        name: p.name,
        sub: placeName(l) + " · " + prog(p) + "%",
        place: placeName(l),
        lat: l.lat,
        lng: l.lng,
        pct: prog(p),
        owner: p.owner,
        client: p.client,
        dates: fd(a) + " to " + fd(b),
        links: [],
        partnerNames: (p.partners || []).map((x) => x.name),
      };
    ps.forEach((x) => {
      const key = [x.kind, (x.name || "").toLowerCase(), x.loc.lat, x.loc.lng].join("|");
      let o = pt.get(key);
      if (!o) {
        o = { id: "b:" + key, kind: "partner", g: x.kind === "Local" ? "local" : "foreign", name: x.name || "Partner", sub: placeName(x.loc), place: placeName(x.loc), lat: x.loc.lat, lng: x.loc.lng, projs: [] };
        pt.set(key, o);
      }
      o.projs.push({ id: p.id, name: p.name });
      it.links.push(o.id);
    });
    out.push(it);
  });
  return out.concat([...pt.values()]);
}
/* Overview card: project location and business partners, each located by searching a city */
function geoCard(p) {
  const picker = (key) => `<div class="pk" data-pk="${key}"><input type="search" placeholder="Search a city…" autocomplete="off" aria-label="Search a city"><div class="pkr"></div></div>`,
    where = (l, key) => (l ? `<span class="lc">${esc(placeName(l))}</span><button class="lx" data-lx="${key}" title="Remove location">Clear</button>` : `<span class="lc none">No location set</span>`);
  const rows = (p.partners || [])
    .map(
      (x) => `<div class="ptr"><input data-pt="name" data-id="${x.id}" value="${esc(x.name)}" placeholder="Partner name"><select data-pt="kind" data-id="${x.id}"><option${x.kind === "Foreign" ? " selected" : ""}>Foreign</option><option${x.kind === "Local" ? " selected" : ""}>Local</option></select><div class="pl">${where(x.loc, x.id)}${picker(x.id)}</div><button class="dl" data-delpt="${x.id}" title="Remove partner">×</button></div>`,
    )
    .join("");
  return `<div class="card geo"><h3>Location & Business Partners</h3><p class="sub">Shown on the World Map. Search a city to set where the project or partner is based.</p><div class="ptr one"><b>Project location</b><div class="pl">${where(p.loc, "p")}${picker("p")}</div></div><h4>Business partners</h4>${rows || '<p class="sub">No partners yet.</p>'}<button class="btn" data-addpt>+ Add partner</button></div>`;
}
/* ---------- 5.3 Overview tab ---------- */

function overview(p) {
  return `<div class="card"><h3>Project Details</h3><div class="fg"><div><label>Project Name</label><input data-pf="name" value="${esc(p.name)}"></div><div><label>Project ID</label><input data-pf="code" value="${esc(p.code)}"></div><div><label>Client/Customer</label><input data-pf="client" value="${esc(p.client)}"></div><div><label>Client Type</label><select data-pf="ctype">${opts(CT, p.ctype)}</select></div><div><label>Project Owner</label><input data-pf="owner" value="${esc(p.owner)}"></div><div><label>Remarks</label><input data-pf="remarks" value="${esc(p.remarks)}"></div><div class="w"><label>Description</label><textarea rows="3" data-pf="desc">${esc(p.desc)}</textarea></div></div></div>
${geoCard(p)}<div class="card"><h3>Phase Progress</h3>${p.phases
    .map((ph) => {
      const ts = p.tasks.filter((t) => t.ph === ph.id),
        w = ts.reduce((a, t) => a + t.days, 0) || 1,
        g = Math.round(ts.reduce((a, t) => a + t.days * t.pct, 0) / w);
      return `<div class="br" style="grid-template-columns:200px 1fr 40px"><span>${esc(ph.name)}</span><div class="pb"><i style="width:${g}%;background:${ph.color}"></i></div><b>${g}%</b></div>`;
    })
    .join("")}</div>`;
}
/* ---------- 5.4 Board tab ---------- */

function board(p) {
  const dl = (t) => {
      if (t.pct >= 100) return "Done · " + fd(end(t));
      if (t.pct === 0 && t.start > TD) return "Starts " + fd(t.start);
      const d = diff(TD, end(t));
      return d < 0
        ? `<span class="od">${-d} day${d < -1 ? "s" : ""} overdue</span>`
        : d === 0
          ? "Due Today"
          : d === 1
            ? "Due Tomorrow"
            : d + " days left";
    },
    cols = [
      ["New Task", (t) => t.pct === 0 && t.start <= TD],
      ["Scheduled", (t) => t.pct === 0 && t.start > TD],
      ["In Progress", (t) => t.pct > 0 && t.pct < 100],
      ["Completed", (t) => t.pct >= 100],
    ];
  return `<div class="kb">${cols
    .map(([c, f]) => {
      const ts = p.tasks.filter(f);
      return `<div class="kc" data-drop="${c}"><h4>${c}<span>${ts.length}</span></h4>${
        ts
          .map((t) => {
            const ph = p.phases.find((x) => x.id === t.ph);
            return `<div class="kd${t.pct >= 100 ? " dn" : ""}" draggable="true" data-drag="${t.id}" style="--cc:${ph ? ph.color : "var(--ac)"}"><div class="kt">${av(t.asg)}<b>${esc(t.name)}</b></div>${ph && t.pct < 100 ? `<span class="tag">${esc(ph.name)}</span>` : ""}<div class="kf"><span>${dl(t)}</span><span>${t.pct > 0 ? "✓ " + t.pct + "%" : ""}</span></div><select class="mv" data-mv="${t.id}" aria-label="Move task to">${cols.map(([o]) => `<option${o === c ? " selected" : ""}>${o}</option>`).join("")}</select></div>`;
          })
          .join("") || '<p class="sub ke">No tasks</p>'
      }</div>`;
    })
    .join("")}</div>`;
}
/* ---------- 5.5 Gantt & Tasks tab ---------- */

const vc = (t) => {
  const v = diff(pE(t), end(t));
  return `<td><input type="date" data-f="pStart" value="${pS(t)}"></td><td><input type="number" min="1" data-f="pDays" value="${pD(t)}"></td><td class="${v > 0 ? "od" : ""}">${v > 0 ? "+" + v + "d late" : v < 0 ? Math.abs(v) + "d early" : "On Plan"}</td>`;
};
/* The chart adapts to the project: its length decides the column size and the label scale.
   Every position is a percentage of the whole timeline, so the chart always fits the width of the page. */
const pct = (d, n) => (d / n) * 100;
const fmtD = (d, o) => new Date(P(d)).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
/* Adaptive multi-level timeline header. The project length decides which levels are drawn:
   up to 2 weeks: month / day · up to 10 weeks: month / week / date range · up to 6 months: month / week
   up to 14 months: quarter / month / week · up to 3 years: year / quarter / month · longer: year / quarter */
function tiers(rs, n) {
  const cal = (unit) => {
      const out = [];
      for (let d = 0; d < n; ) {
        const day = addD(rs, d),
          y = +day.slice(0, 4),
          m = +day.slice(5, 7) - 1,
          q = Math.floor(m / 3) * 3,
          to = unit === "year" ? F(Date.UTC(y + 1, 0, 1)) : unit === "quarter" ? F(Date.UTC(y, q + 3, 1)) : F(Date.UTC(y, m + 1, 1)),
          nx = Math.min(n, Math.max(d + 1, diff(rs, to)));
        out.push({ d0: d, d1: nx, y, m, q: q / 3 + 1, day });
        d = nx;
      }
      return out;
    },
    wks = () => Array.from({ length: Math.ceil(n / 7) }, (_, i) => ({ d0: i * 7, d1: Math.min(n, i * 7 + 7), i })),
    lab = (c, min, f) => ({ ...c, label: c.d1 - c.d0 >= min ? f(c) : "" }),
    MON = (c) => fmtD(c.day, { month: "short" }),
    dn = (d) => fmtD(addD(rs, d), { day: "numeric" });
  let T, unit, minW;
  if (n <= 14) {
    T = [
      cal("month").map((c) => lab(c, 3, (c) => fmtD(c.day, { month: "long", year: "numeric" }))),
      Array.from({ length: n }, (_, d) => ({ d0: d, d1: d + 1, label: fmtD(addD(rs, d), { weekday: "short", day: "numeric" }) })),
    ];
    unit = "day";
    minW = n * 44;
  } else if (n <= 70) {
    T = [
      cal("month").map((c) => lab(c, 6, (c) => fmtD(c.day, { month: "long", year: "numeric" }))),
      wks().map((c) => ({ ...c, label: "Week " + (c.i + 1) })),
      wks().map((c) => {
        const a = addD(rs, c.d0),
          b = addD(rs, c.d1 - 1),
          sm = a.slice(5, 7) === b.slice(5, 7);
        return { ...c, label: sm ? `${dn(c.d0)}–${dn(c.d1 - 1)}` : `${fmtD(a, { month: "short", day: "numeric" })}–${fmtD(b, { month: "short", day: "numeric" })}` };
      }),
    ];
    unit = "week";
    minW = wks().length * 84;
  } else if (n <= 190) {
    T = [cal("month").map((c) => lab(c, 10, (c) => fmtD(c.day, { month: "long", year: "numeric" }))), wks().map((c) => ({ ...c, label: dn(c.d0) }))];
    unit = "week";
    minW = wks().length * 30;
  } else if (n <= 430) {
    T = [
      cal("quarter").map((c) => lab(c, 20, (c) => `Q${c.q} ${c.y}`)),
      cal("month").map((c) => lab(c, 10, MON)),
      wks().map((c) => ({ ...c, label: dn(c.d0) })),
    ];
    unit = "week";
    minW = wks().length * 20;
  } else if (n <= 1100) {
    T = [cal("year").map((c) => lab(c, 40, (c) => String(c.y))), cal("quarter").map((c) => lab(c, 30, (c) => "Q" + c.q)), cal("month").map((c) => lab(c, 15, MON))];
    unit = "month";
    minW = cal("month").length * 34;
  } else {
    T = [cal("year").map((c) => lab(c, 40, (c) => String(c.y))), cal("quarter").map((c) => lab(c, 30, (c) => "Q" + c.q))];
    unit = "quarter";
    minW = cal("quarter").length * 46;
  }
  /* vertical gridlines follow the finest level, or the one above it when that would be too dense */
  const cells = T[T.length - 1].length > 45 && T.length > 1 ? T[T.length - 2] : T[T.length - 1];
  return { t: T, cells, mode: unit, minW: Math.max(560, minW) };
}
/* Header HTML: one stacked row per level, every cell placed as a percentage of the whole timeline */
const tierRows = (T, n) =>
  `<div class="tiers">${T.map((row) => `<div class="tr">${row.map((c) => `<div class="wk" style="left:${(c.d0 / n) * 100}%;width:${((c.d1 - c.d0) / n) * 100}%">${c.label || ""}</div>`).join("")}</div>`).join("")}</div>`;
const bars = (t, ph, rs, PL, n) => {
  const e = end(t),
    pe = pE(t),
    os = pe < t.start ? t.start : addD(pe, 1),
    ov =
      e >= os
        ? `<b class="ov" style="left:${(diff(t.start, os) / t.days) * 100}%;width:${((diff(os, e) + 1) / t.days) * 100}%"></b>`
        : "";
  return (
    (PL
      ? `<div class="bar pl" title="Planned: ${fd(pS(t))} – ${fd(pe)}" style="left:${pct(diff(rs, pS(t)), n)}%;width:${pct(pD(t), n)}%"></div>`
      : "") +
    `<div class="bar" title="${esc(t.name)}" style="left:${pct(diff(rs, t.start), n)}%;width:${pct(t.days, n)}%;background:${ph.color}"><i style="width:${t.pct}%"></i>${ov}<span>${t.pct}%</span></div>`
  );
};
/* Gantt column visibility. Until the user chooses, the Planned and Actual columns are shown only
   when the screen is wide enough to also leave a readable timeline (so the chart fits on one screen). */
const colOn = (k) => {
  if (S[k] !== undefined) return S[k] !== false;
  const avail = ($("#app") || document.body).clientWidth || innerWidth,
    base = 246 + (innerWidth <= 700 ? 190 : 340) + 440;
  return k === "showPlan" ? avail >= base + 286 : avail >= base + 286 + 338;
};
function gantt(p) {
  const [s0, e0] = span(p),
    a0 = p.tasks.reduce((m, t) => (pS(t) < m ? pS(t) : m), s0),
    b0 = p.tasks.reduce((m, t) => (pE(t) > m ? pE(t) : m), e0),
    rs = addD(a0, -3),
    PL = colOn("showPlan"),
    AC = colOn("showAct"),
    FW = innerWidth <= 700 ? 190 : 340,
    LW = 246 + FW + (PL ? 286 : 0) + (AC ? 338 : 0),
    n = diff(rs, addD(b0, 7)) + 1,
    sc = tiers(rs, n),
    names = [...new Set(S.projects.flatMap((x) => x.tasks.map((t) => t.asg)).filter(Boolean))];
  const hdr = tierRows(sc.t, n),
    gx = sc.cells.map((c) => `<b class="gx" style="left:${pct(c.d0, n)}%"></b>`).join(""),
    x = diff(rs, TD),
    tl = x >= 0 && x < n ? `<div class="today" style="left:${pct(x + 0.5, n)}%"></div>` : "",
    blank = "<td></td>".repeat(3 + (PL ? 3 : 0) + (AC ? 3 : 0));
  let rows = "",
    vrows = "";
  p.phases.forEach((ph, pi) => {
    const ts = p.tasks.filter((t) => t.ph === ph.id),
      g = ts.length
        ? Math.round(ts.reduce((a, t) => a + t.days * t.pct, 0) / ts.reduce((a, t) => a + t.days, 0))
        : 0;
    rows += `<tr class="ph" data-ph="${ph.id}"><td class="s"><span class="dg" draggable="true" data-dp="${ph.id}" title="Drag to reorder phase">⋮⋮</span><span class="num">${pi + (p.z ? 0 : 1)}</span><input class="pn" data-phf="${ph.id}" value="${esc(ph.name)}"><span class="pp">${g}%</span><button class="dl" data-rmph="${ph.id}" title="Delete phase">✕</button></td>${blank}</tr>`;
    vrows += `<tr class="ph"><td class="s"><span class="num">${pi + (p.z ? 0 : 1)}</span>${esc(ph.name)}</td><td class="tl"><div class="lane">${gx}${psum(ts, ph, rs, n)}${tl}</div></td></tr>`;
    ts.forEach((t, ti) => {
      rows += `<tr data-t="${t.id}"><td class="s"><span class="dg" draggable="true" data-dt="${t.id}" title="Drag to reorder task">⋮⋮</span><span class="num">${pi + (p.z ? 0 : 1)}.${ti + 1}</span><input class="tn" data-f="name" value="${esc(t.name)}"></td><td><input data-f="asg" list="nm" value="${esc(t.asg)}" placeholder="Assign…"></td>${PL ? vc(t) : ""}${AC ? `<td><input type="date" data-f="start" value="${t.start}"></td><td><input type="number" min="1" data-f="days" value="${t.days}"></td><td><input type="date" data-f="end" value="${end(t)}"></td>` : ""}<td><input type="number" min="0" max="100" data-f="pct" value="${t.pct}"></td><td><button class="dl" data-rm="${t.id}" title="Remove">✕</button></td></tr>`;
      vrows += `<tr><td class="s"><span class="num">${pi + (p.z ? 0 : 1)}.${ti + 1}</span>${esc(t.name)}</td><td class="tl"><div class="lane">${gx}${bars(t, ph, rs, PL, n)}${tl}</div></td></tr>`;
    });
    rows += `<tr class="addr" data-adds="${ph.id}"><td class="s"><button class="add" data-add="${ph.id}">+ Add Task</button></td>${blank}</tr>`;
  });
  return `<div class="phd"><div class="pt"><h2>${esc(p.name)}</h2><span class="ps">Project Schedule<span class="pgn"></span></span></div><dl class="pm"><div><dt>Project ID</dt><dd>${esc(p.code)}</dd></div><div><dt>Client</dt><dd>${esc(p.client || "—")}</dd></div><div><dt>Owner</dt><dd>${esc(p.owner || "—")}</dd></div><div><dt>Status</dt><dd>${esc(stOf(p))}</dd></div><div><dt>Due</dt><dd>${fd(span(p)[1])}</dd></div><div><dt>Progress</dt><dd class="pgr"><span class="pbx"><i style="width:${prog(p)}%"></i></span>${prog(p)}%</dd></div><div><dt>Printed</dt><dd>${fd(TD)}</dd></div></dl></div><div class="lg"><span><i style="background:var(--ac)"></i>Actual</span><span><i class="g"></i>Planned Baseline</span><span><i style="background:#dc2626"></i>Beyond Planned End</span><span><i style="background:#dc2626;width:2px;height:12px;border-radius:0"></i>Today</span><span class="scn">Scale: ${sc.mode === "month" ? "Monthly" : "Weekly"} (auto)</span></div><datalist id="nm">${names.map((v) => `<option>${esc(v)}`).join("")}</datalist>
 <h3 class="gsec">Details</h3><div class="gw" id="gw" data-rs="${rs}" data-lw="${LW}" data-n="${n}" data-x="${x}" data-mode="${sc.mode}" data-cols="${PL}|${AC}"><table style="width:100%;min-width:${LW}px"><colgroup><col style="width:${FW}px"><col style="width:150px">${PL ? '<col style="width:130px"><col style="width:78px"><col style="width:78px">' : ""}${AC ? '<col style="width:130px"><col style="width:78px"><col style="width:130px">' : ""}<col style="width:62px"><col style="width:34px"></colgroup><thead><tr class="gcol"><th class="s">Task</th><th>Assigned</th>${PL ? "<th>Plan Start</th><th>Plan Days</th><th>Variance</th>" : ""}${AC ? "<th>Act. Start</th><th>Act. Days</th><th>Act. End</th>" : ""}<th>%</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><h3 class="gsec">Visual Timeline</h3><div class="gw" id="gv"><table style="width:100%;min-width:${FW + sc.minW}px"><colgroup><col style="width:${FW}px"><col></colgroup><thead><tr class="gcol"><th class="s">Task</th><th class="tl"><div class="tlh">${hdr}${tl}</div></th></tr></thead><tbody>${vrows}</tbody></table></div><div class="tool" style="margin-top:14px"><button class="btn" id="addph">+ Add Phase</button></div>`;
}

/* ---------- 5.6 Schedule metrics (used by dashboard, summary and report) ---------- */

function met(p) {
  const ts = p.tasks,
    cl = (v) => Math.max(0, Math.min(1, v)),
    pd = (t) => Math.max(1, pD(t)),
    PW = ts.reduce((a, t) => a + pd(t), 0) || 1,
    act = prog(p),
    pl = Math.round((ts.reduce((a, t) => a + pd(t) * cl((diff(pS(t), TD) + 1) / pd(t)), 0) / PW) * 100),
    [s0, e0] = span(p),
    pf = ts.length ? ts.reduce((m, t) => (pE(t) > m ? pE(t) : m), pE(ts[0])) : e0,
    open = ts.filter((t) => t.pct < 100),
    od = open.filter((t) => end(t) < TD);
  const spi = pl ? act / pl : null,
    vf = diff(pf, e0);
  return {
    p,
    act,
    pl,
    spi,
    s0,
    e0,
    pf,
    vf,
    open,
    od,
    h:
      act >= 100
        ? "Complete"
        : (spi != null && spi < 0.9) || od.length
          ? "Behind"
          : (spi != null && spi < 1) || vf > 0
            ? "Watch"
            : "On Track",
  };
}
/* ---------- 5.7 Summary report: details, filters, health, progress curve, timeline ---------- */

/* Summary-report filters: S.dq = { st, own, ct } */
function dqFilter(list) {
  const f = S.dq || {},
    st = f.st || "all";
  return list.filter((p) => {
    const m = met(p);
    return (
      (st === "all" ||
        (st === "active" && m.act < 100) ||
        (st === "complete" && m.act >= 100) ||
        (st === "behind" && m.h === "Behind") ||
        (st === "watch" && m.h === "Watch")) &&
      (!f.own || p.owner === f.own) &&
      (!f.ct || p.ctype === f.ct)
    );
  });
}
function dqBar(n) {
  const f = S.dq || {},
    owners = [...new Set(S.projects.map((p) => p.owner).filter(Boolean))].sort(),
    on = (f.st && f.st !== "all") || f.own || f.ct,
    opt = (v, l, cur) => `<option value="${esc(v)}"${cur === v ? " selected" : ""}>${esc(l)}</option>`;
  return `<div class="dq"><label>Status<select data-dq="st">${[
    ["all", "All Projects"],
    ["active", "Active"],
    ["complete", "Completed"],
    ["behind", "Behind Plan"],
    ["watch", "On Watch"],
  ]
    .map(([v, l]) => opt(v, l, f.st || "all"))
    .join(
      "",
    )}</select></label><label>Owner<select data-dq="own">${opt("", "All Owners", f.own || "")}${owners.map((o) => opt(o, o, f.own || "")).join("")}</select></label><label>Client Type<select data-dq="ct">${opt("", "All Types", f.ct || "")}${CT.map((c) => opt(c, c, f.ct || "")).join("")}</select></label>${on ? '<button class="btn" data-dqclear>Clear Filters</button>' : ""}<span class="sub">Showing ${n} of ${S.projects.length} projects</span></div>`;
}
document.addEventListener("change", (e) => {
  const k = e.target.dataset && e.target.dataset.dq;
  if (!k) return;
  S.dq = { ...(S.dq || {}), [k]: e.target.value };
  render();
});
document.addEventListener("click", (e) => {
  if (e.target.closest && e.target.closest("[data-dqclear]")) {
    S.dq = {};
    render();
  }
});

/* Portfolio visuals for the summary report: schedule health, progress curve and timeline.
   Axis ticks are weekly for short ranges, monthly otherwise; labels closer than 7% are skipped. */
function pfVisuals(ps, M) {
  const bs = (m) =>
      m.p.tasks.length ? m.p.tasks.reduce((a, t) => (pS(t) < a ? pS(t) : a), pS(m.p.tasks[0])) : m.s0,
    ds = M.flatMap((m) => [m.s0, bs(m), m.e0, m.pf]).concat(TD),
    lo = addD(
      ds.reduce((a, b) => (a < b ? a : b)),
      -2,
    ),
    hi = addD(
      ds.reduce((a, b) => (a > b ? a : b)),
      2,
    ),
    R = Math.max(1, diff(lo, hi)),
    X = (d) => ((diff(lo, d) / R) * 100).toFixed(2),
    wk = R <= 150,
    DAY = 864e5,
    TKS = [];
  let lx = -99,
    tk = "",
    tg = "",
    c = P(lo);
  if (wk) {
    while (new Date(c).getUTCDay() !== 1) c += DAY;
  } else {
    const a0 = new Date(c);
    c = Date.UTC(a0.getUTCFullYear(), a0.getUTCMonth() + 1, 1);
  }
  while (c <= P(hi)) {
    const x = +X(F(c)),
      dd = new Date(c);
    tg += `<b class="mgl" style="left:${x}%"></b>`;
    if (x - lx >= 7 || !TKS.length) {
      lx = x;
      const lb = wk
        ? dd.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
        : dd.toLocaleDateString(
            "en-US",
            dd.getUTCMonth() === 0
              ? { month: "short", year: "2-digit", timeZone: "UTC" }
              : { month: "short", timeZone: "UTC" },
          );
      TKS.push({ x, lb });
      tk += `<span style="left:${x}%">${lb}</span>`;
    }
    c = wk ? c + 7 * DAY : Date.UTC(dd.getUTCFullYear(), dd.getUTCMonth() + 1, 1);
  }
  const tdl = `<b class="td2" style="left:${X(TD)}%"></b>`,
    todayLbl = `<span class="tdp" style="left:${Math.min(96, Math.max(4, +X(TD)))}%">Today</span>`,
    timeline = `<div class="tmr tmh"><div></div><div class="trk">${tk}${todayLbl}</div></div>${[...M]
      .sort((a, b) => (a.s0 < b.s0 ? -1 : 1))
      .map((m) => {
        const b = bs(m);
        return `<div class="tmr" data-o="${m.p.id}"><div class="tn2" title="${esc(m.p.name)}">${esc(m.p.name)}</div><div class="trk">${tg}${tdl}<div class="bl" style="left:${X(b)}%;width:${Math.max(1, X(m.pf) - X(b))}%"></div><div class="ab" style="left:${X(m.s0)}%;width:${Math.max(1.2, X(m.e0) - X(m.s0))}%;color:${HC[m.h]}" title="${esc(m.p.name)} · ${m.act}%"><i style="width:${m.act}%"></i></div></div></div>`;
      })
      .join("")}`,
    legend = `<span class="lg" style="margin:0"><span><i style="background:#3b82f6"></i>On Track</span><span><i style="background:#d97706"></i>Watch</span><span><i style="background:#dc2626"></i>Behind</span><span><i style="background:#16a34a"></i>Complete</span><span><i class="g"></i>Baseline</span></span>`;
  /* progress curve: cumulative % complete weighted by task duration */
  const wt = ps.flatMap((p) => p.tasks),
    W = wt.reduce((a, t) => a + (+t.days || 1), 0) || 1,
    pctAt = (d, base) =>
      (wt.reduce((a, t) => {
        const st = base ? pS(t) : t.start,
          dy = (base ? t.pDays || t.days : t.days) || 1;
        return a + (+t.days || 1) * Math.min(1, Math.max(0, diff(st, d) / dy));
      }, 0) /
        W) *
      100,
    actNow = wt.reduce((a, t) => a + (+t.days || 1) * (+t.pct || 0), 0) / W,
    NP = 60,
    pts = (base) =>
      Array.from({ length: NP + 1 }, (_, i) => {
        const d = addD(lo, Math.round((R * i) / NP));
        return `${(40 + (diff(lo, d) / R) * 940).toFixed(1)},${(200 - pctAt(d, base) * 2).toFixed(1)}`;
      }).join(" "),
    tx = 40 + (diff(lo, TD) / R) * 940,
    ne = 'vector-effect="non-scaling-stroke"',
    cv = `<svg class="pc" viewBox="0 -18 1000 252" role="img" aria-label="Portfolio progress curve">${[0, 25, 50, 75, 100].map((v) => `<line x1="40" x2="980" y1="${200 - v * 2}" y2="${200 - v * 2}" stroke="var(--bd)" stroke-width="1" ${ne}/><text x="32" y="${203 - v * 2}" text-anchor="end" font-size="9" fill="var(--mu)">${v}%</text>`).join("")}${TKS.map((k) => `<text x="${(40 + k.x * 9.4).toFixed(1)}" y="216" text-anchor="middle" font-size="9" fill="var(--mu)">${k.lb}</text>`).join("")}<polyline points="${pts(true)}" fill="none" stroke="var(--mu)" stroke-width="1.5" stroke-dasharray="5 4" ${ne}/><polyline points="${pts(false)}" fill="none" stroke="var(--ac)" stroke-width="2" ${ne}/><line x1="${tx.toFixed(1)}" x2="${tx.toFixed(1)}" y1="0" y2="200" stroke="#dc2626" stroke-width="1" stroke-dasharray="4 3" ${ne}/><text x="${Math.min(960, Math.max(60, tx)).toFixed(1)}" y="-5" text-anchor="middle" font-size="9" fill="#dc2626">Today</text><circle cx="${tx.toFixed(1)}" cy="${(200 - actNow * 2).toFixed(1)}" r="4.5" fill="var(--tx)"/></svg>`,
    curve = `${cv}<div class="lg" style="margin:6px 0 0"><span><i class="g"></i>Baseline Plan</span><span><i style="background:var(--ac)"></i>Current Schedule</span><span><i style="background:var(--tx)"></i>Actual Today (${Math.round(actNow)}%)</span></div>`,
    hs = ["Behind", "Watch", "On Track", "Complete"].map((h) => [
      h,
      M.filter((m) => m.h === h).length,
      HC[h],
    ]),
    health = `<div class="dnw">${donut(hs, ps.length, "projects")}${lgl(hs)}</div>`;
  return { timeline, legend, curve, health };
}

function summary() {
  if (!S.projects.length)
    return '<div class="card"><p class="sub">No projects yet. Create a project to generate the summary.</p></div>';
  const ps = dqFilter(S.projects);
  if (!ps.length)
    return `<div class="rpt sm">${dqBar(0)}<div class="card hero"><h3>No Matching Projects</h3><p class="sub">No projects match these filters.</p><button class="btn" data-dqclear>Clear Filters</button></div></div>`;
  const M = ps.map(met),
    n = ps.length,
    all = M.flatMap((m) => m.open.map((t) => ({ t, p: m.p }))),
    od = all.filter((x) => end(x.t) < TD),
    avg = Math.round(M.reduce((a, m) => a + m.act, 0) / n),
    avp = Math.round(M.reduce((a, m) => a + m.pl, 0) / n),
    act = M.filter((m) => m.act < 100),
    beh = M.filter((m) => m.h === "Behind"),
    lt = M.filter((m) => m.vf > 0 && m.act < 100).sort((a, b) => b.vf - a.vf),
    sc = STATUS.map((x) => [x, ps.filter((p) => stOf(p) === x).length]),
    mx = Math.max(1, ...sc.map((x) => x[1])),
    s0 = M.reduce((a, m) => (m.s0 < a ? m.s0 : a), M[0].s0),
    e0 = M.reduce((a, m) => (m.e0 > a ? m.e0 : a), M[0].e0);
  const V = pfVisuals(ps, M);
  const wl = {};
  all.forEach(({ t, p }) => {
    const k = t.asg || "Unassigned",
      o = wl[k] || (wl[k] = { n: 0, d: 0, od: 0, ps: new Set() });
    o.n++;
    o.d += t.days;
    o.ps.add(p.id);
    if (end(t) < TD) o.od++;
  });
  const wr = Object.entries(wl)
      .sort((a, b) => b[1].n - a[1].n)
      .slice(0, 10),
    late = [...od].sort((a, b) => (end(a.t) < end(b.t) ? -1 : 1)).slice(0, 12),
    soon = M.filter((m) => m.act < 100 && m.e0 >= TD && m.e0 <= addD(TD, 30));
  const ins = [
    `<b>${n}</b> project${n > 1 ? "s" : ""}: ${act.length} active, ${n - act.length} completed. Average progress is <b>${avg}%</b> against <b>${avp}%</b> planned to date.`,
  ];
  if (beh.length) ins.push(`<b>${beh.length}</b> behind plan: ${beh.map((m) => esc(m.p.name)).join(", ")}.`);
  else ins.push("No active project is behind plan.");
  if (lt.length)
    ins.push(
      `<b>${lt.length}</b> finish${lt.length > 1 ? "" : "es"} later than baseline; the largest slip is ${esc(lt[0].p.name)} (+${lt[0].vf} days).`,
    );
  if (od.length) {
    const k = wr.slice().sort((a, b) => b[1].od - a[1].od)[0];
    ins.push(
      `<b>${od.length}</b> overdue task${od.length > 1 ? "s" : ""} across ${new Set(od.map((x) => x.p.id)).size} project${new Set(od.map((x) => x.p.id)).size > 1 ? "s" : ""}${k && k[1].od ? `, most with ${esc(k[0])} (${k[1].od})` : ""}.`,
    );
  }
  if (soon.length)
    ins.push(
      `Due to finish within 30 days: ${soon.map((m) => esc(m.p.name) + " (" + fd(m.e0) + ")").join(", ")}.`,
    );
  const K = [
      [n, "Projects"],
      [act.length, "Active"],
      [avg + "%", "Avg. Progress"],
      [avp + "%", "Avg. Planned"],
      [beh.length, "Behind Plan", beh.length > 0],
      [od.length, "Overdue Tasks", od.length > 0],
    ],
    fl = (x) => `<span class="fl" data-f="${x}">${x}</span>`,
    rg = (a, b) => fd(a) + " – " + fd(b);
  return `<div class="rpt sm"><div class="tool"><button class="btn p" id="prr">🖨 Print/Save PDF</button></div>${dqBar(n)}
 <div class="rh"><div><h2>Portfolio Summary Report</h2><span class="sub">${S.projects.length === n ? "All projects" : `Filtered: ${n} of ${S.projects.length} projects`} · generated ${fd(TD)}</span></div><dl class="rm"><div><dt>Projects</dt><dd>${n}</dd></div><div><dt>Earliest Start</dt><dd>${fd(s0)}</dd></div><div><dt>Latest Finish</dt><dd>${fd(e0)}</dd></div></dl></div>
 <div class="kp">${K.map((k) => `<div><b${k[2] ? ' class="od"' : ""}>${k[0]}</b><span>${k[1]}</span></div>`).join("")}</div>
 <div class="card"><h3>Key Findings</h3><ul class="ins">${ins.map((x) => `<li>${x}</li>`).join("")}</ul></div>
 <div class="rg2 rg73"><div class="card"><h3>Projects by Status</h3>${sc.map(([x, c]) => `<div class="sr"><span>${x}</span><div class="pb"><i style="width:${(c / mx) * 100}%;background:${SC[x]}"></i></div><b>${c}</b></div>`).join("")}</div><div class="card"><h3>Schedule Health</h3>${V.health}</div></div>
 <div class="card"><h3>Portfolio Progress Curve</h3>${V.curve}</div>
 <div class="card"><h3>Project Overview</h3><table class="rt"><thead><tr><th>Project</th><th>Client</th><th>Owner</th><th>Priority</th><th>Status</th><th>Current Phase</th><th>Progress (Actual/Planned)</th><th class="n">SPI</th><th>Schedule</th><th class="n">Finish Var.</th><th class="n">Overdue</th><th>Health</th></tr></thead><tbody>${M.map((m) => `<tr data-o="${m.p.id}" style="cursor:pointer"><td><b>${esc(m.p.name)}</b><div class="sub">${esc(m.p.code)}</div></td><td>${esc(m.p.client || "—")}</td><td>${esc(m.p.owner || "—")}</td><td><span class="pill" data-s="${m.p.pri}">${esc(m.p.pri || "—")}</span></td><td><span class="pill" data-s="${stOf(m.p)}">${stOf(m.p)}</span></td><td>${esc(curPhase(m.p))}</td><td><div class="pb"><i style="width:${m.act}%"></i></div>${m.act}% / ${m.pl}%</td><td class="n ${m.spi != null && m.spi < 0.9 ? "od" : ""}">${m.spi == null ? "–" : m.spi.toFixed(2)}</td><td>${rg(m.s0, m.e0)}</td><td class="n ${m.vf > 0 ? "od" : ""}">${m.vf > 0 ? "+" : ""}${m.vf} d</td><td class="n ${m.od.length ? "od" : ""}">${m.od.length}</td><td>${fl(m.h)}</td></tr>`).join("")}</tbody></table></div>
 <div class="card"><div class="ch"><h3>Portfolio Timeline</h3>${V.legend}</div>${V.timeline}</div>
 <div class="rg2"><div class="card"><h3>Progress by Project</h3>${M.map((m) => `<div class="sr"><span>${esc(m.p.name)}</span><div><div class="pb"><i style="width:${m.pl}%;background:var(--mu);opacity:.55"></i></div><div class="pb"><i style="width:${m.act}%;background:var(--ac)"></i></div></div><b>${m.act}% / ${m.pl}%</b></div>`).join("")}<div class="lgd"><span><i style="border-color:var(--mu);opacity:.55"></i>Planned to Date</span><span><i style="border-color:var(--ac)"></i>Actual Progress</span></div></div><div class="card"><h3>Workload by Assignee (Open Tasks, All Projects)</h3><table class="rt"><thead><tr><th>Assignee</th><th class="n">Projects</th><th class="n">Open Tasks</th><th class="n">Open Days</th><th class="n">Overdue</th></tr></thead><tbody>${wr.map(([k, o]) => `<tr><td><b>${esc(k)}</b></td><td class="n">${o.ps.size}</td><td class="n">${o.n}</td><td class="n">${o.d}</td><td class="n ${o.od ? "od" : ""}">${o.od}</td></tr>`).join("") || '<tr><td colspan="5" class="sub">No open tasks.</td></tr>'}</tbody></table></div></div>
 <div class="card"><h3>Overdue Tasks</h3>${late.length ? `<table class="rt"><thead><tr><th>Task</th><th>Project</th><th>Phase</th><th>Assignee</th><th>Due</th><th class="n">Days Late</th><th class="n">%</th></tr></thead><tbody>${late.map(({ t, p }) => `<tr data-o="${p.id}" style="cursor:pointer"><td><b>${esc(t.name)}</b></td><td>${esc(p.name)}</td><td>${esc(phName(p, t.ph))}</td><td>${esc(t.asg || "—")}</td><td>${fd(end(t))}</td><td class="n od">${diff(end(t), TD)}</td><td class="n">${t.pct}%</td></tr>`).join("")}</tbody></table>` : '<p class="sub">No overdue tasks across the portfolio.</p>'}</div></div>`;
}
/* ---------- 5.8 Report tab ---------- */

/* ---------- Report helpers: schedule table, charts, input panel ---------- */
const RC = { done: "#16a34a", ip: "#3b82f6", todo: "#94a3b8", od: "#dc2626", G: "#16a34a", A: "#f59e0b", R: "#dc2626" },
  RAGW = { G: "Green", A: "Amber", R: "Red" },
  ragB = (c) => `<span class="rag" data-r="${c}"><i></i>${RAGW[c]}</span>`,
  lgn = (a) => `<div class="lgd">${a.map(([l, c]) => `<span><i class="lk" style="background:${c}"></i>${l}</span>`).join("")}</div>`,
  numv = (v) => parseFloat(String(v == null ? "" : v).replace(/[^0-9.\-]/g, "")) || 0,
  money = (cur, v) => (cur || "") + Math.round(v).toLocaleString("en-US");
function rdonut(items, big, small) {
  const T = items.reduce((a, i) => a + i.v, 0);
  if (!T) return '<p class="sub">No data.</p>';
  const r = 56,
    C = 2 * Math.PI * r;
  let off = 0;
  const arcs = items
    .filter((i) => i.v > 0)
    .map((i) => {
      const len = (i.v / T) * C,
        el = `<circle cx="80" cy="80" r="${r}" fill="none" stroke="${i.c}" stroke-width="24" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 80 80)"/>`;
      off += len;
      return el;
    })
    .join("");
  return `<div class="rdn"><svg width="160" height="160" viewBox="0 0 160 160" role="img"><circle cx="80" cy="80" r="${r}" fill="none" style="stroke:var(--bd)" stroke-width="24"/>${arcs}<text x="80" y="82" text-anchor="middle" font-size="20" font-weight="700" style="fill:var(--tx)">${big}</text><text x="80" y="100" text-anchor="middle" font-size="13" style="fill:var(--mu)">${small}</text></svg><ul class="dnl">${items.map((i) => `<li><i style="background:${i.c}"></i><span>${esc(i.l)}</span><b>${i.v}</b><em>${Math.round((i.v / T) * 100)}%</em></li>`).join("")}</ul></div>`;
}
const hbars = (rows, max) => {
    const M = max || Math.max(1, ...rows.flatMap((r) => [r.a, r.b || 0]));
    return `<div class="hbc">${rows
      .map(
        (r) =>
          `<div class="hbr"><span class="hbl">${esc(r.l)}</span><div class="hbt">${[
            [r.b, r.cb],
            [r.a, r.ca],
          ]
            .filter((x) => x[0] != null)
            .map(([v, c]) => `<div class="hbk"><i style="width:${(Math.max(0, v) / M) * 100}%;background:${c}"></i></div>`)
            .join("")}</div><b class="hbv">${r.t}</b></div>`,
      )
      .join("")}</div>`;
  },
  colchart = (items) => {
    const M = Math.max(1, ...items.map((i) => i.v));
    return `<div class="cch">${items.map((i) => `<div class="ccc"><b>${i.t}</b><div class="ccb"><i style="height:${Math.max(2, (i.v / M) * 100)}%;background:${i.c}"></i></div><span>${esc(i.l)}</span></div>`).join("")}</div>`;
  },
  stackb = (rows) =>
    `<div class="hbc">${rows
      .map((r) => {
        const T = r.segs.reduce((a, x) => a + x.v, 0) || 1;
        return `<div class="hbr"><span class="hbl">${esc(r.l)}</span><div class="hbt"><div class="stk">${r.segs
          .filter((x) => x.v > 0)
          .map((x) => `<i style="width:${(x.v / T) * 100}%;background:${x.c}">${x.v}</i>`)
          .join("")}</div></div><b class="hbv">${r.t || ""}</b></div>`;
      })
      .join("")}</div>`;
/* editable logs kept per project in p.rp: risks, decisions, changes, communications */
const RLOG = {
  rk: ["Risks & Issues", [{ k: "t", h: "Type", o: ["Risk", "Issue"] }, { k: "d", h: "Description" }, { k: "imp", h: "Impact", o: ["High", "Medium", "Low"] }, { k: "mit", h: "Mitigation / Resolution" }, { k: "own", h: "Owner" }, { k: "st", h: "Status", o: ["Open", "Mitigating", "Closed"] }]],
  dc: ["Dependencies & Decisions", [{ k: "t", h: "Type", o: ["Decision", "Dependency"] }, { k: "d", h: "Item" }, { k: "from", h: "Needed from" }, { k: "due", h: "Needed by", t: "date" }, { k: "st", h: "Status", o: ["Pending", "Approved", "Resolved"] }]],
  cr: ["Change Requests", [{ k: "d", h: "Change" }, { k: "a", h: "Area", o: ["Scope", "Schedule", "Budget", "Requirements"] }, { k: "dt", h: "Date", t: "date" }, { k: "st", h: "Status", o: ["Pending", "Approved", "Rejected"] }]],
  sh: ["Stakeholder & Communication Updates", [{ k: "dt", h: "Date", t: "date" }, { k: "who", h: "Stakeholder" }, { k: "d", h: "Update / Feedback" }, { k: "esc", h: "Escalated", o: ["No", "Yes"] }]],
};
function rpSet(el) {
  const p = cur();
  if (!p) return;
  const r = (p.rp = p.rp || {});
  if (el.dataset.rp !== undefined) {
    const ks = el.dataset.rp.split(".");
    let o = r;
    ks.slice(0, -1).forEach((k) => (o = o[k] = o[k] || {}));
    o[ks[ks.length - 1]] = el.value;
  } else {
    const L = r[el.dataset.rl] || [];
    if (L[el.dataset.i]) L[el.dataset.i][el.dataset.k] = el.value;
  }
  save();
  keep(() => {});
}
function rin(p) {
  const R = p.rp || {},
    rv = (path) => path.split(".").reduce((o, k) => (o || {})[k], R),
    fin = (l, path, ph) => `<div><label>${l}</label><input data-rp="${path}" value="${esc(rv(path) == null ? "" : rv(path))}" placeholder="${ph || ""}"></div>`,
    log = (key) => {
      const [title, cols] = RLOG[key],
        L = R[key] || [];
      return `<div class="rlg"><div class="rlh"><b>${title}</b><button class="btn" data-radd="${key}">+ Add</button></div>${
        L.length
          ? `<div class="tsc"><table class="rt"><thead><tr>${cols.map((c) => `<th>${c.h}</th>`).join("")}<th></th></tr></thead><tbody>${L.map(
              (r, i) =>
                `<tr>${cols
                  .map((c) =>
                    c.o
                      ? `<td><select data-rl="${key}" data-i="${i}" data-k="${c.k}">${opts(c.o, r[c.k])}</select></td>`
                      : `<td><input${c.t ? ` type="${c.t}"` : ""} data-rl="${key}" data-i="${i}" data-k="${c.k}" value="${esc(r[c.k] || "")}"></td>`,
                  )
                  .join("")}<td><button class="dl" data-rdel="${key}:${i}" title="Remove">✕</button></td></tr>`,
            ).join("")}</tbody></table></div>`
          : '<p class="sub">No entries yet.</p>'
      }</div>`;
    };
  return `<details class="rin"${S.rin ? " open" : ""}><summary>Report inputs <span>Budget, risks, decisions, changes, quality and communications. Sections without entries are left out of the report.</span></summary><div class="rib"><div class="rwide"><label>Management commentary (shown in the Executive Summary)</label><textarea rows="3" data-rp="note">${esc(R.note || "")}</textarea></div><div class="rgd">${fin("Currency symbol", "bud.cur", "$")}${fin("Approved budget", "bud.appr", "0")}${fin("Actual spend to date", "bud.act", "0")}${fin("Forecast at completion (optional)", "bud.fc", "0")}</div><div class="rgd">${fin("Tests run", "q.tt")}${fin("Tests passed", "q.tp")}${fin("Open defects: critical", "q.dc")}${fin("Open defects: major", "q.dj")}${fin("Open defects: minor", "q.dm")}${fin("Acceptance criteria met", "q.am")}${fin("Acceptance criteria total", "q.at")}</div>${["rk", "dc", "cr", "sh"].map(log).join("")}</div></details>`;
}
/* schedule details: one row per phase and task */
function schTable(p, ph) {
  const sd = (d) => fmtD(d, { month: "short", day: "numeric", year: "numeric" }),
    vr = (v) => `<td class="n ${v > 0 ? "od" : ""}">${v > 0 ? "+" : ""}${v} d</td>`;
  const body = ph
    .map((x) => {
      const num = p.phases.indexOf(x.h) + (p.z ? 0 : 1),
        head = `<tr class="gph"><td>P${num}</td><td><i class="dot" style="background:${x.h.color}"></i>${esc(x.h.name)}</td><td>${sd(x.as)}</td><td>${sd(x.ae)}</td><td class="n">${diff(x.as, x.ae) + 1}</td><td>${sd(x.pe)}</td>${vr(x.ev)}<td class="n">${x.g}%</td></tr>`;
      return (
        head +
        p.tasks
          .filter((t) => t.ph === x.h.id)
          .map((t, j) => {
            const late = t.pct < 100 && end(t) < TD;
            return `<tr${late ? ' class="ghl"' : ""}><td>${num}.${j + 1}</td><td class="gin">${esc(t.name)}</td><td>${sd(t.start)}</td><td>${sd(end(t))}</td><td class="n">${t.days}</td><td>${sd(pE(t))}</td>${vr(diff(pE(t), end(t)))}<td class="n">${t.pct}%</td></tr>`;
          })
          .join("")
      );
    })
    .join("");
  return `<div class="tsc"><table class="rt pht"><thead><tr><th>ID</th><th>Phase / Task</th><th>Start</th><th>Finish</th><th class="n">Days</th><th>Baseline Finish</th><th class="n">Variance</th><th class="n">Progress</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
/* ---------- Optional Gantt chart for the project report: Details table + Visual Timeline ---------- */
function ganttReport(p, ph) {
  const ts = p.tasks;
  if (!ts.length) return "";
  const rows = [];
  p.phases.forEach((h, pi) => {
    const l = ts.filter((t) => t.ph === h.id);
    if (!l.length) return;
    const num = pi + (p.z ? 0 : 1),
      w = l.reduce((a, t) => a + t.days, 0) || 1;
    rows.push({
      k: "ph",
      id: "P" + num,
      name: h.name,
      color: h.color,
      s: l.reduce((m, t) => (t.start < m ? t.start : m), l[0].start),
      e: l.reduce((m, t) => (end(t) > m ? end(t) : m), end(l[0])),
      days: w,
      pct: Math.round(l.reduce((a, t) => a + t.days * t.pct, 0) / w),
    });
    l.forEach((t, j) =>
      rows.push({
        k: "t",
        t,
        id: `${num}.${j + 1}`,
        name: t.name,
        asg: t.asg,
        color: h.color,
        s: t.start,
        e: end(t),
        bs: pS(t),
        be: pE(t),
        days: t.days,
        pct: t.pct,
        late: t.pct < 100 && end(t) < TD,
      }),
    );
  });
  const dts = rows.flatMap((r) => [r.s, r.e, r.bs, r.be].filter(Boolean)).concat(TD),
    lo = dts.reduce((a, b) => (a < b ? a : b)),
    hi = dts.reduce((a, b) => (a > b ? a : b));
  let R = diff(lo, hi) + 1;
  /* column scale follows the project length (see tiers) */
  const TI = tiers(lo, R),
    mode = TI.mode;
  const pct100 = (n) => (n / R) * 100,
    hdr = `<div class="gx-h"><div class="gx-l">Task</div><div class="gx-c tiers">${TI.t.map((row) => `<div class="tr">${row.map((c) => `<div class="wk" style="left:${pct100(c.d0)}%;width:${pct100(c.d1 - c.d0)}%">${c.label || ""}</div>`).join("")}</div>`).join("")}</div></div>`,
    grid = `<div class="gx-g">${TI.cells.map((c) => `<div style="width:${pct100(c.d1 - c.d0)}%"></div>`).join("")}</div>`,
    rowsH = rows
      .map((r) =>
        r.k === "ph"
          ? `<div class="gx-r gx-ph"><div class="gx-l">${esc(r.name)}</div><div class="gx-c"><div class="gx-pb" style="left:${pct100(diff(lo, r.s))}%;width:${pct100(diff(r.s, r.e) + 1)}%;background:${r.color}"></div></div></div>`
          : `<div class="gx-r gx-tk"><div class="gx-l" title="${esc(r.name)}">${esc(r.name)}</div><div class="gx-c"><div class="gx-bar" style="left:${pct100(diff(lo, r.s))}%;width:${pct100(diff(r.s, r.e) + 1)}%;background:${r.color}"><i style="width:${r.pct}%"></i><span>${r.pct}%</span></div><div class="gx-bl" style="left:${pct100(diff(lo, r.bs))}%;width:${pct100(diff(r.bs, r.be) + 1)}%"></div></div></div>`,
      )
      .join(""),
    today = `<div class="gx-td" style="left:calc(var(--lw) + (100% - var(--lw)) * ${(diff(lo, TD) + 0.5) / R})"><b>Today</b></div>`;
  return `<h4>Details</h4>${schTable(p, ph)}<h4>Visual Timeline <span>· ${{ day: "Daily", week: "Weekly", month: "Monthly", quarter: "Quarterly" }[mode]} view</span></h4><div class="gsw"><div class="gx-t" style="--hn:${TI.t.length}">${hdr}${grid}${rowsH}${today}</div></div><div class="lgd"><span><i class="lk" style="background:var(--ac)"></i>Task bar (phase colour)</span><span><i class="lk" style="background:#000;opacity:.33"></i>Progress</span><span><i class="lk" style="background:var(--mu);opacity:.55;height:4px"></i>Baseline</span><span><i style="border-color:#dc2626"></i>Today</span></div><p class="sub gax">The timeline header adapts to the project length: days, weeks, months, quarters or years.</p>`;
}
function report(p) {
  const ts = p.tasks;
  if (!ts.length) return '<div class="card"><p class="sub">Add tasks to generate a report.</p></div>';
  const cl = (v) => Math.max(0, Math.min(1, v)),
    pdd = (t) => Math.max(1, pD(t)),
    pp = (t) => cl((diff(pS(t), TD) + 1) / pdd(t)),
    W = ts.reduce((a, t) => a + t.days, 0) || 1,
    PW = ts.reduce((a, t) => a + pdd(t), 0),
    act = prog(p),
    pl = Math.round((ts.reduce((a, t) => a + pdd(t) * pp(t), 0) / PW) * 100),
    spi = pl ? act / pl : null,
    [s0, e0] = span(p),
    pf = ts.reduce((m, t) => (pE(t) > m ? pE(t) : m), pE(ts[0])),
    vf = diff(pf, e0),
    open = ts.filter((t) => t.pct < 100),
    od = open.filter((t) => end(t) < TD);
  const ph = p.phases
    .map((h) => {
      const l = ts.filter((t) => t.ph === h.id);
      if (!l.length) return null;
      const w = l.reduce((a, t) => a + t.days, 0) || 1,
        pw = l.reduce((a, t) => a + pdd(t), 0),
        g = Math.round(l.reduce((a, t) => a + t.days * t.pct, 0) / w),
        q = Math.round((l.reduce((a, t) => a + pdd(t) * pp(t), 0) / pw) * 100),
        pe = l.reduce((m, t) => (pE(t) > m ? pE(t) : m), pE(l[0])),
        ae = l.reduce((m, t) => (end(t) > m ? end(t) : m), end(l[0])),
        o = l.filter((t) => t.pct < 100 && end(t) < TD).length;
      return {
        h,
        n: l.length,
        g,
        q,
        ps: l.reduce((m, t) => (pS(t) < m ? pS(t) : m), pS(l[0])),
        pe,
        as: l.reduce((m, t) => (t.start < m ? t.start : m), l[0].start),
        ae,
        pd: pw,
        ad: w,
        ev: diff(pe, ae),
        fl: g >= 100 ? "Complete" : o || g < q - 10 ? "Behind" : g < q ? "Watch" : "On Track",
      };
    })
    .filter(Boolean);
  const wl = {};
  ts.forEach((t) => {
    const k = t.asg || "Unassigned",
      o = wl[k] || (wl[k] = { n: 0, d: 0, w: 0, od: 0, ip: 0, nx: null });
    o.n++;
    o.d += t.days;
    o.w += t.days * t.pct;
    if (t.pct > 0 && t.pct < 100) o.ip++;
    if (t.pct < 100) {
      if (end(t) < TD) o.od++;
      if (!o.nx || end(t) < o.nx) o.nx = end(t);
    }
  });
  const wr = Object.entries(wl).sort((a, b) => b[1].d - a[1].d),
    worst = [...ph].sort((a, b) => b.ev - a.ev)[0],
    un = open.filter((t) => !t.asg).length;
  const ins = [
    `Progress is <b>${act}%</b> against <b>${pl}%</b> planned to date${spi != null ? ` (SPI ${spi.toFixed(2)}): ${spi >= 1 ? "on or ahead of plan" : spi >= 0.9 ? "slightly behind plan" : "behind plan"}` : ""}.`,
    `Current finish is <b>${fd(e0)}</b> versus a baseline of ${fd(pf)}: ${vf > 0 ? vf + " days later" : vf < 0 ? -vf + " days earlier" : "on baseline"}.`,
  ];
  if (worst && worst.ev > 0)
    ins.push(`Largest slip: <b>${esc(worst.h.name)}</b>, finishing ${worst.ev} days after its baseline.`);
  if (od.length) {
    const k = wr.filter((x) => x[1].od).sort((a, b) => b[1].od - a[1].od)[0];
    ins.push(
      `<b>${od.length}</b> open task${od.length > 1 ? "s are" : " is"} overdue${k ? `, most with ${esc(k[0])} (${k[1].od})` : ""}.`,
    );
  }
  if (un) ins.push(`${un} open task${un > 1 ? "s have" : " has"} no assignee.`);
  if (act > 0 && act < 100 && TD >= s0)
    ins.push(
      `At the current pace the project would finish around <b>${fd(addD(s0, Math.ceil((diff(s0, TD) + 1) / (act / 100)) - 1))}</b> (simple linear projection).`,
    );
  const at = ts
    .map((t) => {
      const f = [];
      if (t.pct < 100 && end(t) < TD) f.push(["Overdue", diff(end(t), TD) + " d late"]);
      if (t.pct < 100 && end(t) > pE(t)) f.push(["Past Baseline", "+" + diff(pE(t), end(t)) + " d"]);
      if (t.pct === 0 && t.start < TD) f.push(["Not Started", "was due " + fd(t.start)]);
      if (t.pct < 100 && end(t) >= TD && end(t) <= addD(TD, 14)) f.push(["Due Soon", fd(end(t))]);
      return f.length ? { t, f } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.f.length - a.f.length || (end(a.t) < end(b.t) ? -1 : 1))
    .slice(0, 14);
  const dts = ts.flatMap((t) => [pS(t), t.start, pE(t), end(t)]).concat(TD),
    lo = dts.reduce((a, b) => (a < b ? a : b)),
    hi = dts.reduce((a, b) => (a > b ? a : b)),
    R = Math.max(1, diff(lo, hi)),
    st = Math.max(1, Math.ceil(R / 50));
  const CW = 1240; /* drawing width: a wide canvas so the curve fills the page */
  const cum = (sf, df, d) =>
      (ts.reduce((a, t) => a + df(t) * cl((diff(sf(t), d) + 1) / df(t)), 0) /
        ts.reduce((a, t) => a + df(t), 0)) *
      100,
    X = (d) => 44 + (diff(lo, d) / R) * (CW - 60),
    Y = (v) => 12 + 190 * (1 - v / 100),
    line = (sf, df) => {
      let o = "";
      for (let i = 0; i <= R + st; i += st) {
        const d = addD(lo, Math.min(i, R));
        o += `${o ? "L" : "M"}${X(d).toFixed(1)} ${Y(cum(sf, df, d)).toFixed(1)}`;
      }
      return o;
    },
    G = [0, 25, 50, 75, 100];
  const svg = `<svg viewBox="0 -16 ${CW} 248" class="sc"><g stroke="var(--bd)">${G.map((v) => `<line x1="44" x2="${CW - 16}" y1="${Y(v)}" y2="${Y(v)}"/>`).join("")}</g><g fill="var(--mu)" font-size="13" text-anchor="end">${G.map((v) => `<text x="38" y="${Y(v) + 3}">${v}%</text>`).join("")}</g><path d="${line(pS, pdd)}" fill="none" stroke="var(--mu)" stroke-width="1.5" stroke-dasharray="5 4"/><path d="${line(
    (t) => t.start,
    (t) => Math.max(1, t.days),
  )}" fill="none" stroke="var(--ac)" stroke-width="2"/><line x1="${X(TD)}" x2="${X(TD)}" y1="0" y2="202" stroke="#dc2626" stroke-dasharray="3 3"/><circle cx="${X(TD)}" cy="${Y(act)}" r="5" fill="var(--tx)"/><g fill="var(--mu)" font-size="13"><text x="44" y="222">${fd(lo)}</text><text x="${Math.min(CW - 44, Math.max(52, X(TD)))}" y="-4" text-anchor="middle" fill="#dc2626" font-weight="600">Today</text><text x="${CW - 16}" y="222" text-anchor="end">${fd(hi)}</text></g></svg>`;
  const K = [
    [act + "%", "Actual Progress"],
    [pl + "%", "Planned to Date"],
    [spi == null ? "–" : spi.toFixed(2), "Schedule Index (SPI)", spi != null && spi < 0.9],
    [(vf > 0 ? "+" : "") + vf + " d", "Finish vs Baseline", vf > 0],
    [od.length, "Overdue Tasks", od.length > 0],
    [ts.length - open.length + " / " + ts.length, "Tasks Complete"],
  ];
  const fl = (x, c) => `<span class="fl" data-f="${x}">${c || x}</span>`,
    rg = (a, b) => fd(a) + " – " + fd(b),
    RP = p.rp || {},
    L = (k) => (RP[k] || []).filter((r) => Object.values(r).some((v) => v)),
    sd = (d) => (d ? fd(d) : "—"),
    B = RP.bud || {},
    Q = RP.q || {},
    hasB = numv(B.appr) > 0 || numv(B.act) > 0,
    hasQ = ["tt", "tp", "dc", "dj", "dm", "am", "at"].some((k) => String(Q[k] || "").trim() !== "");
  /* task status mix */
  const cls = (t) => (t.pct >= 100 ? "done" : end(t) < TD ? "od" : t.pct > 0 ? "ip" : "todo"),
    SM = { done: ["Complete", RC.done], ip: ["In progress", RC.ip], todo: ["Not started", RC.todo], od: ["Overdue", RC.od] },
    cnt = (l) => ["done", "ip", "todo", "od"].map((k) => ({ l: SM[k][0], c: SM[k][1], v: l.filter((t) => cls(t) === k).length }));
  /* health (RAG) by dimension */
  const rk = L("rk"),
    rkOpen = rk.filter((r) => r.st !== "Closed"),
    hiN = rkOpen.filter((r) => r.imp === "High").length,
    pass = numv(Q.tt) ? (numv(Q.tp) / numv(Q.tt)) * 100 : null,
    cpi = hasB && numv(B.act) > 0 ? ((act / 100) * numv(B.appr)) / numv(B.act) : null,
    unP = ts.length ? un_(open) / ts.length : 0;
  function un_(l) {
    return l.filter((t) => !t.asg).length;
  }
  const worstOd = wr.length ? Math.max(...wr.map((x) => x[1].od)) : 0,
    H = [
      ["Schedule", vf <= 0 && (spi == null || spi >= 0.95) ? "G" : vf <= 7 && (spi == null || spi >= 0.85) ? "A" : "R", `${vf > 0 ? "+" + vf : vf} d vs baseline, SPI ${spi == null ? "n/a" : spi.toFixed(2)}`],
      ["Progress", act >= pl - 5 ? "G" : act >= pl - 15 ? "A" : "R", `${act}% actual vs ${pl}% planned`],
      ["Resources", unP > 0.2 || worstOd >= 4 ? "R" : unP > 0 || worstOd >= 2 ? "A" : "G", `${un_(open)} unassigned open task${un_(open) === 1 ? "" : "s"}, max ${worstOd} overdue per person`],
    ];
  if (rk.length) H.push(["Risks & Issues", hiN >= 2 ? "R" : hiN === 1 || rkOpen.length > 3 ? "A" : "G", `${rkOpen.length} open, ${hiN} high impact`]);
  else if (od.length) H.push(["Risks & Issues", od.length >= 4 ? "R" : "A", `${od.length} overdue tasks detected`]);
  if (cpi != null) H.push(["Budget", cpi >= 0.95 ? "G" : cpi >= 0.85 ? "A" : "R", `CPI ${cpi.toFixed(2)}`]);
  if (hasQ) H.push(["Quality", numv(Q.dc) > 0 || (pass != null && pass < 80) ? "R" : numv(Q.dj) > 0 || (pass != null && pass < 90) ? "A" : "G", pass != null ? `${Math.round(pass)}% tests passed` : "defects logged"]);
  const sev = { G: 0, A: 1, R: 2 },
    overall = act >= 100 ? "G" : H.reduce((m, h) => (sev[h[1]] > sev[m] ? h[1] : m), "G"),
    ovTxt = act >= 100 ? "Project complete" : { G: "On track", A: "At risk: needs attention", R: "Off track: action required" }[overall];
  const SEC = [];
  const add = (t, h) => SEC.push([t, h]);
  /* plain helpers for the bullet-style sections */
  const li = (x) => `<li>${x}</li>`,
    ul = (a) => (a.length ? `<ul class="ins">${a.map(li).join("")}</ul>` : ""),
    n_ = (n, w, m) => `${n} ${n === 1 ? w : m || w + "s"}`,
    vtx = (v) => (v > 0 ? `<span class="od">${v} d later</span>` : v < 0 ? `${-v} d earlier` : "on baseline"),
    flg = (f) => f.map((x) => `${x[0].toLowerCase()}${x[1] ? " (" + x[1] + ")" : ""}`).join(", ");
  const inProg = ts.filter((t) => cls(t) === "ip").length,
    nxt = open.filter((t) => t.start <= addD(TD, 14) && end(t) >= TD).length;
  /* 1 executive summary */
  add(
    "Executive Summary",
    `<div class="exs"><div class="exh">${ragB(overall)}<b>${ovTxt}</b></div><p>${esc(p.name)} is <b>${act}%</b> complete (<b>${pl}%</b> planned to date) with <b>${ts.length - open.length}</b> of <b>${ts.length}</b> tasks done, ${inProg} in progress and ${od.length} overdue. The forecast finish is <b>${fd(e0)}</b>, ${vf > 0 ? vf + " days after" : vf < 0 ? -vf + " days ahead of" : "in line with"} the baseline of ${fd(pf)}.${nxt ? ` ${nxt} task${nxt > 1 ? "s are" : " is"} active or due in the next 14 days.` : ""}</p>${RP.note ? `<div class="cmt"><h4>Management commentary</h4><p>${esc(RP.note).replace(/\n/g, "<br>")}</p></div>` : ""}<h4>Key findings</h4><ul class="ins">${ins.map((x) => `<li>${x}</li>`).join("")}</ul></div>`,
  );
  /* 2 project health */
  add(
    "Project Health",
    ul(H.map((h) => `<b>${h[0]}</b> ${ragB(h[1])} ${h[2]}`)) +
      `<p class="note">Green: on plan. Amber: minor variance, monitor closely. Red: significant variance, action needed. Overall status follows the worst dimension.</p>`,
  );
  /* 3 progress & performance, with the progress curve */
  const cc = cnt(ts),
    doneN = ts.length - open.length;
  add(
    "Progress & Performance",
    `<div class="kp">${K.map((k) => `<div><b${k[2] ? ' class="od"' : ""}>${k[0]}</b><span>${k[1]}</span></div>`).join("")}</div>` +
      ul([
        `Actual progress is <b>${act}%</b> against <b>${pl}%</b> planned to date${act >= pl ? ", on or ahead of plan" : `, a shortfall of ${pl - act} percentage points${act < pl - 5 ? " that needs recovery action" : ""}`}${spi != null ? ` (SPI ${spi.toFixed(2)})` : ""}.`,
        `<b>${doneN}</b> of ${ts.length} tasks are complete, ${cc[1].v} in progress, ${cc[2].v} not started and ${cc[3].v ? `<span class="od">${cc[3].v} overdue</span>` : "none overdue"}.`,
        ...ph.map((x) => `<b>${esc(x.h.name)}</b>: ${x.g}% complete against ${x.q}% planned (${n_(x.n, "task")}), ${x.fl.toLowerCase()}.`),
      ]) +
      `<h4>Progress curve (cumulative % complete)</h4>${svg}<div class="lgd"><span><i style="border-color:var(--mu);border-top-style:dashed"></i>Baseline plan</span><span><i style="border-color:var(--ac)"></i>Current schedule</span><span><i style="border-color:var(--tx)"></i>Actual progress today (${act}%)</span></div>`,
  );
  /* 4 schedule & milestones */
  add(
    "Schedule & Milestones",
    ul([
      ...ph.map((x) => `<b>${esc(x.h.name)}</b>: forecast finish ${fd(x.ae)} versus baseline ${fd(x.pe)} (${vtx(x.ev)}); status ${x.fl.toLowerCase()}.`),
      `<b>Project completion</b>: forecast ${fd(e0)} versus baseline ${fd(pf)} (${vtx(vf)}).`,
      ...(worst && worst.ev > 0 ? [`The largest slip is in <b>${esc(worst.h.name)}</b>, at ${worst.ev} days after baseline.`] : []),
    ]),
  );
  /* 5 timeline */
  if (S.rpg) add("Project Timeline / Gantt Chart", ganttReport(p, ph));
  /* 6 scope & resources */
  const big = [...ph].sort((a, b) => b.ad - a.ad)[0];
  add(
    "Scope & Resources",
    ul([
      `The scope covers ${n_(ph.length, "phase")}, ${n_(ts.length, "task")} and ${n_(W, "working day")} of effort, scheduled ${fd(s0)} to ${fd(e0)}.${big && ph.length > 1 ? ` ${esc(big.h.name)} is the largest phase at ${Math.round((big.ad / W) * 100)}% of effort.` : ""}`,
      ...wr.map(([k, o]) => `<b>${esc(k)}</b>: ${n_(o.n, "task")}, ${o.d} days (${Math.round((o.d / W) * 100)}% of effort), ${Math.round(o.w / o.d)}% complete${o.od ? `, <span class="od">${o.od} overdue</span>` : ""}${o.nx ? `, next due ${fd(o.nx)}` : ""}.`),
      ...(un_(open) ? [`<span class="od">${n_(un_(open), "open task")}</span> still ${un_(open) === 1 ? "needs" : "need"} an owner.`] : []),
    ]),
  );
  /* 7 risks, issues and dependencies (only when there is something to report) */
  const auto = [];
  if (od.length) auto.push(`${n_(od.length, "open task")} ${od.length === 1 ? "is" : "are"} past the planned finish date.`);
  ph.filter((x) => x.ev > 0 && x.g < 100).forEach((x) => auto.push(`Phase <b>${esc(x.h.name)}</b> is forecast ${x.ev} days after its baseline.`));
  if (un_(open)) auto.push(`${n_(un_(open), "open task")} ${un_(open) === 1 ? "has" : "have"} no assignee.`);
  const dc = L("dc"),
    rb = (r) => [r.imp ? `${esc(r.imp)} impact` : "", r.mit ? `action: ${esc(r.mit)}` : "", r.own ? `owner: ${esc(r.own)}` : "", r.st ? esc(r.st) : ""].filter(Boolean).join("; ");
  if (rk.length || auto.length || dc.length)
    add(
      "Risks, Issues & Dependencies",
      ul([
        ...auto,
        ...rk.map((r) => `<b>${esc(r.t || "Risk")}</b>: ${esc(r.d || "")}${rb(r) ? ` (${rb(r)})` : ""}.`),
        ...dc.map((r) => `<b>${esc(r.t || "Dependency")}</b>: ${esc(r.d || "")}${r.from ? `, needed from ${esc(r.from)}` : ""}${r.due ? ` by ${fd(r.due)}` : ""}${r.st ? ` (${esc(r.st)})` : ""}.`),
      ]),
    );
  /* 8 accomplishments and next steps */
  const dn = ts.filter((t) => t.pct >= 100).sort((a, b) => (end(a) < end(b) ? 1 : -1)),
    nx = open.filter((t) => t.start <= addD(TD, 14) || end(t) <= addD(TD, 14)).sort((a, b) => (end(a) < end(b) ? -1 : 1)).slice(0, 6),
    fu = at.filter((x) => !nx.includes(x.t)).slice(0, 5);
  add(
    "Accomplishments & Next Steps",
    (dn.length
      ? `<h4>Completed</h4>` +
        ul([
          ...ph.filter((x) => x.g >= 100).map((x) => `Phase <b>${esc(x.h.name)}</b> is complete (${n_(x.n, "task")}).`),
          `<b>${dn.length}</b> of ${ts.length} tasks are complete, ${act}% of planned effort.`,
          ...dn.slice(0, 3).map((t) => `${esc(t.name)} (${esc(t.asg || "unassigned")}), finished ${fd(end(t))}.`),
        ])
      : "") +
      (nx.length
        ? `<h4>Next 14 days</h4>` + ul(nx.map((t) => `<b>${esc(t.name)}</b> (${esc(phName(p, t.ph))}, ${esc(t.asg || "unassigned")}): ${t.pct}% complete, ${end(t) < TD ? `<span class="od">overdue since ${fd(end(t))}</span>` : `due ${fd(end(t))}`}.`))
        : "") +
      (fu.length ? `<h4>Needs follow-up</h4>` + ul(fu.map(({ t, f }) => `<b>${esc(t.name)}</b> (${esc(t.asg || "unassigned")}): ${flg(f)}.`)) : ""),
  );
  /* optional sections, shown only when the Report inputs hold entries */
  if (hasB) {
    const cu = B.cur || "",
      ap = numv(B.appr),
      ac = numv(B.act),
      eac = numv(B.fc) || (cpi ? ap / cpi : ap),
      sp = ap ? Math.round((ac / ap) * 100) : 0;
    add(
      "Budget",
      ul([
        `Approved budget <b>${money(cu, ap)}</b>; actual spend <b>${money(cu, ac)}</b> (${sp}%); remaining ${money(cu, ap - ac)}.`,
        `Forecast at completion is <b${eac > ap ? ' class="od"' : ""}>${money(cu, eac)}</b>${eac > ap ? `, ${money(cu, eac - ap)} over budget` : ", within budget"}.`,
        `${sp}% of budget is spent against ${act}% of work complete${sp > act + 5 ? ", so spending needs review" : ""}.`,
      ]),
    );
  }
  const cr = L("cr");
  if (cr.length)
    add("Change Requests", ul(cr.map((r) => `${esc(r.d || "")}${r.a ? ` (${esc(r.a)})` : ""}${r.dt ? `, ${fd(r.dt)}` : ""}: <b>${esc(r.st || "—")}</b>.`)));
  if (hasQ) {
    const nD = numv(Q.dc) + numv(Q.dj) + numv(Q.dm);
    add(
      "Quality",
      ul([
        ...(pass != null ? [`<b>${Math.round(pass)}%</b> of tests passed (${numv(Q.tp)} of ${numv(Q.tt)}).`] : []),
        `${nD ? `${n_(nD, "open defect")}: ${numv(Q.dc)} critical, ${numv(Q.dj)} major, ${numv(Q.dm)} minor.` : "No open defects are recorded."}`,
        ...(numv(Q.at) ? [`${numv(Q.am)} of ${numv(Q.at)} acceptance criteria met.`] : []),
      ]),
    );
  }
  const sh = L("sh");
  if (sh.length)
    add("Stakeholder Updates", ul(sh.map((r) => `${r.dt ? fd(r.dt) + ", " : ""}<b>${esc(r.who || "")}</b>: ${esc(r.d || "")}${r.esc === "Yes" ? " (escalated)" : ""}.`)));
  return `<div class="rpt"><div class="tool"><button class="btn p" id="prr">🖨 Print Report</button><label class="gck"><input type="checkbox" data-rpg${S.rpg ? " checked" : ""}> Include Gantt chart</label></div>${rin(p)}
 <div class="rh"><div><h2>${esc(p.name)}</h2><span class="sub">Project status report · generated ${fd(TD)}</span></div><dl class="rm"><div><dt>Project ID</dt><dd>${esc(p.code)}</dd></div><div><dt>Client</dt><dd>${esc(p.client || "—")}</dd></div><div><dt>Owner</dt><dd>${esc(p.owner || "—")}</dd></div><div><dt>Priority</dt><dd>${esc(p.pri || "—")}</dd></div><div><dt>Status</dt><dd>${esc(stOf(p))}</dd></div><div><dt>Schedule</dt><dd>${rg(s0, e0)}</dd></div></dl></div>
 ${SEC.map(([t, h], i) => `<section class="rs"><h3><span>${i + 1}</span>${t}</h3>${h}</section>`).join("")}</div>`;
}
/* ---------- 5.9 Project page: header, tabs, Gantt toolbar and sizing ---------- */

function detail(p) {
  const t = S.tab;
  return `<div class="dh"><button class="btn" data-back>← Projects</button><span class="pill">${esc(p.code)}</span><select class="pill" data-s="${stOf(p)}" data-pf="status">${opts(STATUS, stOf(p))}</select><select class="pill" data-s="${p.pri}" data-pf="pri">${opts(PRI, p.pri)}</select><div class="sp"></div><span class="sub">${p.client ? esc(p.client) + " · " : ""}Due ${fd(span(p)[1])} · <b>${prog(p)}%</b> Complete</span><button class="btn" data-savetpl title="Save this project's phases and tasks as a reusable template">Save as Template</button></div>
 <div class="trow"><div class="tabs"><i class="tbi"></i>${[
   ["overview", "Overview"],
   ["gantt", "Gantt & Tasks"],
   ["board", "Board"],
   ["report", "Report"],
 ]
   .map(([k, l]) => `<a data-tab="${k}" class="${t === k ? "on" : ""}">${l}</a>`)
   .join(
     "",
   )}</div>${t === "gantt" ? gtools() : ""}</div><div class="tc">${t === "gantt" ? gantt(p) : t === "board" ? board(p) : t === "report" ? report(p) : overview(p)}</div>`;
}
function gtools() {
  const PL = colOn("showPlan"),
    AC = colOn("showAct");
  return `<div class="gtl"><button class="btn" id="today">Jump to Today</button><div class="gset"><button class="btn gbtn" id="gsb" aria-haspopup="dialog" aria-expanded="${GP}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>Settings<svg class="cv" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><div class="pop${GP ? " show st" : ""}" id="gpop" role="dialog" aria-label="Gantt Settings"><div class="ph2"><h5>Gantt Settings</h5><p>Choose which columns to show and how the chart prints.</p></div><div class="pb2"><div class="sec">Columns</div><button class="sw" id="tplan" role="switch" aria-checked="${PL}"><span><b>Planned Columns</b><small>Plan Start · Days · Variance</small></span><i></i></button><button class="sw" id="tact" role="switch" aria-checked="${AC}"><span><b>Actual Dates</b><small>Act. Start · Days · End</small></span><i></i></button><div class="sec">Print Layout</div><div class="fl2"><div><label for="paper">Paper Size</label><select id="paper">${[
    ["legal", "Legal"],
    ["letter", "Letter"],
    ["a4", "A4"],
    ["a3", "A3"],
    ["tabloid", "Tabloid 11×17"],
  ]
    .map(([k, l]) => `<option value="${k}"${(S.paper || "legal") === k ? " selected" : ""}>${l}</option>`)
    .join(
      "",
    )}</select></div><div><label>Orientation</label><div class="seg" role="group"><button data-ori="l" class="${S.ori !== "p" ? "on" : ""}">Landscape</button><button data-ori="p" class="${S.ori === "p" ? "on" : ""}">Portrait</button></div></div></div></div><div class="ft"><button class="btn p" id="prt">🖨 Print/Save PDF</button><p class="pn2">Prints edge-to-edge in sheets cut on week lines — trim the margins and join them side by side.</p></div></div></div></div>`;
}
/* both boxes take their height from style.css, so the page simply scrolls from Details to the timeline */
function fitGW() {}
addEventListener("resize", fitGW);
/* when the window size changes which columns fit, redraw the Gantt (everything else adapts by itself) */
let _gr;
addEventListener("resize", () => {
  clearTimeout(_gr);
  _gr = setTimeout(() => {
    const g = $("#gw");
    if (g && g.dataset.cols !== colOn("showPlan") + "|" + colOn("showAct")) keep(() => {});
  }, 150);
});
/* ======================================================================
   6. RENDERING
   ====================================================================== */

function side() {
  $("#sp").innerHTML = S.projects
    .map(
      (p) =>
        `<a class="pi${S.view === "detail" && S.open === p.id ? " on" : ""}" data-o="${p.id}" tabindex="0" title="${esc(p.name)}"><i class="dot" style="background:${p.phases[0] ? p.phases[0].color : "var(--ac)"}"></i><span>${esc(p.name)}</span></a>`,
    )
    .join("");
  const nm = [...new Set(S.projects.flatMap((p) => p.tasks.map((t) => t.asg)).filter(Boolean))];
  $("#avs").innerHTML =
    nm.slice(0, 5).map(av).join("") + (nm.length > 5 ? `<span class="more">+${nm.length - 5}</span>` : "");
}
function render() {
  $("#dt").textContent = fd(TD);
  side();
  document
    .querySelectorAll("[data-nav]")
    .forEach((a) =>
      a.classList.toggle(
        "on",
        a.dataset.nav === (S.view === "dash" ? "dash" : S.view === "summary" ? "summary" : S.view === "map" ? "map" : "proj"),
      ),
    );
  const p = cur();
  if (window.WMap && S.view !== "map") WMap.destroy();
  if (S.view === "map") {
    $("#ttl").textContent = "World Map";
    $("#app").innerHTML = `<div id="wmv"></div>`;
    if (window.WMap) WMap.mount($("#wmv"), mapItems());
    else $("#wmv").innerHTML = '<p class="emp">The map could not start.</p>';
  } else if (S.view === "detail" && p) {
    $("#ttl").textContent = p.name;
    $("#app").innerHTML = detail(p);
  } else if (S.view === "summary") {
    $("#ttl").textContent = "Summary Report";
    $("#app").innerHTML = summary();
  } else if (S.view === "proj") {
    $("#ttl").textContent = "Projects";
    $("#app").innerHTML = approvals() + plist();
  } else {
    S.view = "dash";
    $("#ttl").textContent = "Dashboard";
    $("#app").innerHTML = approvals() + dash();
  }
}
function fk() {
  const a = document.activeElement;
  if (!a || a === document.body || !a.closest) return null;
  const tr = a.closest("tr[data-t],tr[data-ph]");
  if (a.dataset.f && tr && tr.dataset.t) return `tr[data-t="${tr.dataset.t}"] [data-f="${a.dataset.f}"]`;
  if (a.dataset.phf) return `[data-phf="${a.dataset.phf}"]`;
  if (a.dataset.pf)
    return `[data-pf="${a.dataset.pf}"]` + (a.dataset.hid ? `[data-hid="${a.dataset.hid}"]` : "");
  return null;
}
function keep(fn) {
  const g = $("#gw"),
    x = g ? g.scrollLeft : 0,
    y = g ? g.scrollTop : 0,
    v = $("#gv"),
    vx = v ? v.scrollLeft : 0,
    vy = v ? v.scrollTop : 0,
    f = fk();
  fn();
  render();
  const h = $("#gw");
  if (h) {
    h.scrollLeft = x;
    h.scrollTop = y;
  }
  const w = $("#gv");
  if (w) {
    w.scrollLeft = vx;
    w.scrollTop = vy;
  }
  if (f) {
    const el = $(f);
    if (el)
      try {
        el.focus({ preventScroll: true });
      } catch (e) {}
  }
}
/* Re-render after an edit, but never while a mouse button is held (that destroys the button being clicked) */
let mDown = false,
  pend = false,
  pt = 0;
const flush = () => {
  clearTimeout(pt);
  if (pend) {
    pend = false;
    keep(() => {});
  }
};
addEventListener(
  "pointerdown",
  () => {
    mDown = true;
  },
  true,
);
addEventListener(
  "pointerup",
  () => {
    mDown = false;
    if (pend) setTimeout(flush, 60);
  },
  true,
);
addEventListener(
  "pointercancel",
  () => {
    mDown = false;
  },
  true,
);
const later = () => {
  pend = true;
  clearTimeout(pt);
  pt = setTimeout(flush, mDown ? 400 : 0);
};
/* ======================================================================
   7. EVENTS
   One delegated listener per event type: click, keydown, change, input, drag-and-drop.
   ====================================================================== */

document.addEventListener("toggle", (e) => {
  if (e.target.classList && e.target.classList.contains("rin")) S.rin = e.target.open;
}, true);
document.addEventListener("click", (e) => {
  const d = e.target.dataset,
    T = e.target,
    p = cur();
  if (d && (d.radd || d.rdel) && p) {
    const r = (p.rp = p.rp || {});
    if (d.radd) {
      (r[d.radd] = r[d.radd] || []).push({});
    } else {
      const [k, i] = d.rdel.split(":");
      (r[k] || []).splice(+i, 1);
    }
    save();
    render();
    return;
  }
  if (T.closest("[data-nav]")) {
    S.view = T.closest("[data-nav]").dataset.nav;
    S.open = null;
    save();
    render();
    return;
  }
  if (d.appr || d.rej) {
    e.stopPropagation();
    if (!isPM()) return say("Only a Project Manager can approve or reject deletions.");
    const q = S.projects.find((x) => x.id === (d.appr || d.rej));
    if (!q) return;
    if (d.appr) {
      if (!confirm(`Permanently delete "${q.name}"?`)) return;
      S.projects = S.projects.filter((x) => x !== q);
      say("Project deleted.");
    } else {
      delete q.delReq;
      say("Request declined. The project stays.");
    }
    save();
    render();
    return;
  }
  if (d.del) {
    e.stopPropagation();
    if (isPM()) {
      if (confirm("Delete this project?")) {
        S.projects = S.projects.filter((x) => x.id !== d.del);
        save();
        render();
      }
    } else {
      const q = S.projects.find((x) => x.id === d.del);
      if (q && !q.delReq && confirm(`Ask a Project Manager to delete "${q.name}"?`)) {
        q.delReq = { by: myName(), at: TD };
        save();
        render();
        say("Deletion request sent to your Project Manager.");
      }
    }
    return;
  }
  if (d.back !== undefined) {
    S.view = "proj";
    save();
    render();
    return;
  }
  if (d.tab) {
    S.tab = d.tab;
    save();
    render();
    return;
  }
  const o = T.closest("[data-o]");
  if (o && !T.closest("input,select")) {
    S.open = o.dataset.o;
    S.view = "detail";
    S.tab = "overview";
    save();
    render();
    return;
  }
  if (T.closest("#prr")) {
    window.print();
    return;
  }
  if (!p) return;
  if (d.rm)
    keep(() => {
      p.tasks = p.tasks.filter((t) => t.id !== d.rm);
      save();
    });
  if (d.rmph && !isPM()) say("Deleting a phase needs a Project Manager.");
  else if (d.rmph && confirm("Delete this phase and its tasks?"))
    keep(() => {
      p.phases = p.phases.filter((x) => x.id !== d.rmph);
      p.tasks = p.tasks.filter((t) => t.ph !== d.rmph);
      autoStatus(p);
      save();
    });
  if (d.add)
    keep(() => {
      const ts = p.tasks.filter((t) => t.ph === d.add),
        st = ts.length
          ? addD(
              ts.reduce((m, t) => (end(t) > m ? end(t) : m), end(ts[0])),
              1,
            )
          : p.start;
      p.tasks.push({
        id: uid(),
        ph: d.add,
        name: "New Task",
        asg: "",
        start: st,
        days: 1,
        pStart: st,
        pDays: 1,
        pct: 0,
      });
      autoStatus(p);
      save();
    });
  if (T.id === "addph")
    keep(() => {
      p.phases.push({ id: uid(), name: "New Phase", color: COL[p.phases.length % 9] });
      save();
    });
  if (T.id === "today") {
    const d = $("#gw").dataset,
      v = $("#gv"),
      nw = v.querySelector("th.s").offsetWidth;
    v.scrollLeft = Math.max(0, nw + ((+d.x + 0.5) / +d.n) * (v.scrollWidth - nw) - v.clientWidth / 2);
  }
});
document.addEventListener("keydown", (e) => {
  if (
    (e.key === "Enter" || e.key === " ") &&
    e.target.matches &&
    e.target.matches("[data-nav],[data-tab],[data-o]")
  ) {
    e.preventDefault();
    e.target.click();
  }
});
document.addEventListener("change", (e) => {
  if (e.target.dataset && (e.target.dataset.rp !== undefined || e.target.dataset.rl !== undefined)) {
    rpSet(e.target);
    return;
  }
  if (e.target.dataset && e.target.dataset.rpg !== undefined) {
    S.rpg = e.target.checked;
    LS.set(window.TF_DEMO ? "taskflow_demo" : "taskflow", JSON.stringify(S));
    render();
    return;
  }
  const el = e.target,
    D = el.dataset,
    tr = el.closest("tr[data-t]");
  if (el.id === "fs") {
    S.fs = el.value;
    save();
    render();
    return;
  }
  const p = S.projects.find((x) => x.id === (D.hid || S.open));
  if (!p) return;
  if (D.pf) {
    p[D.pf] = el.value;
    save();
    later();
    return;
  }
  if (D.phf) {
    p.phases.find((x) => x.id === D.phf).name = el.value;
    save();
    return;
  }
  if (D.f && tr) {
    const t = p.tasks.find((x) => x.id === tr.dataset.t),
      f = D.f,
      v = el.value;
    if (f === "days") t.days = Math.max(1, parseInt(v) || 1);
    else if (f === "start") {
      if (v) t.start = v;
    } else if (f === "end") {
      if (v) t.days = Math.max(1, diff(t.start, v) + 1);
    } else if (f === "pDays") t.pDays = Math.max(1, parseInt(v) || 1);
    else if (f === "pStart") {
      if (v) t.pStart = v;
    } else if (f === "pct") t.pct = Math.min(100, Math.max(0, parseInt(v) || 0));
    else t[f] = v;
    autoStatus(p);
    save();
    later();
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "q") {
    S.q = e.target.value;
    $("#pl").innerHTML = prow();
  }
});
document.addEventListener("dragstart", (e) => {
  const c = e.target.closest && e.target.closest("[data-drag]");
  if (c) e.dataTransfer.setData("text/plain", c.dataset.drag);
});
document.addEventListener("dragover", (e) => {
  if (e.target.closest && e.target.closest("[data-drop]")) e.preventDefault();
});
document.addEventListener("drop", (e) => {
  const c = e.target.closest && e.target.closest("[data-drop]"),
    p = cur();
  if (!c || !p) return;
  e.preventDefault();
  moveTask(p, e.dataTransfer.getData("text/plain"), c.dataset.drop);
});
/* Move a task to a board column (drag-and-drop, or the "Move to" menu on touch screens) */
function moveTask(p, id, k) {
  const t = p && p.tasks.find((x) => x.id === id);
  if (!t) return;
  if (k === "Completed") t.pct = 100;
  else if (k === "In Progress") t.pct = t.pct > 0 && t.pct < 100 ? t.pct : 50;
  else {
    t.pct = 0;
    if (k === "Scheduled" && t.start <= TD) t.start = addD(TD, 1);
    if (k === "New Task" && t.start > TD) t.start = TD;
  }
  autoStatus(p);
  save();
  render();
}
document.addEventListener("change", (e) => {
  const m = e.target.closest && e.target.closest("[data-mv]");
  if (m) moveTask(cur(), m.dataset.mv, m.value);
});
document.addEventListener("dragstart", (e) => {
  const c = e.target.closest && e.target.closest("[data-drag]");
  if (c) c.classList.add("drag");
});
document.addEventListener("dragover", (e) => {
  const c = e.target.closest && e.target.closest("[data-drop]");
  document.querySelectorAll(".kc.over").forEach((x) => {
    if (x !== c) x.classList.remove("over");
  });
  if (c) c.classList.add("over");
});
document.addEventListener("dragend", () =>
  document.querySelectorAll(".drag,.over").forEach((x) => x.classList.remove("drag", "over")),
);
document.addEventListener("drop", () =>
  document.querySelectorAll(".over").forEach((x) => x.classList.remove("over")),
);
/* ======================================================================
   8. GANTT SETTINGS POPOVER
   ====================================================================== */

var GP = false;
function gpClose(f) {
  GP = false;
  const q = $("#gpop"),
    b = $("#gsb");
  if (q) q.classList.remove("show");
  if (b) {
    b.setAttribute("aria-expanded", "false");
    if (f) b.focus({ preventScroll: true });
  }
}
document.addEventListener("click", (e) => {
  const T = e.target,
    b = T.closest && T.closest("#gsb,#tplan,#tact,#prt,[data-ori]");
  if (!b) {
    if (GP && !(T.closest && T.closest("#gpop"))) gpClose();
    return;
  }
  if (b.id === "gsb") {
    GP = !GP;
    const q = $("#gpop");
    q.classList.remove("st");
    q.classList.toggle("show", GP);
    b.setAttribute("aria-expanded", GP);
    if (GP)
      setTimeout(() => {
        const f = $("#tplan");
        if (GP && f) f.focus({ preventScroll: true });
      }, 80);
    return;
  }
  if (b.dataset.ori) {
    S.ori = b.dataset.ori;
    save();
    document.querySelectorAll("[data-ori]").forEach((x) => x.classList.toggle("on", x === b));
    return;
  }
  if (b.id === "prt") {
    gpClose();
    fit(true);
    setTimeout(() => print(), 80);
    return;
  }
  const k = b.id === "tplan" ? "showPlan" : "showAct";
  b.setAttribute("aria-checked", b.getAttribute("aria-checked") !== "true");
  setTimeout(
    () =>
      keep(() => {
        S[k] = !colOn(k);
        save();
      }),
    200,
  );
});
$("#theme").onclick = () => {
  const r = document.documentElement,
    d = r.dataset.theme === "dark";
  r.dataset.theme = d ? "light" : "dark";
  LS.set("tf_theme", r.dataset.theme);
};
{
  const th = LS.get("tf_theme");
  if (th) document.documentElement.dataset.theme = th;
}
/* ======================================================================
   9. MOTION
   Wraps render() to animate view/tab changes and slide the tab indicator.
   ====================================================================== */

let _lv, _lk, _lk2, _tp;
const cu = () => {
  if (window.matchMedia && matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  document.querySelectorAll(".kx b,.rl b,.pl .pr b,.tkf b").forEach((el) => {
    const m = /^(\d+)(%?)$/.exec(el.textContent.trim());
    if (!m) return;
    const to = +m[1],
      t0 = performance.now(),
      st = (x) => {
        const k = Math.min(1, (x - t0) / 900);
        el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))) + m[2];
        if (k < 1) requestAnimationFrame(st);
      };
    el.textContent = "0" + m[2];
    requestAnimationFrame(st);
  });
};
{
  const _r = render;
  render = function () {
    _r();
    fitGW();
    navIndicator();
    tabScroll();
    reveal();
    {
      const k = S.view + "|" + S.open,
        k2 = k + "|" + S.tab,
        ap = $("#app");
      if (k !== _lk) {
        ap.classList.remove("vin");
        void ap.offsetWidth;
        ap.classList.add("vin");
        ap.onanimationend = (e) => {
          if (e.target === ap) ap.classList.remove("vin");
        };
        if (S.view === "dash") cu();
      } else if (k2 !== _lk2) {
        const tc = $(".tc");
        if (tc) tc.classList.add("tcin");
        const gl = $(".gtl");
        if (gl) gl.classList.add("gin");
        if (GP) gpClose();
      }
      const tb = $(".tabs"),
        on = tb && tb.querySelector("a.on"),
        ind = tb && tb.querySelector(".tbi");
      if (on && ind) {
        const L = on.offsetLeft,
          W = on.offsetWidth,
          go = _tp && k === _lk && k2 !== _lk2;
        if (go) {
          ind.style.cssText = `left:${_tp[0]}px;width:${_tp[1]}px;transition:none`;
          void ind.offsetWidth;
        } else ind.style.transition = "none";
        ind.style.left = L + "px";
        ind.style.width = W + "px";
        if (go) ind.style.transition = "";
        _tp = [L, W];
      } else _tp = null;
      _lk = k;
      _lk2 = k2;
    }
    document.querySelectorAll("[data-tab],[data-o]").forEach((e) => {
      if (!e.hasAttribute("tabindex") && !/^(BUTTON|INPUT|SELECT)$/.test(e.tagName)) {
        e.tabIndex = 0;
        e.setAttribute("role", e.tagName === "TR" ? "link" : "button");
      }
    });
  };
}
/* ---------- 9b. Micro-interactions ----------
   Everything here is decoration: it is switched off when the system asks for reduced motion. */
const calm = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion:reduce)").matches);
document.documentElement.classList.toggle("fx", !calm());

/* Sidebar: a highlight that slides between Dashboard / Projects / Summary Report */
function navIndicator() {
  return; /* the active item is now styled directly (no sliding highlight), so the colour changes instantly */
  const as = $("aside");
  if (!as) return;
  let i = as.querySelector(".nvi");
  if (!i) {
    i = document.createElement("i");
    i.className = "nvi";
    as.prepend(i);
  }
  const on = as.querySelector("a[data-nav].on");
  i.style.opacity = on ? 1 : 0;
  if (!on) return;
  i.style.width = on.offsetWidth + "px";
  i.style.height = on.offsetHeight + "px";
  i.style.transform = `translate(${on.offsetLeft}px,${on.offsetTop}px)`;
}
addEventListener("resize", navIndicator);

/* Summary report: cards fade up as they scroll into view */
let _io;
function reveal() {
  if (_io) _io.disconnect();
  if (calm() || !("IntersectionObserver" in window)) return;
  _io = new IntersectionObserver(
    (es) =>
      es.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("in");
          _io.unobserve(e.target);
        }
      }),
    { threshold: 0.06 },
  );
  document.querySelectorAll(".rpt.sm>.card,.rpt.sm .rg2>.card,.rpt.sm .kp>*").forEach((el, i) => {
    el.classList.add("rv");
    el.style.transitionDelay = Math.min(i * 40, 240) + "ms";
    _io.observe(el);
  });
}

/* Buttons: a soft ripple from the point of contact */
document.addEventListener("pointerdown", (e) => {
  if (calm()) return;
  const b = e.target.closest && e.target.closest(".btn,.sa,.mi");
  if (!b || b.disabled) return;
  const r = b.getBoundingClientRect(),
    s = Math.max(r.width, r.height) * 2,
    i = document.createElement("i");
  i.className = "rpl";
  i.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
  b.appendChild(i);
  i.addEventListener("animationend", () => i.remove());
});

/* Focus cards tilt toward the pointer; KPI and focus cards get a soft spotlight that follows it */
let _tilt = null;
document.addEventListener(
  "pointermove",
  (e) => {
    if (calm() || e.pointerType === "touch") return;
    const c = e.target.closest && e.target.closest(".tk,.kx");
    if (_tilt && _tilt !== c) {
      _tilt.style.transform = "";
      _tilt = null;
    }
    if (!c) return;
    const r = c.getBoundingClientRect(),
      x = (e.clientX - r.left) / r.width,
      y = (e.clientY - r.top) / r.height;
    c.style.setProperty("--mx", x * 100 + "%");
    c.style.setProperty("--my", y * 100 + "%");
    if (c.classList.contains("tk")) {
      c.style.transform = `perspective(700px) rotateX(${((0.5 - y) * 6).toFixed(2)}deg) rotateY(${((x - 0.5) * 8).toFixed(2)}deg) translateY(-2px)`;
      _tilt = c;
    }
  },
  { passive: true },
);
document.addEventListener("pointerout", (e) => {
  if (!e.relatedTarget && _tilt) {
    _tilt.style.transform = "";
    _tilt = null;
  }
});

/* Theme button: the icon spins once */
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("#theme");
  if (!b || calm()) return;
  const s = b.querySelector("svg");
  s.classList.remove("turn");
  void s.getBoundingClientRect();
  s.classList.add("turn");
});

/* ---------- 9c. Mobile: slide-in sidebar, swipe gestures, scrolling tabs ---------- */
function navToggle(open) {
  document.body.classList.toggle("nav-open", open);
  const b = $("#menu");
  if (b) b.setAttribute("aria-expanded", open);
}
document.addEventListener("click", (e) => {
  const t = e.target;
  if (!t.closest) return;
  if (t.closest("#menu")) return navToggle(!document.body.classList.contains("nav-open"));
  if (t.closest("#scrim")) return navToggle(false);
  if (document.body.classList.contains("nav-open") && t.closest("aside a,#addp,.umenu .mi")) navToggle(false);
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape") navToggle(false);
});
addEventListener("resize", () => {
  if (innerWidth > 800) navToggle(false);
});
let _tx = null;
document.addEventListener(
  "touchstart",
  (e) => {
    _tx = e.touches[0].clientX;
  },
  { passive: true },
);
document.addEventListener(
  "touchend",
  (e) => {
    if (_tx === null || innerWidth > 800) return;
    const dx = e.changedTouches[0].clientX - _tx,
      open = document.body.classList.contains("nav-open");
    if (open && dx < -70) navToggle(false);
    else if (!open && _tx < 22 && dx > 80) navToggle(true);
    _tx = null;
  },
  { passive: true },
);
function tabScroll() {
  const on = $(".tabs a.on"),
    bar = on && on.parentElement;
  if (bar && bar.scrollWidth > bar.clientWidth)
    bar.scrollTo({ left: on.offsetLeft - 24, behavior: "smooth" });
}

/* ======================================================================
   10. PRINT ENGINE
   Fits the whole Gantt onto one sheet of the chosen paper.
   ====================================================================== */

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  sd = (d) => {
    const [y, m, x] = d.split("-");
    return x + " " + MON[+m - 1] + " " + y.slice(2);
  };
function psum(ts, ph, rs, n) {
  if (!ts.length) return "";
  const s = ts.reduce((m, t) => (t.start < m ? t.start : m), ts[0].start),
    e = ts.reduce((m, t) => (end(t) > m ? end(t) : m), end(ts[0]));
  let o = `<div class="bar sum" style="left:${pct(diff(rs, s), n)}%;width:${pct(diff(s, e) + 1, n)}%;background:${ph.color}"></div>`;
  const pe = ts.reduce((m, t) => (pE(t) > m ? pE(t) : m), pE(ts[0])),
    os = pe < s ? s : addD(pe, 1);
  if (e >= os)
    o += `<div class="bar sum" style="left:${pct(diff(rs, os), n)}%;width:${pct(diff(os, e) + 1, n)}%;background:#dc2626;opacity:1"></div>`;
  return o;
}
/* Print: the whole Gantt is fitted onto ONE sheet (the timeline is scaled to the paper width and the rows to its height).
   Only when there are so many rows that they would drop below a readable size is the chart continued on further sheets. */
function fit(on) {
  document.querySelectorAll("#pp,#pgs").forEach((x) => x.remove());
  document.body.classList.remove("printing");
  const g = $("#gw"),
    p = cur();
  if (!on || !g || !p) return;
  const PL = colOn("showPlan"),
    AC = colOn("showAct"),
    rs = g.dataset.rs,
    n = +g.dataset.n;
  const PPR = {
      legal: [8.5, 14],
      letter: [8.5, 11],
      a4: [8.27, 11.69],
      a3: [11.69, 16.54],
      tabloid: [11, 17],
    },
    [pa, pb] = PPR[S.paper] || PPR.legal,
    LS = S.ori !== "p",
    pw = LS ? Math.max(pa, pb) : Math.min(pa, pb),
    phh = LS ? Math.min(pa, pb) : Math.max(pa, pb),
    VW = Math.floor((pw - 0.5) * 96) - 10,
    VH = Math.floor((phh - 0.5) * 96) - 10;
  const st = document.createElement("style");
  st.id = "pgs";
  st.textContent = `@page{size:${pw}in ${phh}in;margin:.25in}`;
  document.head.append(st);
  /* rows */
  const rows = [];
  p.phases.forEach((h, pi) => {
    const ts = p.tasks.filter((t) => t.ph === h.id),
      no = pi + (p.z ? 0 : 1);
    rows.push({ k: "p", h, ts, no });
    ts.forEach((t, ti) => rows.push({ k: "t", t, h, no: no + "." + (ti + 1) }));
  });
  if (!rows.length) return;
  const BH = 46,
    TI = tiers(rs, n),
    HH = Math.max(30, TI.t.length * 14),
    TT = 24,
    R = rows.length,
    rh = Math.max(12, Math.min(26, (VH - BH - 2 * (HH + TT)) / (2 * R))),
    fs = Math.max(7, Math.min(11, rh * 0.5)),
    sc = fs / 12;
  /* info columns */
  const C = [
    ["Task", 250, "n"],
    ["Assigned", 92, "a"],
  ]
    .concat(
      PL
        ? [
            ["Plan Start", 80, "ps"],
            ["Plan D.", 44, "pd"],
            ["Var.", 62, "v"],
          ]
        : [],
    )
    .concat(
      AC
        ? [
            ["Act. Start", 80, "as"],
            ["Act. D.", 44, "ad"],
            ["Act. End", 80, "ae"],
          ]
        : [],
    )
    .concat([["%", 36, "pc"]]);
  /* Details uses the full paper width; the timeline keeps the task name and gives the rest to the bars */
  const raw = C.map((c) => c[1] * sc),
    cw = raw.map((w) => (w * VW) / raw.reduce((a, b) => a + b, 0)),
    NW = Math.min(cw[0], VW * 0.24),
    tw = VW - NW,
    dw = tw / n,
    scale = TI,
    tx = diff(rs, TD),
    tlp = tx >= 0 && tx < n ? `<div class="today" style="left:${pct(tx + 0.5, n)}%"></div>` : "";
  /* fill each sheet top to bottom: all Details rows, then all Visual Timeline rows */
  const chunks = [[]];
  let used = BH;
  ["d", "t"].forEach((sec) =>
    rows.forEach((r, i) => {
      let ch = chunks[chunks.length - 1];
      let head = i === 0 || !ch.length ? HH + TT : 0;
      if (used + head + rh > VH) {
        chunks.push((ch = []));
        used = BH;
        head = HH + TT;
      }
      if (head) ch.push({ sec, rows: [] });
      ch[ch.length - 1].rows.push(r);
      used += head + rh;
    }),
  );
  const T = chunks.length;
  const cell = (w, h, c) => `<div class="c ${c || ""}" style="width:${w}px">${h}</div>`;
  const info = (r) => {
    if (r.k === "p") {
      const ts = r.ts,
        gg = ts.length
          ? Math.round(ts.reduce((a, t) => a + t.days * t.pct, 0) / ts.reduce((a, t) => a + t.days, 0))
          : 0;
      return (
        cell(cw[0], `<b>${r.no}</b>&nbsp; ${esc(r.h.name)} <i class="pcp">${gg}%</i>`) +
        C.slice(1)
          .map((c, j) => cell(cw[j + 1], ""))
          .join("")
      );
    }
    const t = r.t,
      v = diff(pE(t), end(t)),
      V = {
        a: esc(t.asg || ""),
        ps: sd(pS(t)),
        pd: pD(t),
        v: v > 0 ? "+" + v + "d late" : v < 0 ? -v + "d early" : "On Plan",
        as: sd(t.start),
        ad: t.days,
        ae: sd(end(t)),
        pc: t.pct + "%",
      };
    return (
      cell(cw[0], `<span class="nn">${r.no}</span> ${esc(t.name)}`) +
      C.slice(1)
        .map((c, j) => cell(cw[j + 1], V[c[2]], c[2] === "v" && v > 0 ? "od" : ""))
        .join("")
    );
  };
  const sheet = (ch, ri) => {
    const sy = rh / 35,
      line = (r, inner) =>
        `<div class="r${r.k === "p" ? " ph" : ""}" style="height:${rh}px;line-height:${rh - 1}px">${inner}</div>`,
      block = (title, hdr, body, grid) =>
        `<h3 style="height:${TT}px">${title}</h3><div class="sec"><div class="hd" style="height:${HH}px">${hdr}</div>${body}${grid}</div>`,
      details = (b) =>
        block("Details", C.map((c, j) => cell(cw[j], c[0])).join(""), b.rows.map((r) => line(r, info(r))).join(""), ""),
      timeline = (b) => {
        const hdr =
            cell(NW, "Task") +
            `<div class="tc" style="width:${tw}px;height:${HH}px">${TI.t
              .map((row, k) =>
                row.map((c) => `<div class="wl" style="top:${(k * HH) / TI.t.length}px;height:${HH / TI.t.length}px;line-height:${HH / TI.t.length}px;left:${c.d0 * dw}px;width:${(c.d1 - c.d0) * dw}px">${c.label || ""}</div>`).join(""),
              )
              .join("")}${tx >= 0 && tx < n ? `<div class="tm" style="left:${tx * dw + dw / 2}px"></div>` : ""}</div>`,
          body = b.rows
            .map((r) => {
              const name =
                r.k === "p"
                  ? `<b>${r.no}</b>&nbsp; ${esc(r.h.name)}`
                  : `<span class="nn">${r.no}</span> ${esc(r.t.name)}`;
              return line(
                r,
                cell(NW, name) +
                  `<div class="tc" style="width:${tw}px;height:${rh}px"><div class="scl" style="width:${tw}px;--ky:${sy}">${r.k === "p" ? psum(r.ts, r.h, rs, n) : bars(r.t, r.h, rs, PL, n)}${tlp}</div></div>`,
              );
            })
            .join(""),
          grid = `<div class="gls">${[...scale.cells.map((c) => c.d0 * dw), tw].map((v) => `<div class="gl" style="left:${NW + v}px"></div>`).join("")}</div>`;
        return block("Visual Timeline", hdr, body, grid);
      };
    const sub =
      (T === 1 ? "Project Schedule · 1 page" : `Project Schedule · sheet ${ri + 1} of ${T}`) +
      `<span class="lgi"><i style="background:var(--ac)"></i>Actual</span><span class="lgi"><i style="background:#9aa4b5"></i>Planned</span><span class="lgi"><i style="background:#dc2626"></i>Beyond Plan</span><span class="lgi"><i style="background:#dc2626;width:2px"></i>Today</span>`;
    const lead = ri === 0,
      meta = lead
        ? `<div class="bm">${[
            ["Project ID", p.code],
            ["Client", p.client || "—"],
            ["Owner", p.owner || "—"],
            ["Status", stOf(p)],
            ["Due", fd(span(p)[1])],
            ["Progress", prog(p) + "%"],
            ["Printed", fd(TD)],
          ]
            .map(([a, b]) => `<span><small>${a}</small><b>${esc(b)}</b></span>`)
            .join("")}</div>`
        : "";
    const el = document.createElement("div");
    el.className = "sheet";
    el.style.cssText = `width:${VW}px;height:${VH}px;font-size:${fs}px`;
    el.innerHTML = `<div class="bn" style="height:${BH}px"><div>${lead ? `<h2>${esc(p.name)}</h2>` : ""}<small>${sub}</small></div>${meta}</div><div style="padding-top:${BH}px">${ch.map((b) => (b.sec === "d" ? details(b) : timeline(b))).join("")}</div>`;
    return el;
  };
  const pp = document.createElement("div");
  pp.id = "pp";
  let N = 0;
  chunks.forEach((ch, ri) => pp.append(sheet(ch, ri, ++N)));
  $("#app").append(pp);
  document.body.classList.add("printing");
}
document.addEventListener("change", (e) => {
  if (e.target.id === "paper") {
    S.paper = e.target.value;
    save();
  }
  if (e.target.id === "ori") {
    S.ori = e.target.value;
    save();
  }
});
addEventListener("beforeprint", () => fit(true));
addEventListener("afterprint", () => fit(false));
/* ======================================================================
   11. DRAG TO REORDER
   Phases and tasks in the Gantt table.
   ====================================================================== */

let DR = null;
const dRow = (e) => e.target.closest && e.target.closest("tr[data-t],tr[data-ph],tr[data-adds]");
document.addEventListener("dragstart", (e) => {
  const h = e.target.closest && e.target.closest(".dg");
  if (!h) return;
  DR = { k: h.dataset.dt ? "t" : "p", id: h.dataset.dt || h.dataset.dp };
  e.dataTransfer.setData("text/plain", "row");
  e.dataTransfer.effectAllowed = "move";
  const r = h.closest("tr");
  if (r) e.dataTransfer.setDragImage(r, 20, 10);
});
document.addEventListener("dragover", (e) => {
  if (!DR) return;
  const r = dRow(e);
  if (!r) return;
  e.preventDefault();
  document.querySelectorAll(".dov").forEach((x) => x.classList.remove("dov"));
  r.classList.add("dov");
});
document.addEventListener("dragend", () => {
  DR = null;
  document.querySelectorAll(".dov").forEach((x) => x.classList.remove("dov"));
});
document.addEventListener("drop", (e) => {
  if (!DR) return;
  const r = dRow(e),
    p = cur(),
    d = DR;
  DR = null;
  if (!r || !p) return;
  e.preventDefault();
  keep(() => {
    if (d.k === "t") {
      const t = p.tasks.find((x) => x.id === d.id);
      if (!t || r.dataset.t === d.id) return;
      p.tasks = p.tasks.filter((x) => x !== t);
      if (r.dataset.t) {
        const o = p.tasks.find((x) => x.id === r.dataset.t);
        t.ph = o.ph;
        p.tasks.splice(p.tasks.indexOf(o), 0, t);
      } else if (r.dataset.ph) {
        t.ph = r.dataset.ph;
        const i = p.tasks.findIndex((x) => x.ph === t.ph);
        i < 0 ? p.tasks.push(t) : p.tasks.splice(i, 0, t);
      } else {
        t.ph = r.dataset.adds;
        const i = p.tasks.map((x) => x.ph).lastIndexOf(t.ph);
        i < 0 ? p.tasks.push(t) : p.tasks.splice(i + 1, 0, t);
      }
    } else {
      const tid = r.dataset.ph || r.dataset.adds || (p.tasks.find((x) => x.id === r.dataset.t) || {}).ph;
      if (!tid || tid === d.id) return;
      const ph = p.phases.find((x) => x.id === d.id);
      p.phases = p.phases.filter((x) => x !== ph);
      const i = p.phases.findIndex((x) => x.id === tid);
      p.phases.splice(r.dataset.ph ? i : i + 1, 0, ph);
    }
    save();
  });
});
/* ======================================================================
   12. NEW PROJECT DIALOG
   ====================================================================== */

const ids = ["tpl", "name", "code", "start", "client", "ctype", "owner", "pri"],
  fv = (k) => $("#f_" + k).value.trim();
function fillTpl() {
  $("#f_tpl").innerHTML =
    '<option value="">Blank Project</option>' +
    TPLS.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
  $("#f_tplw").hidden = !TPLS.length;
}
fillTpl();
$("#f_ctype").innerHTML = opts(CT, "Commercial");
$("#f_pri").innerHTML = opts(PRI, "Medium");
$("#newb").onclick = () => $("#newb").__o();
document.addEventListener("click", (e) => {
  if (e.target.id === "newb2" || e.target.id === "addp") $("#newb").__o();
});
$("#newb").__o = () => {
  fillTpl();
  $("#f_tpl").value = "";
  ids.forEach((k) => {
    if (!["tpl", "ctype", "pri"].includes(k)) $("#f_" + k).value = "";
  });
  $("#f_start").value = TD;
  $("#modal").classList.add("on");
  $("#f_name").focus();
};
$("#cancel").onclick = () => $("#modal").classList.remove("on");
addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    gpClose(1);
    $("#modal").classList.remove("on");
  }
});
$("#modal").addEventListener("click", (e) => {
  if (e.target.id === "modal") $("#modal").classList.remove("on");
});
$("#create").onclick = () => {
  if (!fv("name")) {
    alert("Please enter a project name.");
    return;
  }
  const p = mk(
    {
      name: fv("name"),
      code: fv("code") || nextCode(),
      client: fv("client"),
      ctype: fv("ctype"),
      owner: fv("owner"),
      pri: fv("pri"),
      start: fv("start") || TD,
    },
    (TPLS.find((x) => x.id === fv("tpl")) || {}).data || null,
  );
  S.projects.unshift(p);
  S.open = p.id;
  S.view = "detail";
  S.tab = "gantt";
  save();
  $("#modal").classList.remove("on");
  render();
};
/* ======================================================================
   13. START-UP
   ====================================================================== */

/* first render() is called by auth.js after sign-in */

/* World Map: place search, partners */
(function () {
  let t;
  const target = (p, key) => (key === "p" ? p : (p.partners || []).find((x) => x.id === key));
  document.addEventListener("input", (e) => {
    const inp = e.target.closest && e.target.closest(".pk input");
    if (!inp || !window.WMap) return;
    clearTimeout(t);
    t = setTimeout(async () => {
      const box = inp.parentElement.querySelector(".pkr"),
        list = await WMap.search(inp.value);
      inp._res = list;
      box.innerHTML = list.length ? list.map((c, i) => `<button data-pick="${i}">${esc(c.n)}<span>${esc(c.c)}</span></button>`).join("") : inp.value.trim().length > 1 ? '<em class="none">No city found</em>' : "";
    }, 160);
  });
  document.addEventListener("click", (e) => {
    const p = S.projects.find((x) => x.id === S.open),
      T = e.target.closest ? e.target : null;
    if (!T || !p) return;
    const pick = T.closest("[data-pick]");
    if (pick) {
      const pk = pick.closest(".pk"),
        c = pk.querySelector("input")._res[+pick.dataset.pick],
        o = target(p, pk.dataset.pk);
      if (o) {
        o.loc = { n: c.n, c: c.c, lat: c.lat, lng: c.lng };
        save();
        render();
      }
    } else if (T.closest("[data-lx]")) {
      const o = target(p, T.closest("[data-lx]").dataset.lx);
      if (o) {
        delete o.loc;
        save();
        render();
      }
    } else if (T.closest("[data-addpt]")) {
      (p.partners = p.partners || []).push({ id: uid(), name: "", kind: "Foreign" });
      save();
      render();
    } else if (T.closest("[data-delpt]")) {
      p.partners = (p.partners || []).filter((x) => x.id !== T.closest("[data-delpt]").dataset.delpt);
      save();
      render();
    }
  });
  document.addEventListener("change", (e) => {
    const el = e.target,
      p = S.projects.find((x) => x.id === S.open);
    if (!p || !el.dataset || el.dataset.pt === undefined) return;
    const o = (p.partners || []).find((x) => x.id === el.dataset.id);
    if (o) {
      o[el.dataset.pt] = el.value;
      save();
    }
  });
})();

/* ---------- World Map module (data files are loaded from the worldmap folder when the map is first opened) ---------- */
/* Taskflow World Map: a globe and a flat map showing project and business-partner locations.
   Loads its map data on first use: d3 (drawing), countries (shapes) and, only when a place is searched, cities. */
(function () {
  const HERE = (document.currentScript && document.currentScript.src.replace(/[^/]*$/, "")) || "";
  /* data files are looked for in a "worldmap" folder first, then next to index.html */
  const BASES = [HERE + "worldmap/", HERE],
    done = {};
  const tryLoad = (src) =>
    new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = ok;
      s.onerror = () => {
        s.remove();
        no(new Error(src));
      };
      document.head.append(s);
    });
  const load = (f) =>
    (done[f] =
      done[f] ||
      (async () => {
        let last;
        for (const b of BASES) {
          try {
            return await tryLoad(b + f);
          } catch (e) {
            last = e;
          }
        }
        throw new Error(BASES.map((b) => b + f).join(" or "));
      })());
  const plain = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  /* ---------- place search (cities list is loaded only when someone searches) ---------- */
  let places = null;
  async function search(q) {
    q = plain(q.trim());
    if (q.length < 2) return [];
    await load("cities.js");
    if (!places) {
      let names;
      try {
        names = new Intl.DisplayNames(["en"], { type: "region" });
      } catch (e) {}
      const cn = (c) => (names && names.of(c)) || c;
      places = CITIES.major
        .map((c) => ({ n: c[0], c: c[1], lat: c[3], lng: c[4], pop: c[2], k: plain(c[0]) }))
        .concat(CITIES.all.map((c) => ({ n: c[0], c: cn(c[1]), lat: c[2], lng: c[3], pop: 0, k: plain(c[0]) })));
    }
    const hit = places.filter((c) => c.k.startsWith(q));
    hit.sort((a, b) => b.pop - a.pop || a.n.length - b.n.length);
    const seen = new Set();
    return hit
      .filter((c) => {
        const k = c.n + "|" + c.c;
        return seen.has(k) ? false : (seen.add(k), true);
      })
      .slice(0, 8)
      .map(({ n, c, lat, lng }) => ({ n, c, lat, lng }));
  }

  /* ---------- status colours ---------- */
  const COL = { future: "#8b5cf6", ongoing: "#3b82f6", complete: "#22c55e", foreign: "#f97316", local: "#14b8a6" };
  const LAB = { future: "Future", ongoing: "Ongoing", complete: "Complete", foreign: "Foreign partners", local: "Local partners" };
  const dark = () => {
    const t = document.documentElement.dataset.theme;
    return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  };
  const PAL = () =>
    dark()
      ? { sea0: "#0e2038", sea1: "#07111f", land: "#1d3150", edge: "#3a557f", grid: "rgba(150,180,230,.07)", glow: "rgba(90,150,255,.35)", bg: "#08101d", text: "#e5ecf8" }
      : { sea0: "#cfe4f7", sea1: "#9cc4e8", land: "#f6f3ec", edge: "#b5c3d4", grid: "rgba(255,255,255,.45)", glow: "rgba(70,130,220,.28)", bg: "#eaf2fb", text: "#12233f" };

  let cur = null; /* the map that is on screen */
  function destroy() {
    if (cur) cur.stop();
    cur = null;
  }

  async function mount(host, items) {
    destroy();
    host.innerHTML = `<div class="wm"><div class="wm-stage"><canvas class="wm-b"></canvas><canvas class="wm-t"></canvas>
      <div class="wm-bar"><div class="wm-seg"><button data-m="globe" class="on">Globe</button><button data-m="flat">Flat map</button></div>
      <div class="wm-chips"></div></div>
      <div class="wm-zoom"><button data-z="in" title="Zoom in">+</button><button data-z="out" title="Zoom out">−</button><button data-z="fit" title="Show all">⤢</button><button data-z="spin" title="Auto-rotate" class="on">⟳</button></div>
      <div class="wm-tip"></div><div class="wm-card" hidden></div><div class="wm-load">Loading map…</div></div>
      <aside class="wm-list"></aside></div>`;
    const $ = (s) => host.querySelector(s),
      stage = $(".wm-stage"),
      cb = $(".wm-b"),
      ct = $(".wm-t"),
      xb = cb.getContext("2d", { alpha: false }),
      xt = ct.getContext("2d"),
      tip = $(".wm-tip"),
      card = $(".wm-card");
    try {
      await load("d3.min.js");
      await load("countries.js");
    } catch (e) {
      $(".wm-load").innerHTML = `<div class="wm-err"><b>The map data could not be loaded.</b><p>Not found: <code>${esc(e.message)}</code></p><p>Keep countries.js, cities.js and d3.min.js next to index.html (or inside a <b>worldmap</b> folder), then reload the page.</p></div>`;
      return;
    }
    if (!host.isConnected) return;
    $(".wm-load").remove();

    /* shapes: d3 needs a particular ring direction, and every country gets a bounding circle for culling */
    const land = COUNTRIES.features;
    if (!land[0].center)
      land.forEach((f) => {
        const g = f.geometry;
        for (const rings of g.type === "Polygon" ? [g.coordinates] : g.coordinates) {
          if (d3.geoArea({ type: "Polygon", coordinates: [rings[0]] }) > 2 * Math.PI) rings.forEach((r) => r.reverse());
          for (let i = 1; i < rings.length; i++) if (d3.geoArea({ type: "Polygon", coordinates: [rings[i]] }) < 2 * Math.PI) rings[i].reverse();
        }
        const b = d3.geoBounds(f);
        f.center = d3.geoCentroid(f);
        f.radius = Math.max(...[b[0], b[1], [b[0][0], b[1][1]], [b[1][0], b[0][1]]].map((c) => d3.geoDistance(f.center, c)));
      });

    /* a thinned copy of the shapes (about a tenth of the points) that is drawn while the map is moving, so dragging, zooming and spinning stay smooth;
       the full-detail shapes are drawn again as soon as the movement stops */
    if (!COUNTRIES.lite) {
      const thin = (ring, min) => {
        const out = [ring[0]];
        for (let i = 1; i < ring.length - 1; i++) {
          const q = out[out.length - 1];
          if (Math.abs(ring[i][0] - q[0]) + Math.abs(ring[i][1] - q[1]) >= min) out.push(ring[i]);
        }
        out.push(ring[ring.length - 1]);
        return out;
      };
      COUNTRIES.lite = land.map((f) => {
        if (f.center[1] < -60 || f.radius > 0.9) return f; /* polar and very large shapes are kept as they are */
        const g = f.geometry,
          polys = (g.type === "Polygon" ? [g.coordinates] : g.coordinates)
            .map((rings) => {
              const o = thin(rings[0], 0.35),
                area = (r) => d3.geoArea({ type: "Polygon", coordinates: [r] });
              /* a thinned ring that collapsed into a line would fill the whole sphere, so those are left out */
              if (o.length < 5 || area(o) > area(rings[0]) * 3 + 0.0005) return null;
              return [o, ...rings.slice(1).map((r) => thin(r, 0.35)).filter((r) => r.length >= 5 && area(r) < 2 * Math.PI)];
            })
            .filter(Boolean);
        return { type: "Feature", center: f.center, radius: f.radius, geometry: { type: "MultiPolygon", coordinates: polys } };
      });
    }
    const lite = COUNTRIES.lite;

    /* ---------- state ---------- */
    const on = { future: true, ongoing: true, complete: true, foreign: true, local: true, links: true };
    let mode = "globe",
      k = 1.4,
      rot = [-121, -12],
      pan = [0, 0],
      W = 0,
      H = 0,
      spin = true,
      sel = null,
      hov = null,
      hits = [],
      dirty = true,
      raf = 0,
      fly = null,
      moving = false,
      moveT = 0,
      topDirty = false,
      pal = PAL();
    const gp = d3.geoOrthographic().clipAngle(90).precision(0.5),
      fp = d3.geoNaturalEarth1().precision(0.5),
      pathB = d3.geoPath(gp, xb),
      pathBF = d3.geoPath(fp, xb),
      pathT = d3.geoPath(gp, xt),
      pathTF = d3.geoPath(fp, xt);
    const GRAT = d3.geoGraticule10();
    let base = 100;
    const proj = () => (mode === "globe" ? gp : fp);
    const place = () => {
      if (mode === "globe") gp.rotate(rot).scale(Math.min(W, H) * 0.44 * k).translate([W / 2, H / 2]);
      else fp.scale(base * k).translate([W / 2 + pan[0], H / 2 + pan[1]]);
    };
    const vis = () => items.filter((i) => on[i.g]);
    const shown = () => {
      const s = new Set(vis().map((i) => i.id));
      return s;
    };

    /* ---------- sizing ---------- */
    function size() {
      const r = stage.getBoundingClientRect(),
        d = Math.min(devicePixelRatio || 1, 2);
      W = Math.max(300, r.width);
      H = Math.max(300, r.height);
      [cb, ct].forEach((c) => {
        c.width = W * d;
        c.height = H * d;
        c.style.width = W + "px";
        c.style.height = H + "px";
      });
      xb.setTransform(d, 0, 0, d, 0, 0);
      xt.setTransform(d, 0, 0, d, 0, 0);
      fp.fitSize([W, H], { type: "Sphere" });
      base = fp.scale();
      dirty = true;
    }

    /* ---------- drawing: base layer (sea, land) and top layer (links, markers) ---------- */
    function drawBase() {
      place();
      pal = PAL();
      xb.clearRect(0, 0, W, H);
      const globe = mode === "globe",
        path = globe ? pathB : pathBF,
        sphere = { type: "Sphere" },
        fast = (moving || fly || (spin && globe && !hov && !sel)) && k < 4;
      gp.precision(fast ? 2 : 0.5);
      fp.precision(fast ? 2 : 0.5);
      xb.fillStyle = pal.bg;
      xb.fillRect(0, 0, W, H);
      if (globe) {
        const R = gp.scale(),
          cx = W / 2,
          cy = H / 2,
          g = xb.createRadialGradient(cx, cy, R * 0.97, cx, cy, R * 1.14);
        g.addColorStop(0, pal.glow);
        g.addColorStop(1, "rgba(0,0,0,0)");
        xb.fillStyle = g;
        xb.beginPath();
        xb.arc(cx, cy, R * 1.14, 0, 2 * Math.PI);
        xb.fill();
      }
      const sea = xb.createLinearGradient(0, 0, 0, H);
      sea.addColorStop(0, pal.sea0);
      sea.addColorStop(1, pal.sea1);
      xb.beginPath();
      path(sphere);
      xb.fillStyle = sea;
      xb.fill();
      if (!fast) {
        xb.beginPath();
        path(GRAT);
        xb.strokeStyle = pal.grid;
        xb.lineWidth = 0.6;
        xb.stroke();
      }
      const c = [-rot[0], -rot[1]],
        reach = globe ? Math.PI / 2 + 0.1 : 99;
      xb.beginPath();
      for (const f of fast ? lite : land) if (!globe || d3.geoDistance(c, f.center) < reach + f.radius) path(f);
      xb.fillStyle = pal.land;
      xb.fill();
      xb.strokeStyle = pal.edge;
      xb.lineWidth = 0.6;
      xb.stroke();
      if (globe) {
        const R = gp.scale(),
          cx = W / 2,
          cy = H / 2,
          sh = xb.createRadialGradient(cx - R * 0.4, cy - R * 0.45, R * 0.1, cx, cy, R * 1.02);
        sh.addColorStop(0, "rgba(255,255,255,.22)");
        sh.addColorStop(0.55, "rgba(255,255,255,0)");
        sh.addColorStop(1, dark() ? "rgba(0,0,20,.45)" : "rgba(10,30,80,.22)");
        xb.beginPath();
        path(sphere);
        xb.fillStyle = sh;
        xb.fill();
      }
    }
    const lonlat = (i) => [i.lng, i.lat];
    function drawTop(t) {
      place();
      xt.clearRect(0, 0, W, H);
      const globe = mode === "globe",
        path = globe ? pathT : pathTF,
        P = proj(),
        c = [-rot[0], -rot[1]],
        ok = shown();
      /* links between a project and its partners */
      if (on.links) {
        items.forEach((i) => {
          if (i.kind !== "project" || !ok.has(i.id)) return;
          (i.links || []).forEach((id) => {
            const o = items.find((x) => x.id === id);
            if (!o || !ok.has(o.id)) return;
            const hot = sel && (sel.id === i.id || sel.id === o.id);
            if (sel && !hot) return;
            xt.beginPath();
            path({ type: "LineString", coordinates: [lonlat(i), lonlat(o)] });
            xt.strokeStyle = COL[o.g];
            xt.globalAlpha = hot ? 0.95 : 0.4;
            xt.lineWidth = hot ? 1.8 : 1;
            xt.setLineDash(hot ? [] : [4, 4]);
            xt.stroke();
          });
        });
        xt.setLineDash([]);
        xt.globalAlpha = 1;
      }
      /* markers; several at one place fan out around it */
      const groups = {};
      hits = [];
      vis().forEach((i) => {
        if (globe && d3.geoDistance(lonlat(i), c) > Math.PI / 2 - 0.02) return;
        const p = P(lonlat(i));
        if (!p || p[0] < -20 || p[1] < -20 || p[0] > W + 20 || p[1] > H + 20) return;
        (groups[Math.round(p[0] / 12) + "," + Math.round(p[1] / 12)] ||= []).push({ i, p });
      });
      /* our office in Taguig City */
      if (!globe || d3.geoDistance(TAGUIG, c) < Math.PI / 2 - 0.02) {
        const o = P(TAGUIG);
        if (o && o[0] > -20 && o[0] < W + 20 && o[1] > -20 && o[1] < H + 20) {
          xt.beginPath();
          xt.arc(o[0], o[1], 9, 0, 2 * Math.PI);
          xt.fillStyle = "rgba(14,24,48,.9)";
          xt.fill();
          xt.lineWidth = 2;
          xt.strokeStyle = "#fff";
          xt.stroke();
          xt.fillStyle = "#fff";
          xt.beginPath();
          xt.moveTo(o[0], o[1] - 4.5);
          xt.lineTo(o[0] + 4.5, o[1] + 3.5);
          xt.lineTo(o[0] - 4.5, o[1] + 3.5);
          xt.closePath();
          xt.fill();
          if (k >= 2) {
            xt.font = "600 11px Inter, system-ui, sans-serif";
            xt.textAlign = "left";
            xt.fillStyle = pal.text;
            xt.fillText("Our office · Taguig", o[0] + 14, o[1] + 4);
          }
        }
      }
      Object.values(groups).forEach((g) =>
        g.forEach((m, n) => {
          let [x, y] = m.p;
          if (g.length > 1) {
            const a = (2 * Math.PI * n) / g.length - Math.PI / 2;
            x += Math.cos(a) * 11;
            y += Math.sin(a) * 11;
          }
          m.x = x;
          m.y = y;
        }),
      );
      const flat = Object.values(groups).flat();
      flat.sort((a, b) => (sel && a.i.id === sel.id ? 1 : 0) - (sel && b.i.id === sel.id ? 1 : 0) || a.y - b.y);
      flat.forEach(({ i, x, y }) => {
        const col = COL[i.g],
          isSel = sel && sel.id === i.id,
          isHov = hov && hov.id === i.id,
          r = i.kind === "project" ? 7 : 6;
        if (i.g === "ongoing" || isSel) {
          const ph = ((t / 1400 + (i.lat * 7 + i.lng) / 50) % 1 + 1) % 1;
          xt.beginPath();
          xt.arc(x, y, r + 3 + ph * 12, 0, 2 * Math.PI);
          xt.strokeStyle = col;
          xt.globalAlpha = (1 - ph) * 0.55;
          xt.lineWidth = 1.5;
          xt.stroke();
          xt.globalAlpha = 1;
        }
        xt.save();
        xt.beginPath();
        if (i.kind === "project") xt.arc(x, y, r + (isSel || isHov ? 2 : 0), 0, 2 * Math.PI);
        else {
          const s = r + 1 + (isSel || isHov ? 2 : 0);
          xt.moveTo(x, y - s - 1);
          xt.lineTo(x + s + 1, y);
          xt.lineTo(x, y + s + 1);
          xt.lineTo(x - s - 1, y);
          xt.closePath();
        }
        xt.fillStyle = col;
        xt.fill();
        xt.restore();
        xt.lineWidth = 2;
        xt.strokeStyle = "#fff";
        xt.stroke();
        hits.push({ i, x, y, r: r + 5 });
        if (isSel || isHov || (k >= 3.5 && i.kind === "project")) {
          xt.font = "600 11px Inter, system-ui, sans-serif";
          const w = xt.measureText(i.name).width + 12;
          xt.fillStyle = dark() ? "rgba(10,20,40,.92)" : "rgba(255,255,255,.95)";
          xt.beginPath();
          xt.roundRect(x - w / 2, y - r - 28, w, 20, 6);
          xt.fill();
          xt.fillStyle = pal.text;
          xt.textAlign = "center";
          xt.fillText(i.name, x, y - r - 14);
        }
      });
    }

    /* ---------- animation loop: redraws only when something changed or markers are pulsing ---------- */
    const pulsing = () => items.some((i) => i.g === "ongoing" && on.ongoing) || sel;
    function frame(t) {
      raf = requestAnimationFrame(frame);
      if (fly) {
        const u = Math.min(1, (t - fly.t0) / fly.ms),
          e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        fly.step(e);
        if (u >= 1) fly = null;
        dirty = true;
      } else if (spin && mode === "globe" && !hov && !sel) {
        if (t - (frame.s || 0) > 32) {
          rot = [rot[0] + 0.12, rot[1]];
          dirty = true;
          frame.s = t;
        }
      }
      if (dirty) {
        drawBase();
        dirty = false;
        drawTop(t);
      } else if (topDirty || (pulsing() && t - (frame.l || 0) > 33)) {
        topDirty = false;
        drawTop(t);
      }
      if (dirty === false) frame.l = t;
    }

    /* ---------- moving the view ---------- */
    const mv = () => {
      dirty = true;
      fly = null;
      moving = true;
      clearTimeout(moveT);
      moveT = setTimeout(() => {
        moving = false;
        dirty = true;
      }, 160);
    };
    function flyTo(it, zoom) {
      const r0 = rot.slice(),
        k0 = k,
        p0 = pan.slice();
      const k1 = zoom || Math.max(k, mode === "globe" ? 2.4 : 2.2);
      if (mode === "globe") {
        const r1 = [-it.lng, -it.lat],
          ir = d3.interpolate(r0, r1),
          ik = d3.interpolate(k0, k1);
        fly = { t0: performance.now(), ms: 900, step: (e) => ((rot = ir(e)), (k = ik(e))) };
      } else {
        fp.scale(base * k1).translate([W / 2, H / 2]);
        const q = fp([it.lng, it.lat]),
          p1 = [W / 2 - q[0], H / 2 - q[1]],
          ip = d3.interpolate(p0, p1),
          ik = d3.interpolate(k0, k1);
        fly = { t0: performance.now(), ms: 900, step: (e) => ((pan = ip(e)), (k = ik(e))) };
      }
      spin = false;
      $('[data-z="spin"]').classList.remove("on");
    }
    /* the map opens on our office in Taguig City */
    const TAGUIG = [121.0509, 14.5176];
    function home() {
      pan = [0, 0];
      if (mode === "globe") {
        k = 2.6;
        rot = [-TAGUIG[0], -TAGUIG[1]];
      } else {
        k = 2.6;
        fp.scale(base * k).translate([W / 2, H / 2]);
        const q = fp(TAGUIG);
        pan = [W / 2 - q[0], H / 2 - q[1]];
      }
      dirty = true;
    }
    function fit() {
      const v = vis();
      if (!v.length) return;
      const mp = { type: "MultiPoint", coordinates: v.map(lonlat) },
        ctr = d3.geoCentroid(mp),
        far = Math.max(...v.map((i) => d3.geoDistance(ctr, lonlat(i)))),
        k1 = Math.max(1, Math.min(mode === "globe" ? 5 : 6, 1.25 / (far + 0.25))),
        world = far > 1.1; /* items spread over the world: show everything instead of centering on their middle */
      const r0 = rot.slice(),
        kk = k,
        p0 = pan.slice();
      let r1 = [-ctr[0], -ctr[1]],
        p1 = [0, 0];
      if (mode === "flat" && !world) {
        fp.scale(base * k1).translate([W / 2, H / 2]);
        const q = fp(ctr);
        p1 = [W / 2 - q[0], H / 2 - q[1]];
      }
      const ir = d3.interpolate(r0, r1),
        ip = d3.interpolate(p0, p1),
        ik = d3.interpolate(kk, world && mode === "flat" ? 1 : k1);
      fly = { t0: performance.now(), ms: 800, step: (e) => ((rot = ir(e)), (pan = ip(e)), (k = ik(e))) };
    }
    function zoom(f, x, y) {
      const k1 = Math.max(mode === "globe" ? 0.8 : 1, Math.min(60, k * f));
      if (mode === "flat" && x != null) {
        place();
        const g = fp.invert([x, y]);
        k = k1;
        place();
        const q = fp(g);
        pan = [pan[0] + x - q[0], pan[1] + y - q[1]];
      } else k = k1;
      mv();
    }

    /* ---------- pointer input ---------- */
    const ptr = new Map();
    let moved = 0;
    const at = (e) => {
      const r = ct.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const hitAt = (x, y) => hits.slice().reverse().find((h) => Math.hypot(h.x - x, h.y - y) < h.r)?.i || null;
    ct.addEventListener("pointerdown", (e) => {
      ct.setPointerCapture(e.pointerId);
      ptr.set(e.pointerId, at(e));
      moved = 0;
      spin = false;
      $('[data-z="spin"]').classList.remove("on");
    });
    ct.addEventListener("pointermove", (e) => {
      const now = at(e),
        old = ptr.get(e.pointerId);
      if (!old) {
        const h = hitAt(...now);
        if (h !== hov) {
          hov = h;
          ct.style.cursor = h ? "pointer" : "grab";
          topDirty = true;
        }
        if (h) {
          tip.innerHTML = `<b>${esc(h.name)}</b><span>${esc(h.sub)}</span>`;
          tip.style.display = "block";
          tip.style.left = Math.min(W - 230, now[0] + 14) + "px";
          tip.style.top = Math.max(8, now[1] - 8) + "px";
        } else tip.style.display = "none";
        return;
      }
      moved += Math.abs(now[0] - old[0]) + Math.abs(now[1] - old[1]);
      if (ptr.size === 2) {
        const o = [...ptr].find(([id]) => id !== e.pointerId)[1];
        zoom(Math.hypot(now[0] - o[0], now[1] - o[1]) / (Math.hypot(old[0] - o[0], old[1] - o[1]) || 1), (now[0] + o[0]) / 2, (now[1] + o[1]) / 2);
      } else if (mode === "globe") {
        const s = 57.3 / gp.scale();
        rot = [rot[0] + (now[0] - old[0]) * s, Math.max(-90, Math.min(90, rot[1] - (now[1] - old[1]) * s))];
        mv();
      } else {
        pan = [pan[0] + now[0] - old[0], pan[1] + now[1] - old[1]];
        mv();
      }
      ptr.set(e.pointerId, now);
      tip.style.display = "none";
    });
    const up = (e) => {
      if (ptr.has(e.pointerId) && moved < 5) pick(hitAt(...at(e)));
      ptr.delete(e.pointerId);
    };
    ct.addEventListener("pointerup", up);
    ct.addEventListener("pointercancel", (e) => ptr.delete(e.pointerId));
    ct.addEventListener("pointerleave", () => {
      hov = null;
      tip.style.display = "none";
      dirty = true;
    });
    ct.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        zoom(Math.exp(-e.deltaY * 0.0016), ...at(e));
      },
      { passive: false },
    );

    /* ---------- side list, filter chips and the details card ---------- */
    function pick(it) {
      sel = it;
      dirty = true;
      if (it) flyTo(it);
      showCard();
      paintList();
    }
    function showCard() {
      if (!sel) return (card.hidden = true);
      const i = sel;
      card.hidden = false;
      card.innerHTML =
        `<button class="x" data-x title="Close">×</button><span class="wtg" style="--c:${COL[i.g]}">${i.kind === "project" ? LAB[i.g] + " project" : LAB[i.g].replace(" partners", " partner")}</span><h4>${esc(i.name)}</h4><p>${esc(i.place)}</p>` +
        (i.kind === "project"
          ? `<div class="pb"><i style="width:${i.pct}%;background:${COL[i.g]}"></i></div><p class="sm">${i.pct}% complete · ${esc(i.owner || "No owner")}${i.client ? " · " + esc(i.client) : ""}</p><p class="sm">${esc(i.dates)}</p><button class="go" data-o="${esc(i.pid)}">Open project</button>` +
            (i.partnerNames.length ? `<p class="sm"><b>Partners:</b> ${i.partnerNames.map(esc).join(", ")}</p>` : "")
          : `<p class="sm"><b>Projects:</b></p>${i.projs.map((p) => `<button class="lk" data-o="${esc(p.id)}">${esc(p.name)}</button>`).join("")}`);
    }
    function paintChips() {
      const n = (g) => items.filter((i) => i.g === g).length;
      $(".wm-chips").innerHTML =
        ["future", "ongoing", "complete", "foreign", "local"]
          .map((g) => `<button data-g="${g}" class="${on[g] ? "on" : ""}" style="--c:${COL[g]}"><i class="${g === "foreign" || g === "local" ? "dm" : ""}"></i>${LAB[g]} <b>${n(g)}</b></button>`)
          .join("") + `<button data-g="links" class="lnk ${on.links ? "on" : ""}">Links</button>`;
    }
    function paintList() {
      const v = vis(),
        sec = (t, kind) => {
          const a = v.filter((i) => i.kind === kind);
          return a.length
            ? `<h5>${t} <b>${a.length}</b></h5>` +
                a.map((i) => `<button data-i="${esc(i.id)}" class="${sel && sel.id === i.id ? "on" : ""}"><i class="${kind === "partner" ? "dm" : ""}" style="--c:${COL[i.g]}"></i><span><b>${esc(i.name)}</b><em>${esc(i.place)}</em></span></button>`).join("")
            : "";
        };
      $(".wm-list").innerHTML = sec("Projects", "project") + sec("Business partners", "partner") || '<p class="emp">Nothing to show with the current filters.</p>';
    }
    host.querySelector(".wm").addEventListener("click", (e) => {
      const t = e.target.closest("button");
      if (!t) return;
      if (t.dataset.m) {
        mode = t.dataset.m;
        host.querySelectorAll(".wm-seg button").forEach((b) => b.classList.toggle("on", b === t));
        home();
      } else if (t.dataset.g) {
        on[t.dataset.g] = !on[t.dataset.g];
        if (sel && !on[sel.g]) sel = null;
        paintChips();
        paintList();
        showCard();
        dirty = true;
      } else if (t.dataset.z) {
        const z = t.dataset.z;
        if (z === "in") zoom(1.5, W / 2, H / 2);
        else if (z === "out") zoom(1 / 1.5, W / 2, H / 2);
        else if (z === "fit") fit();
        else {
          spin = !spin;
          t.classList.toggle("on", spin);
        }
      } else if (t.dataset.i) pick(items.find((i) => i.id === t.dataset.i));
      else if (t.dataset.x !== undefined) pick(null);
    });

    /* ---------- go ---------- */
    const ro = new ResizeObserver(() => size());
    ro.observe(stage);
    const mo = new MutationObserver(() => (dirty = true));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    size();
    paintChips();
    paintList();
    home();
    spin = false;
    $('[data-z="spin"]').classList.remove("on");
    raf = requestAnimationFrame(frame);
    cur = {
      stop() {
        cancelAnimationFrame(raf);
        ro.disconnect();
        mo.disconnect();
      },
    };
  }
  window.WMap = { mount, destroy, search };
})();

/* ---------- sidebar rail: show an icon's name when the pointer is over it ---------- */
(function () {
  const tip = document.createElement("div");
  tip.id = "rtip";
  document.body.append(tip);
  const rail = () => matchMedia("(min-width:801px)").matches && !document.body.classList.contains("sb-open"),
    pick = "#sidebar a, #sidebar button, #sidebar .uc",
    hide = () => tip.classList.remove("on"),
    show = (e) => {
      const el = e.target.closest && e.target.closest(pick);
      if (!el || !rail()) return hide();
      const t = ((el.querySelector("span, b") || {}).textContent || el.title || el.getAttribute("aria-label") || "").trim();
      if (!t) return hide();
      const r = el.getBoundingClientRect();
      tip.textContent = t;
      tip.style.left = r.right + 10 + "px";
      tip.style.top = r.top + r.height / 2 + "px";
      tip.classList.add("on");
    };
  document.addEventListener("mouseover", show);
  document.addEventListener("focusin", show);
  document.addEventListener("mouseout", (e) => {
    if (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest(pick)) hide();
  });
  document.addEventListener("focusout", hide);
  document.addEventListener("click", hide);
})();

/* ---------- sidebar: round button on its edge hides or reveals the labels ---------- */
(function () {
  const sb = document.getElementById("sidebar");
  if (!sb) return;
  const b = document.createElement("button");
  b.id = "rtog";
  b.type = "button";
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  sb.append(b);
  const set = (open) => {
    document.body.classList.toggle("sb-open", open);
    b.setAttribute("aria-label", open ? "Hide sidebar labels" : "Show sidebar labels");
    b.setAttribute("aria-expanded", open);
    if (typeof navIndicator === "function") {
      navIndicator();
      setTimeout(navIndicator, 260);
    }
    try {
      localStorage.setItem("tf_sb", open ? "1" : "0");
    } catch (e) {}
  };
  let saved = "0";
  try {
    saved = localStorage.getItem("tf_sb") || "0";
  } catch (e) {}
  set(saved === "1");
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    set(!document.body.classList.contains("sb-open"));
  });
})();
