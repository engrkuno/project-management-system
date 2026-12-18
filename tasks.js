/* Taskflow — workspace views (tasks.js)
 *
 * Loaded after script.js and before auth.js. Adds the "task board" side of the app:
 *   1. Data helpers          statuses, colours, estimates, due text
 *   2. My Work               table view (grouped) and Kanban board across all projects
 *   3. Planner               day columns + waiting list, drag a task to a day to schedule it
 *   4. Task drawer           details, subtasks, description, comments
 *   5. Add New               new task dialog and the "+ Add New" menu
 *   6. Notifications         the bell in the top bar (saved notifications + your due/overdue tasks)
 *   7. Events                one delegated listener per event type
 *
 * The project page's Board tab uses wxBoard() below, so there is only one Kanban in the app.
 * The team list (window.TFX) and notification storage live in auth.js.
 *
 * New task fields (type, priority, estimate, description, subtasks, comments, waiting-list flag) are stored
 * in the task's `extra` JSON, so no database change is needed.
 */

/* ======================================================================
   1. DATA HELPERS
   ====================================================================== */
const WXP = ["#b7e1f9", "#f4c3bf", "#e9b4e0", "#c5f6fd", "#fbd9b1", "#c8f0d3", "#d9ccf5"],
  WXT = { operational: 0, design: 1, marketing: 2, development: 3, meeting: 4, qa: 5, research: 6 },
  TSTAT = [
    ["New Task", (t) => t.pct === 0 && t.start <= TD],
    ["Scheduled", (t) => t.pct === 0 && t.start > TD],
    ["In Progress", (t) => t.pct > 0 && t.pct < 100],
    ["Completed", (t) => t.pct >= 100],
  ],
  PRIOS = ["Low", "Normal", "High", "Urgent"];
