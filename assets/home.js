(function () {
  "use strict";

  var repoUrl = new URL(".", window.location.href).href;
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ── Tweaks shown on the page. Edit / add entries here. ──
     `id` is matched (case-insensitive, no spaces) against the Name/Package in `Packages`,
     so once the .deb is uploaded the card also gets an "Open" link to its depiction. */
  var TWEAKS = [
    { id: "BigQuickActions", name: "BigQuickActions", kicker: "Quick Actions", desc: "Quick actions in the style of iOS 18 – 26." },
    { id: "BlurSearch", name: "BlurSearch", kicker: "Settings", desc: "A search bar for Settings in the style of iOS 26 – 27." },
    { id: "LS18", name: "LS18", kicker: "Lock Screen", desc: "The iOS 18 Lock Screen customization." },
  ];

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = function (v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };

  /* ───────── Repo URL, copy button, add-to links ───────── */

  function setupLinks() {
    $("#repo-url").textContent = repoUrl;
    $("#add-sileo").href = "sileo://source/" + repoUrl;
    $("#add-zebra").href = "zbra://sources/add/" + repoUrl;
    $("#add-cydia").href = "cydia://url/https://cydia.saurik.com/api/share#?source=" + encodeURIComponent(repoUrl);

    var btn = $("#copy-url");
    var status = $("#copy-status");
    var timer = 0;
    btn.addEventListener("click", function () {
      var done = function (ok) {
        btn.textContent = ok ? "Copied" : "Error";
        btn.classList.toggle("done", ok);
        status.textContent = ok ? "Repo URL copied" : "Could not copy the URL";
        clearTimeout(timer);
        timer = setTimeout(function () {
          btn.textContent = "Copy";
          btn.classList.remove("done");
        }, 1800);
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(repoUrl).then(function () { done(true); }, function () { fallbackCopy(done); });
      } else {
        fallbackCopy(done);
      }
    });
  }

  function fallbackCopy(done) {
    var range = document.createRange();
    var el = $("#repo-url");
    range.selectNodeContents(el);
    var sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { /* ignore */ }
    sel.removeAllRanges();
    done(ok);
  }

  /* ───────── Tweak cards ───────── */

  function renderTweaks() {
    var list = $("#tweak-list");
    list.innerHTML = TWEAKS.map(function (t, i) {
      return (
        '<article class="tweak glass glass-card reveal" data-glass data-glass-blur="6" data-id="' + esc(t.id) + '">' +
        '<div class="tweak-meta"><span>' + esc(t.kicker) + '</span><b>' + String(i + 1).padStart(2, "0") + "</b></div>" +
        '<h3 class="tweak-name">' + esc(t.name) + "</h3>" +
        '<p class="tweak-desc">' + esc(t.desc) + "</p>" +
        "</article>"
      );
    }).join("");
    $("#tweak-count").textContent = TWEAKS.length + (TWEAKS.length === 1 ? " tweak" : " tweaks");
  }

  function parsePackages(text) {
    return text.split(/\n\s*\n/).map(function (block) {
      var f = {};
      var last = null;
      block.split("\n").forEach(function (line) {
        if (/^\s/.test(line) && last) f[last] += "\n" + line.trim();
        else if (line.indexOf(":") > -1) {
          var i = line.indexOf(":");
          last = line.slice(0, i).trim();
          f[last] = line.slice(i + 1).trim();
        }
      });
      return f;
    }).filter(function (f) { return f.Package; });
  }

  // When the .debs exist, link each card to its depiction.
  function linkPackages() {
    fetch("Packages", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw 0; return r.text(); })
      .then(function (text) {
        var pkgs = parsePackages(text);
        TWEAKS.forEach(function (t) {
          var key = t.id.toLowerCase();
          var match = pkgs.filter(function (p) {
            return (p.Name || p.Package).toLowerCase().replace(/\s+/g, "") === key || p.Package.toLowerCase().indexOf(key) > -1;
          }).pop();
          if (!match) return;
          var card = document.querySelector('.tweak[data-id="' + t.id + '"]');
          if (!card) return;
          var a = document.createElement("a");
          a.className = "tweak-open";
          a.href = "depictions/web/?p=" + encodeURIComponent(match.Package);
          a.textContent = "Open · v" + match.Version;
          card.appendChild(a);
        });
      })
      .catch(function () { /* no Packages yet — cards stay as they are */ });
  }

  /* ───────── Scroll reveal ───────── */

  function setupReveal() {
    var els = document.querySelectorAll(".reveal");
    if (!("IntersectionObserver" in window) || reduceMotion) {
      els.forEach(function (el) { el.classList.add("in"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          e.target.classList.add("in");
        } else if (e.boundingClientRect.top > 0) {
          e.target.classList.remove("in"); // went back below the fold: replay on the next scroll down
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
    els.forEach(function (el) { io.observe(el); });
  }

  function setupPointerGlow() {
    document.addEventListener("pointermove", function (e) {
      var card = e.target.closest && e.target.closest(".glass-card");
      if (!card || e.pointerType === "touch") return;
      var r = card.getBoundingClientRect();
      card.style.setProperty("--mx", e.clientX - r.left + "px");
      card.style.setProperty("--my", e.clientY - r.top + "px");
    }, { passive: true });
  }

  /* ───────── Morph menu: orb → drop → menu ─────────
     Port of MorphMenu v0.9 (iOS 26 `_UILiquidMorphAnimation` timeline, see its README).
     Two shapes are springing independently and merged with a smooth SDF union:
       platform = the menu body (starts as a tiny capsule inside the button, springs to the menu frame)
       disc     = the button itself (shrinks and slides 25 % of the way toward the menu centre)
     The union's contour is extracted every frame (marching squares) and used as the clip-path of the
     glass panel, which is what gives the neck / teardrop. Springs, delays and kicks follow the table
     in the README (mainEject 0.5/0.75, mainAbsorb 0.7/0.8, kick ±80·f·(2·anchorY−1), union 20 pt …),
     all multiplied by the 0.7 speed factor. At rest the panel becomes a plain rounded rect again so
     the Chromium refraction filter can take over. */

  function Spring() { this.x = 0; this.v = 0; this.t = 0; this.k = 0; this.c = 0; }
  Spring.prototype.tune = function (w, z) { this.k = w * w; this.c = 2 * z * w; };
  Spring.prototype.step = function (dt) {
    var n = Math.max(1, Math.ceil(dt * 240));
    var h = dt / n;
    for (var i = 0; i < n; i++) {
      this.v += (-this.k * (this.x - this.t) - this.c * this.v) * h;
      this.x += this.v * h;
    }
  };
  Spring.prototype.rest = function () { return Math.abs(this.x - this.t) < 0.2 && Math.abs(this.v) < 2; };

  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };

  // Marching squares over a scalar field -> smooth closed path string (loops of the f = 0 contour).
  function contourPath(f, nx, ny, g) {
    var W1 = nx + 1;
    var adj = new Map();
    function link(a, b) {
      var A = adj.get(a); if (!A) adj.set(a, (A = []));
      var B = adj.get(b); if (!B) adj.set(b, (B = []));
      A.push(b); B.push(a);
    }
    function pt(id) {
      var vert = id >> 1, vertical = id & 1;
      var i = vert % W1, j = (vert - i) / W1;
      var a = f[vert];
      var b = vertical ? f[vert + W1] : f[vert + 1];
      var t = a / (a - b);
      return vertical ? [i * g, (j + t) * g] : [(i + t) * g, j * g];
    }
    for (var j = 0; j < ny; j++) {
      for (var i = 0; i < nx; i++) {
        var v0 = f[j * W1 + i], v1 = f[j * W1 + i + 1], v2 = f[(j + 1) * W1 + i + 1], v3 = f[(j + 1) * W1 + i];
        var idx = (v0 < 0 ? 1 : 0) | (v1 < 0 ? 2 : 0) | (v2 < 0 ? 4 : 0) | (v3 < 0 ? 8 : 0);
        if (idx === 0 || idx === 15) continue;
        var T = (j * W1 + i) * 2;           // top    edge
        var B = ((j + 1) * W1 + i) * 2;     // bottom edge
        var L = (j * W1 + i) * 2 + 1;       // left   edge
        var R = (j * W1 + i + 1) * 2 + 1;   // right  edge
        switch (idx) {
          case 1: case 14: link(L, T); break;
          case 2: case 13: link(T, R); break;
          case 3: case 12: link(L, R); break;
          case 4: case 11: link(R, B); break;
          case 6: case 9: link(T, B); break;
          case 7: case 8: link(L, B); break;
          case 5:
            if ((v0 + v1 + v2 + v3) / 4 < 0) { link(T, R); link(L, B); } else { link(L, T); link(R, B); }
            break;
          case 10:
            if ((v0 + v1 + v2 + v3) / 4 < 0) { link(L, T); link(R, B); } else { link(T, R); link(L, B); }
            break;
        }
      }
    }
    var seen = new Set();
    var d = "";
    adj.forEach(function (_, start) {
      if (seen.has(start)) return;
      var loop = [];
      var prev = -1, cur = start;
      for (var guard = 0; guard < 6000; guard++) {
        seen.add(cur);
        loop.push(pt(cur));
        var n = adj.get(cur);
        var next = n[0] === prev ? n[1] : n[0];
        if (next === undefined || next === start) break;
        prev = cur; cur = next;
      }
      var n = loop.length;
      if (n < 3) return;
      // quadratic smoothing through edge midpoints
      var m0 = [(loop[0][0] + loop[1][0]) / 2, (loop[0][1] + loop[1][1]) / 2];
      d += "M" + m0[0].toFixed(1) + " " + m0[1].toFixed(1);
      for (var k = 1; k <= n; k++) {
        var p = loop[k % n], q = loop[(k + 1) % n];
        d += "Q" + p[0].toFixed(1) + " " + p[1].toFixed(1) + " " + ((p[0] + q[0]) / 2).toFixed(1) + " " + ((p[1] + q[1]) / 2).toFixed(1);
      }
      d += "Z";
    });
    return d;
  }

  function setupMorph() {
    var orb = $("#orb");
    var panel = $("#morph");
    var scrim = $("#morph-scrim");
    var closeBtn = $("#morph-close");
    var inner = $(".morph-inner", panel);
    var rimPath = $("#morph-rim path");
    var SPEED = 0.7, TAU = Math.PI * 2, GRID = 3;

    var C = {};
    ["pw", "ph", "pcx", "pcy", "pr", "kick", "bcx", "bcy", "br", "bk", "k", "cp"].forEach(function (n) { C[n] = new Spring(); });
    var G = null;            // geometry of the current open/close
    var isOpen = false, live = false, morphing = false;
    var raf = 0, last = 0, t0 = 0, events = [], ev = 0;
    var field = new Float32Array(0);

    function to(n, target, resp, zeta) { C[n].t = target; C[n].tune(TAU / (resp * SPEED), zeta); }
    function setAll(o) { for (var n in o) { C[n].x = C[n].t = o[n]; C[n].v = 0; } }

    function geom() {
      var b = orb.getBoundingClientRect();
      var vw = document.documentElement.clientWidth, vh = window.innerHeight;
      var W = Math.min(260, vw - 24);
      panel.style.setProperty("--mw", W + "px");
      panel.classList.add("live");
      var H = inner.offsetHeight;
      var right = Math.min(b.right, vw - 12);
      var left = right - W;
      var top = Math.max(12, Math.min(b.top, vh - 12 - H));
      var bc = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      var mc = { x: left + W / 2, y: top + H / 2 };
      var a = clamp(bc.y / vh, 0, 1);
      var f = clamp((H - 60) / 140, 0.5, 1);
      return {
        W: W, H: H, left: left, top: top, bc: bc, mc: mc, btnR: b.width / 2,
        s1: (b.height * 0.5) / Math.max(W, H),          // "Source": menu scaled to half the button height
        kick: -80 * f * (2 * a - 1),                    // "Kick" / "Kick ejectee"
        bkick: 40 * f * (2 * a - 1),                    // "Kick source" (button rises)
      };
    }

    /* SDF of the two shapes + polynomial smooth-min (the "Smooth on/off" union) */
    function render() {
      var hw = Math.max(0.5, C.pw.x / 2), hh = Math.max(0.5, C.ph.x / 2);
      var r = clamp(C.pr.x, 0, Math.min(hw, hh));
      var pcx = C.pcx.x, pcy = C.pcy.x + C.kick.x;
      var bx = C.bcx.x, by = C.bcy.x + C.bk.x, br = Math.max(0.5, C.br.x);
      var k = Math.max(0.001, C.k.x);
      var pad = Math.max(k, 0) + 6;
      var x0 = Math.floor(Math.min(pcx - hw, bx - br) - pad);
      var y0 = Math.floor(Math.min(pcy - hh, by - br) - pad);
      var x1 = Math.ceil(Math.max(pcx + hw, bx + br) + pad);
      var y1 = Math.ceil(Math.max(pcy + hh, by + br) + pad);
      var nx = Math.ceil((x1 - x0) / GRID), ny = Math.ceil((y1 - y0) / GRID);
      var W1 = nx + 1;
      if (field.length < W1 * (ny + 1)) field = new Float32Array(W1 * (ny + 1));
      var qr = r;
      for (var j = 0; j <= ny; j++) {
        var y = y0 + j * GRID;
        for (var i = 0; i <= nx; i++) {
          var x = x0 + i * GRID;
          var qx = Math.abs(x - pcx) - hw + qr, qy = Math.abs(y - pcy) - hh + qr;
          var dA = Math.sqrt(Math.max(qx, 0) * Math.max(qx, 0) + Math.max(qy, 0) * Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - qr;
          var dx = x - bx, dy = y - by;
          var dB = Math.sqrt(dx * dx + dy * dy) - br;
          var h = Math.max(k - Math.abs(dA - dB), 0) / k;
          field[j * W1 + i] = Math.min(dA, dB) - h * h * k * 0.25;
        }
      }
      var d = contourPath(field, nx, ny, GRID);
      panel.style.left = x0 + "px";
      panel.style.top = y0 + "px";
      panel.style.width = nx * GRID + "px";
      panel.style.height = ny * GRID + "px";
      panel.style.clipPath = 'path("' + d + '")';
      if (window.PalaGlass) window.PalaGlass.morphMove(panel, G.left - x0, G.top - y0);
      rimPath.setAttribute("d", d);

      // content rides on the platform: scaled with it, un-blurs once the glass exists
      var s = Math.max(0.001, Math.min(C.pw.x / G.W, C.ph.x / G.H));
      inner.style.transform = "translate(" + (pcx - hw - x0) + "px," + (pcy - hh - y0) + "px) scale(" + s + ")";
      var p = clamp(C.cp.x / 100, 0, 1);
      inner.style.opacity = p;
      inner.style.filter = p > 0.995 ? "" : "blur(" + (1 - p) * 10 + "px)";
    }

    function enterMorph() {
      // keep the Chromium glass on during the whole morph (maps are baked for the final menu size)
      if (window.PalaGlass) window.PalaGlass.morphBegin(panel, G.W, G.H, 32);
      if (morphing) return;
      morphing = true;
      panel.classList.add("morphing");
      panel.classList.add("live");
    }

    // plain rounded rect again (identical outline) so the refraction filter can be applied
    function applyRest() {
      morphing = false;
      panel.classList.remove("morphing");
      panel.style.clipPath = "";
      panel.style.left = G.left + "px";
      panel.style.top = G.top + "px";
      panel.style.width = G.W + "px";
      panel.style.height = G.H + "px";
      inner.style.transform = "";
      inner.style.opacity = "";
      inner.style.filter = "";
      if (window.PalaGlass) window.PalaGlass.resume(panel);
    }

    function showOrb() {
      orb.style.transition = "none";
      orb.classList.remove("away");
      void orb.offsetWidth;
      orb.style.transition = "";
    }

    function finalize() {
      live = false;
      morphing = false;
      panel.classList.remove("live", "morphing");
      panel.style.clipPath = "";
      scrim.classList.remove("on");
      showOrb();
    }

    function settle() {
      raf = 0;
      if (isOpen) {
        setAll({ pw: G.W, ph: G.H, pcx: G.mc.x, pcy: G.mc.y, pr: 32, kick: 0, k: 0, cp: 100 });
        applyRest();
      } else {
        finalize();
      }
    }

    function frame() {
      var now = performance.now(); // same clock as t0 (the rAF argument can differ under throttling / test clocks)
      var dt = clamp((now - last) / 1000, 0, 0.04);
      last = now;
      var el = (now - t0) / 1000;
      while (ev < events.length && el >= events[ev][0] * SPEED) { events[ev][1](); ev++; }
      var all = ev >= events.length;
      for (var n in C) {
        C[n].step(dt);
        if (!C[n].rest()) all = false;
      }
      render();
      if (all || el > 2.2) { settle(); return; }
      raf = requestAnimationFrame(frame);
    }

    function run() {
      if (reduceMotion) { settle(); return; }
      t0 = last = performance.now();
      ev = 0;
      if (!raf) raf = requestAnimationFrame(frame);
    }

    function open() {
      if (isOpen) return;
      var g = geom();
      G = g;
      enterMorph();
      if (!live) {
        // "Source": menu scaled to half the button height, as a capsule, in the centre of the button
        setAll({
          pw: g.W * g.s1, ph: g.H * g.s1, pcx: g.bc.x, pcy: g.bc.y, pr: Math.min(g.W, g.H) * g.s1 / 2, kick: 0,
          bcx: g.bc.x, bcy: g.bc.y, br: g.btnR, bk: 0, k: 0.001, cp: 0,
        });
      }
      live = true;
      isOpen = true;
      scrim.classList.add("on");
      render();                       // first frame is drawn before the real button disappears
      orb.classList.add("away");
      orb.setAttribute("aria-expanded", "true");
      panel.setAttribute("aria-hidden", "false");
      events = [
        [0, function () {
          // Expanded, Overrounded + Kick + Smooth on (+ the button turning into the drop)
          to("pw", g.W, 0.5, 0.75); to("ph", g.H, 0.5, 0.75);
          to("pcx", g.mc.x, 0.5, 0.75); to("pcy", g.mc.y, 0.5, 0.75);
          to("pr", g.W, 0.5, 0.75);
          to("kick", g.kick, 0.2, 1);
          to("bcx", g.bc.x + 0.25 * (g.mc.x - g.bc.x), 0.5, 0.75);
          to("bcy", g.bc.y + 0.25 * (g.mc.y - g.bc.y), 0.5, 0.75);
          to("br", g.btnR * 0.75, 0.5, 0.75);
          to("bk", 0, 0.3, 1);
          to("k", 20, 0.1, 1);
        }],
        [0.08, function () { to("cp", 100, 0.3, 1); }],                    // content un-blurs after the glass is born
        [0.1, function () {                                                // Fully expanded / Unkick / Smooth off
          to("pr", 32, 0.5, 0.75); to("kick", 0, 0.5, 0.75); to("k", 0, 0.6, 1);
        }],
      ];
      run();
      setTimeout(function () {
        var first = $(".morph-item", panel);
        if (isOpen && first && orb.dataset.kb === "1") first.focus();
      }, 200);
    }

    function close(refocus) {
      if (!isOpen) return;
      isOpen = false;
      var g = geom();
      G = g;
      enterMorph();
      orb.setAttribute("aria-expanded", "false");
      panel.setAttribute("aria-hidden", "true");
      events = [
        [0, function () {
          // Source + mainAbsorb: platform back into a tiny capsule, drop back into the button
          to("pw", g.W * g.s1, 0.7, 0.8); to("ph", g.H * g.s1, 0.7, 0.8);
          to("pcx", g.bc.x, 0.7, 0.8); to("pcy", g.bc.y, 0.7, 0.8);
          to("pr", g.W * g.s1 / 2, 0.7, 0.8);
          to("kick", g.kick, 0.2, 1);                  // Kick ejectee
          to("bcx", g.bc.x, 0.7, 0.8); to("bcy", g.bc.y, 0.7, 0.8); to("br", g.btnR, 0.7, 0.8);
          to("bk", g.bkick, 0.25, 1);                  // Kick source (button rises)
          to("k", 20, 0.1, 1);
          to("cp", 0, 0.2, 1);                         // content blurs out first
        }],
        [0.07, function () { to("kick", 0, 0.7, 0.8); }],   // Unkick ejectee
        [0.15, function () { to("bk", 0, 0.7, 0.8); }],     // Unkick source
        [0.3, function () { to("k", 0, 0.6, 1); }],
      ];
      if (refocus && orb.dataset.kb === "1") orb.focus();
      run();
    }

    orb.addEventListener("click", function (e) {
      orb.dataset.kb = e.detail === 0 ? "1" : "0"; // keyboard activation moves focus into the menu
      isOpen ? close(true) : open();
    });
    closeBtn.addEventListener("click", function () { close(true); });
    scrim.addEventListener("pointerdown", function () { close(false); });
    panel.addEventListener("click", function (e) {
      if (e.target.closest(".morph-item")) setTimeout(function () { close(false); }, 120);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && isOpen) close(true);
    });
    window.addEventListener("resize", function () {
      if (!isOpen || raf) return;
      G = geom();
      setAll({ pw: G.W, ph: G.H, pcx: G.mc.x, pcy: G.mc.y });
      applyRest();
    });
    window.addEventListener("scroll", function () { if (isOpen) close(false); }, { passive: true });

    // bake the menu's refraction maps while idle, so the first open is instant too
    if (window.PalaGlass && window.PalaGlass.supported) {
      setTimeout(function () {
        if (isOpen || live) return;
        var g = geom();
        panel.classList.remove("live");
        window.PalaGlass.prebake(g.W, g.H, 32);
      }, 2500);
    }
  }

  /* ───────── Scroll fade: things leaving through the top dissolve, and come back going up ─────────
     Applied on the glass element itself (opacity + individual translate/scale props). A wrapper with
     opacity / will-change would be a backdrop root in Chromium and kill the glass of everything inside. */

  function setupScrollFade() {
    if (reduceMotion) return;
    var ticking = false;
    var LINE = 96; // roughly under the top bar
    function update() {
      ticking = false;
      document.querySelectorAll(".reveal.in").forEach(function (el) {
        var r = el.getBoundingClientRect();
        var h = Math.min(r.height, 320);
        var t = clamp((r.bottom - LINE) / h, 0, 1);
        t = t * t * (3 - 2 * t);
        if (t >= 0.999) {
          if (el.classList.contains("fading")) {
            el.classList.remove("fading");
            el.style.opacity = "";
            el.style.translate = "";
            el.style.scale = "";
          }
        } else {
          el.classList.add("fading");
          el.style.opacity = t.toFixed(3);
          el.style.translate = "0 " + ((1 - t) * -26).toFixed(1) + "px";
          el.style.scale = (0.97 + 0.03 * t).toFixed(4);
        }
      });
    }
    window.addEventListener("scroll", function () {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }, { passive: true });
    update();
  }

  /* ───────── Boot ───────── */

  function boot() {
    setupLinks();
    renderTweaks();
    linkPackages();
    setupReveal();
    setupPointerGlow();
    setupMorph();
    setupScrollFade();
    if (window.PalaGlass) {
      window.PalaGlass.attachAll();
      window.PalaGlass.pause($(".nav-pill"));    // resumed once the intro width animation ends
    }

    var root = document.documentElement;
    var go = function () {
      // short beat so the collapsed "Pala Repo" pill is seen before it stretches open
      setTimeout(function () { requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          root.classList.add("is-ready");
          setTimeout(function () {
            root.classList.add("is-settled");
            if (window.PalaGlass) window.PalaGlass.resume($(".nav-pill"));
          }, 1800);
        });
      }); }, 450);
    };
    if (document.readyState === "complete") go();
    else window.addEventListener("load", go, { once: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
