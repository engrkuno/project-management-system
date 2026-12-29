/* Taskflow — page layouts for the new design (views.js)
 * Load order: script.js → features.js → views.js → auth.js
 * Replaces the Dashboard, Projects and project header layouts, adds Tasks and Calendar,
 * and rearranges the top bar. All figures come from the same project data as before.
 */
(() => {
  "use strict";
  const q1 = (s) => document.querySelector(s),
    body = document.body;
  /* soft palette for new phases, avatars and charts */
  COL.splice(0, COL.length, "#99ccfd", "#c4b5fd", "#93dcc0", "#ffcf33", "#ff9e7c", "#f9a8d4", "#a5d8a0", "#fcb97d", "#b8c4d6");
  Object.assign(HC, { Complete: "#c4b5fd", "On Track": "#93dcc0", Watch: "#ffcf33", Behind: "#ff9e7c" });
  Object.assign(SC, { "Not Started": "#b8c4d6", "In Progress": "#99ccfd", "On Hold": "#ffcf33", "At Risk": "#ff9e7c", Completed: "#93dcc0" });

  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" class="ico">${d}</svg>`;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const short = (d) => fmtD(d, { month: "short", day: "numeric" });
  const readOnly = () => body.classList.contains("ro");
  const hash = (s) => [...s].reduce((a, c) => a + c.charCodeAt(0), 0);
  const tone = (p) => COL[hash(p.id + p.name) % COL.length];
  const allTasks = () => S.projects.flatMap((p) => p.tasks.map((t) => ({ t, p })));
  const byEnd = (a, b) => (end(a.t) < end(b.t) ? -1 : 1);
  const avs = (names, max = 4) =>
    `<span class="stack">${names.slice(0, max).map(av).join("")}${names.length > max ? `<span class="av more">+${names.length - max}</span>` : ""}</span>`;
  const people = (p) => [...new Set(p.tasks.map((t) => t.asg).filter(Boolean))];
  const bar = (v, c) => `<span class="meter"><i style="width:${v}%${c ? ";background:" + c : ""}"></i></span>`;
  const empty = () =>
    `<div class="card hero"><h3>Welcome to Taskflow</h3><p class="sub">You have no projects yet. Create one to track phases, tasks and progress.</p>${readOnly() ? "" : '<button class="btn p" id="newb2">+ Create Your First Project</button>'}</div>`;

  /* ---------- geometric artwork ---------- */
  const shapes = `<svg class="geo" viewBox="0 0 240 240" aria-hidden="true">
<path d="M80 0h80v80A80 80 0 0 1 80 0z" fill="#18181b"/><circle cx="200" cy="40" r="40" fill="#c4b5fd"/>
<circle cx="40" cy="120" r="28" fill="none" stroke="#18181b" stroke-width="22"/><path d="M80 160a80 80 0 0 1 80-80 80 80 0 0 1-80 80z" fill="#fbfaf6"/>
<path d="M160 160V80a80 80 0 0 1 80 80z" fill="#93dcc0"/><path d="M0 240a80 80 0 0 1 80-80v80z" fill="#ff9e7c"/>
<path d="M80 200a40 40 0 0 1 80 0z" fill="#99ccfd"/><circle cx="200" cy="200" r="40" fill="#fbfaf6"/>
<g fill="#18181b">${[0, 1, 2].map((i) => [0, 1, 2].map((j) => `<circle cx="${96 + i * 24}" cy="${212 + j * 11}" r="3"/>`).join("")).join("")}</g></svg>`;

  /* ---------- Dashboard ---------- */
  const stat = (icon, tint, label, value, unit, foot) =>
    `<div class="card st"><div class="sth"><span class="tile" style="background:${tint}">${svg(IC[icon])}</span>${label}</div><div class="big">${value}<small>${unit}</small></div><div class="stf">${foot}</div></div>`;
  const taskLine = ({ t, p }) =>
    `<div class="line" data-o="${p.id}">${av(t.asg)}<div><b>${esc(t.name)}</b><small>${esc(p.name)} · ${esc(t.asg || "Unassigned")}</small></div><span class="tag ${end(t) < TD ? "coral" : "gray"}">${end(t) < TD ? when(end(t)) : short(end(t))}</span></div>`;
  dash = function () {
    if (!S.projects.length) return empty();
    const M = S.projects.map(met),
      n = M.length,
      all = allTasks(),
      open = all.filter((x) => x.t.pct < 100),
      done = all.length - open.length,
      od = open.filter((x) => end(x.t) < TD).sort(byEnd),
      today = open.filter((x) => end(x.t) === TD),
      up = open.filter((x) => end(x.t) >= TD).sort(byEnd),
      soon = up.filter((x) => end(x.t) <= addD(TD, 14)),
      avg = Math.round(M.reduce((a, m) => a + m.act, 0) / n),
      avp = Math.round(M.reduce((a, m) => a + m.pl, 0) / n),
      beh = M.filter((m) => m.h === "Behind").length,
      health = ["On Track", "Watch", "Behind", "Complete"].map((h) => [h, M.filter((m) => m.h === h).length, HC[h]]),
      chart = [...M].sort((a, b) => a.p.code.localeCompare(b.p.code)).slice(0, 12),
      headline = today.length || od.length
        ? `${plural(today.length, "task")} due today and ${od.length} overdue.`
        : "Nothing is overdue. Nice work.",
      next = up[0];
    return `<div class="bento">
<section class="banner"><div class="bt"><span class="tag ink">Today</span><h2>${headline}</h2><p>${next ? `Next up: ${esc(next.t.name)} for ${esc(next.p.name)}, due ${short(end(next.t))}.` : "No upcoming deadlines."}</p><div class="bf">${bar(all.length ? (done / all.length) * 100 : 0)}<b>${done}/${all.length}</b><button class="btn dk" data-nav="tasks">View tasks →</button></div></div>${shapes}</section>
<div class="quad">${stat("tr", "var(--accent)", "Portfolio progress", avg, "%", `<span class="tag ${avg < avp ? "coral" : "mint"}">${avg >= avp ? "+" : ""}${avg - avp} pts</span> vs ${avp}% plan`)}${stat("fo", "var(--lilac-s)", "Active projects", M.filter((m) => m.act < 100).length, "", `${plural(n, "project")} in total`)}${stat("al", "var(--coral-s)", "Overdue tasks", od.length, "", `<span class="tag ${beh ? "coral" : "mint"}">${beh} behind</span> schedule`)}${stat("ca", "var(--mint-s)", "Due in 14 days", soon.length, "", next ? `Next: ${short(end(next.t))}` : "Nothing upcoming")}</div></div>
<div class="row2"><section class="card"><div class="ch"><div><h3>Progress by project</h3><p class="sub">Bar is actual, line is planned to date</p></div><button class="btn" data-nav="summary">Summary report</button></div>
<div class="cols">${chart.map((m) => `<button type="button" class="col${m.h === "Behind" ? " late" : ""}" data-o="${m.p.id}" aria-label="${esc(m.p.name)}: ${m.act}% actual, ${m.pl}% planned"><span class="plot"><i style="height:${m.act}%"><em>${m.act}%</em></i><u style="bottom:${m.pl}%"></u></span><span class="nm">${esc(m.p.name)}</span></button>`).join("")}</div><p class="key"><span><i style="background:var(--accent)"></i>On schedule</span><span><i style="background:var(--tx)"></i>Behind</span></p></section>
<section class="card"><div class="ch"><h3>Project health</h3><button class="lnk" data-nav="proj">View</button></div><div class="dwrap">${donut(health, n, "projects")}</div>${lgl(health)}</section></div>
<div class="row3"><section class="card"><div class="ch"><h3>Needs attention</h3><button class="lnk" data-nav="tasks">View</button></div>${od.slice(0, 5).map(taskLine).join("") || '<p class="sub">No overdue tasks.</p>'}</section>
<section class="card"><div class="ch"><h3>Coming up</h3><button class="lnk" data-nav="cal">Calendar</button></div>${up.slice(0, 5).map(taskLine).join("") || '<p class="sub">No upcoming deadlines.</p>'}</section></div>`;
  };

  /* ---------- Projects: card grid, with the editable table one click away ---------- */
  const table = plist;
  const HEALTH = ["All", "On Track", "Watch", "Behind", "Complete"];
  const TINT = { "On Track": "mint", Watch: "yellow", Behind: "coral", Complete: "lilac" };
  let health = "All",
    find = "";
  const card = (m) => {
    const p = m.p,
      done = p.tasks.filter((t) => t.pct >= 100).length;
    return `<article class="card pcard" data-o="${p.id}" data-h="${m.h}" data-s="" data-find="${esc([p.name, p.client, p.code, p.owner].join(" ").toLowerCase())}" style="--tone:${tone(p)}">
<div class="pct"><span class="tag ${TINT[m.h]}">● ${m.h}</span>${p.delReq ? '<span class="tag coral">Delete requested</span>' : `<button type="button" class="x" data-del="${p.id}" title="${isPM() ? "Delete" : "Request deletion"}" aria-label="Delete ${esc(p.name)}">✕</button>`}</div>
<h3>${esc(p.name)}</h3><small>${esc(p.client || p.code)}</small><p>${esc(p.desc || "Current phase: " + curPhase(p))}</p>
<div class="pl2"><span>Progress</span><b>${m.act}%</b></div>${bar(m.act, tone(p))}
<div class="pft">${avs(people(p))}<span>${done}/${p.tasks.length} tasks</span><span>${short(span(p)[1])}</span></div>
<div class="pgo">${[["gantt", "Gantt & Tasks"], ["board", "Board"], ["report", "Report"]].map(([k, l]) => `<button type="button" data-go="${p.id}:${k}">${l}</button>`).join("")}</div></article>`;
  };
  plist = function () {
    const grid = S.pv !== "table",
      seg = `<div class="seg2" role="group" aria-label="Layout"><button type="button" data-pv="grid" aria-pressed="${grid}">Cards</button><button type="button" data-pv="table" aria-pressed="${!grid}">Table</button></div>`;
    if (!grid) return `<div class="bar2"><span></span>${seg}</div>${table()}`;
    const M = S.projects.map(met);
    return `<div class="bar2"><div class="chips">${HEALTH.map((h) => `<button type="button" data-hf="${h}" aria-pressed="${h === health}">${h} <b>${h === "All" ? M.length : M.filter((m) => m.h === h).length}</b></button>`).join("")}</div><input id="gq" type="search" placeholder="Search projects" aria-label="Search projects" value="${esc(find)}"><button type="button" class="btn" data-csv>Export CSV</button>${seg}</div>
<div class="pgrid">${M.map(card).join("") || empty()}</div><p class="sub none" hidden>No projects match.</p>`;
  };
  function filterCards() {
    const cards = [...document.querySelectorAll(".pcard")];
    let n = 0;
    cards.forEach((c) => {
      c.hidden = !((health === "All" || c.dataset.h === health) && c.dataset.find.includes(find.toLowerCase()));
      if (!c.hidden) n++;
    });
    const none = q1(".none");
    if (none) none.hidden = !!n || !cards.length;
  }

  /* ---------- Project page ---------- */
  detail = function (p) {
    const t = S.tab,
      m = met(p),
      done = p.tasks.filter((x) => x.pct >= 100).length,
      left = diff(TD, m.e0),
      stats =
        t === "overview"
          ? `<div class="quad wide pstats">${stat("tr", "var(--accent)", "Progress", m.act, "%", `${m.pl}% planned to date`)}${stat("ck", "var(--lilac-s)", "Tasks done", done, " / " + p.tasks.length, bar(p.tasks.length ? (done / p.tasks.length) * 100 : 0))}${stat("al", "var(--coral-s)", "Overdue", m.od.length, "", m.od.length ? "Needs attention" : "All on time")}${stat("ca", "var(--mint-s)", "Deadline", m.act >= 100 ? "✓" : Math.abs(left), m.act >= 100 ? "" : left < 0 ? " days late" : " days", short(m.e0))}</div>`
          : "";
    return `<div class="dh"><div class="crumbs"><button class="lnk" data-back>Projects</button> › <span>${esc(p.name)}</span></div>
<div class="phero"><div class="ptext"><span class="tag ink">${m.h}</span><h2>${esc(p.name)}</h2><p>${esc(p.desc || "Current phase: " + curPhase(p))}</p>
<dl><div><dt>ID</dt><dd>${esc(p.code)}</dd></div><div><dt>Client</dt><dd>${esc(p.client || "—")}</dd></div><div><dt>Due</dt><dd>${short(m.e0)}</dd></div><div><dt>Team</dt><dd>${avs(people(p), 5) || "—"}</dd></div></dl></div>
<div class="pctl"><select class="pill" data-s="${stOf(p)}" data-pf="status" aria-label="Status">${opts(STATUS, stOf(p))}</select><select class="pill" data-s="${p.pri}" data-pf="pri" aria-label="Priority">${opts(PRI, p.pri)}</select><button class="btn dk" data-savetpl title="Save this project's phases and tasks as a reusable template">Save as Template</button></div>${shapes}</div></div>
<div class="trow"><div class="tabs"><i class="tbi"></i>${[["overview", "Overview"], ["gantt", "Gantt & Tasks"], ["board", "Board"], ["report", "Report"]]
      .map(([k, l]) => `<a data-tab="${k}" class="${t === k ? "on" : ""}">${l}</a>`)
      .join("")}</div>${t === "gantt" ? gtools() : ""}</div>${stats}<div class="tc">${t === "gantt" ? gantt(p) : t === "board" ? board(p) : t === "report" ? report(p) : overview(p)}</div>`;
  };

  /* ---------- Tasks: every project's tasks on one board ---------- */
  const COLUMNS = [
    ["New Task", "#99ccfd", (t) => t.pct === 0 && t.start <= TD],
    ["Scheduled", "#c4b5fd", (t) => t.pct === 0 && t.start > TD],
    ["In Progress", "#ffcf33", (t) => t.pct > 0 && t.pct < 100],
    ["Completed", "#93dcc0", (t) => t.pct >= 100],
  ];
  const LIMIT = 15;
  let who = "",
    proj = "",
    more = false;
  const PRIT = { Low: "gray", Medium: "sky", High: "coral", Critical: "red" };
  function tasksPage() {
    if (!S.projects.length) return empty();
    const names = [...new Set(allTasks().map((x) => x.t.asg).filter(Boolean))].sort();
    if (!names.includes(who)) who = "";
    if (!S.projects.some((p) => p.id === proj)) proj = "";
    const list = allTasks().filter((x) => (!who || x.t.asg === who) && (!proj || x.p.id === proj)),
      ro = readOnly();
    return `<div class="bar2"><div class="chips"><button type="button" data-who="" aria-pressed="${!who}">Everyone</button>${names.map((n) => `<button type="button" class="face" data-who="${esc(n)}" aria-pressed="${n === who}" aria-label="${esc(n)}">${av(n)}</button>`).join("")}</div><select id="tproj" aria-label="Filter by project"><option value="">All projects</option>${S.projects.map((p) => `<option value="${p.id}"${p.id === proj ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>
<div class="tkb">${COLUMNS.map(([name, c, test]) => {
      const items = list.filter((x) => test(x.t)).sort(byEnd);
      if (name === "Completed") items.reverse();
      const show = more ? items : items.slice(0, LIMIT);
      return `<section class="tcol" data-tdrop="${name}"><h3><i style="background:${c}"></i>${name}<span>${items.length}</span></h3>${show
        .map(
          ({ t, p }) =>
            `<article class="card tc2" data-o="${p.id}"${ro ? "" : ` draggable="true" data-tdrag="${p.id}:${t.id}"`}><div class="tct"><small><i style="background:${tone(p)}"></i>${esc(p.name)}</small><span class="tag ${PRIT[p.pri]}">${p.pri}</span></div><b>${esc(t.name)}</b><div class="tcf"><span class="${t.pct < 100 && end(t) < TD ? "od" : ""}">${short(end(t))}</span><span>${t.pct ? t.pct + "%" : ""}</span>${av(t.asg)}</div>${ro ? "" : `<select class="mv" data-tmv="${p.id}:${t.id}" aria-label="Move ${esc(t.name)} to">${COLUMNS.map(([o]) => `<option${o === name ? " selected" : ""}>${o}</option>`).join("")}</select>`}</article>`,
        )
        .join("") || '<p class="sub">No tasks</p>'}${items.length > show.length ? `<button type="button" class="btn" data-more>Show ${items.length - show.length} more</button>` : ""}</section>`;
    }).join("")}</div>`;
  }
  const move = (key, column) => {
    if (readOnly() || !key) return;
    const [pid, tid] = key.split(":");
    keep(() => {});
    moveTask(S.projects.find((p) => p.id === pid), tid, column);
  };

  /* ---------- Calendar: task due dates by month ---------- */
  let month = TD.slice(0, 7),
    day = TD;
  function calendarPage() {
    const first = month + "-01",
      lead = (new Date(P(first)).getUTCDay() + 6) % 7,
      start = addD(first, -lead),
      next = F(Date.UTC(+month.slice(0, 4), +month.slice(5), 1)),
      weeks = Math.ceil((lead + diff(first, next)) / 7),
      due = {};
    allTasks().forEach((x) => (due[end(x.t)] = due[end(x.t)] || []).push(x));
    const phaseColor = ({ t, p }) => (p.phases.find((h) => h.id === t.ph) || {}).color || tone(p),
      sel = due[day] || [];
    return `<div class="calwrap"><section class="card"><div class="ch"><h2>${fmtD(first, { month: "long", year: "numeric" })}</h2><div class="calnav"><button class="btn" data-cal="-1" aria-label="Previous month">‹</button><button class="btn" data-cal="0">Today</button><button class="btn" data-cal="1" aria-label="Next month">›</button></div></div>
<div class="calg">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<span class="dow">${d}</span>`).join("")}${Array.from({ length: weeks * 7 }, (_, i) => {
      const d = addD(start, i),
        list = due[d] || [];
      return `<button type="button" class="day${d.startsWith(month) ? "" : " off"}${d === TD ? " today2" : ""}${d === day ? " sel" : ""}" data-day="${d}" aria-label="${fd(d)}, ${plural(list.length, "task")} due"><span class="num2">${+d.slice(8)}</span>${list
        .slice(0, 2)
        .map((x) => `<span class="ev" style="background:${phaseColor(x)}">${esc(x.t.name)}</span>`)
        .join("")}${list.length > 2 ? `<span class="evm">+${list.length - 2} more</span>` : ""}${list.length ? '<span class="dot2"></span>' : ""}</button>`;
    }).join("")}</div></section>
<div class="side2"><div class="dayc"><span>${fmtD(day, { weekday: "long" })}</span><b>${+day.slice(8)}</b><span>${fmtD(day, { month: "long", year: "numeric" })}</span></div>
<section class="card"><h3>Due this day</h3>${sel.map((x) => `<div class="line" data-o="${x.p.id}">${av(x.t.asg)}<div><b>${esc(x.t.name)}</b><small>${esc(x.p.name)} · ${x.t.pct}%</small></div></div>`).join("") || '<p class="sub">Nothing due.</p>'}</section></div></div>`;
  }

  /* ---------- frame: page heading, top bar, sidebar entries ---------- */
  const head = document.createElement("header");
  head.className = "pagehead";
  head.innerHTML = '<div class="ht"><p class="sub"></p></div><div class="ha"></div>';
  head.firstChild.prepend(q1("#ttl"));
  head.lastChild.append(q1("#newb"));
  q1("#app").before(head);
  const top = q1(".tb"),
    round = (id, label, html, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.id = id;
      b.className = "round";
      b.setAttribute("aria-label", label);
      b.innerHTML = html;
      b.onclick = fn;
      top.append(b);
    };
  round("tbtheme", "Toggle theme", q1("#theme svg").outerHTML, () => q1("#theme").click());
  round("tbme", "Account menu", "<b></b>", (e) => {
    e.stopPropagation();
    const u = q1("#us");
    if (!u) return;
    if (innerWidth <= 800) q1("#menu").click();
    u.click();
  });
  const link = (nav, label, icon) =>
    `<a data-nav="${nav}" tabindex="0" role="button">${`<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`}<span>${label}</span></a>`;
  q1('#sidebar a[data-nav="proj"]').insertAdjacentHTML(
    "afterend",
    link("tasks", "Tasks", '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 12l3 3 5-6"/>') + link("cal", "Calendar", IC.ca),
  );
  /* labelled sidebar unless the person has collapsed it */
  if (LS.get("tf_side") === null) {
    LS.set("tf_side", "2");
    LS.set("tf_sb", "1");
    body.classList.add("sb-open");
    const b = q1("#rtog");
    if (b) b.setAttribute("aria-expanded", "true");
  }

  /* the Gantt chart needs the width: fold the sidebar while it is open, without changing the saved choice */
  let folded = false,
    inGantt = false;
  function ganttRoom(on) {
    if (on === inGantt) return;
    inGantt = on;
    const fold = on && innerWidth < 1600 && body.classList.contains("sb-open");
    if (!fold && !folded) return;
    const sb = q1("#sidebar");
    sb.style.transition = "none";
    body.classList.toggle("sb-open", !fold && LS.get("tf_sb") !== "0");
    void sb.offsetWidth;
    sb.style.transition = "";
    folded = fold;
  }

  const PAGES = { tasks: [tasksPage, "Tasks", "Drag cards between columns to update their status."], cal: [calendarPage, "Calendar", "Task due dates across all your projects."] };
  const draw = render,
    dashboard = dash;
  let last = "";
  render = function () {
    const view = S.view,
      page = PAGES[view];
    ganttRoom(view === "detail" && S.tab === "gantt");
    if (page) {
      /* draw through the normal pipeline so the sidebar and motion code still run */
      dash = page[0];
      S.view = "dash";
      try {
        draw();
      } finally {
        dash = dashboard;
        S.view = view;
      }
      const apr = q1("#app > .apr");
      if (apr) apr.remove();
    } else draw();
    body.dataset.view = S.view;
    if (view !== last) {
      const a = q1("#app");
      a.classList.remove("vin");
      void a.offsetWidth;
      a.classList.add("vin");
      last = view;
    }
    document.querySelectorAll("#sidebar [data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === (S.view === "detail" ? "proj" : S.view)));
    const name = window.tfWho ? tfWho() : "",
      sub = head.querySelector("p"),
      h1 = q1("#ttl");
    if (S.view === "dash") {
      const h = new Date().getHours();
      h1.textContent = `Good ${h < 12 ? "morning" : h < 18 ? "afternoon" : "evening"}${name ? ", " + name.split(/[\s@]/)[0] : ""}`;
      sub.textContent = "Here’s what’s happening across your projects — " + fd(TD) + ".";
    } else if (page) {
      h1.textContent = page[1];
      sub.textContent = page[2];
    } else sub.textContent = S.view === "proj" ? `${plural(S.projects.length, "project")} · ${S.projects.filter((p) => stOf(p) === "In Progress").length} in progress` : S.view === "summary" ? "Portfolio health, progress and workload." : "";
    head.hidden = S.view === "detail";
    q1("#tbme b").textContent = name
      .split(/\s+/)
      .map((w) => w[0] || "")
      .slice(0, 2)
      .join("")
      .toUpperCase();
    filterCards();
  };

  /* shortcuts on a project card; runs after script.js has opened the project */
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-go]");
    if (!b) return;
    const [id, tab] = b.dataset.go.split(":");
    S.open = id;
    S.view = "detail";
    S.tab = tab;
    save();
    render();
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-pv],[data-hf],[data-csv],[data-who],[data-more],[data-cal],[data-day]");
    if (!b) return;
    const d = b.dataset;
    if (d.pv) {
      S.pv = d.pv;
      save();
    } else if (d.hf) health = d.hf;
    else if (d.csv !== undefined) return tfExportProjects([...document.querySelectorAll(".pcard:not([hidden])")].map((c) => S.projects.find((p) => p.id === c.dataset.o)));
    else if (d.who !== undefined) who = d.who;
    else if (d.more !== undefined) more = true;
    else if (d.cal !== undefined) {
      const k = +d.cal;
      month = k ? F(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 + k, 1)).slice(0, 7) : TD.slice(0, 7);
      day = k ? month + "-01" : TD;
    } else if (d.day) {
      day = d.day;
      month = day.slice(0, 7);
    }
    keep(() => {});
    const again = [...document.querySelectorAll(`#app button`)].find((x) => JSON.stringify(x.dataset) === JSON.stringify(d));
    if (again) again.focus({ preventScroll: true });
  });
  document.addEventListener("input", (e) => {
    if (e.target.id !== "gq") return;
    find = e.target.value;
    filterCards();
  });
  document.addEventListener("change", (e) => {
    if (e.target.id === "tproj") {
      proj = e.target.value;
      keep(() => {});
    } else if (e.target.dataset && e.target.dataset.tmv) move(e.target.dataset.tmv, e.target.value);
  });
  document.addEventListener("dragstart", (e) => {
    const c = e.target.closest && e.target.closest("[data-tdrag]");
    if (c) e.dataTransfer.setData("text/plain", c.dataset.tdrag);
  });
  document.addEventListener("dragover", (e) => {
    if (e.target.closest && e.target.closest("[data-tdrop]")) e.preventDefault();
  });
  document.addEventListener("drop", (e) => {
    const c = e.target.closest && e.target.closest("[data-tdrop]");
    if (!c) return;
    e.preventDefault();
    move(e.dataTransfer.getData("text/plain"), c.dataset.tdrop);
  });
})();