const wxAll = () => S.projects.flatMap((p) => p.tasks.map((t) => ({ p, t })));
const wxFind = (id) => {
  for (const p of S.projects) {
    const t = p.tasks.find((x) => x.id === id);
    if (t) return { p, t };
  }
  return null;
};
const wxStat = (t) => (TSTAT.find(([, f]) => f(t)) || TSTAT[0])[0];
const typeCol = (t) => {
  const k = (t.type || "").trim().toLowerCase();
  if (!k) return WXP[0];
  if (k in WXT) return WXP[WXT[k]];
  let h = 0;
  for (const c of k) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return WXP[h % WXP.length];
};
const fmtH = (h) => (+h > 0 ? `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}h` : "");
const fmtHM = (h) => {
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)}h ${m % 60}m`;
};
const dueTxt = (t) => {
  if (t.pct >= 100) return "Done";
  const d = diff(TD, end(t));
  return d < 0 ? `${-d}d overdue` : d === 0 ? "Due today" : d === 1 ? "Due tomorrow" : `${d} days left`;
};
const wxAgo = (ts) => {
  const s = Math.max(0, (Date.now() - new Date(ts)) / 1000);
  return s < 90
    ? "just now"
    : s < 3600
      ? Math.round(s / 60) + " min ago"
      : s < 86400
        ? Math.round(s / 3600) + " h ago"
        : Math.round(s / 86400) + " d ago";
};
const wxToast = (m) => (window.toast ? window.toast(m) : 0);
const wxEdit = () => !document.body.classList.contains("ro");
/* <option>s for an assignee <select>: real team members (with designation / department),
   falling back to names already used on tasks when the team list is not available */
function assignOpts(cur, short) {
  const dir = (window.TFX && TFX.dir) || [],
    base = dir.length
      ? dir
      : [...new Set(wxAll().map((x) => x.t.asg).filter(Boolean))].sort().map((n) => ({ full_name: n })),
    c = (cur || "").trim().toLowerCase(),
    seen = new Set();
  let h = '<option value="">Unassigned</option>';
  base.forEach((u) => {
    const n = u.full_name || u.email;
    if (!n || seen.has(n.toLowerCase())) return;
    seen.add(n.toLowerCase());
    const sub = short ? "" : [u.designation, u.department].filter(Boolean).join(" · ");
    h += `<option value="${esc(n)}"${n.toLowerCase() === c ? " selected" : ""}>${esc(n)}${sub ? " — " + esc(sub) : ""}</option>`;
  });
  if (c && !seen.has(c)) h += `<option value="${esc(cur)}" selected>${esc(cur)} (not in team)</option>`;
  return h;
}
const wxMe = () => (window.meName && window.meName()) || "";
/* tell people when a task is assigned to them or when someone comments on their task */
function tfAssigned(p, t, old) {
  const to = (t.asg || "").trim();
  if (to && to !== (old || "").trim() && to !== wxMe() && window.TFX)
    TFX.notify(to, "assigned", p, t, `${wxMe() || "Someone"} assigned you this task.`);
}
function tfCommented(p, t, txt) {
  if (!window.TFX) return;
  const who = new Set([t.asg, ...(t.cm || []).map((c) => c.by)].map((x) => (x || "").trim()).filter(Boolean));
  who.delete(wxMe());
  who.forEach((n) => TFX.notify(n, "comment", p, t, `${wxMe() || "Someone"}: ${txt.slice(0, 160)}`));
}
function wxList() {
  const f = S.tf || {},
    me = wxMe().toLowerCase(),
    q = (f.q || "").trim().toLowerCase();
  return wxAll().filter(
    ({ p, t }) =>
      (!f.as || (t.asg || "") === f.as) &&
      (!f.pj || p.id === f.pj) &&
      (!f.mine || (me && (t.asg || "").toLowerCase() === me)) &&
      (!q || [t.name, t.type, t.asg, p.name].some((v) => (v || "").toLowerCase().includes(q))),
  );
}

/* ======================================================================
   2. MY WORK: toolbar, table view, Kanban board
   ====================================================================== */
function wxBar(kind) {
  const f = S.tf || {},
    names = [
      ...new Set(
        wxAll()
          .map((x) => x.t.asg)
          .filter(Boolean),
      ),
    ].sort(),
    sel = (k, v, opts, label) =>
      `<select data-wxs="${k}"${label ? ` aria-label="${label}"` : ""}>${opts.map(([val, l]) => `<option value="${esc(val)}"${v === val ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  const left =
    kind === "tasks"
      ? `<div class="wx-seg" role="group"><button data-wx="tv" data-v="table" class="${S.tv !== "kanban" ? "on" : ""}">Table View</button><button data-wx="tv" data-v="kanban" class="${S.tv === "kanban" ? "on" : ""}">Kanban Board</button></div>`
      : `<div class="wx-seg" role="group"><button data-wx="pd" data-v="-7" aria-label="Previous week">‹</button><button data-wx="pd" data-v="0" class="on">Today</button><button data-wx="pd" data-v="7" aria-label="Next week">›</button></div>`;
  return `<div class="wx-bar"><div class="wx-addw"><button class="btn p wx-add" data-wx="add">+ Add New</button></div>${left}<div class="wx-sp"></div>
 ${
   kind === "tasks"
     ? `<label>Group${sel("tg", S.tg || "none", [
         ["none", "None"],
         ["project", "Project"],
         ["assignee", "Assignee"],
         ["status", "Status"],
         ["type", "Type"],
       ])}</label>`
     : ""
 }
 <input type="search" class="wx-q" data-wxq value="${esc(f.q || "")}" placeholder="Search tasks…" aria-label="Search tasks" maxlength="80">
 ${sel("as", f.as || "", [["", "Everyone"], ...names.map((n) => [n, n])], "Filter by assignee")}
 ${sel("pj", f.pj || "", [["", "All Projects"], ...S.projects.map((p) => [p.id, p.name])], "Filter by project")}
 <button class="btn wx-mine${f.mine ? " on" : ""}" data-wx="mine">My Tasks</button></div>`;
}
const wxChip = (t) =>
  t.type ? `<span class="wx-tag" style="background:${typeCol(t)}">${esc(t.type)}</span>` : "";
const wxCnt = (t) => {
  const s = t.subs || [],
    c = t.cm || [];
  return (
    (s.length
      ? `<span class="wx-ct" title="Subtasks">✓ ${s.filter((x) => x.d).length}/${s.length}</span>`
      : "") + (c.length ? `<span class="wx-ct" title="Comments">💬 ${c.length}</span>` : "")
  );
};
function wxRow({ p, t }) {
  const done = t.pct >= 100,
    st = wxStat(t),
    si = TSTAT.findIndex(([k]) => k === st);
  return `<div class="wx-r${done ? " done" : ""}" data-wx="open" data-id="${t.id}"><div class="wx-nm"><button class="wx-ck${done ? " on" : ""}" data-wx="ck" data-id="${t.id}" aria-label="Mark ${done ? "not " : ""}complete"></button><span class="wx-tt">${esc(t.name)}</span>${wxChip(t)}${wxCnt(t)}</div><div class="wx-c wx-hm">${esc(p.name)}</div><div class="wx-c"><span class="wx-st s${si}">${st}</span></div><div class="wx-c wx-hm">${esc(t.prio || "Normal")}</div><div class="wx-c${end(t) < TD && !done ? " od" : ""}">${fd(end(t))}</div><div class="wx-c wx-hm">${fmtH(t.est) || "–"}</div><div class="wx-c wx-as">${t.asg ? av(t.asg) + "<span>" + esc(t.asg) + "</span>" : '<span class="wx-mu">Unassigned</span>'}</div></div>`;
}
function wxTable(list) {
  const mode = S.tg || "none",
    key = {
      project: ({ p }) => p.name,
      assignee: ({ t }) => t.asg || "Unassigned",
      status: ({ t }) => wxStat(t),
      type: ({ t }) => t.type || "No Type",
    }[mode],
    groups = [];
  if (!key)
    groups.push(
      ["Active tasks", list.filter((x) => x.t.pct < 100)],
      ["Completed tasks", list.filter((x) => x.t.pct >= 100)],
    );
  else {
    const m = new Map();
    list.forEach((x) => {
      const k = key(x);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(x);
    });
    groups.push(...m);
  }
  const col = S.tc || {};
  return `<div class="wx-tbl"><div class="wx-r wx-th"><div>Task</div><div class="wx-hm">Project</div><div>Status</div><div class="wx-hm">Priority</div><div>Due</div><div class="wx-hm">Estimate</div><div>Assignee</div></div>${groups
    .map(
      ([g, xs]) =>
        `<div class="wx-gh${col[g] ? " shut" : ""}" data-wx="gt" data-g="${esc(g)}"><i>▾</i>${esc(g)}<span class="wx-n">${xs.length}</span></div>${col[g] ? "" : xs.map(wxRow).join("") || '<p class="wx-empty">Nothing here yet</p>'}`,
    )
    .join("")}</div>`;
}
const wxCard = ({ p, t }, planner) => {
  const done = t.pct >= 100;
  return `<div class="wx-card${done ? " done" : ""}" draggable="true" data-kt="${t.id}" data-wx="open" data-id="${t.id}" style="--c:${typeCol(t)}">${av(t.asg)}<div class="wx-cb2"><b>${esc(t.name)}</b>${t.type ? wxChip(t) : ""}<small>${planner ? (fmtH(t.est) ? fmtH(t.est) + " | " : "") + dueTxt(t) : esc(p.name) + " · " + dueTxt(t)}</small>${wxCnt(t)}</div><select class="mv" data-wxmv="${t.id}" aria-label="Move task to">${TSTAT.map(([k]) => `<option${k === wxStat(t) ? " selected" : ""}>${k}</option>`).join("")}</select></div>`;
};
function wxKanban(list, inProject) {
  return `<div class="wx-kan">${TSTAT.map(([k, f]) => {
    const cs = list.filter((x) => f(x.t));
    return `<div class="wx-col" data-kcol="${k}"><div class="wx-ch"><b>${k}</b><span class="wx-n">${cs.length}</span></div><div class="wx-cbd">${cs.map((x) => wxCard(x, inProject)).join("") || '<p class="wx-empty">No tasks</p>'}</div></div>`;
  }).join("")}</div>`;
}
/* The Board tab on a project page: the same Kanban, limited to that project */
function wxBoard(p) {
  return `<div class="wx"><div class="wx-bar"><button class="btn p wx-add" data-wx="newtask">+ New Task</button><div class="wx-sp"></div></div>${wxKanban(
    p.tasks.map((t) => ({ p, t })),
    1,
  )}</div>`;
}
function tasksView() {
  const list = wxList();
  return `<div class="wx">${wxBar("tasks")}${S.tv === "kanban" ? wxKanban(list) : wxTable(list)}</div>`;
}

/* ======================================================================
   3. PLANNER: day columns + waiting list
   ====================================================================== */
function plannerView() {
  const start = S.pd || TD,
    days = Array.from({ length: 7 }, (_, i) => addD(start, i)),
    list = wxList(),
    wait = list.filter(({ t }) => t.wait && t.pct < 100),
    month = new Date(P(start)).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const col = (d) => {
    const cs = list.filter(({ t }) => !t.wait && t.start === d),
      tot = cs.reduce((a, { t }) => a + (+t.est || 0), 0),
      dn = new Date(P(d));
    return `<div class="wx-day${d === TD ? " is-today" : ""}" data-day="${d}"><div class="wx-dh"><b>${+d.slice(8)} ${dn.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}</b><span>${tot ? fmtHM(tot) : "0m"}</span></div><div class="wx-cbd">${cs.map((x) => wxCard(x, 1)).join("") || '<p class="wx-empty">No tasks</p>'}</div></div>`;
  };
  return `<div class="wx">${wxBar("planner")}<div class="wx-month">${month}</div><div class="wx-pln"><div class="wx-days">${days.map(col).join("")}</div><div class="wx-wait" data-wait="1"><div class="wx-dh"><b>Waiting list <span class="wx-n">${wait.length}</span></b><button class="wx-pl" data-wx="addw" aria-label="Add to waiting list">+</button></div><div class="wx-cbd">${wait.map((x) => wxCard(x, 1)).join("") || '<p class="wx-empty">Drop tasks here to plan them later</p>'}</div></div></div></div>`;
}

/* ======================================================================
   4. TASK DRAWER
   ====================================================================== */
let DRW = null;
function drwHtml(p, t) {
  const ro = !wxEdit(),
    dis = ro ? " disabled" : "",
    types = [
      ...new Set(
        wxAll()
          .map((x) => x.t.type)
          .filter(Boolean),
      ),
    ],
    ph = p.phases.find((h) => h.id === t.ph),
    subs = t.subs || [],
    cm = t.cm || [];
  const row = (l, c) => `<div class="wx-fr"><label>${l}</label><div>${c}</div></div>`;
  return `<div class="wx-dh2"><span class="wx-crumb">${esc(p.name)} / ${esc(ph ? ph.name : "")}</span><span class="wx-sp"></span><button class="wx-ib" data-wx="dup"${dis} title="Duplicate task">⧉</button><button class="wx-ib" data-wx="del"${dis} title="Delete task">🗑</button><button class="wx-ib" data-wx="dclose" aria-label="Close">✕</button></div>
 <div class="wx-dbody"><input class="wx-title" data-df="name" value="${esc(t.name)}"${dis}>
 <div class="wx-fields">${row("Status", `<select data-df="status"${dis}>${TSTAT.map(([k]) => `<option${k === wxStat(t) ? " selected" : ""}>${k}</option>`).join("")}</select>`)}
 ${row("Type", `<input data-df="type" list="wx-types" value="${esc(t.type || "")}" placeholder="e.g. Design"${dis}><datalist id="wx-types">${types.map((x) => `<option>${esc(x)}`).join("")}</datalist>`)}
 ${row("Priority", `<select data-df="prio"${dis}>${PRIOS.map((k) => `<option${k === (t.prio || "Normal") ? " selected" : ""}>${k}</option>`).join("")}</select>`)}
 ${row("Start Date", `<input type="date" data-df="start" value="${t.start}"${dis}>`)}
 ${row("Duration (Days)", `<input type="number" min="1" data-df="days" value="${t.days}"${dis}>`)}
 ${row("Due Date", `<span class="${end(t) < TD && t.pct < 100 ? "od" : ""}">${fd(end(t))} · ${dueTxt(t)}</span>`)}
 ${row("Responsible", `<select data-df="asg"${dis}>${assignOpts(t.asg)}</select>`)}
 ${row("Estimate (Hours)", `<input type="number" min="0" step="0.25" data-df="est" value="${t.est || ""}"${dis}>`)}
 ${row("Progress (%)", `<input type="number" min="0" max="100" data-df="pct" value="${t.pct}"${dis}>`)}
 ${row("Waiting List", `<label class="wx-sw"><input type="checkbox" data-df="wait"${t.wait ? " checked" : ""}${dis}> Plan later</label>`)}</div>
 <h4>Subtasks <span class="wx-n">${subs.filter((x) => x.d).length}/${subs.length}</span></h4><div class="wx-subs">${subs.map((s, i) => `<label class="wx-sub"><input type="checkbox" data-sub="${i}"${s.d ? " checked" : ""}${dis}><span>${esc(s.t)}</span><button class="wx-ib" data-wx="subdel" data-i="${i}"${dis} aria-label="Remove subtask">✕</button></label>`).join("")}</div>
 <input class="wx-add2" data-df="sub" placeholder="+ Add subtask (press Enter)"${dis}>
 <h4>Description</h4><textarea data-df="desc" rows="5" placeholder="What needs to be done?"${dis}>${esc(t.desc || "")}</textarea>
 <h4>Comments <span class="wx-n">${cm.length}</span></h4><div class="wx-cms">${cm.map((c) => `<div class="wx-cmt"><b>${esc(c.by)}</b><small>${wxAgo(c.at)}</small><p>${esc(c.txt)}</p></div>`).join("") || '<p class="wx-empty">No comments yet</p>'}</div></div>
 <div class="wx-dft"><input data-df="cm" placeholder="Type a message… (Enter to send)"${dis}><button class="btn p" data-wx="send"${dis}>Send</button></div>`;
}
function openTask(id) {
  const f = wxFind(id);
  if (!f) return;
  DRW = id;
  let o = document.getElementById("wxov"),
    d = document.getElementById("wxd");
  if (!o) {
    o = document.createElement("div");
    o.id = "wxov";
    d = document.createElement("aside");
    d.id = "wxd";
    d.setAttribute("role", "dialog");
    d.setAttribute("aria-label", "Task details");
    document.body.append(o, d);
  }
  d.innerHTML = drwHtml(f.p, f.t);
  requestAnimationFrame(() => document.body.classList.add("wx-open"));
}
function closeTask() {
  DRW = null;
  document.body.classList.remove("wx-open");
}
function drwRefresh(keepFocus) {
  const f = DRW && wxFind(DRW),
    d = document.getElementById("wxd");
  if (!f || !d) return;
  const act = keepFocus && document.activeElement && document.activeElement.dataset.df,
    sc = d.querySelector(".wx-dbody").scrollTop;
  d.innerHTML = drwHtml(f.p, f.t);
  d.querySelector(".wx-dbody").scrollTop = sc;
  if (act) {
    const e = d.querySelector(`[data-df="${act}"]`);
    if (e) e.focus();
  }
}
function drwSet(k, v) {
  const f = wxFind(DRW);
  if (!f || !wxEdit()) return;
  const { p, t } = f,
    oldAsg = t.asg;
  if (k === "status") return (moveTask(p, t.id, v), drwRefresh());
  if (k === "name") t.name = v.trim() || t.name;
  else if (k === "start" && v) {
    t.start = v;
    t.wait = false;
  } else if (k === "days") t.days = Math.max(1, parseInt(v) || 1);
  else if (k === "est") t.est = Math.max(0, +v || 0) || undefined;
  else if (k === "pct") t.pct = Math.min(100, Math.max(0, parseInt(v) || 0));
  else if (k === "wait") t.wait = !!v;
  else if (["type", "asg", "desc"].includes(k)) t[k] = v.trim ? (k === "desc" ? v : v.trim()) : v;
  else if (k === "prio") t.prio = v;
  if (k === "asg") tfAssigned(p, t, oldAsg);
  autoStatus(p);
  save();
  render();
  drwRefresh();
}

/* ======================================================================
   5. ADD NEW: dialog and menu
   ====================================================================== */
function wxModal(html) {
  const o = document.createElement("div");
  o.className = "mdl";
  o.innerHTML = `<div class="ac dlg">${html}</div>`;
  o.onclick = (e) => {
    if (e.target === o) o.remove();
  };
  document.body.appendChild(o);
  return o;
}
function newTaskDlg(opts = {}) {
  if (!S.projects.length) return wxToast("Create a project first.");
  const pj = S.open && S.projects.some((p) => p.id === S.open) ? S.open : S.projects[0].id,
    o = wxModal(`<h2>New Task</h2><div id="dm"></div>
 <label>Project<select id="nt_p">${S.projects.map((p) => `<option value="${p.id}"${p.id === pj ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
 <label>Phase<select id="nt_h"></select></label>
 <label>Task Name<input id="nt_n" maxlength="200" placeholder="What needs to be done?"></label>
 <label>Responsible<select id="nt_a">${assignOpts("")}</select></label>
 <div class="wx-g2"><label>Start Date<input id="nt_s" type="date" value="${opts.date || TD}"></label><label>Duration (Days)<input id="nt_d" type="number" min="1" value="1"></label></div>
 <div class="wx-g2"><label>Estimate (Hours)<input id="nt_e" type="number" min="0" step="0.25"></label><label>Priority<select id="nt_pr">${PRIOS.map((k) => `<option${k === "Normal" ? " selected" : ""}>${k}</option>`).join("")}</select></label></div>
 <label>Type<input id="nt_t" placeholder="e.g. Design, Operational"></label>
 <label class="ck"><input type="checkbox" id="nt_w"${opts.wait ? " checked" : ""}> Add to waiting list</label>
 <div class="ub"><button class="btn" id="nt_c">Cancel</button><button class="btn p" id="nt_ok">Create Task</button></div>`);
  const q = (s) => o.querySelector(s),
    ph = () => {
      const p = S.projects.find((x) => x.id === q("#nt_p").value);
      q("#nt_h").innerHTML = p.phases.map((h) => `<option value="${h.id}">${esc(h.name)}</option>`).join("");
    };
  ph();
  q("#nt_p").onchange = ph;
  q("#nt_c").onclick = () => o.remove();
  q("#nt_n").focus();
  q("#nt_ok").onclick = () => {
    const name = q("#nt_n").value.trim();
    if (!name) return ((q("#dm").textContent = "Enter a task name."), (q("#dm").className = "er"));
    const p = S.projects.find((x) => x.id === q("#nt_p").value),
      st = q("#nt_s").value || TD,
      dy = Math.max(1, parseInt(q("#nt_d").value) || 1),
      t = {
        id: uid(),
        ph: q("#nt_h").value,
        name,
        asg: q("#nt_a").value.trim(),
        start: st,
        days: dy,
        pStart: st,
        pDays: dy,
        pct: 0,
        prio: q("#nt_pr").value,
      };
    if (+q("#nt_e").value > 0) t.est = +q("#nt_e").value;
    if (q("#nt_t").value.trim()) t.type = q("#nt_t").value.trim();
    if (q("#nt_w").checked) t.wait = true;
    p.tasks.push(t);
    tfAssigned(p, t, "");
    autoStatus(p);
    save();
    o.remove();
    render();
    wxToast("Task created.");
  };
}
function addMenu(btn) {
  const old = document.getElementById("wxm");
  if (old) return old.remove();
  const m = document.createElement("div"),
    r = btn.getBoundingClientRect();
  m.id = "wxm";
  m.className = "umenu";
  m.style.cssText = `left:${Math.max(8, r.left)}px;top:${r.bottom + 6}px;bottom:auto;width:200px`;
  m.innerHTML = `<button class="mi" data-wx="newtask">New Task</button><button class="mi" data-wx="newproj">New Project</button>`;
  document.body.appendChild(m);
}

/* ======================================================================
   6. NOTIFICATIONS (bell)
   ====================================================================== */
/* Your own open tasks that are overdue or due today (when nobody is signed in, every open task) */
function bellItems() {
  const me = wxMe().toLowerCase();
  return wxAll()
    .filter(({ t }) => t.pct < 100 && end(t) <= TD && (!me || (t.asg || "").toLowerCase() === me))
    .sort((a, b) => (end(a.t) < end(b.t) ? -1 : 1));
}
const bellNotes = () => (window.TFX && TFX.notes) || [];
function tasksHook() {
  const b = document.getElementById("bellb"),
    n = bellItems().length + (window.TFX ? TFX.unread() : 0);
  if (b) {
    b.textContent = n > 99 ? "99+" : n;
    b.hidden = !n;
  }
  const m = document.getElementById("bellp");
  if (m) bellPop(document.getElementById("bell"), 1);
}
const NKIND = { assigned: "Assigned to you", comment: "New comment" };
function bellPop(btn, refresh) {
  const old = document.getElementById("bellp");
  if (old) {
    old.remove();
    if (!refresh) return;
  }
  const notes = bellNotes().slice(0, 12),
    due = bellItems().slice(0, 8),
    unread = notes.some((n) => !n.read),
    m = document.createElement("div"),
    r = btn.getBoundingClientRect();
  m.id = "bellp";
  m.className = "umenu";
  m.style.cssText = `right:${Math.max(8, innerWidth - r.right)}px;top:${r.bottom + 8}px;bottom:auto;left:auto;width:min(360px,calc(100vw - 16px))`;
  const nrow = (n) =>
    `<button class="mi wx-nt${n.read ? "" : " unread"}" data-wx="note" data-n="${esc(n.id)}" data-id="${esc(n.task_id)}"><span><b>${esc(n.title)}</b><small>${esc(NKIND[n.kind] || "Update")} · ${wxAgo(n.created_at)}${n.body ? "<br>" + esc(n.body) : ""}</small></span></button>`,
    drow = ({ p, t }) =>
      `<button class="mi wx-nt" data-wx="open" data-id="${t.id}"><span><b>${esc(t.name)}</b><small>${esc(p.name)} · ${dueTxt(t)}</small></span></button>`;
  m.innerHTML = `<div class="uh wx-nh"><b>Notifications</b>${unread ? '<button class="wx-lnk" data-wx="readall">Mark all read</button>' : ""}</div>${
    notes.length ? notes.map(nrow).join("") : ""
  }${due.length ? `<div class="wx-ns">Due &amp; overdue</div>${due.map(drow).join("")}` : ""}${
    notes.length || due.length ? "" : '<p class="wx-empty">You are all caught up.</p>'
  }`;
  document.body.appendChild(m);
}

/* ======================================================================
   7. EVENTS
   ====================================================================== */
document.addEventListener("click", (e) => {
  const x = e.target.closest && e.target.closest("[data-wx],#bell");
  if (!e.target.closest || (!e.target.closest("#wxm,[data-wx=add]") && document.getElementById("wxm"))) {
    const m = document.getElementById("wxm");
    if (m) m.remove();
  }
  if (!e.target.closest("#bellp,#bell")) {
    const m = document.getElementById("bellp");
    if (m) m.remove();
  }
  if (e.target.id === "wxov") return closeTask();
  if (!x) return;
  if (x.id === "bell") return bellPop(x);
  const a = x.dataset.wx,
    id = x.dataset.id;
  if (a === "ck") {
    e.stopPropagation();
    const f = wxFind(id);
    if (f && wxEdit()) moveTask(f.p, id, f.t.pct >= 100 ? "New Task" : "Completed");
    return;
  }
  if (a === "readall") {
    if (window.TFX) TFX.markRead("all");
    return;
  }
  if (a === "note") {
    if (window.TFX) TFX.markRead([x.dataset.n]);
    const m = document.getElementById("bellp");
    if (m) m.remove();
    return wxFind(id) ? openTask(id) : wxToast("That task no longer exists.");
  }
  if (a === "open") {
    if (e.target.closest("select,input,button.wx-ck")) return;
    const m = document.getElementById("bellp");
    if (m) m.remove();
    return openTask(id);
  }
  if (a === "tv") {
    S.tv = x.dataset.v;
    save();
    return render();
  }
  if (a === "pd") {
    S.pd = x.dataset.v === "0" ? TD : addD(S.pd || TD, +x.dataset.v);
    return render();
  }
  if (a === "mine") {
    S.tf = { ...(S.tf || {}), mine: !(S.tf || {}).mine };
    return render();
  }
  if (a === "gt") {
    S.tc = { ...(S.tc || {}), [x.dataset.g]: !(S.tc || {})[x.dataset.g] };
    return render();
  }
  if (a === "add") return addMenu(x);
  if (a === "newtask") {
    const mm = document.getElementById("wxm");
    if (mm) mm.remove();
    return newTaskDlg({ date: S.view === "planner" ? S.pd || TD : TD, wait: false });
  }
  if (a === "newproj") {
    const mm = document.getElementById("wxm");
    if (mm) mm.remove();
    return document.getElementById("newb").click();
  }
  if (a === "addw") return newTaskDlg({ wait: true });
  if (a === "dclose") return closeTask();
  const f = DRW && wxFind(DRW);
  if (!f) return;
  if (a === "send") return sendCm();
  if (a === "subdel" && wxEdit()) {
    f.t.subs.splice(+x.dataset.i, 1);
    save();
    render();
    return drwRefresh();
  }
  if (a === "dup" && wxEdit()) {
    const c = {
      ...f.t,
      id: uid(),
      name: f.t.name + " (copy)",
      pct: 0,
      cm: [],
      subs: (f.t.subs || []).map((s) => ({ ...s, d: false })),
    };
    f.p.tasks.splice(f.p.tasks.indexOf(f.t) + 1, 0, c);
    autoStatus(f.p);
    save();
    render();
    openTask(c.id);
    return wxToast("Task duplicated.");
  }
  if (a === "del" && wxEdit() && confirm("Delete this task?")) {
    f.p.tasks.splice(f.p.tasks.indexOf(f.t), 1);
    autoStatus(f.p);
    save();
    closeTask();
    return render();
  }
});
function sendCm() {
  const f = wxFind(DRW),
    i = document.querySelector('#wxd [data-df="cm"]');
  if (!f || !i || !i.value.trim() || !wxEdit()) return;
  const txt = i.value.trim();
  tfCommented(f.p, f.t, txt);
  (f.t.cm = f.t.cm || []).push({
    by: wxMe() || "You",
    at: new Date().toISOString(),
    txt,
  });
  save();
  render();
  drwRefresh();
  const n = document.querySelector('#wxd [data-df="cm"]');
  if (n) n.focus();
}
document.addEventListener("change", (e) => {
  const s = e.target.dataset && e.target.dataset.wxs;
  if (s) {
    if (s === "tg") S.tg = e.target.value;
    else S.tf = { ...(S.tf || {}), [s]: e.target.value };
    return render();
  }
  const mv = e.target.dataset && e.target.dataset.wxmv;
  if (mv) {
    const f = wxFind(mv);
    return f && wxEdit() && moveTask(f.p, mv, e.target.value);
  }
  const k = e.target.closest && e.target.closest("#wxd") && e.target.dataset.df;
  if (k && k !== "sub" && k !== "cm")
    return drwSet(k, e.target.type === "checkbox" ? e.target.checked : e.target.value);
  const si = e.target.dataset && e.target.dataset.sub;
  if (si !== undefined && e.target.closest("#wxd")) {
    const f = wxFind(DRW);
    if (f && wxEdit()) {
      f.t.subs[+si].d = e.target.checked;
      save();
      render();
      drwRefresh();
    }
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeTask();
    ["wxm", "bellp"].forEach((i) => {
      const m = document.getElementById(i);
      if (m) m.remove();
    });
  }
  if (e.key !== "Enter" || !e.target.closest || !e.target.closest("#wxd")) return;
  if (e.target.dataset.df === "cm") return (e.preventDefault(), sendCm());
  if (e.target.dataset.df === "sub" && e.target.value.trim()) {
    const f = wxFind(DRW);
    if (f && wxEdit()) {
      (f.t.subs = f.t.subs || []).push({ t: e.target.value.trim(), d: false });
      save();
      render();
      drwRefresh();
      const n = document.querySelector('#wxd [data-df="sub"]');
      if (n) n.focus();
    }
  }
});
/* drag a card to another Kanban column, to a day in the planner, or to the waiting list */
document.addEventListener("dragstart", (e) => {
  const c = e.target.closest && e.target.closest("[data-kt]");
  if (!c) return;
  e.dataTransfer.setData("text/plain", c.dataset.kt);
  e.dataTransfer.effectAllowed = "move";
  c.classList.add("drag");
});
document.addEventListener("dragend", () =>
  document.querySelectorAll(".wx-over,[data-kt].drag").forEach((x) => x.classList.remove("wx-over", "drag")),
);
document.addEventListener("dragover", (e) => {
  const z = e.target.closest && e.target.closest("[data-kcol],[data-day],[data-wait]");
  document.querySelectorAll(".wx-over").forEach((x) => x !== z && x.classList.remove("wx-over"));
  if (!z || !wxEdit()) return;
  e.preventDefault();
  z.classList.add("wx-over");
});
document.addEventListener("drop", (e) => {
  const z = e.target.closest && e.target.closest("[data-kcol],[data-day],[data-wait]");
  if (!z || !wxEdit()) return;
  const id = e.dataTransfer.getData("text/plain"),
    f = wxFind(id);
  if (!f) return;
  e.preventDefault();
  z.classList.remove("wx-over");
  if (z.dataset.kcol) return moveTask(f.p, id, z.dataset.kcol);
  if (z.dataset.day) {
    f.t.start = z.dataset.day;
    f.t.wait = false;
  } else f.t.wait = true;
  autoStatus(f.p);
  save();
  render();
});
/* quick search: filter as you type, keep the cursor in the box */
let wxQt;
document.addEventListener("input", (e) => {
  if (!e.target.matches || !e.target.matches("[data-wxq]")) return;
  const v = e.target.value;
  clearTimeout(wxQt);
  wxQt = setTimeout(() => {
    S.tf = { ...(S.tf || {}), q: v };
    render();
    const i = document.querySelector("[data-wxq]");
    if (i) {
      i.focus();
      i.setSelectionRange(v.length, v.length);
    }
  }, 150);
});
