// HTML-in-Canvas bridge for the landing page: puts real HTML elements on surfaces in a WebGL scene.
//
// Live mode (Chrome/Edge with HTML-in-Canvas): each layer element is a child of the WebGL canvas, the browser
// paints it, and every 'paint' event copies the picture into a WebGL texture we own. place() tells the browser
// where the picture is drawn so clicks, hover and focus land on the real element.
// Fallback mode (everyone else, or ?fallback): the same elements move into a fixed overlay and the same
// projective matrix is applied as a CSS matrix3d, so the page still works, just without lighting or reflections.
(function () {
  function canDraw(gl) { return !!gl && (typeof gl.texElementImage2D === 'function' || typeof gl.texElementSubImage2D === 'function'); }
  function canMarkup() {
    try {
      const cp = HTMLCanvasElement.prototype, c = document.createElement('canvas');
      c.setAttribute('content', 'drawable');
      return c.content === 'drawable' || 'layoutSubtree' in cp || 'requestPaint' in cp || 'onpaint' in cp;
    } catch (e) { return false; }
  }

  window.HTMLLayer = function (canvas, gl, opt) {
    opt = opt || {};
    const live = !/[?&#]fallback/.test(location.search + location.hash) && canDraw(gl) && canMarkup();
    const layers = [];
    let overlay = null, queued = false, mode = live && canvas.updateElementGeometry ? 'canvas' : 'css', seq = 0, painted = false;
    const noErr = () => { while (gl.getError() !== gl.NO_ERROR) { } };

    if (live) {
      canvas.setAttribute('layoutsubtree', ''); canvas.setAttribute('content', 'drawable');
      try { canvas.layoutSubtree = true; } catch (e) { }
    } else {
      overlay = document.createElement('div');
      overlay.className = 'html-overlay';
      Object.assign(overlay.style, { position: 'fixed', inset: '0', overflow: 'hidden', pointerEvents: 'none', zIndex: 1 });
      canvas.after(overlay);
    }

    function mkTex(w, h) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const an = gl.getExtension('EXT_texture_filter_anisotropic');
      if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      return t;
    }
    // texElementSubImage2D refuses a copy unless the texture is at least as big as the browser's picture of the
    // element, and that size follows pixel ratio and zoom: guess it, then confirm it exactly, else measure it.
    function fitsAt(t, el, x, y) { noErr(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texElementSubImage2D(gl.TEXTURE_2D, 0, x, y, el); return gl.getError() === gl.NO_ERROR; }
    function exactly(el, w, h) {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      let ok = false; try { ok = fitsAt(t, el, 0, 0) && !fitsAt(t, el, 1, 0) && !fitsAt(t, el, 0, 1); } catch (e) { }
      gl.deleteTexture(t); return ok;
    }
    function measure(el) {
      const S = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, S, S);
      let out = null;
      try {
        if (fitsAt(t, el, 0, 0)) {
          const edge = f => { let lo = 0, hi = S; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (f(m)) lo = m; else hi = m; } return S - lo; };
          const w = edge(x => fitsAt(t, el, x, 0)), h = edge(y => fitsAt(t, el, 0, y));
          if (w > 0 && h > 0 && w < S && h < S) out = [w, h];
        }
      } catch (e) { }
      gl.deleteTexture(t); return out;
    }
    function sizeOf(L) {
      const d = window.devicePixelRatio || 1, tries = [];
      if (canvas.getElementImageDefaultSize) { try { const z = canvas.getElementImageDefaultSize(L.el); if (z && z.width > 0) tries.push([Math.round(z.width), Math.round(z.height)]); } catch (e) { } }
      tries.push([Math.round(L.w * d), Math.round(L.h * d)], [Math.ceil(L.w * d), Math.ceil(L.h * d)], [L.w, L.h]);
      for (const g of tries) if (exactly(L.el, g[0], g[1])) return g;
      return measure(L.el) || tries[1];
    }
    function copy(L) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      if (gl.texElementSubImage2D) {
        const key = (window.devicePixelRatio || 1) + '|' + innerWidth + 'x' + innerHeight;
        // The picture also shrinks when the canvas is drawn with fewer pixels. If it now has room to move sideways, the
        // texture is too big for it, and the old picture would show around the new one.
        const shrunk = L.tex && fitsAt(L.tex, L.el, 1, 0);
        if (!L.size || L.key !== key || L.retry || shrunk) { L.size = sizeOf(L); L.key = key; L.retry = false; }
        const [w, h] = L.size;
        if (!L.tex || L.tw !== w || L.th !== h) { if (L.tex) gl.deleteTexture(L.tex); L.tex = mkTex(w, h); L.tw = w; L.th = h; }
        noErr(); gl.bindTexture(gl.TEXTURE_2D, L.tex);
        gl.texElementSubImage2D(gl.TEXTURE_2D, 0, 0, 0, L.el);
        if (gl.getError() !== gl.NO_ERROR) { L.retry = true; L.errors = (L.errors || 0) + 1; if (L.errors < 12) setTimeout(request, 60); return; }
      } else {
        if (!L.tex) { L.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, L.tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }
        gl.bindTexture(gl.TEXTURE_2D, L.tex);
        gl.texElementImage2D(gl.TEXTURE_2D, gl.RGBA8, L.el);
      }
      gl.generateMipmap(gl.TEXTURE_2D);
      L.ready = true; L.version++;
    }

    if (live) canvas.addEventListener('paint', () => {
      try { for (const L of layers) copy(L); } catch (e) { if (!copy.warned) { copy.warned = 1; console.warn('html-in-canvas copy', e); } }
      opt.afterGL && opt.afterGL();
      if (!painted) { painted = true; calibrate(); }
      opt.onPaint && opt.onPaint();
    });

    function request() { if (!live || !canvas.requestPaint || queued) return; queued = true; requestAnimationFrame(() => { queued = false; canvas.requestPaint(); }); }

    // m: column-major 4x4 (CSS matrix3d order) taking element pixels to canvas CSS pixels, or null to hide.
    function place(L, m) {
      const key = mode + (m ? m.map(x => x.toFixed(4)).join() : 'x');
      if (key === L.gkey) return; L.gkey = key; L.m = m;
      try {
        if (live && mode === 'canvas') {
          if (L.el.style.transform) L.el.style.transform = '';
          if (m) canvas.updateElementGeometry(L.el, { canvasTransform: new DOMMatrix(m) });
          else if (canvas.clearElementGeometry) canvas.clearElementGeometry(L.el);
          document.documentElement.setAttribute('data-g', String(seq = (seq + 1) % 1000));
        } else {
          L.el.style.transform = m ? 'matrix3d(' + m.join(',') + ')' : 'translate(-99999px,0)';
          L.el.style.visibility = m ? '' : 'hidden';
          if (live && mode === 'register') canvas.updateElementGeometry(L.el);
        }
      } catch (e) { if (!place.warned) { place.warned = 1; console.warn('html-in-canvas geometry', e); } }
    }
    // Do real hit tests land on the [data-hit] elements where they are drawn?
    function hitsLand() {
      const r = canvas.getBoundingClientRect(); let n = 0, ok = 0;
      for (const L of layers) {
        const m = L.m; if (!m) continue;
        for (const el of L.el.querySelectorAll('[data-hit]')) {
          if (!el.offsetParent) continue;
          let x = el.offsetWidth / 2, y = el.offsetHeight / 2;
          for (let q = el; q && q !== L.el; q = q.offsetParent) { x += q.offsetLeft; y += q.offsetTop; }
          const w = m[3] * x + m[7] * y + m[15]; if (w <= 0) continue;
          const cx = r.left + (m[0] * x + m[4] * y + m[12]) / w, cy = r.top + (m[1] * x + m[5] * y + m[13]) / w;
          if (cx < 2 || cy < 2 || cx > innerWidth - 2 || cy > innerHeight - 2) continue;
          n++; const hit = document.elementFromPoint(cx, cy); if (hit && (hit === el || el.contains(hit))) ok++;
        }
      }
      return n === 0 ? null : ok === n;
    }
    const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    async function calibrate() {
      if (!live) return;
      const modes = canvas.updateElementGeometry ? ['canvas', 'register', 'css'] : ['css'];
      for (let tries = 0; tries < 40; tries++) { await frames(); if (hitsLand() !== null) break; }
      for (const md of modes) {
        mode = md; for (const L of layers) { L.gkey = ''; place(L, L.m); }
        for (let i = 0; i < 3; i++) { await frames(); const h = hitsLand(); if (h !== false) { api.mode = md; if (/debug/.test(location.search)) console.info('html-layer mode', md, 'hits', h); return; } }
      }
      mode = modes[0]; for (const L of layers) { L.gkey = ''; place(L, L.m); }
      if (/debug/.test(location.search)) console.info('html-layer: no mode made hits land');
    }

    function add(el, w, h) {
      const L = { el, w, h, tex: null, ready: false, version: 0, m: null };
      Object.assign(el.style, { position: 'absolute', left: '0', top: '0', width: w + 'px', height: h + 'px', transformOrigin: '0 0', boxSizing: 'border-box' });
      if (live) { el.setAttribute('drawable', ''); if (el.parentNode !== canvas) canvas.appendChild(el); }
      else { overlay.appendChild(el); el.style.pointerEvents = 'auto'; el.style.visibility = 'hidden'; }
      layers.push(L);
      if (live) {   // repaint when the page changes, not every frame
        new MutationObserver(request).observe(el, {subtree:true, childList:true, characterData:true, attributes:true});
        for (const ev of ['pointerover', 'pointerout', 'pointerdown', 'pointerup', 'focusin', 'focusout', 'transitionrun', 'input'])
          el.addEventListener(ev, request);
        let busy = 0;   // keep repainting while a CSS transition runs
        el.addEventListener('transitionrun', () => { if (!busy++) (function f() { request(); if (busy) requestAnimationFrame(f); })(); });
        const end = () => { busy = Math.max(0, busy - 1); request(); };
        el.addEventListener('transitionend', end); el.addEventListener('transitioncancel', end);
      }
      return L;
    }

    // Projective matrix for a quad given as clip-space columns: o = top-left corner, u = +1 px along x, v = +1 px along y.
    function fromClip(o, u, v) {
      const cw = canvas.clientWidth, ch = canvas.clientHeight;
      const css = c => [0.5 * cw * (c[0] + c[3]), 0.5 * ch * (c[3] - c[1]), 0, c[3]];
      const a = css(u), b = css(v), c = css(o);
      return [a[0], a[1], 0, a[3], b[0], b[1], 0, b[3], 0, 0, 1, 0, c[0], c[1], 0, c[3]];
    }

    const api = { live, layers, add, place, request, fromClip, mode, hitsLand, get overlay() { return overlay; } };
    request();
    return api;
  };
})();
