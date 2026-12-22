/* Taskflow World Map: a globe and a flat map showing project and business-partner locations.
   Loads its map data on first use: d3 (drawing), countries (shapes) and, only when a place is searched, cities. */
(function () {
  const BASE = (document.currentScript && document.currentScript.src.replace(/[^/]*$/, "")) || "worldmap/";
  const done = {};
  const load = (f) =>
    (done[f] =
      done[f] ||
      new Promise((ok, no) => {
        const s = document.createElement("script");
        s.src = BASE + f;
        s.onload = ok;
        s.onerror = () => no(new Error("Could not load " + f));
        document.head.append(s);
      }));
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
      xb = cb.getContext("2d"),
      xt = ct.getContext("2d"),
      tip = $(".wm-tip"),
      card = $(".wm-card");
    try {
      await load("d3.min.js");
      await load("countries.js");
    } catch (e) {
      $(".wm-load").textContent = "The map could not be loaded. Check that the worldmap folder is next to index.html.";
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
      pal = PAL();
    const gp = d3.geoOrthographic().clipAngle(90).precision(0.5),
      fp = d3.geoNaturalEarth1().precision(0.5),
      pathB = d3.geoPath(gp, xb),
      pathBF = d3.geoPath(fp, xb),
      pathT = d3.geoPath(gp, xt),
      pathTF = d3.geoPath(fp, xt);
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
        d = devicePixelRatio || 1;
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
        sphere = { type: "Sphere" };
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
      xb.beginPath();
      path(d3.geoGraticule10());
      xb.strokeStyle = pal.grid;
      xb.lineWidth = 0.6;
      xb.stroke();
      const c = [-rot[0], -rot[1]],
        reach = globe ? Math.PI / 2 + 0.1 : 99;
      xb.beginPath();
      for (const f of land) if (!globe || d3.geoDistance(c, f.center) < reach + f.radius) path(f);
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
        xt.shadowColor = "rgba(0,20,60,.45)";
        xt.shadowBlur = 6;
        xt.shadowOffsetY = 2;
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
        rot = [rot[0] + 0.06, rot[1]];
        dirty = true;
      }
      if (dirty) {
        drawBase();
        dirty = false;
        drawTop(t);
      } else if (pulsing() && t - (frame.l || 0) > 33) drawTop(t);
      if (dirty === false) frame.l = t;
    }

    /* ---------- moving the view ---------- */
    const mv = () => {
      dirty = true;
      fly = null;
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
          dirty = true;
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
        pan = [0, 0];
        if (mode === "flat") k = 1;
        else k = 1.4;
        fit();
        dirty = true;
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
    if (items.length) {
      const mp = { type: "MultiPoint", coordinates: items.map(lonlat) },
        ctr = d3.geoCentroid(mp);
      rot = [-ctr[0], -ctr[1]];
      k = 1;
    }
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
