// Room runtime, adapted from the Lit Room artifact for the site's entry page.
// Builds the room and relights it from the live desktop page on the monitor every time that page repaints.
// Runtime: builds the room, relights it from the live page every time the page repaints.
(function () {
  'use strict';
  const LR = window.LR, M = LR.math, S = LR.GLSL;
  const PAGE_W = 1280, PAGE_H = 720;
  const Q = new URLSearchParams(location.search + '&' + location.hash.slice(1));
  const PREVIEW = Q.has('preview') || !window.LR_DATA;
  const TEST = Q.has('test');

  const canvas = document.getElementById('gl');
  const page = document.getElementById('page');
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: TEST });
  if (!gl) { location.replace('home.html'); return; }
  const extF = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('OES_texture_float_linear');
  const extAniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const HDR = extF ? gl.RGBA16F : gl.RGBA8;

  // ------------------------------------------------------------ helpers
  function prog(vs, fs) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(sh), s.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n'));
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace('[0]', '')] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  function tex2d(w, h, ifmt, levels, filter, wrap) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, levels || 1, ifmt, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter || gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, (filter === gl.NEAREST) ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap || gl.CLAMP_TO_EDGE);
    t.w = w; t.h = h; return t;
  }
  function fbo(t, level) {
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, level || 0); return f;
  }
  let unit = 0;
  function bind(loc, t, target) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target || gl.TEXTURE_2D, t); gl.uniform1i(loc, unit); unit++; }
  function fsq() { gl.drawArrays(gl.TRIANGLES, 0, 3); }

  // ------------------------------------------------------------ scene
  const scene = LR.buildScene(window.LR_DATA ? { atlasW: LR_DATA.atlasW, atlasH: LR_DATA.atlasH, texelsPerMetre: LR_DATA.texelsPerMetre } : {});
  const mesh = scene.mesh, scr = scene.screen;
  const scrN = M.nrm(M.cross(scr.u, M.mulS(scr.v, -1)));
  const scrC = M.add(scr.o, M.add(M.mulS(scr.u, 0.5), M.mulS(scr.v, 0.5)));
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  [[mesh.pos, 3], [mesh.nor, 3], [mesh.uv, 2], [mesh.tex, 3], [mesh.col, 4], [mesh.key, 2]].forEach(([a, n], i) => {
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 0, 0);
  });
  const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  const emptyVao = gl.createVertexArray();

  const P = {
    lin: prog(S.FSQ, S.LIN), coef: prog(S.FSQ, S.COEF), combine: prog(S.FSQ, S.COMBINE),
    scene: prog(S.SCENE_VS, S.SCENE_FS), down: prog(S.FSQ, S.DOWN), up: prog(S.FSQ, S.UP), dof: prog(S.FSQ, S.DOF), expand: prog(S.FSQ, S.EXPAND), post: prog(S.FSQ, S.POST)
  };

  // noise texture: four independent smooth value-noise fields, tiling
  const noiseTex = (() => {
    const n = 256, d = new Uint8Array(n * n * 4), r = LR.rng(777);
    for (let c = 0; c < 4; c++) {
      const g = 32, lat = new Float32Array(g * g); for (let i = 0; i < g * g; i++) lat[i] = r();
      const lat2 = new Float32Array(n * n); for (let i = 0; i < n * n; i++) lat2[i] = r();
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const fx = x / n * g, fy = y / n * g, x0 = Math.floor(fx), y0 = Math.floor(fy);
        let tx = fx - x0, ty = fy - y0; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
        const a = lat[y0 * g + x0], b = lat[y0 * g + (x0 + 1) % g], cc = lat[((y0 + 1) % g) * g + x0], e = lat[((y0 + 1) % g) * g + (x0 + 1) % g];
        const v = (a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + e * tx) * ty;
        d[(y * n + x) * 4 + c] = Math.round(255 * (v * 0.8 + lat2[y * n + x] * 0.2));
      }
    }
    const t = tex2d(n, n, gl.RGBA8, 9, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, d); gl.generateMipmap(gl.TEXTURE_2D);
    if (extAniso) gl.texParameterf(gl.TEXTURE_2D, extAniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, gl.getParameter(extAniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return t;
  })();

  // wood grain: noise that is already drawn out along one axis, so it can be sampled without smearing
  const grainTex = (() => {
    const n = 512, d = new Uint8Array(n * n * 4), r = LR.rng(4242), f = new Float32Array(n * n), t = new Float32Array(n * n);
    const blurU = (L) => { for (let y = 0; y < n; y++) { let acc = 0; for (let k = 0; k < L; k++) acc += f[y * n + k]; for (let x = 0; x < n; x++) { t[y * n + x] = acc / L; acc += f[y * n + (x + L) % n] - f[y * n + x]; } } f.set(t); };
    const blurV = (L) => { for (let x = 0; x < n; x++) { let acc = 0; for (let k = 0; k < L; k++) acc += f[k * n + x]; for (let y = 0; y < n; y++) { t[y * n + x] = acc / L; acc += f[((y + L) % n) * n + x] - f[y * n + x]; } } f.set(t); };
    [[44, 1], [130, 3], [300, 22], [14, 2]].forEach(([lu, lv], c) => {
      for (let i = 0; i < n * n; i++) f[i] = r();
      blurU(lu); blurU(Math.max(1, lu >> 1)); if (lv > 1) { blurV(lv); blurV(Math.max(1, lv >> 1)); }
      let mn = 1e9, mx = -1e9; for (let i = 0; i < n * n; i++) { if (f[i] < mn) mn = f[i]; if (f[i] > mx) mx = f[i]; }
      for (let i = 0; i < n * n; i++) d[i * 4 + c] = Math.round(255 * (f[i] - mn) / (mx - mn));
    });
    const tx = tex2d(n, n, gl.RGBA8, 10, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, d); gl.generateMipmap(gl.TEXTURE_2D);
    if (extAniso) gl.texParameterf(gl.TEXTURE_2D, extAniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return tx;
  })();

  // wall art, painted at load time
  const artTex = (() => {
    const c = LR.paintArt ? LR.paintArt() : null;
    const t = tex2d(c ? c.width : 2, c ? c.height : 2, gl.RGBA8, c ? Math.floor(Math.log2(Math.max(c.width, c.height))) + 1 : 1, gl.LINEAR_MIPMAP_LINEAR);
    if (c) { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); }
    return t;
  })();

  // key legends, drawn once into a mask laid out like the keyboard seen from above
  const LEGEND = { Escape: 'esc', Backquote: '`', Minus: '-', Equal: '=', Backspace: 'back', Tab: 'tab', BracketLeft: '[', BracketRight: ']', Backslash: '\\', CapsLock: 'caps', Semicolon: ';', Quote: "'", Enter: 'enter', ShiftLeft: 'shift', ShiftRight: 'shift', Comma: ',', Period: '.', Slash: '/', ControlLeft: 'ctrl', ControlRight: 'ctrl', AltLeft: 'alt', AltRight: 'alt', MetaLeft: 'os', MetaRight: 'os', Space: '', ArrowLeft: '\u2190', ArrowUp: '\u2191', ArrowDown: '\u2193', ArrowRight: '\u2192', Delete: 'del', Insert: 'ins', Home: 'home', End: 'end', PageUp: 'pg up', PageDown: 'pg dn', PrintScreen: 'prt' };
  let kb = [0, 0, 1, 1];
  const legendTex = (() => {
    const ks = (scene.keys || []).filter(k => k.tx !== undefined);
    if (!ks.length) return tex2d(2, 2, gl.R8, 1, gl.LINEAR);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; const dz = 0.0095;
    for (const k of ks) { x0 = Math.min(x0, k.tx - k.w / 2); x1 = Math.max(x1, k.tx + k.w / 2); z0 = Math.min(z0, k.tz - dz); z1 = Math.max(z1, k.tz + dz); }
    const Wp = 2048, s = Wp / (x1 - x0), Hp = Math.ceil((z1 - z0) * s);
    const c = document.createElement('canvas'); c.width = Wp; c.height = Hp; const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, Wp, Hp); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const face = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
    for (const k of ks) {
      let t = LEGEND[k.code]; if (t === undefined) t = k.code.replace(/^Key|^Digit/, '');
      const px = (t.length > 1 && !/^F\d+$/.test(t) ? 0.0042 : 0.0070) * s;
      g.font = '700 ' + px.toFixed(1) + 'px ' + face;
      g.fillText(t, (k.tx - x0) * s, (k.tz - z0) * s - 0.0012 * s);
    }
    const t = tex2d(Wp, Hp, gl.R8, Math.floor(Math.log2(Wp)) + 1, gl.LINEAR_MIPMAP_LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RED, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
    if (extAniso) gl.texParameterf(gl.TEXTURE_2D, extAniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    kb = [x0, z0, 1 / (x1 - x0), 1 / (z1 - z0)];
    return t;
  })();

  const occN = Math.min(12, (scene.occluders || []).length), occMin = new Float32Array(36), occMax = new Float32Array(36);
  (scene.occluders || []).slice(0, 12).forEach((o, i) => { occMin.set(o[0], i * 3); occMax.set(o[1], i * 3); });
  // key press amounts
  const NKEY = 128, keyAmt = new Float32Array(NKEY), keyGoal = new Float32Array(NKEY), keyBytes = new Uint8Array(NKEY);
  const keyTex = tex2d(NKEY, 1, gl.R8, 1, gl.NEAREST);
  const keyIndex = {}; (scene.keys || []).forEach(k => { keyIndex[k.code] = k.id; });

  // page textures
  let pageTex = null, pageLevels = 1, pageSeen = false;
  const LIN_W = 512, LIN_H = 256, LIN_LV = 9;
  const linTex = tex2d(LIN_W, LIN_H, HDR, LIN_LV + 1, gl.LINEAR_MIPMAP_LINEAR);
  const linFbo = fbo(linTex);

  // light data
  const D = window.LR_DATA; let light = null;
  const lightTex = tex2d(D ? D.atlasW : 4, D ? D.atlasH : 4, HDR, 1, gl.LINEAR);
  const lightFbo = fbo(lightTex);

  async function loadLight(onProgress) {
    if (!D) return;
    const W = D.atlasW, Hh = D.atlasH, nD = D.dir.length, nI = D.ind.length;
    const mk = (n, ifmt) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, ifmt, W, Hh, Math.max(1, n)); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return t; };
    const dir = mk(nD, gl.R8), ind = mk(nI, gl.RGBA8);
    const scale = tex2d(W, Hh, gl.R8, 1, gl.NEAREST), amb = tex2d(W, Hh, gl.RGBA8, 1, gl.NEAREST);
    const total = nD + nI + 2; let done = 0;
    const bmp = async (src) => {
      // the light maps are plain image files next to the page (room/light/)
      const res = await fetch(src);
      if (!res.ok) throw new Error('light map ' + src + ': ' + res.status);
      const b = await res.blob();
      const im = await createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      done++; onProgress && onProgress(done / total); return im;
    };
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const jobs = [];
    D.dir.forEach((src, k) => jobs.push(bmp(src).then(im => { gl.bindTexture(gl.TEXTURE_2D_ARRAY, dir); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, W, Hh, 1, gl.RED, gl.UNSIGNED_BYTE, im); im.close(); })));
    D.ind.forEach((src, k) => jobs.push(bmp(src).then(im => { gl.bindTexture(gl.TEXTURE_2D_ARRAY, ind); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, W, Hh, 1, gl.RGBA, gl.UNSIGNED_BYTE, im); im.close(); })));
    jobs.push(bmp(D.scale).then(im => { gl.bindTexture(gl.TEXTURE_2D, scale); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RED, gl.UNSIGNED_BYTE, im); im.close(); }));
    jobs.push(bmp(D.amb).then(im => { gl.bindTexture(gl.TEXTURE_2D, amb); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, im); im.close(); }));
    await Promise.all(jobs);
    // weights: one row per layer, already multiplied by the layer's decode range
    const nodes = Math.max(D.dirNodes[0] * D.dirNodes[1], D.indNodes[0] * D.indNodes[1]);
    const wd = new Float32Array(nodes * (nD + nI));
    for (let k = 0; k < nD; k++) for (let i = 0; i < D.dirNodes[0] * D.dirNodes[1]; i++) wd[k * nodes + i] = D.dirW[k][i] * D.dirRange[k];
    for (let k = 0; k < nI; k++) for (let i = 0; i < D.indNodes[0] * D.indNodes[1]; i++) wd[(nD + k) * nodes + i] = D.indW[k][i] * D.indRange[k];
    const wTex = tex2d(nodes, nD + nI, gl.R32F, 1, gl.NEAREST);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, nodes, nD + nI, gl.RED, gl.FLOAT, wd);
    const coefTex = tex2d(nD + nI, 1, HDR, 1, gl.NEAREST);
    light = { dir, ind, scale, amb, wTex, coefTex, coefFbo: fbo(coefTex), nD, nI };
  }

  // ------------------------------------------------------------ camera
  const HOME = [0.40, 0.17, 1.72], START = [-0.26, 0.13, 1.42];
  const cam = { yaw: HOME[0], pitch: HOME[1], dist: HOME[2], tyaw: HOME[0], tpitch: HOME[1], tdist: HOME[2], fov: 38, pos: [0, 0, 0], vp: null };
  const target = [scrC[0], scrC[1] - 0.10, scrC[2]];
  if (Q.has('cam')) { const c = Q.get('cam').split(',').map(Number); cam.yaw = cam.tyaw = c[0]; cam.pitch = cam.tpitch = c[1]; cam.dist = cam.tdist = c[2]; if (c[3]) cam.fov = c[3]; }
  if (Q.has('eye')) { cam.eye = Q.get('eye').split(',').map(Number); cam.look = (Q.get('look') || '0,1,0.3').split(',').map(Number); if (Q.has('fov')) cam.fov = Number(Q.get('fov')); }
  function perspective(fovy, asp, n, f) { const t = 1 / Math.tan(fovy / 2); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]; }
  function lookAt(e, c, up) {
    const z = M.nrm(M.sub(e, c)), x = M.nrm(M.cross(up, z)), y = M.cross(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -M.dot(x, e), -M.dot(y, e), -M.dot(z, e), 1];
  }
  function updateCamera() {
    const R = LR.layout.room;
    const cp = Math.cos(cam.pitch), e = [target[0] + Math.sin(cam.yaw) * cp * cam.dist, target[1] + Math.sin(cam.pitch) * cam.dist, target[2] + Math.cos(cam.yaw) * cp * cam.dist];
    e[0] = M.clamp(e[0], R.x0 + 0.25, R.x1 - 0.25); e[1] = M.clamp(e[1], 0.35, R.h - 0.25); e[2] = M.clamp(e[2], 0.5, R.z1 - 0.25);
    let tg = target;
    if (cam.eye) { e[0] = cam.eye[0]; e[1] = cam.eye[1]; e[2] = cam.eye[2]; tg = cam.look; }
    cam.pos = e;
    const asp = canvas.width / canvas.height;
    // keep the horizontal field of view sensible on tall windows
    let fovy = cam.fov * Math.PI / 180; if (asp < 1.5) fovy = 2 * Math.atan(Math.tan(fovy / 2) * 1.5 / asp);
    cam.vp = M.mul(perspective(fovy, asp, 0.05, 30), lookAt(e, tg, [0, 1, 0]));
  }

  // The page element's place on screen, so that the browser's own hit testing follows the picture.
  let lastGeom = '';
  function syncGeometry() {
    const cw = canvas.clientWidth, ch = canvas.clientHeight, vp = cam.vp;
    const col = (x, y, z, w) => [vp[0] * x + vp[4] * y + vp[8] * z + vp[12] * w, vp[1] * x + vp[5] * y + vp[9] * z + vp[13] * w, 0, vp[3] * x + vp[7] * y + vp[11] * z + vp[15] * w];
    const cu = col(scr.u[0] / PAGE_W, scr.u[1] / PAGE_W, scr.u[2] / PAGE_W, 0), cv = col(scr.v[0] / PAGE_H, scr.v[1] / PAGE_H, scr.v[2] / PAGE_H, 0), co = col(scr.o[0], scr.o[1], scr.o[2], 1);
    const facing = M.dot(M.sub(cam.pos, scrC), scrN) > 0.02;
    const css = (c) => [0.5 * cw * (c[0] + c[3]), 0.5 * ch * (c[3] - c[1]), 0, c[3]];
    const a = css(cu), b = css(cv), o = css(co);
    const m = [a[0], a[1], 0, a[3], b[0], b[1], 0, b[3], 0, 0, 1, 0, o[0], o[1], 0, o[3]];
    cam.pageM = m; cam.facing = facing;
    const key = geomMode + (facing ? m.map(x => x.toFixed(5)).join() : 'x');
    if (key === lastGeom) return; lastGeom = key;
    applyGeometry(facing ? m : null);
  }
  // Three ways to tell the browser where the page is, found by trying them (see calibrate):
  //  'canvas'   updateElementGeometry with a canvas transform (the current API)
  //  'register' updateElementGeometry only registers the element; a CSS transform on it places it
  //  'css'      a CSS transform alone
  let geomMode = canvas.updateElementGeometry ? 'canvas' : 'css';
  let geomSeq = 0;
  function applyGeometry(m) {
    try {
      if (geomMode === 'canvas') {
        if (page.style.transform) page.style.transform = '';
        if (m) canvas.updateElementGeometry(page, { canvasTransform: new DOMMatrix(m) }); else canvas.clearElementGeometry(page);
        // the browser may keep answering hit tests from before the move; touching an attribute outside the canvas makes it look again
        document.documentElement.setAttribute('data-g', String(geomSeq = (geomSeq + 1) % 1000));
      } else {
        page.style.transformOrigin = '0 0';
        // off screen when the monitor faces away
        page.style.transform = m ? 'matrix3d(' + m.join(',') + ')' : 'translate(-99999px,0)';
        if (geomMode === 'register') canvas.updateElementGeometry(page);
      }
    } catch (e) { if (!applyGeometry.warned) { applyGeometry.warned = 1; console.warn('geometry', e); } }
  }
  // Does a real hit test find the header buttons where they are drawn?
  function hitsLand() {
    const m = cam.pageM; if (!m || !cam.facing) return true;
    const r = canvas.getBoundingClientRect(); let n = 0, ok = 0;
    for (const el of page.querySelectorAll('[data-hit]')) {
      let x = el.offsetWidth / 2, y = el.offsetHeight / 2;
      for (let q = el; q && q !== page; q = q.offsetParent) { x += q.offsetLeft; y += q.offsetTop; }
      const w = m[3] * x + m[7] * y + m[15], cx = r.left + (m[0] * x + m[4] * y + m[12]) / w, cy = r.top + (m[1] * x + m[5] * y + m[13]) / w;
      if (cx < 2 || cy < 2 || cx > innerWidth - 2 || cy > innerHeight - 2) continue;
      n++; const hit = document.elementFromPoint(cx, cy); if (hit && (hit === el || el.contains(hit))) ok++;
    }
    return n === 0 ? true : ok === n;
  }
  const twoFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  async function calibrate() {
    const modes = canvas.updateElementGeometry ? ['canvas', 'register', 'css'] : ['css'];
    for (const mode of modes) {
      geomMode = mode; lastGeom = ''; updateCamera(); syncGeometry(); canvas.requestPaint && canvas.requestPaint();
      for (let i = 0; i < 3; i++) { await twoFrames(); if (hitsLand()) return mode; }
    }
    geomMode = modes[0]; lastGeom = ''; return 'none';
  }
  // client point -> page pixels, through the same projection (used by the page for drags)
  function invert3(m) { // m: 3x3 row-major
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
    return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
  }
  // Zoom into the monitor until the screen fills the view, then call done (see enter()).
  let zoom = null;
  function screenEye() {
    const asp = canvas.width / canvas.height;
    let fovy = cam.fov * Math.PI / 180; if (asp < 1.5) fovy = 2 * Math.atan(Math.tan(fovy / 2) * 1.5 / asp);
    const fovx = 2 * Math.atan(Math.tan(fovy / 2) * asp);
    const h = M.len(scr.v), w = M.len(scr.u);
    // close enough that the screen covers the whole window
    const d = 0.92 * Math.min((h / 2) / Math.tan(fovy / 2), (w / 2) / Math.tan(fovx / 2));
    return M.add(scrC, M.mulS(scrN, d));
  }
  window.LRRoom = {
    enter(seconds, done) {
      if (zoom) return;
      glide = null; drag = null; canvas.classList.remove('drag');
      updateCamera();
      const l0 = cam.eye ? cam.look.slice() : target.slice();
      zoom = { t: 0, T: seconds, e0: cam.pos.slice(), l0, e1: screenEye(), l1: scrC.slice(), done };
      dirty = true; kick();
    },
    // back to the room after Back restores this page from the browser's cache
    reset() {
      zoom = null; cam.eye = undefined; cam.look = undefined;
      cam.yaw = cam.tyaw = HOME[0]; cam.pitch = cam.tpitch = HOME[1]; cam.dist = cam.tdist = HOME[2];
      lastGeom = ''; dirty = true; kick();
    }
  };
  window.PageSpace = {
    repaint() { if (canvas.requestPaint) canvas.requestPaint(); },
    point(ev) {
      const r = canvas.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top, m = cam.pageM;
      if (!m) return { x: 0, y: 0 };
      const inv = invert3([m[0], m[4], m[12], m[1], m[5], m[13], m[3], m[7], m[15]]);
      const X = inv[0] * x + inv[1] * y + inv[2], Y = inv[3] * x + inv[4] * y + inv[5], Wv = inv[6] * x + inv[7] * y + inv[8];
      return { x: X / Wv, y: Y / Wv };
    }
  };

  // ------------------------------------------------------------ targets
  let rt = null;
  function makeTargets() {
    const w = canvas.width, h = canvas.height;
    if (rt) { for (const k of rt.kill) k(); }
    const kill = [];
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const msFbo = gl.createFramebuffer(), msCol = gl.createRenderbuffer(), msDep = gl.createRenderbuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, msFbo);
    gl.bindRenderbuffer(gl.RENDERBUFFER, msCol); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, HDR, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msCol);
    gl.bindRenderbuffer(gl.RENDERBUFFER, msDep); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msDep);
    const hdr = tex2d(w, h, HDR, 1, gl.LINEAR), hdrFbo = fbo(hdr);
    const res = tex2d(w, h, HDR, 1, gl.NEAREST), resFbo = fbo(res);
    const dofT = tex2d(Math.max(1, w >> 1), Math.max(1, h >> 1), HDR, 1, gl.LINEAR), dofF = fbo(dofT);
    const bloom = []; let bw = w >> 1, bh = h >> 1;
    for (let i = 0; i < 7 && bw > 4 && bh > 4; i++) { const t = tex2d(bw, bh, HDR, 1, gl.LINEAR); bloom.push({ t, f: fbo(t), w: bw, h: bh }); bw >>= 1; bh >>= 1; }
    kill.push(() => { gl.deleteFramebuffer(msFbo); gl.deleteRenderbuffer(msCol); gl.deleteRenderbuffer(msDep); gl.deleteTexture(hdr); gl.deleteFramebuffer(hdrFbo); bloom.forEach(b => { gl.deleteTexture(b.t); gl.deleteFramebuffer(b.f); }); gl.deleteTexture(dofT); gl.deleteFramebuffer(dofF); gl.deleteTexture(res); gl.deleteFramebuffer(resFbo); });
    rt = { w, h, msFbo, hdr, hdrFbo, res, resFbo, bloom, dofT, dofF, kill };
  }
  let renderScale = 1;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    // cap the pixel count: beyond this nobody sees the difference, but laptops feel it
    const cap = 2600 * 1500 * renderScale, s = Math.min(1, Math.sqrt(cap / (w * h)));
    w = Math.max(16, Math.round(w * s)); h = Math.max(16, Math.round(h * s));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    if (!rt || rt.w !== w || rt.h !== h) makeTargets();
    dirty = true;
  }

  // ------------------------------------------------------------ page capture
  let pageDirty = false, lightDirty = true, dirty = true;
  function pageGrid() {
    if (canvas.getElementImageDefaultSize) { try { const z = canvas.getElementImageDefaultSize(page); if (z && z.width > 0) return [Math.round(z.width), Math.round(z.height)]; } catch (e) { } }
    const k = canvas.width / Math.max(1, canvas.clientWidth);
    return [Math.max(1, Math.round(PAGE_W * k)), Math.max(1, Math.round(PAGE_H * k))];
  }
  const diag = { paints: 0, copyErrors: 0, lastError: 0, pageSize: null, sizedBy: '' };
  let pageSize = null, pageKey = '', resize1 = false;
  const noErr = () => { while (gl.getError() !== gl.NO_ERROR) { } };
  // Is the picture of the element exactly w by h? A copy into a texture of that size must fit at the origin and
  // must be refused one pixel further along either way.
  function exactly(w, h) {
    const t = tex2d(w, h, gl.RGBA8, 1, gl.NEAREST);
    const fits = (x, y) => { noErr(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texElementSubImage2D(gl.TEXTURE_2D, 0, x, y, page); return gl.getError() === gl.NO_ERROR; };
    let ok = false; try { ok = fits(0, 0) && !fits(1, 0) && !fits(0, 1); } catch (e) { }
    gl.deleteTexture(t); return ok;
  }
  // Otherwise measure it: copy into a large scratch texture at growing offsets; the copy is refused as soon as it
  // would run over the edge, which gives the exact width and height.
  function measurePage() {
    const S = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const t = tex2d(S, S, gl.RGBA8, 1, gl.NEAREST);
    const fits = (x, y) => { noErr(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texElementSubImage2D(gl.TEXTURE_2D, 0, x, y, page); return gl.getError() === gl.NO_ERROR; };
    let out = null;
    try {
      if (fits(0, 0)) {
        const edge = (f) => { let lo = 0, hi = S; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (f(mid)) lo = mid; else hi = mid; } return S - lo; };
        const w = edge((x) => fits(x, 0)), h = edge((y) => fits(0, y));
        if (w > 0 && h > 0 && w < S && h < S) out = [w, h];
      }
    } catch (e) { }
    gl.deleteTexture(t);
    return out;
  }
  function sizePage() {
    const d = window.devicePixelRatio || 1, tries = [pageGrid(), [Math.round(PAGE_W * d), Math.round(PAGE_H * d)], [Math.ceil(PAGE_W * d), Math.ceil(PAGE_H * d)]];
    for (let i = 0; i < tries.length; i++) {
      const g = tries[i]; if (i && tries.slice(0, i).some(q => q[0] === g[0] && q[1] === g[1])) continue;
      if (exactly(g[0], g[1])) { diag.sizedBy = 'guess ' + i; return g; }
    }
    const m = measurePage(); if (m) { diag.sizedBy = 'measured'; return m; }
    diag.sizedBy = 'unknown'; return tries[2];
  }
  canvas.addEventListener('paint', () => {
    diag.paints++;
    try {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      if (gl.texElementSubImage2D) {                      // current API: copy into storage we own
        // The copy is refused outright unless our texture is at least as large as the browser's picture of the
        // element, and that picture's size follows the pixel ratio, the zoom and the canvas. So find its exact
        // size whenever any of those change, and again whenever a copy is refused.
        const key = (window.devicePixelRatio || 1) + '|' + canvas.width + 'x' + canvas.height + '|' + canvas.clientWidth + 'x' + canvas.clientHeight;
        if (!pageSize || pageKey !== key || resize1) { pageSize = sizePage(); pageKey = key; resize1 = false; diag.pageSize = pageSize.slice(); }
        const w = pageSize[0], h = pageSize[1];
        if (!pageTex || pageTex.w !== w || pageTex.h !== h) {
          if (pageTex) gl.deleteTexture(pageTex);
          pageTex = tex2d(w, h, gl.RGBA8, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.LINEAR_MIPMAP_LINEAR);
          if (extAniso) gl.texParameterf(gl.TEXTURE_2D, extAniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
        }
        noErr(); gl.bindTexture(gl.TEXTURE_2D, pageTex);
        gl.texElementSubImage2D(gl.TEXTURE_2D, 0, 0, 0, page);
        const err = gl.getError();
        if (err !== gl.NO_ERROR) {
          diag.copyErrors++; diag.lastError = err; resize1 = true;
          if (diag.copyErrors < 12) setTimeout(() => { canvas.requestPaint && canvas.requestPaint(); }, 60);
          else if (!pageSeen) {   // say so on screen rather than leave a silent black monitor
            const n = document.getElementById('hint');
            if (n) { n.textContent = 'This browser refused to hand over the picture of the page (size ' + w + ' x ' + h + ', pixel ratio ' + (window.devicePixelRatio || 1) + ').'; n.classList.add('on'); }
          }
          return;
        }
      } else {                                            // earlier API: the call sizes the texture itself
        if (!pageTex) {
          pageTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, pageTex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          if (extAniso) gl.texParameterf(gl.TEXTURE_2D, extAniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
        }
        gl.bindTexture(gl.TEXTURE_2D, pageTex);
        gl.texElementImage2D(gl.TEXTURE_2D, gl.RGBA8, page);
      }
      gl.generateMipmap(gl.TEXTURE_2D);
      pageSeen = true; pageDirty = true; dirty = true;
    } catch (e) { if (!pageSeen && !paintWarned) { paintWarned = true; console.warn('paint', e); } }
  });
  let paintWarned = false;

  let exposure = 1, expGoal = 1, lastLum = -1;
  const lumPx = new Float32Array(4), lumPxB = new Uint8Array(4);
  function relight() {
    if (!pageTex) return;
    // 1. page -> linear, with mips (the mip levels are the node colours)
    gl.bindFramebuffer(gl.FRAMEBUFFER, linFbo); gl.viewport(0, 0, LIN_W, LIN_H); gl.useProgram(P.lin.p); unit = 0;
    bind(P.lin.u.uPage, pageTex); fsq();
    gl.bindTexture(gl.TEXTURE_2D, linTex); gl.generateMipmap(gl.TEXTURE_2D);
    if (!light) return;
    // 2. coefficients
    gl.bindFramebuffer(gl.FRAMEBUFFER, light.coefFbo); gl.viewport(0, 0, light.nD + light.nI, 1); gl.useProgram(P.coef.p); unit = 0;
    bind(P.coef.u.uLin, linTex); bind(P.coef.u.uW, light.wTex);
    gl.uniform4i(P.coef.u.uInfo, light.nD, D.dirNodes[0], D.dirNodes[1], Math.round(Math.log2(LIN_W / D.dirNodes[0])));
    gl.uniform4i(P.coef.u.uInfo2, light.nI, D.indNodes[0], D.indNodes[1], Math.round(Math.log2(LIN_W / D.indNodes[0])));
    gl.uniform1f(P.coef.u.uGain, 2.0);
    fsq();
    // 3. light map
    gl.bindFramebuffer(gl.FRAMEBUFFER, lightFbo); gl.viewport(0, 0, D.atlasW, D.atlasH); gl.useProgram(P.combine.p); unit = 0;
    bind(P.combine.u.uDir, light.dir, gl.TEXTURE_2D_ARRAY); bind(P.combine.u.uInd, light.ind, gl.TEXTURE_2D_ARRAY);
    bind(P.combine.u.uScale, light.scale); bind(P.combine.u.uAmb, light.amb); bind(P.combine.u.uCoef, light.coefTex);
    gl.uniform2i(P.combine.u.uN, light.nD, light.nI);
    gl.uniform4f(P.combine.u.uDec, D.scaleLo, D.scaleRange, D.ambMax, SKY);
    fsq();
  }
  const SKY = Q.has('sky') ? Number(Q.get('sky')) : 2.6;

  // average page luminance drives the exposure, like an eye getting used to the dark
  let lumFbo = null;
  function measure() {
    if (!lumFbo) lumFbo = fbo(linTex, LIN_LV);
    gl.bindFramebuffer(gl.FRAMEBUFFER, lumFbo);
    let l;
    if (extF) { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, lumPx); l = 0.2126 * lumPx[0] + 0.7152 * lumPx[1] + 0.0722 * lumPx[2]; }
    else { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, lumPxB); l = (0.2126 * lumPxB[0] + 0.7152 * lumPxB[1] + 0.0722 * lumPxB[2]) / 255; }
    lastLum = l;
    expGoal = EXPO * 150.0 / Math.pow(l + 0.035, 0.85);
  }
  const EXPO = Q.has('expo') ? Number(Q.get('expo')) : 1.0;
  const DOF_ON = Q.get('dof') !== '0', DOF_AP = Q.has('ap') ? Number(Q.get('ap')) : 11, BLOOM = Q.has('bloom') ? Number(Q.get('bloom')) : 0.026;

  // ------------------------------------------------------------ frame
  let tPrev = performance.now(), needMeasure = false, frameCount = 0;
  let glide = null;
  let pace = 0, paceN = 0, relightEvery = 1;
  let accumN = 0, grainT = 0; const ACC_MAX = Q.has('acc') ? Number(Q.get('acc')) : 15;
  let fakeNow = 0; const CLOCK = Q.has('clock');
  function frame(now) {
    raf = 0; if (CLOCK) now = fakeNow;
    const dt = Math.min(0.1, (now - tPrev) / 1000); tPrev = now;
    // opening move: start close to the monitor and settle back, unless the visitor takes over
    if (glide) {
      glide.t += dt; const k = Math.min(1, glide.t / 13.0), e = k * k * (3 - 2 * k);
      cam.yaw = cam.tyaw = START[0] + (HOME[0] - START[0]) * e; cam.pitch = cam.tpitch = START[1] + (HOME[1] - START[1]) * e; cam.dist = cam.tdist = START[2] + (HOME[2] - START[2]) * e;
      if (k >= 1) glide = null;
    }
    // zooming into the screen to open a file
    if (zoom) {
      zoom.t += dt; const k = Math.min(1, zoom.t / zoom.T), e = k * k * (3 - 2 * k);
      const mix = (a, b) => [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e];
      cam.eye = mix(zoom.e0, zoom.e1); cam.look = mix(zoom.l0, zoom.l1);
      if (k >= 1 && zoom.done) { const d = zoom.done; zoom.done = null; d(); }
    }
    // camera easing
    let moving = !!glide || (!!zoom && zoom.t < zoom.T);
    for (const [a, b, r] of [['yaw', 'tyaw', 9], ['pitch', 'tpitch', 9], ['dist', 'tdist', 7]]) {
      const d = cam[b] - cam[a]; if (Math.abs(d) > 1e-4) { cam[a] += d * (1 - Math.exp(-dt * r)); moving = true; } else cam[a] = cam[b];
    }
    // keys
    let keysMoving = false;
    for (let i = 1; i < NKEY; i++) { const d = keyGoal[i] - keyAmt[i]; if (Math.abs(d) > 0.004) { keyAmt[i] += d * (1 - Math.exp(-dt * 38)); keysMoving = true; } else keyAmt[i] = keyGoal[i]; keyBytes[i] = Math.round(keyAmt[i] * 255); }
    if (keysMoving || frameCount === 0) { gl.bindTexture(gl.TEXTURE_2D, keyTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NKEY, 1, gl.RED, gl.UNSIGNED_BYTE, keyBytes); }

    gl.bindVertexArray(emptyVao);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    let changed = dirty || moving || keysMoving;
    // on a slow machine the light map is refreshed every second frame while the page keeps changing
    if ((pageDirty || lightDirty) && (lightDirty || relightEvery < 2 || frameCount % relightEvery === 0)) { relight(); changed = true; if (pageTex) { pageDirty = false; lightDirty = false; needMeasure = true; } }
    else if (pageDirty) changed = true;
    if (needMeasure && pageTex) { measure(); needMeasure = false; }
    const de = expGoal - exposure; let adapting = false;
    if (frameCount < 2 || (TEST && !CLOCK)) exposure = expGoal; else if (Math.abs(de) > 1e-3 * expGoal) { exposure += de * (1 - Math.exp(-dt * 3.2)); adapting = true; }

    if (adapting) changed = true;
    // while nothing moves, keep drawing with sub-pixel offsets and average: a still frame converges to a supersampled one
    if (changed || PREVIEW) accumN = 0; 
    let jx = 0, jy = 0;
    if (accumN > 0) { const h = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }; jx = h(accumN, 2) - 0.5; jy = h(accumN, 3) - 0.5; }
    else grainT = TEST ? 0.37 : now / 1000;
    updateCamera(); syncGeometry();

    // scene
    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.msFbo); gl.viewport(0, 0, rt.w, rt.h);
    gl.clearColor(0, 0, 0, 30); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.useProgram(P.scene.p); unit = 0; const u = P.scene.u;
    gl.uniformMatrix4fv(u.uVP, false, cam.vp); gl.uniform2f(u.uJit, 2 * jx / rt.w, 2 * jy / rt.h);
    bind(u.uLight, lightTex); bind(u.uNoise, noiseTex); bind(u.uLin, linTex); bind(u.uPage, pageTex || noiseTex); bind(u.uArt, artTex); bind(u.uKeys, keyTex); bind(u.uLegend, legendTex); gl.uniform4fv(u.uKb, kb); bind(u.uGrain, grainTex); gl.uniform3fv(u.uOccMin, occMin); gl.uniform3fv(u.uOccMax, occMax); gl.uniform1i(u.uOccN, occN);
    gl.uniform3fv(u.uCam, cam.pos); gl.uniform3fv(u.uSO, scr.o); gl.uniform3fv(u.uSU, scr.u); gl.uniform3fv(u.uSV, scr.v); gl.uniform3fv(u.uSN, scrN);
    gl.uniform1f(u.uExposure, exposure); gl.uniform1f(u.uPreview, PREVIEW ? 1 : 0); gl.uniform1f(u.uTime, now / 1000); gl.uniform1f(u.uDbg, Number(Q.get('dbg') || 0)); gl.uniform4f(u.uSky, SKY, 0, 0, 0);
    gl.bindVertexArray(vao);
    gl.drawElements(gl.TRIANGLES, mesh.idx.length, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(emptyVao);
    // resolve
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rt.msFbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, PREVIEW ? rt.hdrFbo : rt.resFbo);
    gl.blitFramebuffer(0, 0, rt.w, rt.h, 0, 0, rt.w, rt.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.disable(gl.DEPTH_TEST);
    if (!PREVIEW) { gl.bindFramebuffer(gl.FRAMEBUFFER, rt.hdrFbo); gl.viewport(0, 0, rt.w, rt.h); gl.useProgram(P.expand.p); unit = 0; bind(P.expand.u.uTex, rt.res); gl.uniform1f(P.expand.u.uExposure, exposure); gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, 1 / (accumN + 1)); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); fsq(); gl.disable(gl.BLEND); }
    // lens blur: focus on the monitor
    const dofOn = !PREVIEW && DOF_ON;
    if (dofOn) {
      const fd = M.len(M.sub(scrC, cam.pos));
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.dofF); gl.viewport(0, 0, rt.w >> 1, rt.h >> 1); gl.useProgram(P.dof.p); unit = 0;
      bind(P.dof.u.uTex, rt.hdr); gl.uniform2f(P.dof.u.uPx, 1 / rt.w, 1 / rt.h);
      const ap = DOF_AP * (0.22 + 0.78 * M.clamp((fd - 0.9) / 1.5, 0, 1));   // close in, keep the desk sharp
      gl.uniform3f(P.dof.u.uDof, fd, ap * rt.h / 1080, 15 * rt.h / 1080); fsq();
    }
    // bloom
    if (!PREVIEW) {
      gl.useProgram(P.down.p); let src = rt.hdr, sw = rt.w, sh = rt.h;
      rt.bloom.forEach((b, i) => { gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); gl.viewport(0, 0, b.w, b.h); unit = 0; bind(P.down.u.uTex, src); gl.uniform2f(P.down.u.uPx, 1 / sw, 1 / sh); gl.uniform1f(P.down.u.uFirst, i === 0 ? 1 : 0); fsq(); src = b.t; sw = b.w; sh = b.h; });
      gl.useProgram(P.up.p); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = rt.bloom.length - 1; i > 0; i--) { const s = rt.bloom[i], d = rt.bloom[i - 1]; gl.bindFramebuffer(gl.FRAMEBUFFER, d.f); gl.viewport(0, 0, d.w, d.h); unit = 0; bind(P.up.u.uTex, s.t); gl.uniform2f(P.up.u.uPx, 1 / s.w, 1 / s.h); fsq(); }
      gl.disable(gl.BLEND);
    }
    // to screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(P.post.p); unit = 0;
    bind(P.post.u.uTex, rt.hdr); bind(P.post.u.uBloom, rt.bloom.length ? rt.bloom[0].t : rt.hdr);
    bind(P.post.u.uDofTex, rt.dofT); gl.uniform1f(P.post.u.uDofOn, dofOn ? 1 : 0);
    gl.uniform1f(P.post.u.uExposure, exposure); gl.uniform1f(P.post.u.uTime, grainT);
    gl.uniform1f(P.post.u.uBloomK, BLOOM); gl.uniform1f(P.post.u.uPreview, PREVIEW ? 1 : 0);
    gl.uniform2f(P.post.u.uRes, canvas.width, canvas.height);
    fsq();
    frameCount++;
    // keep it smooth: while frames follow each other closely, watch their pace and trade pixels for speed
    if (!TEST && dt > 0 && dt < 0.09) {
      pace = pace ? pace * 0.9 + dt * 0.1 : dt; paceN++;
      if (paceN > 40) {
        if (pace > 0.024 && renderScale > 0.4) { renderScale = Math.max(0.4, renderScale * 0.82); paceN = 0; pace = 0; resize(); }
        else if (pace > 0.024 && relightEvery < 2) { relightEvery = 2; paceN = 0; pace = 0; }
        else if (pace < 0.0125 && renderScale < 1) { renderScale = Math.min(1, renderScale * 1.1); paceN = -80; pace = 0; resize(); }
      }
    }
    dirty = false;
    if (moving || keysMoving || adapting || pageDirty) kick();
    else if (!PREVIEW && accumN < ACC_MAX) { accumN++; kick(); }
  }
  let raf = 0;
  function kick() { if (!raf) raf = requestAnimationFrame(frame); }
  setInterval(() => { if (dirty) kick(); }, 16);

  // ------------------------------------------------------------ input
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.target !== canvas) return;
    if (document.activeElement && page.contains(document.activeElement)) document.activeElement.blur();
    glide = null;
    drag = { x: e.clientX, y: e.clientY, yaw: cam.tyaw, pitch: cam.tpitch }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag');
    hint(false);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    cam.tyaw = M.clamp(drag.yaw - (e.clientX - drag.x) * 0.004, -1.15, 1.15);
    cam.tpitch = M.clamp(drag.pitch + (e.clientY - drag.y) * 0.003, -0.22, 0.62);
    dirty = true; kick();
  });
  const endDrag = () => { drag = null; canvas.classList.remove('drag'); };
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    glide = null;
    cam.tdist = M.clamp(cam.tdist * Math.exp(e.deltaY * 0.0012), 0.62, 2.8); dirty = true; kick(); hint(false);
  }, { passive: false });
  canvas.addEventListener('dblclick', (e) => { if (e.target !== canvas) return; const near = cam.tdist < 1.2; glide = null; cam.tdist = near ? HOME[2] : 0.86; cam.tyaw = near ? HOME[0] : 0; cam.tpitch = near ? HOME[1] : 0.07; dirty = true; kick(); });
  window.addEventListener('keydown', (e) => { const id = keyIndex[e.code]; if (id) { keyGoal[id] = 1; dirty = true; kick(); } }, true);
  window.addEventListener('keyup', (e) => { const id = keyIndex[e.code]; if (id) { keyGoal[id] = 0; dirty = true; kick(); } }, true);
  window.addEventListener('blur', () => { keyGoal.fill(0); dirty = true; kick(); });
  new ResizeObserver(() => { resize(); kick(); }).observe(canvas);

  const hintEl = document.getElementById('hint');
  function hint(on) { if (hintEl) hintEl.classList.toggle('on', on); }

  // ------------------------------------------------------------ go
  const bar = document.getElementById('load');
  resize();
  let geomFound = '';
  const waitPage = new Promise((res) => { const t0 = performance.now(); (function w() { if (pageSeen || performance.now() - t0 > 4000) res(); else requestAnimationFrame(w); })(); });
  Promise.all([loadLight((f) => { if (bar) bar.style.setProperty('--p', f); }), waitPage.then(calibrate).then((m) => { geomFound = m; })]).then(() => {
    lightDirty = true; dirty = true; document.body.classList.add('ready'); hint(true);
    if (!TEST && !Q.has('cam') && !cam.eye && !matchMedia('(prefers-reduced-motion: reduce)').matches) { glide = { t: 0 }; cam.yaw = cam.tyaw = START[0]; cam.pitch = cam.tpitch = START[1]; cam.dist = cam.tdist = START[2]; }
    page.dispatchEvent(new CustomEvent('lr-ready'));
    canvas.requestPaint && canvas.requestPaint(); kick();
    setTimeout(() => hint(false), 9000);
  }).catch((e) => {
    // the room could not load: go to the ordinary site
    console.error(e);
    location.replace('home.html');
  });
  kick();

  // test hooks
  window.__lr = {
    cam, scene, gl, kick, tick(ms) { fakeNow += ms; dirty = true; kick(); }, get exposure() { return exposure; }, get lum() { return lastLum; }, get frames() { return frameCount; },
    diag,
    // the alpha of the page picture's centre pixel: 0 means that no picture has arrived
    pageAlpha() { if (!pageTex) return -1; const f = fbo(pageTex), px = new Uint8Array(4); gl.readPixels(pageTex.w >> 1, pageTex.h >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); dirty = true; return px[3]; },
    get ready() { return !!(pageSeen && geomFound && (light || PREVIEW) && frameCount > 2 && !dirty && (PREVIEW || accumN >= ACC_MAX)); }, get geom() { return geomFound + '/' + geomMode; },
    set(y, p, d) { cam.yaw = cam.tyaw = y; cam.pitch = cam.tpitch = p; cam.dist = cam.tdist = d; dirty = true; kick(); },
    project(px, py) { const m = cam.pageM, w = m[3] * px + m[7] * py + m[15]; const r = canvas.getBoundingClientRect(); return [r.left + (m[0] * px + m[4] * py + m[12]) / w, r.top + (m[1] * px + m[5] * py + m[13]) / w]; }
  };
})();
