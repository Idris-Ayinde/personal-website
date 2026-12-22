// Foreground motion on the content pages: the page's heading gathers out of stars, and key figures spin up to
// their value the first time they are seen. Everything else that moves in the page is CSS (see style.css).
// Loaded in <head>, not deferred, so the heading is already hidden at first paint. The text itself is never
// changed, so screen readers, search and copying see it as written. Does nothing with reduced motion.
(function () {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !window.IntersectionObserver) return;
  var root = document.documentElement;
  // Coming from the project list, the Moat Finder title already flies into place (a view transition).
  var morphs = /moat-finder/.test(location.pathname) && /projects/.test(document.referrer) && "onpagereveal" in window;
  if (!morphs) root.classList.add("gather");   // CSS fades the heading in by itself, whatever happens below
  // once only: switching language shows the other heading, which would otherwise start its own fade
  document.addEventListener("animationend", function (e) { if (e.animationName === "appear") root.classList.remove("gather"); });

  // ---- the heading: sample its letters, then fly a star to each sample ----
  function gather() {
    var h = Array.prototype.filter.call(document.querySelectorAll("h1"), function (e) { return e.offsetParent; })[0];
    if (!h || scrollY > 200) return;
    var range = document.createRange(); range.selectNodeContents(h);
    var rects = range.getClientRects(), box = rects[0];
    if (rects.length !== 1 || !box.width) return;
    var W = root.clientWidth, H = Math.ceil(box.bottom + scrollY + 180), dpr = Math.min(devicePixelRatio || 1, 2), cs = getComputedStyle(h);
    var mask = document.createElement("canvas"), m = mask.getContext("2d", { willReadFrequently: true });
    mask.width = Math.ceil(box.width + 8); mask.height = Math.ceil(box.height);
    m.font = cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily; if ("letterSpacing" in m) m.letterSpacing = cs.letterSpacing;
    var fm = m.measureText(h.textContent); m.fillStyle = "#fff";
    m.fillText(h.textContent, 0, fm.fontBoundingBoxAscent);
    var px = m.getImageData(0, 0, mask.width, mask.height).data, stars = [], step = 3;
    var cx = W / 2, cy = innerHeight * .45, top = box.top + scrollY;
    for (var y = 0; y < mask.height; y += step) for (var x = 0; x < mask.width; x += step) {
      if (px[(y * mask.width + x) * 4 + 3] < 120) continue;
      var tx = box.left + x, ty = top + y, a = Math.atan2(ty - cy, tx - cx) + (Math.random() - .5) * 1.1, r = 160 + Math.random() * 620;
      stars.push({ x: tx, y: ty, fx: tx + Math.cos(a) * r, fy: ty + Math.sin(a) * r * .7, d: x / mask.width * .16 + Math.random() * .16, s: .7 + Math.random() * .9, c: Math.random() });
    }
    var cv = document.createElement("canvas"), g = cv.getContext("2d");
    cv.className = "gathering"; cv.setAttribute("aria-hidden", "true"); cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + "px";
    document.body.append(cv); g.scale(dpr, dpr); g.globalCompositeOperation = "lighter"; g.lineCap = "round";
    var t0 = 0;
    (function frame(now) {
      now = now || performance.now(); t0 = t0 || now;
      var t = (now - t0) / 1000; g.clearRect(0, 0, W, H);
      if (t > 1.55) { cv.remove(); return; }
      cv.style.opacity = Math.min(1, t / .12) * Math.min(1, Math.max(0, (1.55 - t) / .45));
      stars.forEach(function (s) {
        var k = Math.min(1, Math.max(0, (t - s.d) / .85)), e = 1 - Math.pow(1 - k, 4), b = 1 - Math.pow(1 - Math.max(0, k - .07), 4);   // now, and a moment ago
        g.strokeStyle = s.c < .3 ? "rgba(143,216,189," + (.25 + .7 * k) + ")" : "rgba(231,234,241," + (.2 + .7 * k) + ")";
        g.lineWidth = s.s * (.6 + .6 * k); g.beginPath();
        g.moveTo(s.fx + (s.x - s.fx) * b, s.fy + (s.y - s.fy) * b); g.lineTo(s.fx + (s.x - s.fx) * e + .01, s.fy + (s.y - s.fy) * e); g.stroke();
      });
      requestAnimationFrame(frame);
    })();
  }

  // ---- key figures: digits spin, then lock from left to right ----
  // The spinning copy is drawn by CSS from data-roll over the real, momentarily transparent, number.
  function roll(dd) {
    var text = dd.textContent, digits = (text.match(/\d/g) || []).length, t0 = performance.now();
    if (!digits) return;
    dd.classList.add("rolling");
    (function tick(now) {
      var locked = Math.floor((now - t0 - 220) / 110), n = 0;
      if (locked >= digits) { dd.classList.remove("rolling"); dd.removeAttribute("data-roll"); return; }
      dd.setAttribute("data-roll", text.replace(/\d/g, function (d) { return n++ < locked ? d : Math.floor(Math.random() * 10); }));
      setTimeout(function () { tick(performance.now()); }, 45);
    })(t0);
  }

  document.addEventListener("DOMContentLoaded", function () {
    if (!morphs) document.fonts.load("500 60px 'Instrument Sans'").then(gather, function () {});
    var seen = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { seen.unobserve(e.target); roll(e.target); } });
    }, { threshold: 1, rootMargin: "0px 0px -6% 0px" });
    document.querySelectorAll(".figures dd").forEach(function (d) { seen.observe(d); });
  });
})();
