/* Taskflow — extra features (features.js)
 * Load order: script.js → features.js → auth.js
 *   1. Accent colour and theme
 *   2. Command palette (Ctrl/⌘ K) and keyboard shortcuts
 *   3. Projects table sorting
 *   4. Board search and assignee filter
 *   5. CSV export
 *   6. Undo after deleting
 */
(() => {
  "use strict";
  const root = document.documentElement,
    body = document.body,
    q1 = (s) => document.querySelector(s),
    readOnly = () => body.classList.contains("ro"),
    busy = () => body.classList.contains("locked") || !!q1("#modal.on, .mdl");
  const el = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html) e.innerHTML = html;
    return e;
  };
  const SEARCH =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>';

  /* ---------- 1. Accent colour and theme ---------- */
  const ACCENTS = [["yellow", "Yellow"], ["lilac", "Lilac"], ["mint", "Mint"], ["coral", "Coral"], ["sky", "Sky"]];
  const setAccent = (a) => {
    root.dataset.accent = ACCENTS.some((x) => x[0] === a) ? a : "yellow";
    LS.set("tf_accent", root.dataset.accent);
  };
  setAccent(LS.get("tf_accent"));
  /* follow the device's light/dark setting until the user chooses */
  const dark = window.matchMedia && matchMedia("(prefers-color-scheme: dark)");
  if (dark && !LS.get("tf_theme")) root.dataset.theme = dark.matches ? "dark" : "light";
  if (dark && dark.addEventListener)
    dark.addEventListener("change", (e) => {
      if (!LS.get("tf_theme")) root.dataset.theme = e.matches ? "dark" : "light";
    });
  /* theme switch: the new theme spreads out from the button */
  const themeBtn = q1("#theme");
  document.addEventListener(
    "click",
    (e) => {
      if (!themeBtn.contains(e.target) || !document.startViewTransition || calm()) return;
      e.stopPropagation();
      const r = (themeBtn.offsetParent ? themeBtn : q1("#tbtheme")).getBoundingClientRect();
      root.style.setProperty("--vx", r.left + r.width / 2 + "px");
      root.style.setProperty("--vy", r.top + r.height / 2 + "px");
      document.startViewTransition(() => themeBtn.onclick());
    },
    true,
  );

  /* ---------- 2. Command palette and shortcuts ---------- */
  const go = (view) => {
    S.view = view;
    S.open = null;
    save();
    render();
  };
  const openProject = (id, tab) => {
    S.open = id;
    S.view = "detail";
    S.tab = tab || "overview";
    save();
    render();
  };
  function commands() {
    const list = [
      ["Go to", "Dashboard", "G then D", () => go("dash")],
      ["Go to", "Projects", "G then P", () => go("proj")],
      ["Go to", "Summary Report", "G then S", () => go("summary")],
      ["Go to", "Tasks", "", () => go("tasks")],
      ["Go to", "Calendar", "", () => go("cal")],
      ["Go to", "Settings", "", () => go("settings")],
    ];
    if (!readOnly()) list.push(["Action", "New project", "N", () => q1("#newb").__o()]);
    list.push(
      ["Action", "Toggle light / dark theme", "T", () => themeBtn.click()],
      ["Action", "Export projects to CSV", "", () => exportProjects(S.projects)],
      ...ACCENTS.map(([k, l]) => ["Colour", l + " accent", "", () => setAccent(k)]),
      ...S.projects.map((p) => ["Project", p.name, [p.code, p.client].filter(Boolean).join(" · "), () => openProject(p.id)]),
      ...S.projects.flatMap((p) =>
        p.tasks.map((t) => [
          "Task",
          t.name,
          [p.name, t.asg].filter(Boolean).join(" · "),
          () => {
            openProject(p.id, "board");
            bf = { id: p.id, q: t.name, who: "" };
            boardTools();
          },
        ]),
      ),
    );
    return list;
  }
  let pal = null;
  function closePalette() {
    if (!pal) return;
    pal.node.remove();
    if (pal.from && pal.from.isConnected) pal.from.focus({ preventScroll: true });
    pal = null;
  }
  function palette() {
    if (pal) return closePalette();
    if (busy()) return;
    const node = el(
      "div",
      "cmdk",
      `<div class="cmdk-box" role="dialog" aria-modal="true" aria-label="Search and commands"><div class="cmdk-in">${SEARCH}<input type="text" placeholder="Search projects, tasks, people or commands…" role="combobox" aria-expanded="true" aria-controls="cmdk-list" spellcheck="false" autocomplete="off"><kbd>Esc</kbd></div><div class="cmdk-list" id="cmdk-list" role="listbox"></div><div class="cmdk-ft"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span></div></div>`,
    );
    const all = commands(),
      input = node.querySelector("input"),
      box = node.querySelector(".cmdk-list");
    let hits = [],
      at = 0;
    const mark = () => {
      [...box.querySelectorAll("[data-i]")].forEach((b, i) => {
        b.setAttribute("aria-selected", i === at);
        if (i === at) {
          input.setAttribute("aria-activedescendant", b.id);
          b.scrollIntoView({ block: "nearest" });
        }
      });
    };
    const draw = () => {
      const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      hits = all
        .filter((c) => (words.length ? words.every((w) => c.slice(0, 3).join(" ").toLowerCase().includes(w)) : c[0] !== "Task"))
        .slice(0, 40);
      at = 0;
      box.innerHTML =
        hits
          .map(
            (c, i) =>
              `<button type="button" role="option" id="cmd${i}" data-i="${i}" tabindex="-1"><em>${c[0]}</em><b>${esc(c[1])}</b><small>${esc(c[2])}</small></button>`,
          )
          .join("") || '<p class="sub">No matches.</p>';
      mark();
    };
    const run = (i) => {
      const c = hits[i];
      if (!c) return;
      closePalette();
      c[3]();
    };
    input.oninput = draw;
    input.onkeydown = (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        at = (at + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % (hits.length || 1);
        mark();
      } else if (e.key === "Enter") {
        e.preventDefault();
        run(at);
      } else if (e.key === "Tab") e.preventDefault();
    };
    node.onclick = (e) => {
      if (e.target === node) return closePalette();
      const b = e.target.closest("[data-i]");
      if (b) {
        e.stopPropagation();
        run(+b.dataset.i);
      }
    };
    pal = { node, from: document.activeElement };
    body.append(node);
    draw();
    input.focus();
  }
  const searchBtn = el("button", "srch", `${SEARCH}<span>Search</span><kbd>${/Mac|iP(hone|ad)/.test(navigator.platform) ? "⌘" : "Ctrl "}K</kbd>`);
  searchBtn.type = "button";
  searchBtn.setAttribute("aria-label", "Search and commands");
  searchBtn.onclick = palette;
  q1(".tb .sp").after(searchBtn);

  let gAt = 0;
  addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      return palette();
    }
    if (pal) {
      if (e.key === "Escape") closePalette();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || busy() || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (Date.now() - gAt < 900 && "dps".includes(k)) {
      gAt = 0;
      return go({ d: "dash", p: "proj", s: "summary" }[k]);
    }
    if (k === "g") gAt = Date.now();
    else if (k === "/" || k === "?") {
      e.preventDefault();
      palette();
    } else if (k === "n" && !readOnly()) {
      e.preventDefault();
      q1("#newb").__o();
    } else if (k === "t") themeBtn.click();
  });

  /* ---------- 3. Projects table sorting ---------- */
  const find = (id) => S.projects.find((p) => p.id === id);
  /* one entry per table column: label and the value to sort by */
  const COLS = [
    ["Project", (p) => p.name],
    ["Client", (p) => p.client || ""],
    ["Owner", (p) => p.owner || ""],
    ["Progress", (p) => prog(p)],
    ["Current Phase", (p) => curPhase(p)],
    ["Priority", (p) => PRI.indexOf(p.pri)],
    ["Status", (p) => STATUS.indexOf(stOf(p))],
    ["Due", (p) => span(p)[1]],
  ];
  let sort = null; /* [column, 1 | -1] */
  function sortRows() {
    const tb = q1("#pl");
    if (!tb) return;
    document.querySelectorAll(".lt th").forEach((th, i) => {
      if (!COLS[i]) return;
      th.setAttribute("aria-sort", sort && sort[0] === i ? (sort[1] > 0 ? "ascending" : "descending") : "none");
    });
    if (!sort) return;
    const val = (tr) => COLS[sort[0]][1](find(tr.dataset.o));
    [...tb.querySelectorAll("tr.row")]
      .sort((a, b) => {
        const x = val(a),
          y = val(b);
        return sort[1] * (typeof x === "number" ? x - y : String(x).localeCompare(String(y)));
      })
      .forEach((tr) => tb.append(tr));
  }
  function projectTools() {
    const tool = q1("#app > .tool");
    if (!q1("#pl") || !tool) return;
    document.querySelectorAll(".lt th").forEach((th, i) => {
      if (!COLS[i]) return;
      th.innerHTML = `<button type="button" class="sorth" data-sort="${i}">${COLS[i][0]}</button>`;
    });
    const sel = el("select", "msort", `<option value="">Sort by…</option>${COLS.map((c, i) => `<option value="${i}"${sort && sort[0] === i ? " selected" : ""}>${c[0]}</option>`).join("")}`);
    sel.setAttribute("aria-label", "Sort projects");
    sel.onchange = () => {
      sort = sel.value === "" ? null : [+sel.value, 1];
      render();
    };
    const csv = el("button", "btn csv", "Export CSV");
    csv.type = "button";
    csv.onclick = () => exportProjects([...document.querySelectorAll("#pl tr.row")].map((tr) => find(tr.dataset.o)));
    tool.append(sel, csv);
    sortRows();
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-sort]");
    if (!b) return;
    const i = +b.dataset.sort;
    /* ascending → descending → original order */
    sort = !sort || sort[0] !== i ? [i, 1] : sort[1] > 0 ? [i, -1] : null;
    render();
    const again = q1(`[data-sort="${i}"]`);
    if (again) again.focus({ preventScroll: true });
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "q") sortRows();
  });

  /* ---------- 4. Board search and assignee filter ---------- */
  let bf = { id: null, q: "", who: "" };
  function boardTools() {
    const kb = q1(".kb"),
      p = cur();
    if (!kb || !p) return;
    if (bf.id !== p.id) bf = { id: p.id, q: "", who: "" };
    const old = q1(".bfil");
    if (old) old.remove();
    const people = [...new Set(p.tasks.map((t) => t.asg).filter(Boolean))].sort();
    if (!people.includes(bf.who)) bf.who = "";
    const bar = el(
      "div",
      "bfil",
      `<input type="search" placeholder="Filter tasks…" aria-label="Filter tasks" value="${esc(bf.q)}"><select aria-label="Filter by assignee"><option value="">Everyone</option>${people.map((n) => `<option${n === bf.who ? " selected" : ""}>${esc(n)}</option>`).join("")}</select><button type="button" class="btn">Clear</button><span class="sub" aria-live="polite"></span>`,
    );
    const [input, sel, clear, note] = bar.children;
    const apply = () => {
      const s = bf.q.trim().toLowerCase(),
        on = !!(s || bf.who);
      let shown = 0;
      kb.querySelectorAll(".kc").forEach((col) => {
        let n = 0;
        const cards = col.querySelectorAll(".kd");
        cards.forEach((c) => {
          const t = p.tasks.find((x) => x.id === c.dataset.drag),
            ok = !!t && (!bf.who || t.asg === bf.who) && (!s || (t.name + " " + t.asg + " " + phName(p, t.ph)).toLowerCase().includes(s));
          c.hidden = !ok;
          if (ok) n++;
        });
        col.querySelector("h4 span").textContent = on ? `${n}/${cards.length}` : cards.length;
        shown += n;
      });
      clear.hidden = !on;
      note.textContent = on ? `${shown} of ${p.tasks.length} tasks` : "";
    };
    input.oninput = () => {
      bf.q = input.value;
      apply();
    };
    sel.onchange = () => {
      bf.who = sel.value;
      apply();
    };
    clear.onclick = () => {
      bf.q = bf.who = input.value = sel.value = "";
      apply();
    };
    kb.before(bar);
    apply();
  }

  /* ---------- 5. CSV export ---------- */
  function download(name, rows) {
    /* cells that start like a formula are prefixed so spreadsheets show them as text */
    const cell = (v) => {
      let s = String(v == null ? "" : v);
      if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const a = el("a"),
      url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    a.href = url;
    a.download = name;
    body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportProjects(list) {
    download(`taskflow-projects-${TD}.csv`, [
      ["ID", "Project", "Client", "Client Type", "Owner", "Priority", "Status", "Progress %", "Current Phase", "Start", "Due", "Remarks"],
      ...list.map((p) => [p.code, p.name, p.client, p.ctype, p.owner, p.pri, stOf(p), prog(p), curPhase(p), span(p)[0], span(p)[1], p.remarks]),
    ]);
  }
  function exportTasks(p) {
    download(`${(p.code || "project").replace(/[^\w-]+/g, "-")}-tasks-${TD}.csv`, [
      ["Phase", "Task", "Assigned", "Planned Start", "Planned Days", "Start", "Days", "End", "Percent"],
      ...p.phases.flatMap((ph) =>
        p.tasks.filter((t) => t.ph === ph.id).map((t) => [ph.name, t.name, t.asg, pS(t), pD(t), t.start, t.days, end(t), t.pct]),
      ),
    ]);
  }
  function detailTools() {
    const tpl = q1(".dh [data-savetpl]"),
      p = cur();
    if (!tpl || !p) return;
    const b = el("button", "btn csv", "Export Tasks CSV");
    b.type = "button";
    b.onclick = () => exportTasks(cur());
    tpl.before(b);
  }

  /* ---------- 6. Undo after deleting ---------- */
  function undoBar(label, restore) {
    const old = q1(".undo");
    if (old) old.remove();
    const bar = el("div", "undo", `<span>${esc(label)}</span><button type="button">Undo</button><i></i>`);
    bar.setAttribute("role", "status");
    const timer = setTimeout(() => bar.remove(), 8000);
    bar.querySelector("button").onclick = () => {
      clearTimeout(timer);
      bar.remove();
      restore();
      save();
      render();
    };
    body.append(bar);
  }
  /* note what exists before the delete runs, then offer to put back only what disappeared */
  document.addEventListener(
    "click",
    (e) => {
      const d = e.target.dataset;
      if (!d || !(d.del || d.appr || d.rm || d.rmph)) return;
      const projects = S.projects.slice(),
        p = cur(),
        tasks = p ? p.tasks.slice() : [],
        phases = p ? p.phases.slice() : [];
      setTimeout(() => {
        const has = (list, x) => list.some((y) => y.id === x.id);
        const gone = projects.filter((x) => !has(S.projects, x));
        if (gone.length)
          return undoBar(`Deleted “${gone[0].name}”`, () =>
            gone.forEach((x) => {
              delete x.delReq;
              if (!has(S.projects, x)) S.projects.splice(projects.indexOf(x), 0, x);
            }),
          );
        const now = p && find(p.id);
        if (!now) return;
        const lostT = tasks.filter((x) => !has(now.tasks, x)),
          lostP = phases.filter((x) => !has(now.phases, x));
        if (!lostT.length && !lostP.length) return;
        undoBar(lostP.length ? `Deleted phase “${lostP[0].name}”` : `Deleted “${lostT[0].name}”`, () => {
          const q = find(p.id); /* the project may have been reloaded from the cloud meanwhile */
          if (!q) return;
          lostP.forEach((x) => !has(q.phases, x) && q.phases.splice(phases.indexOf(x), 0, x));
          lostT.forEach((x) => !has(q.tasks, x) && q.tasks.splice(tasks.indexOf(x), 0, x));
          autoStatus(q);
        });
      }, 0);
    },
    true,
  );

  window.tfExportProjects = exportProjects;
  window.tfSetAccent = setAccent;

  /* ---------- hook into render() ---------- */
  const draw = render;
  let seen = "";
  render = function () {
    draw();
    const key = S.view + "|" + S.open + "|" + S.tab;
    if (key !== seen) root.dataset.fresh = "1";
    else delete root.dataset.fresh;
    seen = key;
    /* sidebar: initials in a colour of their own for each project */
    document.querySelectorAll("#sp a.pi").forEach((a) => {
      const p = find(a.dataset.o),
        dot = a.querySelector(".dot");
      if (!p || !dot) return;
      const words = p.name.trim().split(/\s+/);
      dot.textContent = ((words[0] || "?")[0] + (words[1] || "").slice(0, 1)).toUpperCase();
      dot.style.background = COL[[...p.id + p.name].reduce((n, c) => n + c.charCodeAt(0), 0) % COL.length];
    });
    projectTools();
    detailTools();
    boardTools();
    document.querySelectorAll("#app .lt tr.row, #app .kd, #app .pl, #app .li").forEach((n, i) => n.style.setProperty("--i", Math.min(i, 14)));
  };
})();
