/*!
 * Liquid glass refraction for the web.
 *
 * The refraction math (Snell's law along the bezel, displacement + specular maps)
 * is adapted from winaviation/liquid-web (MIT, (c) 2026 wings), which in turn is based on
 * kube.io's "Liquid Glass with CSS & SVG" article.
 *
 * Only Blink (Chrome / Edge / Android) can use an SVG filter inside `backdrop-filter`,
 * so there the elements get real refraction. Everywhere else (Safari / iOS, Firefox)
 * nothing happens here and the CSS fallback in home.css (blur + saturate + rim light) stays.
 *
 * Usage:  PalaGlass.attach(element, { blur: 6, scale: 1.3, specular: 0.5 })
 * Size changes are tracked with a ResizeObserver, so animating width/height just works.
 */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";

  var supported = (function () {
    try {
      var ua = navigator.userAgent || "";
      var isApple = /iPhone|iPad|iPod/.test(ua); // every iOS browser is WebKit
      var brands = (navigator.userAgentData && navigator.userAgentData.brands) || [];
      var hasChromiumBrand = brands.some(function (b) { return /Chromium/i.test(b.brand); });
      var isBlink = (!!window.chrome || hasChromiumBrand) && !isApple;
      var probe = document.createElement("div");
      probe.style.backdropFilter = "url(#probe)";
      return isBlink && String(probe.style.backdropFilter).indexOf("url") !== -1;
    } catch (e) {
      return false;
    }
  })();

  var defs = null;
  var counter = 0;
  var instances = new Map();
  var canvas = document.createElement("canvas");
  var ctx = canvas.getContext("2d");
  var profileCache = {};

  function ensureDefs() {
    if (defs) return defs;
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
    defs = document.createElementNS(SVG_NS, "defs");
    svg.appendChild(defs);
    document.body.appendChild(svg);
    return defs;
  }

  function node(name, attrs) {
    var el = document.createElementNS(SVG_NS, name);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  }

  // x in [0,1] -> surface height. "convex squircle" is the Apple-looking bevel.
  function surface(x) {
    return Math.pow(1 - Math.pow(1 - x, 4), 1 / 4);
  }

  // Lateral displacement of a ray along a 1D cross-section of the bezel (Snell's law).
  function profile(glassThickness, bezelWidth, n, samples) {
    var key = glassThickness + "|" + bezelWidth + "|" + n + "|" + samples;
    if (profileCache[key]) return profileCache[key];
    var eta = 1 / n;
    var out = [];
    for (var i = 0; i < samples; i++) {
      var x = i / samples;
      var y = surface(x);
      var dx = x < 1 ? 0.0001 : -0.0001;
      var y2 = surface(Math.max(0, Math.min(1, x + dx)));
      var d = (y2 - y) / dx;
      var mag = Math.sqrt(d * d + 1);
      var nx = -d / mag;
      var ny = -1 / mag;
      var dot = ny;
      var k = 1 - eta * eta * (1 - dot * dot);
      if (k < 0) {
        out.push(0);
        continue;
      }
      var ks = Math.sqrt(k);
      var rx = -(eta * dot + ks) * nx;
      var ry = eta - (eta * dot + ks) * ny;
      out.push(rx * ((y * bezelWidth + glassThickness) / ry));
    }
    profileCache[key] = out;
    return out;
  }

  // Shared corner/edge remapping for a rounded rectangle.
  function corner(x1, y1, w, h, r) {
    var left = x1 < r, right = x1 >= w - r, top = y1 < r, bottom = y1 >= h - r;
    return {
      x: left ? x1 - r : right ? x1 - r - (w - r * 2) : 0,
      y: top ? y1 - r : bottom ? y1 - r - (h - r * 2) : 0,
    };
  }

  function displacementMap(w, h, r, bezel, maxDisp, prof) {
    var img = ctx.createImageData(w, h);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      d[i] = 128;
      d[i + 1] = 128;
      d[i + 2] = 0;
      d[i + 3] = 255;
    }
    var r2 = r * r;
    var rp2 = (r + 1) * (r + 1);
    var rb2 = Math.max(0, (r - bezel) * (r - bezel));
    for (var y1 = 0; y1 < h; y1++) {
      for (var x1 = 0; x1 < w; x1++) {
        var c = corner(x1, y1, w, h, r);
        var dist2 = c.x * c.x + c.y * c.y;
        if (dist2 > rp2 || dist2 < rb2) continue;
        var dist = Math.sqrt(dist2);
        var opacity = dist2 < r2 ? 1 : 1 - (dist - r) / (Math.sqrt(rp2) - r);
        var fromSide = r - dist;
        var cos = dist > 0 ? c.x / dist : 0;
        var sin = dist > 0 ? c.y / dist : 0;
        var ratio = Math.max(0, Math.min(1, fromSide / bezel));
        var idx = Math.max(0, Math.min(prof.length - 1, Math.floor(ratio * prof.length)));
        var amount = prof[idx] || 0;
        var dX = maxDisp > 0 ? (-cos * amount) / maxDisp : 0;
        var dY = maxDisp > 0 ? (-sin * amount) / maxDisp : 0;
        var p = (y1 * w + x1) * 4;
        d[p] = Math.max(0, Math.min(255, 128 + dX * 127 * opacity));
        d[p + 1] = Math.max(0, Math.min(255, 128 + dY * 127 * opacity));
      }
    }
    return img;
  }

  function specularMap(w, h, r) {
    var img = ctx.createImageData(w, h);
    var d = img.data;
    var angle = Math.PI / 3;
    var sv = [Math.cos(angle), Math.sin(angle)];
    var thick = 1.5;
    var r2 = r * r;
    var rp2 = (r + 1) * (r + 1);
    var rs2 = Math.max(0, (r - thick) * (r - thick));
    for (var y1 = 0; y1 < h; y1++) {
      for (var x1 = 0; x1 < w; x1++) {
        var c = corner(x1, y1, w, h, r);
        var dist2 = c.x * c.x + c.y * c.y;
        if (dist2 > rp2 || dist2 < rs2) continue;
        var dist = Math.sqrt(dist2);
        var fromSide = r - dist;
        var opacity = dist2 < r2 ? 1 : 1 - (dist - r) / (Math.sqrt(rp2) - r);
        var cos = dist > 0 ? c.x / dist : 0;
        var sin = dist > 0 ? -c.y / dist : 0;
        var dot = Math.abs(cos * sv[0] + sin * sv[1]);
        var edge = Math.max(0, Math.min(1, fromSide / thick));
        var falloff = Math.sqrt(1 - (1 - edge) * (1 - edge));
        var coef = dot * falloff;
        var color = Math.min(255, 255 * coef);
        var p = (y1 * w + x1) * 4;
        d[p] = d[p + 1] = d[p + 2] = color;
        d[p + 3] = Math.min(255, color * coef * opacity);
      }
    }
    return img;
  }

  function toURL(imageData) {
    canvas.width = imageData.width;
    canvas.height = imageData.height;
    ctx.putImageData(imageData, 0, 0);
    return canvas.toDataURL();
  }

  function build(el, opts) {
    var id = "palaglass" + ++counter;
    var filter = node("filter", {
      id: id,
      x: "-15%",
      y: "-15%",
      width: "130%",
      height: "130%",
      "color-interpolation-filters": "sRGB",
    });
    var blur = node("feGaussianBlur", { "in": "SourceGraphic", stdDeviation: opts.blur, result: "blurred" });
    var dispImg = node("feImage", { x: 0, y: 0, width: 10, height: 10, result: "dmap", preserveAspectRatio: "none" });
    var disp = node("feDisplacementMap", {
      "in": "blurred",
      in2: "dmap",
      scale: 0,
      xChannelSelector: "R",
      yChannelSelector: "G",
      result: "displaced",
    });
    var sat = node("feColorMatrix", { "in": "displaced", type: "saturate", values: "1.3", result: "sat" });
    var specImg = node("feImage", { x: 0, y: 0, width: 10, height: 10, result: "smap", preserveAspectRatio: "none" });
    var ct = node("feComponentTransfer", { "in": "smap", result: "sfade" });
    var fa = node("feFuncA", { type: "linear", slope: opts.specular });
    ct.appendChild(fa);
    var mix = node("feBlend", { "in": "sfade", in2: "sat", mode: "screen" });
    [blur, dispImg, disp, sat, specImg, ct, mix].forEach(function (n) { filter.appendChild(n); });
    ensureDefs().appendChild(filter);

    return { id: id, filter: filter, dispImg: dispImg, disp: disp, specImg: specImg, w: 0, h: 0, r: -1, last: 0, timer: 0, opts: opts, baked: null, x: 0, y: 0, paused: false, manual: false };
  }

  // Maps are baked once per (size, radius) and cached, so re-applying them is instant.
  var bakeCache = {};
  var bakeKeys = [];

  function warm(url) {
    try {
      var im = new Image();
      im.src = url;
      if (im.decode) im.decode().catch(function () {});
    } catch (e) { /* ignore */ }
  }

  function bake(w, h, r, bezelOpt) {
    var bezel = bezelOpt || Math.max(8, Math.min(26, Math.round(Math.min(w, h) * 0.3)));
    bezel = Math.min(bezel, Math.max(4, r));
    var key = w + "|" + h + "|" + r + "|" + bezel;
    if (bakeCache[key]) return bakeCache[key];
    var prof = profile(100, bezel, 1.5, 128);
    var maxDisp = 0;
    for (var i = 0; i < prof.length; i++) maxDisp = Math.max(maxDisp, Math.abs(prof[i]));
    var out = {
      w: w,
      h: h,
      maxDisp: maxDisp,
      disp: toURL(displacementMap(w, h, r, bezel, maxDisp || 1, prof)),
      spec: toURL(specularMap(w, h, r)),
    };
    bakeCache[key] = out;
    bakeKeys.push(key);
    if (bakeKeys.length > 8) delete bakeCache[bakeKeys.shift()];
    warm(out.disp);
    warm(out.spec);
    return out;
  }

  // Push baked maps into the filter (only touches the DOM for what changed).
  function apply(inst, b, x, y) {
    if (inst.baked !== b) {
      inst.dispImg.setAttribute("width", b.w);
      inst.dispImg.setAttribute("height", b.h);
      inst.specImg.setAttribute("width", b.w);
      inst.specImg.setAttribute("height", b.h);
      inst.dispImg.setAttribute("href", b.disp);
      inst.specImg.setAttribute("href", b.spec);
      inst.disp.setAttribute("scale", (b.maxDisp * inst.opts.scale).toFixed(2));
      inst.baked = b;
    }
    if (inst.x !== x || inst.y !== y) {
      inst.dispImg.setAttribute("x", x);
      inst.dispImg.setAttribute("y", y);
      inst.specImg.setAttribute("x", x);
      inst.specImg.setAttribute("y", y);
      inst.x = x;
      inst.y = y;
    }
  }

  function update(el) {
    var inst = instances.get(el);
    if (!inst || inst.paused || inst.manual) return;
    var w = Math.round(el.offsetWidth);
    var h = Math.round(el.offsetHeight);
    if (w < 12 || h < 12 || w * h > 1100000) return;
    var cssR = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    var r = Math.round(Math.min(cssR, Math.min(w, h) / 2));
    if (Math.abs(w - inst.w) < 2 && Math.abs(h - inst.h) < 2 && r === inst.r) return;
    inst.w = w;
    inst.h = h;
    inst.r = r;
    apply(inst, bake(w, h, r, inst.opts.bezel), 0, 0);
  }

  // Leading + trailing throttle so animated sizes stay cheap.
  function schedule(el) {
    var inst = instances.get(el);
    if (!inst) return;
    var now = performance.now();
    clearTimeout(inst.timer);
    if (now - inst.last > 110) {
      inst.last = now;
      update(el);
    } else {
      inst.timer = setTimeout(function () {
        inst.last = performance.now();
        update(el);
      }, 110);
    }
  }

  var ro = "ResizeObserver" in window ? new ResizeObserver(function (entries) {
    entries.forEach(function (e) { schedule(e.target); });
  }) : null;

  function attach(el, options) {
    if (!supported || !el || instances.has(el)) return false;
    var opts = Object.assign({ blur: 5, scale: 1.3, specular: 0.5 }, options || {});
    var inst = build(el, opts);
    instances.set(el, inst);
    el.classList.add("lg-fx");
    el.style.backdropFilter = "url(#" + inst.id + ")";
    el.style.webkitBackdropFilter = "url(#" + inst.id + ")";
    if (ro) ro.observe(el);
    update(el);
    return true;
  }

  // While an element animates its size the baked maps would be stale (a small circle map
  // stretched over a big panel looks wrong), so those moments fall back to the CSS blur glass.
  function pause(el) {
    var inst = instances.get(el);
    if (!inst || inst.paused) return;
    inst.paused = true;
    clearTimeout(inst.timer);
    el.classList.remove("lg-fx");
    el.style.backdropFilter = "";
    el.style.webkitBackdropFilter = "";
  }

  function resume(el) {
    var inst = instances.get(el);
    if (!inst || (!inst.paused && !inst.manual)) return;
    inst.paused = false;
    inst.manual = false;
    inst.w = 0;
    update(el);
    el.classList.add("lg-fx");
    el.style.backdropFilter = "url(#" + inst.id + ")";
    el.style.webkitBackdropFilter = "url(#" + inst.id + ")";
  }


  // Morph mode: while the element's box is animating (clip-path teardrop), the glass stays ON the whole
  // time. The maps are baked for the FINAL size and offset so they sit where the final panel will be;
  // the refraction rim then "arrives" as the shape grows into it, and there is no blur -> glass swap at the end.
  function morphBegin(el, w, h, r) {
    var inst = instances.get(el);
    if (!inst || !w || !h) return;
    clearTimeout(inst.timer);
    inst.manual = true;
    inst.paused = false;
    apply(inst, bake(Math.round(w), Math.round(h), Math.round(r), inst.opts.bezel), inst.x, inst.y);
    el.classList.add("lg-fx");
    el.style.backdropFilter = "url(#" + inst.id + ")";
    el.style.webkitBackdropFilter = "url(#" + inst.id + ")";
  }

  function morphMove(el, x, y) {
    var inst = instances.get(el);
    if (!inst || !inst.manual || !inst.baked) return;
    apply(inst, inst.baked, Math.round(x), Math.round(y));
  }

  function prebake(w, h, r) {
    if (!supported) return;
    bake(Math.round(w), Math.round(h), Math.round(r));
  }

  function attachAll(root) {
    (root || document).querySelectorAll("[data-glass]").forEach(function (el) {
      attach(el, {
        blur: parseFloat(el.dataset.glassBlur) || 5,
        scale: parseFloat(el.dataset.glassScale) || 1.3,
        specular: el.dataset.glassSpecular ? parseFloat(el.dataset.glassSpecular) : 0.5,
      });
    });
  }

  window.PalaGlass = { supported: supported, attach: attach, attachAll: attachAll, refresh: update, pause: pause, resume: resume, morphBegin: morphBegin, morphMove: morphMove, prebake: prebake };
})();
