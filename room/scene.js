// Geometry kit: every surface is a rectangular parameter grid ("chart") so that
// light-map coordinates fall out of the construction. Runs unchanged in Node (bake)
// and in the browser (runtime), and must be deterministic.
(function (G) {
  'use strict';
  const LR = G.LR = G.LR || {};

  // ---- small maths (column-major 4x4)
  const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  function mul(a, b) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  }
  const T = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const Sc = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
  function R(axis, deg) {
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    if (axis === 0) return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
    if (axis === 1) return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
    return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  }
  const xp = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
  const xd = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
  const len = (v) => Math.hypot(v[0], v[1], v[2]);
  const nrm = (v) => { const l = len(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mulS = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  LR.math = { I4, mul, T, Sc, R, xp, xd, len, nrm, sub, add, mulS, cross, dot, lerp, clamp };

  // deterministic random numbers
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  LR.rng = rng;

  // Material kinds (procedural detail lives in the shader, the bake uses the flat colour).
  const KIND = LR.KIND = {
    paint: 0, wood: 1, planks: 2, plastic: 3, metal: 4, fabric: 5, ceramic: 6, paper: 7, leaf: 8,
    screen: 9, art: 10, glass: 11, rubber: 12, plaster: 13, rug: 14, soil: 15, keycap: 16, sky: 17
  };
  // flag bits
  const F_TWOSIDED = 1, F_NOBAKE = 2, F_NOCAST = 4, F_EMIT = 8;
  LR.FLAGS = { F_TWOSIDED, F_NOBAKE, F_NOCAST, F_EMIT };

  function linspace(n) { const a = []; for (let i = 0; i <= n; i++) a.push(i / n); return a; }

  class Builder {
    constructor() {
      this.M = I4(); this.Tm = null; this.stack = [];
      this.kind = 0; this.col = [0.8, 0.8, 0.8]; this.dens = 1; this.key = 0; this.flags = 0; this.grain = 0;
      this.P = []; this.N = []; this.X = []; this.C = []; this.K = [];
      this.charts = [];
      this.rand = rng(12345);
      this.objCount = 0;
    }
    // ---- state
    push() { this.stack.push([this.M, this.Tm, this.kind, this.col, this.dens, this.key, this.flags, this.grain]); return this; }
    pop() { [this.M, this.Tm, this.kind, this.col, this.dens, this.key, this.flags, this.grain] = this.stack.pop(); return this; }
    at(fn) { this.push(); fn(this); this.pop(); return this; }
    _x(m) { this.M = mul(this.M, m); if (this.Tm) this.Tm = mul(this.Tm, m); return this; }
    move(x, y, z) { return this._x(T(x, y, z)); }
    rotX(d) { return this._x(R(0, d)); }
    rotY(d) { return this._x(R(1, d)); }
    rotZ(d) { return this._x(R(2, d)); }
    scale(x, y, z) { return this._x(Sc(x, y === undefined ? x : y, z === undefined ? x : z)); }
    // start a new object: texture space becomes local, with a random offset so twins differ
    obj(fn) {
      this.push();
      const r = this.rand;
      this.Tm = T(r() * 7 + this.objCount * 1.37, r() * 7, r() * 7); this.objCount++;
      fn(this); this.pop(); return this;
    }
    mat(kind, r, g, b) { this.kind = typeof kind === 'string' ? KIND[kind] : kind; if (r !== undefined) this.col = [r, g, b]; return this; }
    color(r, g, b) { this.col = [r, g, b]; return this; }
    density(d) { this.dens = d; return this; }
    flag(f) { this.flags = f; return this; }

    // ---- the one primitive: a grid of (nu+1) x (nv+1) points.
    // us, vs: parameter position of each grid line in 0..1 (drives light-map texel placement)
    // fn(i, j) -> [px,py,pz, nx,ny,nz]; opts: {lu, lv} physical size in metres (measured if absent)
    grid(us, vs, fn, opts) {
      opts = opts || {};
      const nu = us.length - 1, nv = vs.length - 1;
      const M = this.M, Tm = this.Tm || this.M;
      const base = this.P.length / 3;
      // orientation of M (mirrors flip winding)
      const det = M[0] * (M[5] * M[10] - M[6] * M[9]) - M[4] * (M[1] * M[10] - M[2] * M[9]) + M[8] * (M[1] * M[6] - M[2] * M[5]);
      const pts = [];
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const q = fn(i, j);
        const p = xp(M, q[0], q[1], q[2]);
        // normals: fine for rotations and uniform scale
        const n = nrm(xd(M, q[3], q[4], q[5]));
        let t = opts.texFn ? opts.texFn(i, j) : xp(Tm, q[0], q[1], q[2]);
        if (opts.texFn) { } else if (this.grain === 1) t = [t[1], t[2], t[0]]; else if (this.grain === 2) t = [t[2], t[0], t[1]];
        this.P.push(p[0], p[1], p[2]); this.N.push(n[0], n[1], n[2]); this.X.push(t[0], t[1], t[2]);
        this.C.push(this.col[0], this.col[1], this.col[2], this.kind);
        this.K.push(this.key, this.flags);
        pts.push(p);
      }
      let lu = opts.lu, lv = opts.lv;
      if (lu === undefined || lv === undefined) {
        // measure the longest row and column
        let mu = 0, mv = 0;
        for (let j = 0; j <= nv; j++) { let l = 0; for (let i = 0; i < nu; i++) l += len(sub(pts[j * (nu + 1) + i + 1], pts[j * (nu + 1) + i])); if (l > mu) mu = l; }
        for (let i = 0; i <= nu; i++) { let l = 0; for (let j = 0; j < nv; j++) l += len(sub(pts[(j + 1) * (nu + 1) + i], pts[j * (nu + 1) + i])); if (l > mv) mv = l; }
        lu = mu; lv = mv;
      }
      this.charts.push({ nu, nv, us, vs, base, lu, lv, dens: this.dens * (opts.dens || 1) * (this.densK || 1), flags: this.flags, kind: this.kind, flip: det < 0 });
      return this;
    }
    // planar quad: origin o, edges eu, ev (normal = eu x ev)
    quad(o, eu, ev, opts) {
      const n = nrm(cross(eu, ev));
      return this.grid([0, 1], [0, 1], (i, j) => [o[0] + eu[0] * i + ev[0] * j, o[1] + eu[1] * i + ev[1] * j, o[2] + eu[2] * i + ev[2] * j, n[0], n[1], n[2]], opts);
    }
    // general surface p(u,v) with numeric normals. opts.flipN reverses the normal.
    surf(nu, nv, f, opts) {
      opts = opts || {};
      const us = opts.us || linspace(nu), vs = opts.vs || linspace(nv), e = 1e-4, s = opts.flipN ? -1 : 1;
      return this.grid(us, vs, (i, j) => {
        const u = us[i], v = vs[j], p = f(u, v);
        const u0 = Math.max(0, u - e), u1 = Math.min(1, u + e), v0 = Math.max(0, v - e), v1 = Math.min(1, v + e);
        let du = sub(f(u1, v), f(u0, v)), dv = sub(f(u, v1), f(u, v0));
        if (len(du) < 1e-12) du = sub(f(u1, 0.5 * (v0 + v1) + (v < 0.5 ? 0.01 : -0.01)), f(u0, 0.5 * (v0 + v1) + (v < 0.5 ? 0.01 : -0.01)));
        if (len(dv) < 1e-12) dv = sub(f(0.5 * (u0 + u1) + (u < 0.5 ? 0.01 : -0.01), v1), f(0.5 * (u0 + u1) + (u < 0.5 ? 0.01 : -0.01), v0));
        const n = mulS(nrm(cross(du, dv)), s);
        return [p[0], p[1], p[2], n[0], n[1], n[2]];
      }, opts);
    }
    // axis-aligned box centred on the origin, size w (x), h (y), d (z).
    // opts.faces: string of faces to keep from "xXyYzZ" (lower = negative side). Default all.
    // opts.r: edge rounding radius (then rounded, seg = opts.seg || 2).
    box(w, h, d, opts) {
      opts = opts || {};
      const faces = opts.faces || 'xXyYzZ';
      const hx = w / 2, hy = h / 2, hz = d / 2;
      const r = Math.min(opts.r || 0, hx, hy, hz);
      // each face: normal axis, sign, u axis, v axis (so that u x v = outward normal)
      const defs = { X: [0, 1, 2, 1, -1], x: [0, -1, 2, 1, 1], Y: [1, 1, 0, 2, -1], y: [1, -1, 0, 2, 1], Z: [2, 1, 0, 1, 1], z: [2, -1, 0, 1, -1] };
      const hs = [hx, hy, hz];
      for (const f of faces) {
        const [ax, sg, ua, va, us_] = defs[f];
        const hu = hs[ua], hv = hs[va], hn = hs[ax];
        if (!r) {
          const o = [0, 0, 0], eu = [0, 0, 0], ev = [0, 0, 0];
          o[ax] = sg * hn; o[ua] = -hu * us_; o[va] = -hv; eu[ua] = 2 * hu * us_; ev[va] = 2 * hv;
          this.quad(o, eu, ev, { lu: 2 * hu, lv: 2 * hv });
        } else {
          const seg = opts.seg || 2;
          // grid lines along one axis: coordinates c in [-h, h] and arc-length params
          const line = (hh) => {
            const cs = [], ss = []; let s = 0;
            const angs = []; for (let k = 0; k <= seg; k++) angs.push((Math.PI / 4) * (1 - k / seg));
            for (let k = 0; k <= seg; k++) { cs.push(-(hh - r) - r * Math.tan(angs[k])); ss.push(r * (Math.PI / 4 - angs[k])); }
            s = r * Math.PI / 4; const flat = 2 * (hh - r);
            if (flat > 1e-9) { for (let k = seg; k >= 0; k--) { cs.push((hh - r) + r * Math.tan(angs[k])); ss.push(s + flat + r * angs[k]); } }
            else { for (let k = seg - 1; k >= 0; k--) { cs.push((hh - r) + r * Math.tan(angs[k])); ss.push(s + flat + r * angs[k]); } }
            const tot = ss[ss.length - 1]; return { cs, ss: ss.map(x => x / tot), tot };
          };
          const lu_ = line(hu), lv_ = line(hv);
          this.grid(lu_.ss, lv_.ss, (i, j) => {
            const p = [0, 0, 0]; p[ax] = sg * hn; p[ua] = lu_.cs[i] * us_; p[va] = lv_.cs[j];
            const c = [clamp(p[0], -(hx - r), hx - r), clamp(p[1], -(hy - r), hy - r), clamp(p[2], -(hz - r), hz - r)];
            const n = nrm(sub(p, c));
            return [c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r, n[0], n[1], n[2]];
          }, { lu: lu_.tot, lv: lv_.tot });
        }
      }
      return this;
    }
    // box given by min corner and size (handy for furniture)
    boxAt(x, y, z, w, h, d, opts) { return this.at(b => b.move(x + w / 2, y + h / 2, z + d / 2).box(w, h, d, opts)); }
    // surface of revolution around Y. profile: [[radius, y], ...] bottom to top (outside on the right).
    // opts.seg (around), opts.sweep (degrees, default 360), opts.smooth (default true), opts.inside (flip normals)
    lathe(profile, opts) {
      opts = opts || {};
      const seg = opts.seg || 24, sweep = (opts.sweep || 360) * Math.PI / 180, inside = opts.inside ? -1 : 1;
      // profile arc length and normals
      const n = profile.length, ls = [0];
      for (let i = 1; i < n; i++) ls.push(ls[i - 1] + Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]));
      const tot = ls[n - 1] || 1;
      const pn = [];
      for (let i = 0; i < n; i++) {
        const a = profile[Math.max(0, i - 1)], b = profile[Math.min(n - 1, i + 1)];
        let tx = b[0] - a[0], ty = b[1] - a[1];
        if (profile[i][2] === 'c') { // crease marker: use the segment after
          const c = profile[Math.min(n - 1, i + 1)]; tx = c[0] - profile[i][0]; ty = c[1] - profile[i][1];
        }
        const l = Math.hypot(tx, ty) || 1; pn.push([ty / l, -tx / l]);
      }
      let maxR = 0; for (const p of profile) maxR = Math.max(maxR, p[0]);
      const us = linspace(seg), vs = ls.map(x => x / tot);
      // u runs against the angle so that u x v points outward
      return this.grid(us, vs, (i, j) => {
        const a = -sweep * i / seg, c = Math.cos(a), s = Math.sin(a), p = profile[j], q = pn[j];
        return [p[0] * c, p[1], p[0] * s, q[0] * c * inside, q[1] * inside, q[0] * s * inside];
      }, { lu: maxR * sweep * 0.8, lv: tot });
    }
    // flat disc in the XZ plane facing +Y (or -Y with opts.down), radius r, at height y
    disc(r, y, opts) {
      opts = opts || {};
      const n = opts.seg || 6, s = opts.down ? -1 : 1, us = linspace(n), vs = linspace(n);
      return this.grid(us, vs, (i, j) => {
        // square to disc
        let a = 2 * us[i] - 1, b = 2 * vs[j] - 1, rr, phi;
        if (a === 0 && b === 0) { rr = 0; phi = 0; }
        else if (Math.abs(a) > Math.abs(b)) { rr = a; phi = (Math.PI / 4) * (b / a); }
        else { rr = b; phi = Math.PI / 2 - (Math.PI / 4) * (a / b); }
        return [r * rr * Math.cos(phi) * s, y || 0, -r * rr * Math.sin(phi), 0, s, 0];
      }, { lu: r * 1.7, lv: r * 1.7 });
    }
    // tube of radius rad (number or function of t in 0..1) along points [[x,y,z],...]
    tube(path, rad, opts) {
      opts = opts || {};
      const seg = opts.seg || 8, n = path.length;
      const rf = typeof rad === 'function' ? rad : () => rad;
      // parallel transport frames
      const tang = [];
      for (let i = 0; i < n; i++) tang.push(nrm(sub(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)])));
      let up = Math.abs(tang[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      let nx = nrm(cross(up, tang[0])); const frames = [];
      for (let i = 0; i < n; i++) {
        const t = tang[i];
        nx = nrm(sub(nx, mulS(t, dot(nx, t))));
        frames.push([nx, cross(t, nx)]);
      }
      const ls = [0]; for (let i = 1; i < n; i++) ls.push(ls[i - 1] + len(sub(path[i], path[i - 1])));
      const tot = ls[n - 1] || 1;
      let maxR = 0; for (let i = 0; i < n; i++) maxR = Math.max(maxR, rf(ls[i] / tot));
      return this.grid(linspace(seg), ls.map(x => x / tot), (i, j) => {
        const a = 2 * Math.PI * i / seg, c = Math.cos(a), s = Math.sin(a), f = frames[j], r = rf(ls[j] / tot), p = path[j];
        const d = [f[0][0] * c + f[1][0] * s, f[0][1] * c + f[1][1] * s, f[0][2] * c + f[1][2] * s];
        return [p[0] + d[0] * r, p[1] + d[1] * r, p[2] + d[2] * r, d[0], d[1], d[2]];
      }, { lu: maxR * 2 * Math.PI * 0.8, lv: tot });
    }
    // smooth curve through points (Catmull-Rom), n samples per span
    static curve(pts, n) {
      const out = [], m = pts.length; n = n || 6;
      for (let i = 0; i < m - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(m - 1, i + 2)];
        for (let k = 0; k < n; k++) {
          const t = k / n, t2 = t * t, t3 = t2 * t, o = [];
          for (let c = 0; c < 3; c++) o.push(0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3));
          out.push(o);
        }
      }
      out.push(pts[m - 1].slice()); return out;
    }

    // ---- finish: pack the light-map atlas, build index and uv arrays
    finish(atlasW, atlasH, texelsPerMetre) {
      const ch = this.charts, order = ch.map((c, i) => i);
      const dims = (scale) => { for (const c of ch) { c.w = Math.max(2, Math.round(c.lu * c.dens * scale) + 1); c.h = Math.max(2, Math.round(c.lv * c.dens * scale) + 1); if (c.w > atlasW - 2) c.w = atlasW - 2; if (c.h > atlasH - 2) c.h = atlasH - 2; } };
      const pack = () => {
        order.sort((a, b) => (ch[b].h - ch[a].h) || (ch[b].w - ch[a].w) || (a - b));
        let x = 1, y = 1, rowH = 0;
        for (const i of order) {
          const c = ch[i];
          if (x + c.w + 1 > atlasW) { x = 1; y += rowH + 1; rowH = 0; }
          if (y + c.h + 1 > atlasH) return false;
          c.x = x; c.y = y; x += c.w + 1; if (c.h > rowH) rowH = c.h;
        }
        return true;
      };
      let lo = 1, hi = texelsPerMetre || 400, best = 0;
      dims(hi);
      if (pack()) best = hi;
      else {
        for (let it = 0; it < 22; it++) { const mid = (lo + hi) / 2; dims(mid); if (pack()) { best = mid; lo = mid; } else hi = mid; }
        dims(best); if (!pack()) throw new Error('atlas pack failed');
      }
      this.texelScale = best; this.atlasW = atlasW; this.atlasH = atlasH;
      const nV = this.P.length / 3, uv = new Float32Array(nV * 2), idx = [];
      for (const c of ch) {
        const nu = c.nu, nv = c.nv;
        for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
          const k = c.base + j * (nu + 1) + i;
          uv[k * 2] = (c.x + 0.5 + c.us[i] * (c.w - 1)) / atlasW;
          uv[k * 2 + 1] = (c.y + 0.5 + c.vs[j] * (c.h - 1)) / atlasH;
        }
        const P = this.P;
        const area2 = (a, b, d) => {
          const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
          const vx = P[d * 3] - P[a * 3], vy = P[d * 3 + 1] - P[a * 3 + 1], vz = P[d * 3 + 2] - P[a * 3 + 2];
          const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx; return cx * cx + cy * cy + cz * cz;
        };
        for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
          const a = c.base + j * (nu + 1) + i, b = a + 1, d = a + nu + 1, e = d + 1;
          const t1 = c.flip ? [a, d, b] : [a, b, d], t2 = c.flip ? [b, d, e] : [b, e, d];
          if (area2(t1[0], t1[1], t1[2]) > 1e-20) idx.push(t1[0], t1[1], t1[2]);
          if (area2(t2[0], t2[1], t2[2]) > 1e-20) idx.push(t2[0], t2[1], t2[2]);
        }
      }
      return {
        pos: new Float32Array(this.P), nor: new Float32Array(this.N), tex: new Float32Array(this.X),
        col: new Float32Array(this.C), key: new Float32Array(this.K), uv, idx: new Uint32Array(idx),
        charts: ch, atlasW, atlasH, texelScale: best
      };
    }
  }
  LR.Builder = Builder;
  LR.linspace = linspace;

  // Light-map texel table for the baker: for every texel of every chart its world position and normal.
  LR.texelTable = function (mesh) {
    const out = [];
    const P = mesh.pos, N = mesh.nor;
    for (const c of mesh.charts) {
      if (c.flags & F_NOBAKE) continue;
      const nu = c.nu, nv = c.nv;
      for (let ty = 0; ty < c.h; ty++) {
        const t = ty / (c.h - 1); let j = 0; while (j < nv - 1 && c.vs[j + 1] <= t) j++;
        // skip zero-width cells (creases) when landing exactly on them
        while (j < nv - 1 && c.vs[j + 1] - c.vs[j] < 1e-9) j++;
        const fv = clamp((t - c.vs[j]) / Math.max(1e-9, c.vs[j + 1] - c.vs[j]), 0, 1);
        for (let tx = 0; tx < c.w; tx++) {
          const s = tx / (c.w - 1); let i = 0; while (i < nu - 1 && c.us[i + 1] <= s) i++;
          while (i < nu - 1 && c.us[i + 1] - c.us[i] < 1e-9) i++;
          const fu = clamp((s - c.us[i]) / Math.max(1e-9, c.us[i + 1] - c.us[i]), 0, 1);
          const a = c.base + j * (nu + 1) + i, b = a + 1, d = a + nu + 1, e = d + 1;
          const w0 = (1 - fu) * (1 - fv), w1 = fu * (1 - fv), w2 = (1 - fu) * fv, w3 = fu * fv;
          const o = [c.x + tx, c.y + ty];
          for (let k = 0; k < 3; k++) o.push(P[a * 3 + k] * w0 + P[b * 3 + k] * w1 + P[d * 3 + k] * w2 + P[e * 3 + k] * w3);
          const n = nrm([N[a * 3] * w0 + N[b * 3] * w1 + N[d * 3] * w2 + N[e * 3] * w3, N[a * 3 + 1] * w0 + N[b * 3 + 1] * w1 + N[d * 3 + 1] * w2 + N[e * 3 + 1] * w3, N[a * 3 + 2] * w0 + N[b * 3 + 2] * w1 + N[d * 3 + 2] * w2 + N[e * 3 + 2] * w3]);
          o.push(n[0], n[1], n[2], c.flags);
          out.push(o);
        }
      }
    }
    return out;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);

// The room. Units are metres, Y is up, the back wall is the plane z = 0 and the monitor faces +z.
(function (G) {
  'use strict';
  const LR = G.LR, { Builder, KIND, FLAGS } = LR, M = LR.math;

  // Shared layout numbers that props may rely on.
  const L = LR.layout = {
    room: { x0: -2.1, x1: 2.3, z0: 0, z1: 4.0, h: 2.55 },
    desk: { x0: -0.8, x1: 0.8, z0: 0.06, z1: 0.82, top: 0.74, thick: 0.03 },
    screen: { w: 0.598, h: 0.336, cx: 0.0, cy: 1.085, cz: 0.335, tilt: -4 },   // 27 inch, 16:9
    window: { z0: 1.15, z1: 2.25, y0: 0.95, y1: 2.15 },   // in the left wall (x = x0)
    shelf: { x0: 0.95, x1: 2.05, y: 1.52, depth: 0.22 }
  };
  LR.props = LR.props || {};

  LR.buildScene = function (opts) {
    opts = opts || {};
    const b = new Builder();
    const R = L.room, D = L.desk, S = L.screen;
    const W = R.x1 - R.x0, Dp = R.z1 - R.z0;

    // ---------------- shell
    b.obj(() => {
      b.mat('planks', 0.33, 0.21, 0.12).density(0.55);
      b.quad([R.x0, 0, R.z0], [0, 0, Dp], [W, 0, 0]);                       // floor (+Y)
      b.mat('plaster', 0.80, 0.79, 0.76).density(0.3);
      b.quad([R.x0, R.h, R.z0], [W, 0, 0], [0, 0, Dp]);                     // ceiling (-Y)
      b.mat('plaster', 0.74, 0.72, 0.68).density(0.75);
      b.quad([R.x0, 0, R.z0], [W, 0, 0], [0, R.h, 0]);                      // back wall (+Z)
      b.density(0.3);
      b.quad([R.x1, 0, R.z1], [-W, 0, 0], [0, R.h, 0]);                     // front wall (-Z), behind the camera
      b.density(0.5);
      b.quad([R.x1, 0, R.z0], [0, 0, Dp], [0, R.h, 0]);                     // right wall (-X)
      // left wall (+X) with a window opening: four pieces around the hole
      const wn = L.window;
      b.quad([R.x0, 0, R.z1], [0, 0, -(R.z1 - wn.z1)], [0, R.h, 0]);
      b.quad([R.x0, 0, wn.z0], [0, 0, -(wn.z0 - R.z0)], [0, R.h, 0]);
      b.quad([R.x0, 0, wn.z1], [0, 0, -(wn.z1 - wn.z0)], [0, wn.y0, 0]);
      b.quad([R.x0, wn.y1, wn.z1], [0, 0, -(wn.z1 - wn.z0)], [0, R.h - wn.y1, 0]);
      // window reveal (wall thickness 0.22) and sill
      const t = 0.22;
      b.density(0.6);
      b.quad([R.x0 - t, wn.y0, wn.z0], [0, 0, wn.z1 - wn.z0], [t, 0, 0]);   // sill top (+Y)
      b.quad([R.x0 - t, wn.y1, wn.z0], [t, 0, 0], [0, 0, wn.z1 - wn.z0]);   // head (-Y)
      b.quad([R.x0 - t, wn.y0, wn.z0], [t, 0, 0], [0, wn.y1 - wn.y0, 0]);   // jamb (+Z)
      b.quad([R.x0, wn.y0, wn.z1], [-t, 0, 0], [0, wn.y1 - wn.y0, 0]);      // jamb (-Z)
      // skirting boards
      b.mat('paint', 0.78, 0.77, 0.74).density(0.5);
      b.boxAt(R.x0, 0, R.z0, W, 0.09, 0.014, { faces: 'YZ' });
      b.boxAt(R.x1 - 0.014, 0, R.z0, 0.014, 0.09, Dp, { faces: 'Yx' });
      b.boxAt(R.x0, 0, R.z0, 0.014, 0.09, Dp, { faces: 'YX' });
    });

    // ---------------- desk
    b.obj(() => {
      b.mat('wood', 0.46, 0.31, 0.19).density(1.6);
      // the top is what the eye rests on: give it most of the texels
      b.density(3.0); b.boxAt(D.x0, D.top - D.thick, D.z0, D.x1 - D.x0, D.thick, D.z1 - D.z0, { r: 0.004, seg: 2, faces: 'Y' });
      b.density(1.2); b.boxAt(D.x0, D.top - D.thick, D.z0, D.x1 - D.x0, D.thick, D.z1 - D.z0, { r: 0.004, seg: 2, faces: 'xXzZ' });
      b.density(0.45); b.boxAt(D.x0, D.top - D.thick, D.z0, D.x1 - D.x0, D.thick, D.z1 - D.z0, { r: 0.004, seg: 2, faces: 'y' });
      b.mat('metal', 0.035, 0.035, 0.038).density(0.8);
      const lg = 0.035;
      for (const x of [D.x0 + 0.05, D.x1 - 0.05 - lg]) {
        for (const z of [D.z0 + 0.04, D.z1 - 0.04 - lg]) b.boxAt(x, 0, z, lg, D.top - D.thick, lg, { faces: 'xXzZ' });
        b.boxAt(x, D.top - D.thick - 0.05, D.z0 + 0.04 + lg, lg, 0.05, D.z1 - D.z0 - 0.08 - 2 * lg, { faces: 'xXy' });
      }
      b.boxAt(D.x0 + 0.05 + lg, D.top - D.thick - 0.05, D.z0 + 0.04, D.x1 - D.x0 - 0.1 - 2 * lg, 0.05, lg, { faces: 'zZy' });
    });

    // ---------------- monitor
    const scr = {};
    b.obj(() => {
      b.push();
      b.move(S.cx, S.cy, S.cz).rotX(S.tilt);
      const bez = 0.007, dep = 0.022;
      b.mat('plastic', 0.02, 0.02, 0.022).density(1.4);
      b.at(() => b.move(0, 0, -dep / 2).box(S.w + 2 * bez, S.h + 2 * bez, dep, { r: 0.004, seg: 2 }));
      // bezel lip, a little proud of the panel, and a deeper chin along the bottom
      const lip = 0.0015, chin = 0.019, ow = S.w / 2 + bez + 0.0006, g = 0.0004;
      b.mat('plastic', 0.034, 0.034, 0.037);
      b.boxAt(-ow, S.h / 2 + g, -0.008, 2 * ow, bez + 0.0006 - g, 0.008 + lip, { r: 0.0007, seg: 1, faces: 'xXyYZ' });
      for (const sx of [-1, 1]) b.boxAt(sx > 0 ? S.w / 2 + g : -ow, -S.h / 2 - 0.002, -0.008, ow - S.w / 2 - g, S.h + 0.004, 0.008 + lip - 0.0001, { faces: sx > 0 ? 'xXZ' : 'xXZ' });
      b.boxAt(-ow, -S.h / 2 - chin, -dep - 0.0006, 2 * ow, chin - g, dep + 0.0006 + lip, { r: 0.0012, seg: 2 });
      // the luminous panel sits a hair in front of the housing
      b.mat('screen', 0, 0, 0).flag(FLAGS.F_NOBAKE | FLAGS.F_NOCAST | FLAGS.F_EMIT);
      const z = 0.0006;
      b.quad([-S.w / 2, -S.h / 2, z], [S.w, 0, 0], [0, S.h, 0]);
      scr.o = M.xp(b.M, -S.w / 2, S.h / 2, z);            // top left corner of the page
      scr.u = M.xd(b.M, S.w, 0, 0);                        // page x axis (full width)
      scr.v = M.xd(b.M, 0, -S.h, 0);                       // page y axis (full height, downwards)
      b.flag(0);
      // neck and foot
      b.mat('metal', 0.045, 0.045, 0.05).density(1.2);
      b.at(() => b.move(0, -0.06, -dep - 0.012).box(0.09, 0.13, 0.012, { r: 0.003 }));
      // mounting pad on the back of the housing and the tilt hinge under it
      b.at(() => b.move(0, -0.06, -dep - 0.003).box(0.074, 0.074, 0.0072, { r: 0.002, faces: 'xXyY' }));
      b.mat('metal', 0.075, 0.075, 0.08);
      b.at(() => b.move(0, -0.098, -dep - 0.016).rotZ(90).lathe([[0, -0.034], [0.0105, -0.034, 'c'], [0.0118, -0.0328], [0.0118, 0.0328], [0.0105, 0.034, 'c'], [0, 0.034]], { seg: 24 }));
      b.pop();
      const footY = D.top;
      b.mat('metal', 0.05, 0.05, 0.055).density(1.2);
      b.at(() => b.move(S.cx, footY + (S.cy - S.h / 2 - footY) / 2 - 0.01, S.cz - dep - 0.03).rotX(8).move(0, 0.025, 0).box(0.055, S.cy - S.h / 2 - footY + 0.11, 0.012, { r: 0.003 }));   // reaches up into the hinge
      b.at(() => b.move(S.cx, footY + 0.005, S.cz - 0.03).box(0.24, 0.01, 0.2, { r: 0.004, faces: 'xXYzZ' }));
    });

    const ctx = { L, scr };
    // ---------------- props (each file adds functions to LR.props)
    const names = opts.props || Object.keys(LR.props).sort();
    // relative light-map budget per prop (far, soft or rarely seen things need fewer texels)
    const DENS = { room_bed: 0.6, room_door: 0.6, room_rug: 0.8, soft_a_window: 0.6, soft_d_pictures: 0.75, room_pendant: 0.7, desk_keyboard: 1.15, desk_mug: 1.2, desk_mouse: 1.2 };
    const occ = [];
    for (const n of names) {
      b.densK = DENS[n] || 1; const v0 = b.P.length;
      b.obj(() => LR.props[n](b, ctx));
      if (/^desk_/.test(n)) {       // a box around whatever stands up from the desk (key caps only, for the keyboard)
        const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let any = false;
        for (let i = v0; i < b.P.length; i += 3) {
          if (b.P[i + 1] < D.top + 0.008 || (n === 'desk_keyboard' && !b.K[(i / 3) * 2])) continue;
          for (let k = 0; k < 3; k++) { if (b.P[i + k] < lo[k]) lo[k] = b.P[i + k]; if (b.P[i + k] > hi[k]) hi[k] = b.P[i + k]; } any = true;
        }
        if (any && occ.length < 11) occ.push([lo, hi]);
      }
    }
    occ.push([[S.cx - 0.03, D.top + 0.012, S.cz - 0.06], [S.cx + 0.03, S.cy - S.h / 2, S.cz - 0.02]]);   // the monitor's neck
    b.densK = 1;

    const mesh = b.finish(opts.atlasW || 1024, opts.atlasH || 1024, opts.texelsPerMetre || 600);
    const wn = L.window;
    return {
      mesh, screen: scr,
      // sky portal just outside the window, facing into the room (+X)
      portal: { o: [R.x0 - 0.2, wn.y0, wn.z0], u: [0, 0, wn.z1 - wn.z0], v: [0, wn.y1 - wn.y0, 0] },
      keys: ctx.keys || [], occluders: occ
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Everything that stands on the desk: keyboard, mouse and pad, mug, books, notebook and pen,
// succulent, headphones, phone, pencil cup.
(function (G) {
  'use strict';
  const LR = G.LR, B = LR.Builder, F = LR.FLAGS, M = LR.math;
  const { sub, cross, len } = M;
  const PI = Math.PI, DESK = 0.74;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

  // ---- one chart from an index grid pf(i,j) -> [x,y,z] or [x,y,z,nx,ny,nz]; normals by differences,
  // light-map parameters by arc length, orientation fixed automatically (o.out point, o.dir vector, o.up).
  function G2(b, nu, nv, pf, o) {
    o = o || {};
    const W = nu + 1, P = [], N = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) P.push(pf(i, j));
    const at = (i, j) => P[j * W + i];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const q = at(i, j);
      if (q.length >= 6) { N.push([q[3], q[4], q[5]]); continue; }
      let i0 = i - 1, i1 = i + 1, j0 = j - 1, j1 = j + 1;
      if (o.wrapU) { if (i0 < 0) i0 = nu - 1; if (i1 > nu) i1 = 1; } else { i0 = Math.max(0, i0); i1 = Math.min(nu, i1); }
      if (o.wrapV) { if (j0 < 0) j0 = nv - 1; if (j1 > nv) j1 = 1; } else { j0 = Math.max(0, j0); j1 = Math.min(nv, j1); }
      const n = cross(sub(at(i1, j), at(i0, j)), sub(at(i, j1), at(i, j0))), l = len(n);
      N.push(l > 1e-13 ? [n[0] / l, n[1] / l, n[2] / l] : null);
    }
    // poles: average of the neighbouring row (or column)
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      if (N[j * W + i]) continue;
      const s = [0, 0, 0];
      for (const jj of [j - 1, j + 1]) if (jj >= 0 && jj <= nv) for (let k = 0; k <= nu; k++) { const m = N[jj * W + k]; if (m && !m.fix) { s[0] += m[0]; s[1] += m[1]; s[2] += m[2]; } }
      if (len(s) < 1e-9) for (const ii of [i - 1, i + 1]) if (ii >= 0 && ii <= nu) for (let k = 0; k <= nv; k++) { const m = N[k * W + ii]; if (m && !m.fix) { s[0] += m[0]; s[1] += m[1]; s[2] += m[2]; } }
      const l = len(s) || 1, r = l > 1e-9 ? [s[0] / l, s[1] / l, s[2] / l] : [0, 1, 0]; r.fix = 1; N[j * W + i] = r;
    }
    let flip = false, s = 0, expl = false;
    if (!o.cen && !o.out && !o.dir && P[0].length >= 6) {
      // explicit normals: make the winding agree with them
      expl = true;
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const g = cross(sub(at(i + 1, j), at(i, j)), sub(at(i, j + 1), at(i, j))), m = N[j * W + i];
        s += g[0] * m[0] + g[1] * m[1] + g[2] * m[2];
      }
      flip = s < 0;
    }
    if (o.cen) { for (let k = 0; k < P.length; k++) { const c = o.cen(k % W, (k / W) | 0); s += N[k][0] * (P[k][0] - c[0]) + N[k][1] * (P[k][1] - c[1]) + N[k][2] * (P[k][2] - c[2]); } flip = s < 0; }
    else if (o.out) { for (let k = 0; k < P.length; k++) s += N[k][0] * (P[k][0] - o.out[0]) + N[k][1] * (P[k][1] - o.out[1]) + N[k][2] * (P[k][2] - o.out[2]); flip = s < 0; }
    else if (o.dir) { for (let k = 0; k < P.length; k++) s += N[k][0] * o.dir[0] + N[k][1] * o.dir[1] + N[k][2] * o.dir[2]; flip = s < 0; }
    if (o.flip) flip = !flip;
    const arc = (n, m, get) => {
      const a = [0];
      for (let i = 1; i <= n; i++) { let t = 0; for (let j = 0; j <= m; j++) t += len(sub(get(i, j), get(i - 1, j))); a.push(a[i - 1] + t / (m + 1)); }
      const tot = a[n]; if (tot < 1e-12) return LR.linspace(n);
      return a.map(x => x / tot);
    };
    let us = arc(nu, nv, (i, j) => at(i, j)), vs = arc(nv, nu, (j, i) => at(i, j));
    if (flip) us = us.map(u => 1 - u).reverse();
    const sg = flip && !expl ? -1 : 1;
    b.grid(us, vs, (i, j) => {
      const k = j * W + (flip ? nu - i : i), p = P[k], n = N[k];
      return [p[0], p[1], p[2], n[0] * sg, n[1] * sg, n[2] * sg];
    });
  }
  // parametric surface with automatic orientation; o.ul / o.vl: sample positions
  function S(b, nu, nv, f, o) {
    o = o || {};
    const ul = o.ul || LR.linspace(nu), vl = o.vl || LR.linspace(nv);
    G2(b, ul.length - 1, vl.length - 1, (i, j) => f(ul[i], vl[j]), o);
  }
  // rounded rectangular slab / cap as ONE chart: nested rings [inset, y, cornerRadius] from the base outline
  // inwards and upwards; the last ring is closed by a flat cell. Top faces +Y, front is +Z.
  function ringGrid(b, hx, hz, rings, post, xtra) {
    const n = rings.length, X = [], Z = [], KX = [], m = xtra ? xtra.length : 0;
    for (let k = 0; k < n; k++) { X.push(-(hx - rings[k][0])); Z.push(-(hz - rings[k][0])); KX.push(k); }
    for (let k = 0; k < m; k++) { X.push(xtra[k] * (hx - rings[n - 1][0])); KX.push(n - 1); }
    for (let k = n - 1; k >= 0; k--) { X.push(hx - rings[k][0]); Z.push(hz - rings[k][0]); KX.push(k); }
    const nu = X.length - 1, nv = 2 * n - 1;
    G2(b, nu, nv, (i, j) => {
      const k = Math.min(KX[i], j, nv - j), R = rings[k];
      const ax = hx - R[0], az = hz - R[0], r = Math.min(Math.max(R[2] || 0, 1e-7), ax, az);
      let x = clamp(X[i], -ax, ax), z = clamp(Z[j], -az, az);
      const cx = clamp(x, -(ax - r), ax - r), cz = clamp(z, -(az - r), az - r);
      let dx = x - cx, dz = z - cz; const l = Math.hypot(dx, dz);
      if (l > 1e-12) { dx /= l; dz /= l; if (Math.abs(dx) > 1e-9 && Math.abs(dz) > 1e-9) { x = cx + dx * r; z = cz + dz * r; } }
      const a = rings[Math.max(k - 1, 0)], c = rings[Math.min(k + 1, n - 1)];
      const din = c[0] - a[0], dy = c[1] - a[1];
      let nx = dx * dy, ny = din, nz = -dz * dy; const nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-12) { nx = 0; ny = 1; nz = 0; } else { nx /= nl; ny /= nl; nz /= nl; }
      const p = [x, R[1], -z, nx, ny, nz];
      if (post) post(p, k);
      return p;
    });
  }
  // a flat slab with softened top edge and rounded plan corners (one chart, no underside)
  function slab(b, hx, hz, t, e, R) {
    const rs = [[0, 0, R], [0, t - e, R], [e * 0.3, t - e * 0.3, R - e * 0.3], [e, t, R - e]];
    for (const f of [0.45, 0.8, 1.15]) if (R * f > e * 1.2) rs.push([R * f, t, Math.max(R - R * f, 0)]);
    if (rs.length === 4) rs.push([e * 2.5, t, 0]);
    ringGrid(b, hx, hz, rs);
  }
  // lathe with different radii along x and z (profile radius is relative)
  function ovalLathe(b, prof, ax, az, seg, o) {
    G2(b, seg, prof.length - 1, (i, j) => {
      const a = -2 * PI * i / seg, p = prof[j];
      return [p[0] * ax * Math.cos(a), p[1], p[0] * az * Math.sin(a)];
    }, Object.assign({ wrapU: true }, o));
  }
  // closed outline of a rounded rectangle, clockwise seen from above (as the kit's lathe runs)
  function rrPath(hx, hz, R, n) {
    const out = [], cs = [[1, -1], [-1, -1], [-1, 1], [1, 1]];
    for (let c = 0; c < 4; c++) for (let k = 0; k <= n; k++) {
      const a = -(c + k / n) * PI / 2;
      out.push([cs[c][0] * (hx - R), cs[c][1] * (hz - R), Math.cos(a), Math.sin(a)]);
    }
    out.push(out[0]);
    return out;
  }

  // closed tube with a superelliptic section (exponent n): rings[j] = { c: centre, a, d: half-axis vectors }
  function loft(b, seg, rings, n) {
    const ex = 2 / (n || 2), sc = (x) => Math.sign(x) * Math.pow(Math.abs(x), ex);
    G2(b, seg, rings.length - 1, (i, j) => {
      const t = 2 * PI * (i % seg) / seg, c = sc(Math.cos(t)), s = sc(Math.sin(t)), r = rings[j];
      return [r.c[0] + r.a[0] * c + r.d[0] * s, r.c[1] + r.a[1] * c + r.d[1] * s, r.c[2] + r.a[2] * c + r.d[2] * s];
    }, { wrapU: true, cen: (i, j) => rings[j].c });
  }
  // a shell panel on a smooth surface f(u,v) -> [x,y,z,nx,ny,nz]. Edges flagged in ed = [u0,u1,v0,v1] are rolled over
  // (radius r) and continue down a wall of depth `wall`, so that neighbouring panels are separated by a real gap.
  function panel(b, f, us, vs, ed, r, wall) {
    const E = [[0, wall, 1], [0, r, 1], [0.3 * r, 0.286 * r, 0.7], [0.65 * r, 0.063 * r, 0.35]];
    const mk = (ts, e0, e1) => {
      const a = [];
      if (e0) for (const q of E) a.push({ s: -1, q });
      for (const t of ts) a.push({ s: 0, t });
      if (e1) for (let k = 3; k >= 0; k--) a.push({ s: 1, q: E[k] });
      return a;
    };
    const A = mk(us, ed[0], ed[1]), C = mk(vs, ed[2], ed[3]), dl = 0.02;
    const sc = (u, v, du, dv) => Math.max(1e-6, len(sub(f(u + du, v + dv), f(u, v))) / dl);
    G2(b, A.length - 1, C.length - 1, (i, j) => {
      const a = A[i], c = C[j];
      const un = a.s ? (a.s < 0 ? 0 : 1) : a.t, vn = c.s ? (c.s < 0 ? 0 : 1) : c.t;
      const mu0 = ed[0] ? r / sc(0, vn, dl, 0) : 0, mu1 = ed[1] ? r / sc(1, vn, -dl, 0) : 0;
      const mv0 = ed[2] ? r / sc(un, 0, 0, dl) : 0, mv1 = ed[3] ? r / sc(un, 1, 0, -dl) : 0;
      const u = a.s < 0 ? a.q[0] / r * mu0 : a.s > 0 ? 1 - a.q[0] / r * mu1 : clamp(a.t, mu0, 1 - mu1);
      const v = c.s < 0 ? c.q[0] / r * mv0 : c.s > 0 ? 1 - c.q[0] / r * mv1 : clamp(c.t, mv0, 1 - mv1);
      const q = f(u, v);
      let dep = 0, sn = 0, e = null;
      if (a.s) { dep = a.q[1]; sn = a.q[2]; e = sub(q, f(u - a.s * dl, v)); }
      if (c.s && c.q[1] >= dep) { dep = c.q[1]; sn = c.q[2]; e = sub(q, f(u, v - c.s * dl)); }
      let n = [q[3], q[4], q[5]];
      const p = [q[0] - n[0] * dep, q[1] - n[1] * dep, q[2] - n[2] * dep];
      if (e) {
        const d = e[0] * n[0] + e[1] * n[1] + e[2] * n[2]; e = [e[0] - n[0] * d, e[1] - n[1] * d, e[2] - n[2] * d];
        const l = len(e) || 1, cs = Math.sqrt(1 - sn * sn);
        n = [n[0] * cs + e[0] / l * sn, n[1] * cs + e[1] / l * sn, n[2] * cs + e[2] / l * sn];
      }
      return [p[0], p[1], p[2], n[0], n[1], n[2]];
    });
  }

  // =====================================================================================
  // 1. keyboard
  // =====================================================================================
  const ROWS = [
    'Escape::a F1::m F2::m F3::m F4::m F5 F6 F7 F8 F9::m F10::m F11::m F12::m PrintScreen::m Insert::m Delete::m',
    'Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace:2:m Home::m',
    'Tab:1.5:m KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Backslash:1.5:m PageUp::m',
    'CapsLock:1.75:m KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Enter:2.25:a PageDown::m',
    'ShiftLeft:2.25:m KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight:1.75:m ArrowUp::m End::m',
    'ControlLeft:1.25:m MetaLeft:1.25:m AltLeft:1.25:m Space:6.25 AltRight::m MetaRight::m ControlRight::m ArrowLeft::m ArrowDown::m ArrowRight::m'
  ];
  LR.props.desk_keyboard = function (b, ctx) {
    const P = 0.01905, ang = 5.5, tanA = Math.tan(ang * PI / 180);
    const rimW = 0.0052, hx = 8 * P + 0.0005 + rimW, hz = 3 * P + 0.0005 + rimW;
    const Pl = 0.0052, base = Pl + 0.0046, Hr = base + 0.0012, Rc = 0.0068;
    const rowH = [0.0088, 0.0080, 0.0075, 0.0073, 0.0077, 0.0084];
    ctx.keys = ctx.keys || [];
    b.push();
    b.move(0, DESK + 0.0002, 0.60 + hz).rotX(ang).move(0, 0, -hz);
    // case: one chart swept round the outline (outer wall, rounded top edge, rim, inner wall)
    b.mat('metal', 0.040, 0.052, 0.045).density(2.5);
    const path = rrPath(hx, hz, Rc, 4);
    const prof = [[0, 0], [0, Hr * 0.45], [0, Hr - 0.0016], [0.0005, Hr - 0.0005], [0.0016, Hr], [rimW - 0.0005, Hr], [rimW, Hr - 0.0005], [rimW, Pl]];
    G2(b, path.length - 1, prof.length - 1, (i, j) => {
      const q = path[i], d = prof[j][0], r = Rc - d;
      const x = q[0] + q[2] * r, z = q[1] + q[3] * r;
      return [x, j === 0 ? -(hz - z) * tanA : prof[j][1], z];
    }, { wrapU: true });
    // plate under the keys
    b.mat('metal', 0.02, 0.021, 0.024);
    b.quad([-(hx - rimW), Pl, hz - rimW], [2 * (hx - rimW), 0, 0], [0, 0, -2 * (hz - rimW)]);
    // socket and plug at the back
    b.mat('metal', 0.30, 0.30, 0.31).density(2);
    b.at(() => b.move(-0.10, 0.0068, -hz - 0.0065).box(0.0125, 0.0068, 0.015, { r: 0.0018, faces: 'xXyYz' }));
    // caps
    let id = 0;
    for (let r = 0; r < 6; r++) {
      let x = -8 * P; const h = rowH[r];
      for (const tok of ROWS[r].split(' ')) {
        const [code, ws, ty] = tok.split(':'), w = ws ? parseFloat(ws) : 1;
        id++;
        const khx = (w * P - 0.00105) / 2, khz = (P - 0.00105) / 2;
        if (ty === 'a') b.mat('keycap', 0.46, 0.20, 0.19);
        else if (ty === 'm') b.mat('keycap', 0.028, 0.085, 0.052);
        else b.mat('keycap', 0.62, 0.55, 0.42);
        b.density(2.5);
        b.key = id;
        const D = code === 'Space' ? 0 : 0.00035, xe = khx - 0.0026;
        b.push(); b.move(x + w * P / 2, base, (r - 2.5) * P);
        const c = M.xp(b.Tm, 0, 0, 0);
        ringGrid(b, khx, khz, [[0, 0, 0.0008], [0.0009, 0.66 * h, 0.0013], [0.0019, 0.955 * h, 0.0019], [0.0026, h, 0.0022]],
          (p, k) => {
            if (k === 3) {
              const s = 2 * D * p[0] / (xe * xe), l = Math.hypot(s, 1);
              p[1] = h - D * (1 - p[0] * p[0] / (xe * xe)); p[3] = -s / l; p[4] = 1 / l; p[5] = 0;
            }
            p[2] -= 0.0007 * p[1] / h;
          }, [-0.5, 0, 0.5]);
        b.pop();
        b.key = 0;
        ctx.keys.push({ code, id, tx: c[0], tz: c[2], w: w * P, tone: ty || '' });
        x += w * P;
      }
    }
    b.pop();
    // plain braided cable from the plug to the back of the desk
    b.mat('fabric', 0.035, 0.035, 0.038).density(2);
    const rc = 0.0019, y0 = DESK + rc + 0.0002;
    const cable = B.curve([[-0.10, 0.7575, 0.5235], [-0.10, 0.7565, 0.512], [-0.1015, 0.7495, 0.5015], [-0.106, y0 + 0.001, 0.492], [-0.116, y0, 0.480], [-0.135, y0, 0.455],
      [-0.170, y0, 0.405], [-0.205, y0, 0.33], [-0.222, y0, 0.24], [-0.212, y0, 0.15], [-0.215, y0, 0.085], [-0.218, DESK - 0.004, 0.048], [-0.218, DESK - 0.05, 0.04]], 6);
    b.tube(cable, rc, { seg: 8 });
  };

  // =====================================================================================
  // 2. mouse and pad
  // =====================================================================================
  LR.props.desk_mouse = function (b) {
    const padT = 0.003;
    b.mat('fabric', 0.03, 0.032, 0.038).density(1.6);
    b.at(() => { b.move(0.315, DESK + 0.0002, 0.615).rotY(-1.5); slab(b, 0.125, 0.105, padT, 0.0012, 0.007); });
    b.obj(() => {
      b.move(0.305, DESK + padT + 0.0002, 0.625).rotY(-11);
      // The body is one smooth height field over a disc (dx,dz); front is -z.
      const hx = 0.0315, hz = 0.059, y0 = 0.0034, H = 0.0346;
      const hh = (zn) => { const d = zn - 0.34; return 1 - (d < 0 ? 0.43 : 0.80) * d * d; };
      const pt = (dx, dz) => {
        let rho = Math.hypot(dx, dz); if (rho > 1) { dx /= rho; dz /= rho; rho = 1; }
        let k = 1, fw = 0;
        if (rho > 1e-9) {
          const c = Math.abs(dx) / rho, s = Math.abs(dz) / rho;
          const sq = clamp((-dz / rho + 0.25) / 0.9, 0, 1), ne = 2.5 + 1.9 * sq * sq * (3 - 2 * sq);
          k = Math.pow(Math.pow(c, ne) + Math.pow(s, ne), -1 / ne); if (dz < 0) fw = s * s;
        }
        const xn = dx * k, zn = dz * k;
        const waist = 1 - 0.125 * Math.exp(-Math.pow((zn + 0.08) / 0.30, 2)) + 0.085 * zn - 0.03 * zn * zn;
        const fall = Math.pow(Math.max(0, 1 - Math.pow(rho, 3.3 + 3.2 * fw)), 1 / 2.3);
        return [hx * xn * waist, y0 + H * hh(zn) * fall, hz * zn];
      };
      const sf = (dx, dz) => {
        const p = pt(dx, dz), rho = Math.hypot(dx, dz), lim = 0.9996, e = 2e-4;
        if (rho > lim) { dx *= lim / rho; dz *= lim / rho; }
        const n = cross(sub(pt(dx, dz + e), pt(dx, dz - e)), sub(pt(dx + e, dz), pt(dx - e, dz))), l = len(n) || 1;
        return [p[0], p[1], p[2], n[0] / l, n[1] / l, n[2] / l];
      };
      const cl = (s) => Math.sign(s) * (1 - Math.pow(1 - Math.abs(s), 2.4));
      const cli = (q) => Math.sign(q) * (1 - Math.pow(1 - Math.abs(q), 1 / 2.4));
      const at = (p, q) => sf(p * Math.sqrt(1 - q * q / 2), q * Math.sqrt(1 - p * p / 2));
      // seams: centre split with the wheel slot, and the arc behind the buttons
      const g = 0.00055, zw = -0.50 * hz, sl = 0.0106, sw = 0.0042, q0 = -0.07, kq = 0.17, gq = 0.011;
      const xin = (z) => { const dz = Math.abs(z - zw) - (sl - sw); return dz <= 0 ? sw : dz < sw ? Math.max(g, sw * Math.pow(1 - Math.pow(dz / sw, 2.6), 1 / 2.6)) : g; };
      const qs = (p) => q0 + kq * p * p, sq0 = cli(q0);
      // button rows are lines of constant z near the middle, so the cells stay well shaped round the slot
      const zq = (p, q) => pt(p * Math.sqrt(1 - q * q / 2), q * Math.sqrt(1 - p * p / 2))[2];
      const rowQ = (p, f) => {
        const z0 = zq(p, -1), zt = z0 + (zq(p, qs(p)) - z0) * f; let lo = -1, hi = 0.5;
        for (let it = 0; it < 20; it++) { const m = (lo + hi) / 2; if (zq(p, m) < zt) lo = m; else hi = m; }
        return (lo + hi) / 2;
      };
      const memo = new Map();
      const pin = (f) => {
        let r = memo.get(f); if (r !== undefined) return r;
        let lo = 0, hi = 0.5; const xt = xin(hz * (f * (q0 + 1) - 1));
        for (let it = 0; it < 22; it++) {
          const m = (lo + hi) / 2, q = rowQ(m, f), s = pt(m * Math.sqrt(1 - q * q / 2), q * Math.sqrt(1 - m * m / 2));
          if (s[0] - xt > 0) hi = m; else lo = m;
        }
        r = (lo + hi) / 2; memo.set(f, r); return r;
      };
      const pref = pin(1);
      const btn = (sg) => (u, v) => {
        const f = (cl(lerp(-1, sq0, v)) + 1) / (q0 + 1), w = clamp((u - 0.5) / 0.5, 0, 1);
        const p = cl(lerp(1, cli(pref), u)) + (pin(f) - pref) * w * w;
        return at(sg * p, rowQ(p, f));
      };
      const rear = (u, v) => { const p = cl(lerp(-1, 1, u)); return at(p, cl(lerp(cli(qs(p) + gq), 1, v))); };
      const vOf = (z) => (cli(z / hz) + 1) / (sq0 + 1);
      const v1 = vOf(zw - sl), v2 = vOf(zw + sl), vsB = [];
      for (let k = 0; k <= 11; k++) { const v = k / 11; if (v < v1 - 0.02 || v > v2 + 0.02) vsB.push(v); }
      vsB.push(vOf(zw));
      for (const sg of [-1, 1]) for (const a of [0, 0.578, 0.808, 0.925, 0.980, 0.9972, 1, 1.06]) vsB.push(vOf(zw + sg * (sl - sw + sw * a)));
      vsB.sort((a, c) => a - c);
      b.mat('plastic', 0.40, 0.395, 0.38).density(2.5);
      const er = 0.00036, wall = 0.0008;
      for (const sg of [-1, 1]) panel(b, btn(sg), LR.linspace(11), vsB, [false, false, false, false], er, wall);
      b.mat('plastic', 0.30, 0.298, 0.29);
      panel(b, rear, LR.linspace(22), LR.linspace(10), [false, false, false, false], er, wall);
      // dark inner body seen through the gaps and the wheel slot
      b.mat('rubber', 0.006, 0.006, 0.007).density(1);
      G2(b, 14, 14, (i, j) => {
        const q = at(cl(i / 7 - 1), cl(j / 7 - 1)), o = 0.0009;
        return [q[0] - q[3] * o, q[1] - q[4] * o, q[2] - q[5] * o, q[3], q[4], q[5]];
      });
      // base plate
      b.mat('plastic', 0.018, 0.018, 0.02).density(2);
      const bp = [[0.99, y0 + 0.0006], [0.99, 0.0013], [0.982, 0.0005], [0.965, 0.0001], [0.90, 0.0001]];
      G2(b, 40, bp.length - 1, (i, j) => {
        const a = -2 * PI * (i % 40) / 40, q = pt(Math.cos(a), Math.sin(a));
        return [q[0] * bp[j][0], bp[j][1], q[2] * bp[j][0]];
      }, { wrapU: true, out: [0, 0.004, 0] });
      // scroll wheel: ribbed tyre standing proud of the slot
      const Rw = 0.0115, hw = 0.0031, cy = at(0, zw / hz)[1] + 0.0030 - Rw;
      const wp = [[-hw, Rw - 0.0034, 0], [-hw, Rw - 0.0010, 0], [-hw + 0.0003, Rw - 0.0003, 0.4], [-hw + 0.0009, Rw, 1], [hw - 0.0009, Rw, 1], [hw - 0.0003, Rw - 0.0003, 0.4], [hw, Rw - 0.0010, 0], [hw, Rw - 0.0034, 0]];
      b.mat('rubber', 0.03, 0.03, 0.033).density(2.5);
      G2(b, 45, wp.length - 1, (i, j) => {
        const a = (-88 + 168 * i / 45) * PI / 180, q = wp[j], rr = q[1] - (i % 3 === 0 ? 0.0004 * q[2] : 0);
        return [q[0], cy + rr * Math.cos(a), zw + rr * Math.sin(a)];
      }, { out: [0, cy, zw] });
    });
  };

  // =====================================================================================
  // 3. mug on a coaster
  // =====================================================================================
  LR.props.desk_mug = function (b) {
    b.move(-0.43, DESK + 0.0002, 0.455).rotY(-38);
    b.mat('paper', 0.33, 0.23, 0.14).density(1.6);
    b.lathe([[0.0488, 0], [0.0502, 0.0008], [0.0506, 0.0022], [0.0503, 0.0036], [0.0494, 0.0044], [0.0478, 0.0046], [0.0, 0.0046]], { seg: 40 });
    b.move(0, 0.0047, 0);
    // body: turned foot ring, near-straight slightly flared wall 3.5 mm thick, round lip, then down the inside
    b.mat('ceramic', 0.62, 0.60, 0.55).density(2.5);
    const pr = [[0.0296, 0.0012], [0.0300, 0.0003], [0.0308, 0], [0.0322, 0], [0.0330, 0.0004], [0.0333, 0.0014], [0.0333, 0.0026, 'c'], [0.0350, 0.0034], [0.0363, 0.0052], [0.0369, 0.0085],
      [0.0373, 0.0180], [0.0379, 0.0400], [0.0386, 0.0650], [0.0392, 0.0895]];
    const rr = 0.00175, rc = 0.0392 - rr;
    for (const a of [20, 45, 70, 90, 110, 135, 160, 180]) pr.push([rc + rr * Math.cos(a * PI / 180), 0.0895 + rr * Math.sin(a * PI / 180)]);
    pr.push([0.0356, 0.0860], [0.0350, 0.0650], [0.0343, 0.0400], [0.0337, 0.0160], [0.0328, 0.0092], [0.0300, 0.0062], [0.0240, 0.0052], [0.0005, 0.0048]);
    b.lathe(pr, { seg: 48 });
    // handle: a slim strap, a little wider than thick, with small fillets at the roots
    const hp = B.curve([[0.0362, 0.0768, 0], [0.0490, 0.0795, 0], [0.0600, 0.0745, 0], [0.0650, 0.0625, 0], [0.0638, 0.0490, 0], [0.0575, 0.0372, 0], [0.0475, 0.0296, 0], [0.0352, 0.0268, 0]], 6).filter((q, i) => i < 7 || i > 35 || i % 2 === 0);
    const rings = [], n = hp.length;
    for (let i = 0; i < n; i++) {
      const p0 = hp[Math.max(0, i - 1)], p1 = hp[Math.min(n - 1, i + 1)], t = i / (n - 1);
      let tx = p1[0] - p0[0], ty = p1[1] - p0[1]; const l = Math.hypot(tx, ty); tx /= l; ty /= l;
      const fe = (x) => { x = Math.max(0, x - 0.04); return 0.25 * Math.exp(-x / 0.10) + 0.75 * Math.exp(-x / 0.022); }, fl = fe(t) + fe(1 - t), th = 0.0027 + 0.0026 * fl, wz = 0.0054 + 0.0028 * fl;
      rings.push({ c: hp[i], a: [-ty * th, tx * th, 0], d: [0, 0, wz] });
    }
    loft(b, 14, rings, 2.6);
    b.mat('ceramic', 0.035, 0.016, 0.007);
    b.disc(0.0353, 0.0775, { seg: 24 });
  };

  // =====================================================================================
  // 4. books, notebook and pen
  // =====================================================================================
  // A hardback lying flat, spine towards +z: cloth case (boards with an overhang, joint grooves, round spine,
  // closed at head and tail), a page block that follows the round of the spine, and headbands.
  function book(b, w, d, h, col, hbc, lab) {
    const hx = w / 2, hz = d / 2, ct = 0.0024, e = 0.0005, m = 0.0028;
    const a = Math.min(0.0052, h * 0.17), zs0 = hz - a, zg = zs0 - 0.0050, hm = h / 2;
    const R = (hm * hm + a * a) / (2 * a), zc = zs0 + a - R, al = Math.asin(hm / R);
    const pr = [], add = (z, y, pz, py) => pr.push([z, y, pz, py]), gr = [-1, -0.62, -0.25, 0.25, 0.62, 1];
    const gy = (s) => 0.0010 * (0.5 + 0.5 * Math.cos(PI * s));
    add(-hz, h - ct, -hz, h - ct); add(-hz, h - e, -hz, h - ct); add(-hz + 0.3 * e, h - 0.3 * e, -hz + 0.3 * e, h - ct); add(-hz + e, h, -hz + e, h - ct);
    for (const s of gr) add(zg + s * 0.0024, h - gy(s), zg + s * 0.0024, h - ct);
    add(zs0 - 0.0006, h, zs0 - 0.0006, h - ct);
    for (let k = 0; k <= 10; k++) {
      const ph = al * (1 - k / 5), c = Math.cos(ph), s = Math.sin(ph);
      add(zc + R * c, hm + R * s, zc + (R - ct) * c, hm + (R - ct) * s);
    }
    add(zs0 - 0.0006, 0, zs0 - 0.0006, ct);
    for (let k = gr.length - 1; k >= 0; k--) add(zg + gr[k] * 0.0024, gy(gr[k]), zg + gr[k] * 0.0024, ct);
    add(-hz + e, 0, -hz + e, ct); add(-hz + 0.3 * e, 0.3 * e, -hz + 0.3 * e, ct); add(-hz, e, -hz, ct); add(-hz, ct, -hz, ct);
    const U = [[-hx, 1], [-hx, e / ct], [-hx, e / ct], [-hx + 0.3 * e, 0.3 * e / ct], [-hx + e, 0], [-hx * 0.34, 0]];
    for (let k = 5; k >= 0; k--) U.push([-U[k][0], U[k][1]]);
    b.mat('paper', col[0], col[1], col[2]);
    G2(b, U.length - 1, pr.length - 1, (i, j) => { const q = pr[j], t = U[i][1]; return [U[i][0], lerp(q[1], q[3], t), lerp(q[0], q[2], t)]; }, { out: [0, hm, 0] });
    // inside of the lower board where it shows around the pages
    const mm = 0.0065, O = [[-hx, zs0], [-hx, -hz], [hx, -hz], [hx, zs0]], I = [[-hx + mm, zs0], [-hx + mm, -hz + mm], [hx - mm, -hz + mm], [hx - mm, zs0]];
    G2(b, 3, 1, (i, j) => { const q = j ? O[i] : I[i]; return [q[0], ct, q[1], 0, 1, 0]; });
    // pages: head, fore-edge and tail in one strip
    const xe = hx - m, hi = hm - ct;
    const zb = (y) => zc + Math.sqrt(Math.max(0, (R - ct) * (R - ct) - (y - hm) * (y - hm))) - 0.0002;
    const zf = (y) => -hz + m + 0.0011 * (1 - (y - hm) * (y - hm) / (hi * hi));
    const pg = hbc.pg || [0.60, 0.565, 0.47];
    const col_ = [[-1, 1, 0], [-1, 0.5, 0], [-1, 0, 0], [-1, 0, 1], [0, 0, 1], [1, 0, 1], [1, 0, 2], [1, 0.5, 2], [1, 1, 2]];
    b.mat('paper', pg[0], pg[1], pg[2]);
    G2(b, 8, 4, (i, j) => {
      const c = col_[i], y = lerp(ct - 0.0002, h - ct + 0.0002, j / 4), yy = clamp(y, ct, h - ct);
      const z = lerp(zf(yy), zb(yy), c[1]);
      if (c[2] === 1) { const s = -2 * 0.0011 * (yy - hm) / (hi * hi), l = Math.hypot(s, 1); return [c[0] * xe, y, z, 0, s / l, -1 / l]; }
      return [c[0] * xe, y, z, c[2] ? 1 : -1, 0, 0];
    });
    // headbands
    b.mat('fabric', hbc[0], hbc[1], hbc[2]);
    for (const sx of [-1, 1]) {
      const path = [];
      for (let k = 0; k <= 6; k++) { const y = lerp(ct + 0.0003, h - ct - 0.0003, k / 6); path.push([sx * (xe - 0.0001), y, zb(y) - 0.0002]); }
      b.tube(path, 0.00085, { seg: 5 });
    }
    // spine: a paper label and two raised bands that follow the round
    const strip = (x0, x1, lift, c) => {
      b.mat('paper', c[0], c[1], c[2]);
      G2(b, 1, 8, (i, j) => { const ph = al * 0.86 * (1 - j / 4); return [i ? x1 : x0, hm + (R + lift) * Math.sin(ph), zc + (R + lift) * Math.cos(ph)]; }, { out: [0, hm, zc] });
    };
    if (lab) {
      strip(-hx * 0.30, hx * 0.22, 0.0003, lab);
      strip(-hx * 0.74, -hx * 0.74 + 0.0035, 0.0005, lab); strip(hx * 0.70, hx * 0.70 + 0.0035, 0.0005, lab);
    }
  }
  LR.props.desk_books = function (b) {
    b.density(1.6);
    const st = [[0.238, 0.168, 0.043, [0.03, 0.085, 0.06], -6, 0, 0, [0.45, 0.40, 0.30], [0.50, 0.44, 0.30], [0.62, 0.59, 0.50]],
      [0.222, 0.152, 0.019, [0.33, 0.19, 0.05], 7, 0.007, 0.005, [0.05, 0.06, 0.10], [0.06, 0.035, 0.02], [0.55, 0.50, 0.39]],
      [0.192, 0.130, 0.030, [0.045, 0.065, 0.12], -15, -0.010, 0.001, [0.40, 0.10, 0.06], [0.52, 0.48, 0.40], [0.66, 0.64, 0.57]]];
    let y = DESK + 0.0002;
    for (const s of st) {
      b.obj(() => { b.move(-0.585 + s[5], y, 0.285 + s[6]).rotY(s[4]); s[7].pg = s[9]; book(b, s[0], s[1], s[2], s[3], s[7], s[8]); });
      y += s[2] + 0.0002;
    }
  };
  LR.props.desk_notebook = function (b) {
    b.move(-0.355, DESK + 0.0002, 0.688).rotY(9);
    const hx = 0.074, hz = 0.105, ct = 0.0016, H = 0.0125, Rc = 0.006;
    b.mat('paper', 0.26, 0.22, 0.18).density(2.5);
    slab(b, hx, hz, ct, 0.0006, Rc);
    b.at(() => { b.move(0, H - ct, 0); slab(b, hx, hz, ct, 0.0006, Rc); });
    // spine
    S(b, 1, 6, (u, v) => [-hx + 0.0004 - 0.0011 * Math.sin(PI * v), H * v, lerp(hz - Rc * 0.8, -hz + Rc * 0.8, u)], { dir: [-1, 0, 0] });
    // page block with the same rounded corners as the covers
    b.mat('paper', 0.62, 0.59, 0.50);
    const ins = 0.0011, pp = rrPath(hx - ins, hz - ins, Rc - ins, 4);
    G2(b, pp.length - 1, 1, (i, j) => { const q = pp[i], r = Rc - ins; return [q[0] + q[2] * r, j ? H - ct + 0.0002 : ct - 0.0002, q[1] + q[3] * r, q[2], 0, q[3]]; });
    // elastic band: a flat strap pulled tight over both long edges
    b.mat('fabric', 0.02, 0.02, 0.022);
    const bx = 0.050, bw = 0.0032, cr = 0.0011, ep = [];
    const band = (o) => {
      const out = [[0.0003, hz + o], [H * 0.5, hz + o]];
      for (let k = 0; k <= 4; k++) { const a = k / 4 * PI / 2; out.push([H - cr + (cr + o) * Math.sin(a), hz - cr + (cr + o) * Math.cos(a)]); }
      out.push([H + o, hz * 0.3], [H + o, -hz * 0.3]);
      for (let k = 4; k >= 0; k--) { const a = k / 4 * PI / 2; out.push([H - cr + (cr + o) * Math.sin(a), -(hz - cr + (cr + o) * Math.cos(a))]); }
      out.push([H * 0.5, -hz - o], [0.0003, -hz - o]);
      return out;
    };
    const eu = [[-bw, 0.0001], [-bw + 0.0002, 0.0006], [-bw + 0.0007, 0.00085], [bw - 0.0007, 0.00085], [bw - 0.0002, 0.0006], [bw, 0.0001]];
    for (const q of eu) ep.push(band(q[1]));
    G2(b, eu.length - 1, ep[0].length - 1, (i, j) => [bx + eu[i][0], ep[i][j][0], ep[i][j][1]], { out: [bx, H / 2, 0] });
    // ribbon marker
    b.mat('fabric', 0.36, 0.08, 0.04).flag(F.F_TWOSIDED);
    b.quad([-0.022, 0.0005, hz - 0.004], [0.004, 0, 0.034], [0.005, 0, -0.0006]);
    b.flag(0);
    // pen
    b.at(() => {
      b.move(-0.012, H + 0.0044, 0.012).rotY(-62).rotZ(-90).move(0, -0.069, 0);
      b.mat('metal', 0.45, 0.44, 0.42);
      b.lathe([[0.0004, 0], [0.0009, 0.0030], [0.0020, 0.0095], [0.0034, 0.0175], [0.0040, 0.0225], [0.0041, 0.024]], { seg: 14 });
      b.lathe([[0.0043, 0.118], [0.0043, 0.1335], [0.0041, 0.1362], [0.0034, 0.1378], [0.0, 0.138]], { seg: 14 });
      b.at(() => b.move(-0.0049, 0.115, 0).box(0.0009, 0.036, 0.0024, { r: 0.0003, seg: 1, faces: 'xyYzZ' }));
      b.mat('plastic', 0.035, 0.05, 0.075);
      b.lathe([[0.0041, 0.024], [0.0044, 0.030], [0.0044, 0.112], [0.0043, 0.118]], { seg: 14 });
    });
  };

  // =====================================================================================
  // 5. succulent
  // =====================================================================================
  LR.props.desk_succulent = function (b) {
    b.move(0.555, DESK + 0.0002, 0.25);
    b.mat('ceramic', 0.58, 0.56, 0.51).density(1.6);
    b.lathe([[0.034, 0], [0.047, 0.0020], [0.0508, 0.0050], [0.0522, 0.0074], [0.0518, 0.0086], [0.0506, 0.0086], [0.047, 0.0054], [0.0, 0.0046]], { seg: 40 });
    b.move(0, 0.0047, 0);
    b.lathe([[0.0285, 0], [0.0312, 0.0008], [0.0330, 0.0030], [0.0362, 0.0125], [0.0425, 0.048], [0.0452, 0.0595], [0.0462, 0.0640], [0.0460, 0.0664], [0.0448, 0.0674], [0.0436, 0.0668], [0.0424, 0.0630], [0.0408, 0.054]], { seg: 36 });
    b.mat('soil', 0.05, 0.035, 0.025);
    b.disc(0.0418, 0.059, { seg: 6 });
    const rnd = LR.rng(77), n = 21, vl = [0, 0.16, 0.34, 0.52, 0.68, 0.82, 0.93, 1];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), L = lerp(0.052, 0.015, Math.pow(t, 0.8)) * (0.94 + 0.12 * rnd());
      const pitch = lerp(10, 78, Math.pow(t, 0.85)) + 5 * (rnd() - 0.5), W = L * 0.36, sh = 0.9 + 0.2 * rnd();
      b.mat('leaf', 0.13 * sh + 0.03 * t, 0.24 * sh + 0.05 * t, 0.17 * sh).density(1.8);
      b.at(() => {
        b.move(0, 0.061 + 0.013 * t, 0).rotY(i * 137.5 + 6 * (rnd() - 0.5)).move(lerp(0.004, 0.0005, t), 0, 0).rotZ(pitch);
        const nu = t < 0.3 ? 10 : 8;
        S(b, nu, 7, (u, v) => {
          const s = lerp(0.03, 1, v), bump = 1.52 * Math.pow(s, 0.55) * Math.pow(Math.max(0, 1 - Math.pow(s, 3.2)), 0.95);
          const w = W * bump, th = 0.36 * W * (1.15 - 0.45 * s) * Math.sqrt(Math.min(1, bump));
          const a = -2 * PI * u, c = Math.cos(a), sn = Math.sin(a);
          return [L * s, L * 0.20 * s * s + (sn > 0 ? 0.42 : 1) * th * sn + 0.16 * w * (c * c - 0.5), w * c];
        }, { wrapU: true, out: [L * 0.5, L * 0.05, 0], vl, ul: LR.linspace(nu) });
      });
    }
  };

  // =====================================================================================
  // 6. headphones lying on the desk
  // =====================================================================================
  function headphones(b) {
    // generic studio pair: shallow round cups with a capped, slotted back, flat oval pads, a C-shaped steel yoke on
    // each side, two thin spring-steel rails over the top and a slim leather strap slung under them
    const cx = 0.078, R = 0.040, xo = 0.0070, fx = cx + xo, rz = 0.0088;
    for (const sgn of [-1, 1]) {
      b.at(() => {
        b.move(sgn * cx, 0, 0).rotZ(-90 * sgn);
        b.mat('plastic', 0.028, 0.029, 0.032).density(1.8);
        b.lathe([[0.0364, -0.0012, 'c'], [0.0388, -0.0004], [0.0400, 0.0014], [0.0400, 0.0122], [0.0395, 0.0140], [0.0381, 0.0151, 'c'], [0.0353, 0.0151]], { seg: 48 });
        // seam between pad and cup
        b.mat('rubber', 0.008, 0.008, 0.009);
        b.lathe([[0.0362, -0.0026], [0.0362, -0.0010]], { seg: 32 });
        // outer cap: a brushed ring standing proud, slotted grille, hub
        b.mat('metal', 0.20, 0.20, 0.21);
        b.lathe([[0.0353, 0.0148], [0.0353, 0.0163, 'c'], [0.0347, 0.0169, 'c'], [0.0302, 0.0172, 'c'], [0.0298, 0.0162]], { seg: 48 });
        b.lathe([[0.0125, 0.0160], [0.0125, 0.0173, 'c'], [0.0118, 0.0178, 'c'], [0.0060, 0.0181], [0, 0.0182]], { seg: 28 });
        b.mat('plastic', 0.008, 0.008, 0.009);
        b.lathe([[0.0125, 0.0163], [0.0298, 0.0163]], { seg: 28 });
        b.mat('metal', 0.075, 0.076, 0.08);
        for (const r of [0.0158, 0.0198, 0.0238, 0.0277]) b.lathe([[r - 0.0011, 0.0163], [r - 0.0011, 0.0169, 'c'], [r + 0.0011, 0.0169, 'c'], [r + 0.0011, 0.0163]], { seg: 28 });
        // pad: flat, wide, oval in section
        b.mat('rubber', 0.060, 0.056, 0.054);
        const cush = [], rc = 0.0298, pa = 0.0100, pb = 0.0080, yc = -0.0106, sc = (x) => Math.sign(x) * Math.pow(Math.abs(x), 2 / 2.7);
        for (let k = 0; k <= 16; k++) { const a = (-70 + 320 * k / 16) * PI / 180; cush.push([rc + pa * sc(Math.cos(a)), yc - pb * sc(Math.sin(a))]); }
        ovalLathe(b, cush, 1, 1, 44, { cen: (i, j) => { const a = -2 * PI * i / 44; return [rc * Math.cos(a), yc, rc * Math.sin(a)]; } });
        b.mat('fabric', 0.015, 0.015, 0.017);
        ovalLathe(b, [[0, -0.0058], [0.0215, -0.0062]], 1, 1, 20, { dir: [0, -1, 0] });
      });
      // yoke: a flat steel strap round the upper half of the cup, pivot to pivot
      b.mat('metal', 0.36, 0.36, 0.37).density(1.5);
      const X = sgn * fx, yk = [], N = 28;
      for (let k = 0; k <= N; k++) {
        const t = k / N, ps = PI * t, c = Math.cos(ps), s = Math.sin(ps);
        const end = Math.min(1, Math.sqrt(Math.min(t, 1 - t) / 0.03) + 0.02);
        const gg = 0.0022 + 0.0034 * Math.pow(s, 1.5);
        yk.push({ c: [X, (R + gg) * s, -(R + gg) * c], a: [0, s * 0.0010, -c * 0.0010], d: [0.0036 * end, 0, 0] });
      }
      loft(b, 8, yk, 5);
      for (const zz of [-1, 1]) b.at(() => b.move(X, 0, zz * (R + 0.0020)).rotX(90 * zz).lathe([[0.0040, -0.0022], [0.0043, 0.0008, 'c'], [0.0040, 0.0013, 'c'], [0.0016, 0.0014, 'c'], [0.0014, 0.0008, 'c'], [0, 0.0008]], { seg: 16 }));
      // swivel post and the block that clamps the two rails
      b.at(() => b.move(X, R + 0.0085, 0).lathe([[0.0026, -0.0035], [0.0026, 0.0045]], { seg: 12 }));
      b.mat('plastic', 0.028, 0.029, 0.032);
      b.at(() => b.move(X, R + 0.0190, 0).box(0.0068, 0.0150, 0.0262, { r: 0.0012, seg: 2 }));
    }
    // cable strain relief under the left cup
    b.mat('rubber', 0.02, 0.02, 0.022);
    b.at(() => b.move(-fx, -R + 0.0006, 0).rotZ(180).lathe([[0.0034, 0], [0.0033, 0.0030], [0.0026, 0.0100], [0.0020, 0.0130], [0, 0.0131]], { seg: 12 }));
    const start = b.P.length;
    const bx = fx, by = R + 0.0200, bh = 0.128;
    const cen = (v) => { const tt = PI * v, c = Math.cos(tt), s = Math.sin(tt); return [bx * Math.sign(c) * Math.pow(Math.abs(c), 0.8), by + bh * Math.pow(Math.max(0, s), 0.9)]; };
    const frame = (v) => {
      const p = cen(v), p0 = cen(Math.max(0, v - 0.004)), p1 = cen(Math.min(1, v + 0.004));
      let tx = p1[0] - p0[0], ty = p1[1] - p0[1]; const l = Math.hypot(tx, ty); tx /= l; ty /= l;
      return { p, n: [-ty, tx], ang: Math.atan2(ty, tx) * 180 / PI };
    };
    // two spring-steel rails
    b.mat('metal', 0.42, 0.42, 0.43).density(1.5);
    for (const zz of [-1, 1]) {
      const path = [];
      for (let k = 0; k <= 44; k++) { const q = cen(k / 44); path.push([q[0], q[1], zz * rz]); }
      b.tube(path, 0.0013, { seg: 6 });
    }
    // strap hangers clipped across the rails, and the strap slung between them
    const v0 = 0.17, v1 = 0.83, sag = (t) => 0.0045 + 0.0150 * Math.pow(Math.sin(PI * t), 0.75);
    b.mat('plastic', 0.028, 0.029, 0.032);
    for (const v of [v0, v1]) { const f = frame(v); b.at(() => b.move(f.p[0] + f.n[0] * 0.0012, f.p[1] + f.n[1] * 0.0012, 0).rotZ(f.ang).box(0.0110, 0.0062, 0.0248, { r: 0.0010, seg: 2 })); }
    b.mat('rubber', 0.13, 0.075, 0.042);
    const r2 = [], NS = 36;
    for (let k = 0; k <= NS; k++) {
      const t = k / NS, f = frame(lerp(v0, v1, t)), o = sag(t);
      r2.push({ c: [f.p[0] + f.n[0] * o, f.p[1] + f.n[1] * o, 0], a: [f.n[0] * 0.0009, f.n[1] * 0.0009, 0], d: [0, 0, 0.0128 + 0.0022 * Math.sin(PI * t)] });
    }
    loft(b, 10, r2, 6);
    return start;
  }
  LR.props.desk_headphones = function (b) {
    // lay it down so that both cups and the top of the band touch the desk
    const tb = new B(), st = headphones(tb), P = tb.P;
    const low = (A, i0, i1) => { const c = Math.cos(A), s = Math.sin(A); let m = 1e9; for (let i = i0; i < i1; i += 3) m = Math.min(m, P[i + 1] * c - P[i + 2] * s); return m; };
    let lo = -110, hi = -90;
    for (let it = 0; it < 30; it++) { const A = (lo + hi) / 2 * PI / 180; if (low(A, 0, st) < low(A, st, P.length)) hi = (lo + hi) / 2; else lo = (lo + hi) / 2; }
    const A = (lo + hi) / 2, Ar = A * PI / 180, yo = -low(Ar, 0, P.length);
    b.move(0.59, DESK + 0.0002, 0.64).rotY(16);
    b.at(() => { b.move(0, yo, 0).rotX(A); headphones(b); });
    // short cable stub: out of the strain relief, down to the desk, a lazy curve and a plain barrel plug
    const c = Math.cos(Ar), s = Math.sin(Ar), T = (y) => [-(0.078 + 0.0070), y * c + yo, y * s];
    const p0 = T(-0.040 - 0.0105), p1 = T(-0.040 - 0.0200), p2 = T(-0.040 - 0.0320), rc = 0.0015, yd = rc + 0.0001;
    const cab = B.curve([p0, p1, [p2[0] - 0.001, p2[1] - 0.004, p2[2]], [p2[0] - 0.006, yd + 0.012, p2[2] + 0.020], [p2[0] - 0.016, yd + 0.001, p2[2] + 0.040], [p2[0] - 0.034, yd, p2[2] + 0.052],
      [p2[0] - 0.060, yd, p2[2] + 0.050], [p2[0] - 0.082, yd + 0.0012, p2[2] + 0.036], [p2[0] - 0.094, yd + 0.0012, p2[2] + 0.024]], 6);
    b.mat('rubber', 0.02, 0.02, 0.022).density(1.5);
    b.tube(cab, (t) => t > 0.90 ? 0.0027 : rc, { seg: 8 });
  };

  // =====================================================================================
  // 7. phone (face down) and pencil cup
  // =====================================================================================
  LR.props.desk_phone = function (b) {
    b.move(-0.615, DESK + 0.0002, 0.645).rotY(14);
    const hx = 0.0357, hz = 0.0747, Rc = 0.0105, T = 0.0079;
    // metal frame
    b.mat('metal', 0.030, 0.034, 0.034).density(2);
    const path = rrPath(hx, hz, Rc, 6), fp = [[0.0011, 0.0001], [0.0003, 0.0007], [0, 0.0019], [0, T - 0.0021], [0.0003, T - 0.0009], [0.0010, T - 0.0002], [0.0019, T - 0.0001]];
    G2(b, path.length - 1, fp.length - 1, (i, j) => { const q = path[i], r = Rc - fp[j][0]; return [q[0] + q[2] * r, fp[j][1], q[1] + q[3] * r]; }, { wrapU: true });
    // glass back, a hair proud of the frame
    b.mat('plastic', 0.105, 0.135, 0.125);
    slab(b, hx - 0.0021, hz - 0.0021, T + 0.0001, 0.0004, Rc - 0.0021);
    // one small lens in a top corner, thin bright ring
    b.at(() => {
      b.move(-(hx - 0.0125), T + 0.0001, -(hz - 0.0135));
      b.mat('metal', 0.40, 0.40, 0.41);
      b.lathe([[0.0050, 0], [0.0050, 0.0007, 'c'], [0.0048, 0.0010, 'c'], [0.0043, 0.0010, 'c'], [0.0041, 0.0004]], { seg: 28 });
      b.mat('ceramic', 0.006, 0.006, 0.008);
      b.lathe([[0.0042, 0.0004], [0.0027, 0.00062], [0.0, 0.0007]], { seg: 16 });
    });
    // side keys
    b.mat('metal', 0.030, 0.034, 0.034);
    for (const k of [[1, -0.022, 0.0085], [-1, -0.030, 0.0050], [-1, -0.014, 0.0050]]) {
      const rg = [];
      for (const q of [[-1, 0.1], [-0.97, 0.7], [-0.85, 1], [0.85, 1], [0.97, 0.7], [1, 0.1]]) rg.push({ c: [k[0] * (hx - 0.0002), T * 0.5, k[1] + q[0] * k[2]], a: [0.00075 * q[1], 0, 0], d: [0, 0.0011 * q[1], 0] });
      loft(b, 8, rg, 2.6);
    }
  };
  LR.props.desk_pencils = function (b) {
    b.move(-0.71, DESK + 0.0002, 0.475);
    b.mat('ceramic', 0.05, 0.11, 0.115).density(1.6);
    b.lathe([[0.0300, 0], [0.0326, 0.0006], [0.0340, 0.0022], [0.0345, 0.0060], [0.0345, 0.0900], [0.0343, 0.0928], [0.0336, 0.0942], [0.0327, 0.0945], [0.0318, 0.0938], [0.0314, 0.0920], [0.0312, 0.0045], [0.0005, 0.0040]], { seg: 36 });
    const cols = [[0.50, 0.33, 0.04], [0.42, 0.07, 0.04], [0.06, 0.16, 0.30], [0.50, 0.33, 0.04], [0.04, 0.045, 0.05]];
    const set = [[20, 17, 0.176, 0], [140, 21, 0.168, 1], [255, 15, 0.150, 0], [80, 23, 0.172, 1], [200, 19, 0.160, 0]];
    // hexagonal barrel: 4 cells per face, hard edges between faces
    const ap = 0.0034, hexc = [];
    for (let f = 0; f < 6; f++) for (let k = 0; k <= 4; k++) {
      const a0 = f * PI / 3, a = a0 + (k / 4 - 0.5) * PI / 3, rho = ap / Math.cos(a - a0);
      hexc.push([rho * Math.cos(a), rho * Math.sin(a), Math.cos(a0), Math.sin(a0), rho]);
    }
    set.forEach((s, k) => {
      b.at(() => {
        const L = s[2], c = cols[k], kc = 0.19;
        b.rotY(s[0]).move(0.0305 - 0.0905 * Math.tan(s[1] * PI / 180) - 0.0038, 0.0048, 0).rotZ(-s[1]).rotY(k * 40);
        b.mat('paint', c[0], c[1], c[2]).density(1.5);
        if (s[3]) {
          const y1 = L - 0.021;
          G2(b, hexc.length - 1, 1, (i, j) => { const q = hexc[i]; return [q[0], j ? y1 : 0, -q[1], q[2], 0, -q[3]]; });
          b.mat('metal', 0.5, 0.42, 0.2);
          b.lathe([[0.0035, y1 - 0.0004], [0.0040, y1], [0.0040, y1 + 0.0022], [0.0037, y1 + 0.0027], [0.0040, y1 + 0.0032], [0.0040, y1 + 0.0050], [0.0037, y1 + 0.0055], [0.0040, y1 + 0.0060], [0.0040, y1 + 0.0108], [0.0037, y1 + 0.0112]], { seg: 12 });
          b.mat('rubber', 0.45, 0.17, 0.15);
          b.lathe([[0.0037, y1 + 0.0108], [0.0037, L - 0.0016], [0.0033, L - 0.0005], [0.0022, L], [0, L]], { seg: 12 });
        } else {
          const yb = (rho) => L - 0.0045 - (rho - 0.0011) / kc;
          G2(b, hexc.length - 1, 1, (i, j) => { const q = hexc[i]; return [q[0], j ? yb(q[4]) : 0, -q[1], q[2], 0, -q[3]]; });
          // sharpened wood meets the paint in scallops
          b.mat('wood', 0.5, 0.36, 0.2);
          const cn = 1 / Math.hypot(1, kc);
          G2(b, hexc.length - 1, 2, (i, j) => {
            const q = hexc[i], a = Math.atan2(q[1], q[0]), ca = Math.cos(a), sa = Math.sin(a);
            const y = j === 0 ? yb(q[4]) : j === 1 ? (yb(q[4]) + L - 0.0045) / 2 : L - 0.0045, r = 0.0011 + (L - 0.0045 - y) * kc;
            return [r * ca, y, -r * sa, ca * cn, kc * cn, -sa * cn];
          });
          b.mat('plastic', 0.02, 0.02, 0.022);
          b.lathe([[0.0011, L - 0.0045], [0.00025, L - 0.0003], [0, L]], { seg: 10 });
        }
      });
    });
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Furniture of the room: chair, shelves, bookcase, sideboard, rug, bed, door, pendant lamp and a few small things.
(function (G) {
  'use strict';
  const LR = G.LR, B = LR.Builder, F = LR.FLAGS;
  const PI = Math.PI, sin = Math.sin, cos = Math.cos, abs = Math.abs, min = Math.min, max = Math.max;
  const sp = (c, e) => (c < 0 ? -1 : 1) * Math.pow(abs(c), e);
  const sm = (a, b, x) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const lin = (a, b, n) => { const o = []; for (let i = 0; i < n; i++) o.push(a + (b - a) * i / n); return o; };   // without the end

  // Soft cushion-like solid (a superellipsoid): size w,h,d, e1 = roundness of the vertical section,
  // e2 = roundness of the plan (1 = ellipse, towards 0 = box). def(p) may bend the point (in place).
  function pillow(b, w, h, d, o) {
    o = o || {};
    const e1 = o.e1 || 1, e2 = o.e2 || 0.4, def = o.def;
    return b.surf(o.nu || 32, o.nv || 14, (u, v) => {
      const a = -2 * PI * u, t = (v - 0.5) * PI;
      const cv = sp(cos(t), e1), p = [w / 2 * cv * sp(cos(a), e2), h / 2 * sp(sin(t), e1), d / 2 * cv * sp(sin(a), e2)];
      if (def) def(p);
      return p;
    });
  }
  // A bed pillow: thick in the middle, thinning to a seam all round, the sides drawn in so the corners stay as soft points.
  function softPillow(b, w, h, d, o) {
    o = o || {};
    const k = o.k === undefined ? 0.006 : o.k, sag = o.sag === undefined ? 0.6 : o.sag;
    return b.surf(o.nu || 32, o.nv || 12, (u, v) => {
      const a = -2 * PI * u, t = (v - 0.5) * PI, r = Math.pow(max(0, cos(t)), 0.7), up = t > 0;
      const xn = r * sp(cos(a), 0.3), zn = r * sp(sin(a), 0.3);
      const f = max(0, (1 - xn * xn) * (1 - zn * zn));
      let y = h / 2 * Math.pow(f, 0.4) * Math.sqrt(max(0, 1 - Math.pow(r, 8)));
      const x = w / 2 * xn * (1 - 0.07 * (1 - zn * zn) * r * r), z = d / 2 * zn * (1 - 0.1 * (1 - xn * xn) * r * r);
      y += k * sin(9 * x + 1) * sin(11 * z) * f + 0.5 * k * sin(23 * x + 7 * z) * Math.sqrt(f) * (1 - f);
      return [x, up ? y : -y * sag, z];
    });
  }
  // sample a smoothed polyline by arc length
  function sampler(pts, n) {
    const c = B.curve(pts, n || 8), L = [0];
    for (let i = 1; i < c.length; i++) L.push(L[i - 1] + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1], c[i][2] - c[i - 1][2]));
    const tot = L[L.length - 1];
    return (u) => {
      const s = min(1, max(0, u)) * tot; let i = 1; while (i < c.length - 1 && L[i] < s) i++;
      const f = (s - L[i - 1]) / max(1e-9, L[i] - L[i - 1]), a = c[i - 1], q = c[i];
      return [a[0] + (q[0] - a[0]) * f, a[1] + (q[1] - a[1]) * f, a[2] + (q[2] - a[2]) * f];
    };
  }
  // lathe profile smoothed through its points; the first and last n0 / n1 points are kept as they are
  function smoothProf(pts, n, n0, n1) {
    n0 = n0 || 0; n1 = n1 || 0;
    const mid = B.curve(pts.slice(n0, pts.length - n1).map(p => [p[0], p[1], 0]), n || 3).map(p => [max(0, p[0]), p[1]]);
    return pts.slice(0, n0).concat(mid, pts.slice(pts.length - n1));
  }
  function lcg(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

  // Surface through explicit rows: pt(u, row) is the point of a row at u; v runs over the rows (by arc length),
  // straight between them. Two rows close together on each side of a bend keep the flat parts flat-shaded.
  function loft(b, us, rows, pt, opts) {
    const n = rows.length, ls = [0];
    for (let i = 1; i < n; i++) {
      let l = 0;
      for (const um of [0.13, 0.37, 0.71]) { const a = pt(um, rows[i - 1]), q = pt(um, rows[i]); l = max(l, Math.hypot(q[0] - a[0], q[1] - a[1], q[2] - a[2])); }
      ls.push(ls[i - 1] + l + 1e-6);
    }
    const vs = ls.map(x => x / ls[n - 1]), o = Object.assign({ vs }, opts || {});
    if (Array.isArray(us)) o.us = us;
    return b.surf(Array.isArray(us) ? us.length - 1 : us, n - 1, (u, v) => {
      let j = 1; while (j < n - 1 && vs[j] < v) j++;
      const f = min(1, max(0, (v - vs[j - 1]) / (vs[j] - vs[j - 1]))), a = pt(u, rows[j - 1]), q = pt(u, rows[j]);
      return [a[0] + (q[0] - a[0]) * f, a[1] + (q[1] - a[1]) * f, a[2] + (q[2] - a[2]) * f];
    }, o);
  }
  // Round rod along a smoothed path, radius rf(t); capA / capB (fractions of the length) round the ends off.
  function rod(b, pts, rf, o) {
    o = o || {};
    const s = sampler(pts, 8), n = o.n || 14, cA = o.capA || 0, cB = o.capB || 0;
    let ts = []; for (let i = 0; i <= n; i++) ts.push(i / n);
    for (const k of [0.03, 0.12, 0.28, 0.5, 0.75, 1]) { if (cA) ts.push(cA * k); if (cB) ts.push(1 - cB * k); }
    ts.sort((x, y) => x - y); ts = ts.filter((t, i) => i === 0 || t - ts[i - 1] > 1e-5);
    return b.tube(ts.map(s), (t) => {
      let r = typeof rf === 'function' ? rf(t) : rf;
      if (cA && t < cA) { const q = 1 - t / cA; r *= Math.sqrt(max(1e-6, 1 - q * q)); }
      if (cB && t > 1 - cB) { const q = (t - (1 - cB)) / cB; r *= Math.sqrt(max(1e-6, 1 - q * q)); }
      return r;
    }, { seg: o.seg || 10 });
  }

  // ------------------------------------------------------------------ books
  const BOOKS = [[0.33, 0.21, 0.06], [0.16, 0.21, 0.14], [0.30, 0.11, 0.07], [0.05, 0.08, 0.17], [0.44, 0.40, 0.31], [0.05, 0.05, 0.055],
    [0.31, 0.18, 0.16], [0.15, 0.14, 0.07], [0.17, 0.22, 0.26], [0.47, 0.45, 0.40], [0.17, 0.05, 0.05], [0.06, 0.16, 0.16], [0.24, 0.23, 0.21], [0.10, 0.12, 0.2]];
  const PAGE = [0.56, 0.52, 0.42];
  const GOLD = [0.40, 0.31, 0.14], CREAM = [0.47, 0.43, 0.34], INK = [0.045, 0.045, 0.05];

  // One book standing in its own frame: thickness t along x, height h along y, depth d along z with the spine at z = d.
  // o.paper: paperback (thin flush cover, square spine); otherwise a hardback (boards overhang the page block, rounded
  // spine, a groove at each hinge). o.pages: 'top' (default), 'all' (top, fore-edge and bottom) or 'none'.
  // o.bands: [{c, y0, y1}] bands that wrap the spine. o.foot: also model the lower edge of the cover.
  function bookGeo(b, t, h, d, c, o) {
    o = o || {};
    const pb = !!o.paper;
    const bt = pb ? 0.0007 : 0.0024, ins = pb ? 0.0005 : 0.0027;
    const sr = pb ? 0.0016 : 0.0032 + 0.06 * t, pw = pb ? 0.3 : 0.62, gr = pb ? 0 : 0.0008;
    const zs = d - sr, Lt = 2 * zs + t + 1.3 * sr, uA = zs / Lt, uB = 1 - uA;
    const path = (u) => {
      if (u <= uA || u >= uB) {
        const left = u <= uA, z = left ? zs * u / uA : zs * (1 - u) / uA;
        const q = (z - (zs - 0.0095)) / 0.0075, g = q > 0 && q < 1 ? gr * Math.pow(sin(PI * q), 2) : 0;
        return [left ? g : t - g, z];
      }
      const a = PI * (u - uA) / (uB - uA);
      return [t / 2 * (1 - cos(a)), zs + sr * Math.pow(max(0, sin(a)), pw)];
    };
    const pt = (u, row) => {
      const p = path(u), e = 2e-4, p0 = path(max(0, u - e)), p1 = path(min(1, u + e));
      let tx = p1[0] - p0[0], tz = p1[1] - p0[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      return [p[0] + tz * row[0], row[1], p[1] - tx * row[0]];
    };
    const half = [0];
    if (!pb) for (const k of [0, 0.5, 1]) half.push(uA * (zs - 0.0095 + 0.0075 * k) / zs);
    const na = pb ? 5 : 6, arc = [];
    for (let i = 0; i <= na; i++) arc.push(uA + (uB - uA) * (0.5 - 0.5 * cos(PI * i / na)));
    const us = half.concat(arc, half.slice().reverse().map(u => 1 - u));
    // the cover: outside face, then the top edge of the boards (and the lower one when asked), creased
    const rows = o.foot ? [[bt, 0, -1], [0, 0, -1], [0, 0, 0], [0, h, 0], [0, h, 1], [bt, h, 1]] : [[0, 0, 0], [0, h, 0], [0, h, 1], [bt, h, 1]];
    const vl = [0]; for (let j = 1; j < rows.length; j++) vl.push(vl[j - 1] + abs(rows[j][0] - rows[j - 1][0]) + abs(rows[j][1] - rows[j - 1][1]));
    b.mat('paper', c[0], c[1], c[2]);
    b.grid(us, vl.map(v => v / vl[vl.length - 1]), (i, j) => {
      const r = rows[j], q = pt(us[i], r), q1 = pt(us[i], [r[0] + 0.001, r[1]]);
      return [q[0], q[1], q[2], r[2] ? 0 : (q[0] - q1[0]) * 1000, r[2], r[2] ? 0 : (q[2] - q1[2]) * 1000];
    });
    for (const bd of (o.bands || [])) {
      const ua = uA * (1 - 0.0022 / zs), ub = 1 - ua;
      b.mat('paper', bd.c[0], bd.c[1], bd.c[2]);
      loft(b, [0, 0.07, 0.25, 0.5, 0.75, 0.93, 1], [[-0.00035, bd.y0 * h], [-0.00035, bd.y1 * h]], (u, row) => pt(ua + (ub - ua) * u, row));
    }
    const pg = o.pages || 'top';
    if (pg === 'none') return;
    b.mat('paper', PAGE[0], PAGE[1], PAGE[2]);
    const zb = zs - 0.0006;
    if (pg === 'top') { b.quad([t - bt, h - ins, ins], [-(t - 2 * bt), 0, 0], [0, 0, zb - ins]); return; }
    const k = 0.0004, y0 = ins, y1 = h - ins, z0 = ins;
    loft(b, [0, 1], [[zb, y0], [z0 + 2 * k, y0], [z0 + k, y0], [z0, y0 + k], [z0, y0 + 2 * k], [z0, y1 - 2 * k], [z0, y1 - k], [z0 + k, y1], [z0 + 2 * k, y1], [zb, y1]],
      (u, row) => [t - bt - (t - 2 * bt) * u, row[1], row[0]]);
  }
  // upright book: left face at x, standing on y, spine at z = zf. lean > 0 leans to +x about its right foot
  // (x = that foot), lean < 0 leans to -x about its left foot.
  function book(b, x, y, zf, t, h, d, c, lean, o) {
    b.at(() => {
      if (lean > 0) b.move(x, y, zf - d).rotZ(-lean).move(-t, 0, 0);
      else if (lean < 0) b.move(x, y, zf - d).rotZ(-lean);
      else b.move(x, y, zf - d);
      bookGeo(b, t, h, d, c, o);
    });
  }
  // book lying flat, centre cx,cz, bottom y; w across (spine towards local -x), t thick, d long
  function flatBook(b, cx, y, cz, w, t, d, c, rot, o) {
    b.at(() => {
      b.move(cx, y, cz).rotY(rot).move(w / 2, 0, d / 2).rotZ(90).rotX(-90);
      bookGeo(b, t, d, w, c, Object.assign({ pages: 'all', foot: true }, o || {}));
    });
  }
  function bands(rnd, style) {
    const c = [GOLD, CREAM, INK, GOLD][(rnd() * 4) | 0];
    if (style === 1) return [{ c, y0: 0.78, y1: 0.835 }];
    if (style === 2) return [{ c, y0: 0.80, y1: 0.818 }, { c, y0: 0.842, y1: 0.86 }];
    if (style === 3) return [{ c, y0: 0.075, y1: 0.105 }, { c, y0: 0.895, y1: 0.925 }];
    if (style === 4) return [{ c, y0: 0.62, y1: 0.80 }];
    return null;
  }
  function tint(rnd, c) { const k = 0.82 + 0.3 * rnd(); return [c[0] * k, c[1] * k, c[2] * k]; }
  // a row of upright books; returns { x: after the last one, h: its height }
  function bookRow(b, rnd, x, y, zf, n, hBase, o) {
    o = o || {};
    let last = null;
    for (let i = 0; i < n; i++) {
      const paper = rnd() < 0.3;
      const t = paper ? 0.012 + rnd() * 0.014 : 0.019 + rnd() * 0.021;
      const h = (paper ? hBase - 0.028 : hBase) + (rnd() - 0.5) * 0.06, d = paper ? 0.108 + rnd() * 0.02 : 0.128 + rnd() * 0.045;
      const c = tint(rnd, BOOKS[(rnd() * BOOKS.length) | 0]), z = zf - rnd() * 0.022;
      const r = rnd(), bd = bands(rnd, r < 0.5 ? 0 : r < 0.66 ? 1 : r < 0.8 ? 2 : r < 0.92 ? 3 : 4);
      const lean = rnd() < 0.22 && i < n - 1 ? 0.6 + rnd() * 1.6 : 0;
      const oo = { paper, bands: bd, pages: o.pages };
      if (lean) { book(b, x + t, y, z, t, h, d, c, lean, oo); x += t + h * sin(lean * PI / 180) + 0.0006; }
      else { book(b, x, y, z, t, h, d, c, 0, oo); x += t + 0.0007; }
      last = { x, h };
    }
    return last;
  }

  // ------------------------------------------------------------------ chair
  LR.props.room_chair = function (b) {
    b.density(1);
    b.move(-0.12, 0, 1.32).rotY(25);
    const wood = [0.25, 0.15, 0.08], fab = [0.115, 0.105, 0.09], y0 = 0.012;       // it stands on the rug
    // the back: a bent-ply shell leaning back, carried on the two rear legs. Shell coordinates: px across, pz up the lean.
    const th = 11 * PI / 180, cy = 0.756, cz = 0.286;
    const bow = (px, pz) => -0.95 * px * px + 0.42 * pz * pz;
    const backPt = (px, pz, off) => [px, cy + cos(th) * pz - sin(th) * off, cz + sin(th) * pz + cos(th) * off];
    b.mat('wood', wood[0], wood[1], wood[2]);
    pillow(b, 0.45, 0.0155, 0.25, {
      e1: 0.5, e2: 0.36, nu: 44, nv: 10, def: (p) => {
        const pz = -p[2], px = p[0] * (1 + 0.32 * pz - 1.2 * pz * pz), q = backPt(px, pz, p[1] + bow(px, pz));
        p[0] = q[0]; p[1] = q[1]; p[2] = q[2];
      }
    });
    // legs: turned, tapered and splayed; the rear pair run on up as the uprights behind the shell
    b.grain = 1;
    const ux = 0.184, rUp = 0.0122;
    const up = (s, pz) => backPt(s * ux, pz, bow(ux, pz) + 0.0078 + rUp - 0.0035);
    const fTop = [0.199, 0.408, -0.2], fFoot = [0.222, y0 + 0.004, -0.232], rMid = [0.2085, 0.2, 0.2275];
    for (const s of [-1, 1]) {
      rod(b, [[s * fFoot[0], fFoot[1], fFoot[2]], [s * fTop[0], fTop[1], fTop[2]]], t => 0.0112 + 0.0083 * t, { n: 6, seg: 12 });
      rod(b, [[s * 0.2195, y0 + 0.004, 0.254], [s * rMid[0], rMid[1], rMid[2]], [s * 0.197, 0.4, 0.2], [s * 0.189, 0.5, 0.2135], up(s, -0.15), up(s, -0.09), up(s, -0.03),
        up(s, 0.03), up(s, 0.07), [up(s, 0.102)[0], up(s, 0.102)[1], up(s, 0.102)[2] - 0.0025]], t => (t < 0.45 ? 0.0112 + 0.0083 * t / 0.45 : 0.0195 - (0.0195 - rUp) * min(1, (t - 0.45) / 0.3) - 0.0027 * sm(0.82, 1, t)), { n: 26, seg: 12, capB: 0.012 });
    }
    b.grain = 0;
    // seat rails as one softly edged frame; the legs stand proud at its corners
    b.at(() => { b.move(0, 0.3955, 0); pillow(b, 0.426, 0.047, 0.428, { e1: 0.25, e2: 0.13, nu: 40, nv: 8 }); });
    // H stretcher
    const fy = (0.2 - fFoot[1]) / (fTop[1] - fFoot[1]), fS = [fFoot[0] + (fTop[0] - fFoot[0]) * fy, 0.2, fFoot[2] + (fTop[2] - fFoot[2]) * fy];
    b.grain = 2;
    for (const s of [-1, 1]) rod(b, [[s * fS[0], 0.2, fS[2]], [s * (fS[0] + rMid[0]) / 2, 0.2, (fS[2] + rMid[2]) / 2], [s * rMid[0], 0.2, rMid[2]]], t => 0.0072 + 0.0024 * sin(PI * t), { n: 8, seg: 8 });
    b.grain = 0;
    const mx = (fS[0] + rMid[0]) / 2, mz = (fS[2] + rMid[2]) / 2;
    rod(b, [[-mx, 0.2, mz], [0, 0.2, mz], [mx, 0.2, mz]], t => 0.0072 + 0.0024 * sin(PI * t), { n: 8, seg: 8 });
    // glides
    b.mat('plastic', 0.03, 0.03, 0.03);
    for (const p of [[fFoot[0], fFoot[2]], [-fFoot[0], fFoot[2]], [0.2195, 0.254], [-0.2195, 0.254]])
      b.at(() => b.move(p[0], y0, p[1]).lathe([[0.0105, 0, 'c'], [0.0125, 0.0012], [0.0125, 0.0042], [0.0105, 0.006], [0.004, 0.006]], { seg: 12 }));
    // upholstered seat: a boxed cushion with a domed top, the front edge rolled over, piping round the top edge
    b.mat('fabric', fab[0], fab[1], fab[2]);
    const sa = 0.2235, sc = 0.2045, sz = -0.031, sy = 0.4165;
    const outl = (u, s) => { const a = -2 * PI * u; return [sa * s * sp(cos(a), 0.3), sz + sc * s * sp(sin(a), 0.3)]; };
    const drop = (z, y) => y - 0.011 * sm(-0.14, -0.236, z) * sm(0.02, 0.045, y);
    loft(b, 52, [[0.94, 0], [0.985, 0.003], [1, 0.012], [1.004, 0.024], [0.998, 0.035], [0.985, 0.0425], [0.962, 0.0475], [0.9, 0.052], [0.72, 0.0585], [0.42, 0.063], [0.0, 0.0645]],
      (u, row) => { const q = outl(u, row[0]); return [q[0], sy + drop(q[1], row[1]), q[1]]; });
    b.mat('fabric', fab[0] * 0.7, fab[1] * 0.7, fab[2] * 0.7);
    const pipe = []; for (let i = 0; i <= 64; i++) { const q = outl(i / 64, 0.991); pipe.push([q[0], sy + drop(q[1], 0.0425), q[1]]); }
    b.tube(pipe, 0.0034, { seg: 6 });
  };

  // ------------------------------------------------------------------ shelves
  function shelfBoard(b, x0, x1, y, depth) {
    const th = 0.028;
    b.mat('wood', 0.42, 0.29, 0.17).density(1);
    b.boxAt(x0, y - th, 0.003, x1 - x0, th, depth, { r: 0.004, seg: 2, faces: 'xXyYZ' });
    b.mat('metal', 0.05, 0.05, 0.055);
    for (const x of [x0 + 0.12, x1 - 0.12]) {
      b.tube(B.curve([[x, y - th - 0.17, 0.007], [x, y - th - 0.05, 0.007], [x, y - th - 0.012, 0.018], [x, y - th - 0.0062, 0.06], [x, y - th - 0.0062, depth - 0.02]], 5),
        t => 0.006 * min(1, Math.sqrt((1 - t) * 30 + 0.02)), { seg: 8 });
      b.at(() => b.move(x, y - th - 0.17, 0).rotX(90).lathe([[0.013, 0, 'c'], [0.013, 0.004], [0.009, 0.007], [0, 0.007]], { seg: 12 }));
    }
  }
  function vase(b, x, y, z, s, c) {
    b.at(() => {
      b.move(x, y, z).scale(s);
      b.mat('ceramic', c[0], c[1], c[2]);
      b.lathe(smoothProf([[0.028, 0, 'c'], [0.034, 0.003], [0.046, 0.03], [0.05, 0.065], [0.043, 0.105], [0.026, 0.14], [0.02, 0.165], [0.023, 0.185], [0.026, 0.19],
        [0.022, 0.186], [0.017, 0.165], [0.02, 0.13]], 2, 1, 3), { seg: 24 });
    });
  }
  function bowl(b, x, y, z, s, c) {
    b.at(() => {
      b.move(x, y, z).scale(s);
      b.mat('ceramic', c[0], c[1], c[2]);
      b.lathe([[0.03, 0, 'c'], [0.034, 0.004], [0.05, 0.014], [0.068, 0.036], [0.076, 0.058], [0.0775, 0.062], [0.074, 0.059],
        [0.064, 0.036], [0.046, 0.017], [0.02, 0.009], [0, 0.008]], { seg: 28 });
    });
  }
  function lidBox(b, x, y, z, rot) {
    b.mat('wood', 0.2, 0.11, 0.06);
    b.at(() => {
      b.move(x, y, z).rotY(rot);
      b.boxAt(-0.05, 0, -0.035, 0.1, 0.038, 0.07, { r: 0.004, seg: 2, faces: 'xXzZ' });
      b.boxAt(-0.052, 0.0395, -0.037, 0.104, 0.016, 0.074, { r: 0.005, seg: 2, faces: 'xXYzZy' });
      b.mat('wood', 0.02, 0.015, 0.01); b.boxAt(-0.048, 0.03, -0.033, 0.096, 0.0095, 0.066, { faces: 'xXzZ' });
    });
  }
  // coiled rope basket: r0 at the foot, r1 at the rim, n coils
  function basket(b, x, y, z, r0, r1, H, n, seg) {
    b.at(() => {
      b.move(x, y, z);
      const pitch = H / n, rho = pitch * 0.56, R = (yy) => r0 + (r1 - r0) * Math.pow(yy / H, 0.85), prof = [[r0 - 0.012, 0, 'c']];
      for (let i = 0; i < n; i++) {
        const yc = (i + 0.5) * pitch;
        for (const a of (i === n - 1 ? [-55, 0, 45, 90, 135, 180] : [-55, 0, 55])) prof.push([R(yc) + rho * cos(a * PI / 180), yc + rho * sin(a * PI / 180)]);
      }
      const wall = 2 * rho * 0.9;
      prof.push([R(H * 0.6) - wall, H * 0.6], [R(pitch) - wall, pitch * 1.2], [r0 - wall - 0.004, 0.011, 'c'], [0, 0.011]);
      b.lathe(prof, { seg: seg || 24 });
    });
  }
  LR.props.room_shelves = function (b, ctx) {
    const S = ctx.L.shelf, rnd = lcg(71);
    // lower, long shelf right of the monitor
    shelfBoard(b, S.x0, S.x1, S.y, S.depth);
    b.obj(() => {
      b.density(1);
      let r = bookRow(b, rnd, S.x0 + 0.045, S.y, 0.19, 10, 0.22);
      // one book leaning back against the row
      const th = 11, hp = r.h;
      book(b, r.x + hp * Math.tan(th * PI / 180) * 0.93, S.y, 0.185, 0.026, 0.225, 0.16, BOOKS[3], -th, { bands: [{ c: GOLD, y0: 0.8, y1: 0.82 }, { c: GOLD, y0: 0.845, y1: 0.865 }] });
      // second group at the right end, the first of them leaning on it
      const x2 = S.x1 - 0.215, h2 = 0.235;
      book(b, x2 - 0.004, S.y, 0.18, 0.03, h2, 0.165, BOOKS[0], 0, { bands: [{ c: INK, y0: 0.74, y1: 0.86 }] });
      book(b, x2 - 0.004 - 0.2 * Math.tan(9 * PI / 180), S.y, 0.185, 0.019, 0.205, 0.125, BOOKS[9], 9, { paper: true });
      bookRow(b, rnd, x2 + 0.027, S.y, 0.188, 4, 0.2);
    });
    b.obj(() => { b.density(1); vase(b, S.x0 + 0.56, S.y, 0.12, 1.0, [0.5, 0.47, 0.41]); });
    b.obj(() => { b.density(1); lidBox(b, S.x0 + 0.72, S.y, 0.115, -12); });
    // upper, short shelf left of the monitor
    const ux0 = -1.75, ux1 = -1.0, uy = 1.70;
    shelfBoard(b, ux0, ux1, uy, 0.2);
    b.obj(() => {
      b.density(1);
      const r = bookRow(b, rnd, ux0 + 0.24, uy, 0.17, 4, 0.2);
      book(b, r.x + r.h * Math.tan(13 * PI / 180) * 0.93, uy, 0.165, 0.024, 0.2, 0.15, BOOKS[2], -13, { bands: [{ c: CREAM, y0: 0.08, y1: 0.105 }, { c: CREAM, y0: 0.895, y1: 0.92 }] });
      flatBook(b, ux0 + 0.125, uy, 0.105, 0.14, 0.026, 0.19, BOOKS[8], -4);
      flatBook(b, ux0 + 0.125, uy + 0.0265, 0.105, 0.125, 0.02, 0.17, BOOKS[4], 4, { paper: true });
    });
    b.obj(() => { b.density(1); bowl(b, ux1 - 0.14, uy, 0.105, 1.0, [0.33, 0.15, 0.09]); });
    b.obj(() => {   // a pebble-like stone on the flat books
      b.density(1).mat('ceramic', 0.2, 0.2, 0.19);
      b.at(() => { b.move(ux0 + 0.125, uy + 0.0465 + 0.02, 0.105).rotY(30); pillow(b, 0.075, 0.04, 0.055, { e1: 1, e2: 0.9, nu: 20, nv: 10 }); });
    });
  };

  // ------------------------------------------------------------------ tall narrow bookcase on the left wall, near the camera end
  LR.props.room_bookcase = function (b, ctx) {
    const W = 0.62, D = 0.225, H = 1.84, ts = 0.02, rnd = lcg(907), lv = [0.09, 0.47, 0.79, 1.11, 1.43];
    // local frame: x along the wall (towards -z of the room), z out from the wall
    b.move(ctx.L.room.x0 + 0.016, 0, 3.67).rotY(90);
    b.density(0.6).mat('wood', 0.40, 0.275, 0.16);
    b.grain = 1;
    b.boxAt(0, 0, 0, ts, H, D, { r: 0.003, seg: 1, faces: 'xXZ' });
    b.boxAt(W - ts, 0, 0, ts, H, D, { r: 0.003, seg: 1, faces: 'xXZ' });
    b.grain = 0;
    b.boxAt(-0.008, H, 0, W + 0.016, 0.022, D + 0.008, { r: 0.004, seg: 1, faces: 'xXyYZ' });
    for (const y of lv) b.boxAt(ts, y - 0.02, 0.006, W - 2 * ts, 0.02, D - 0.012, { r: 0.0025, seg: 1, faces: y > 1.2 ? 'yYZ' : 'YZ' });
    b.boxAt(ts, 0, 0, W - 2 * ts, 0.07, D - 0.03, { faces: 'Z' });
    b.mat('wood', 0.33, 0.225, 0.13);
    b.boxAt(ts, 0.09, 0, W - 2 * ts, H - 0.09, 0.006, { faces: 'Z' });
    const zf = D - 0.022;
    b.obj(() => {
      b.density(0.7);
      // bottom: a rope basket and a stack of big books
      b.mat('fabric', 0.33, 0.265, 0.17);
      basket(b, 0.165, lv[0], 0.112, 0.085, 0.1, 0.2, 8, 18);
      flatBook(b, 0.44, lv[0], 0.105, 0.17, 0.034, 0.245, BOOKS[5], 92);
      flatBook(b, 0.443, lv[0] + 0.0345, 0.107, 0.165, 0.028, 0.23, BOOKS[4], 87);
      flatBook(b, 0.436, lv[0] + 0.063, 0.11, 0.15, 0.022, 0.2, BOOKS[10], 95);
      // a full row, the last book leaning on it
      let r = bookRow(b, rnd, ts + 0.012, lv[1], zf, 9, 0.225);
      book(b, r.x + r.h * Math.tan(12 * PI / 180) * 0.93, lv[1], zf - 0.01, 0.024, 0.215, 0.15, tint(rnd, BOOKS[1]), -12, { bands: bands(rnd, 3) });
      // flat pair, then a short row held up by a leaning book
      flatBook(b, 0.135, lv[2], 0.11, 0.15, 0.03, 0.21, BOOKS[8], 88);
      flatBook(b, 0.13, lv[2] + 0.0305, 0.112, 0.135, 0.021, 0.19, BOOKS[9], 94, { paper: true });
      book(b, 0.3, lv[2], zf - 0.008, 0.022, 0.2, 0.14, tint(rnd, BOOKS[6]), 10, {});
      bookRow(b, rnd, 0.3 + 0.2 * sin(10 * PI / 180) + 0.001, lv[2], zf, 7, 0.215);
      // eye level: books to the right end, pages no longer seen from above
      r = bookRow(b, rnd, ts + 0.01, lv[3], zf, 8, 0.22, { pages: 'none' });
      book(b, r.x + r.h * Math.tan(8 * PI / 180) * 0.93, lv[3], zf - 0.012, 0.03, 0.225, 0.16, tint(rnd, BOOKS[3]), -8, { bands: bands(rnd, 2), pages: 'none' });
      bookRow(b, rnd, 0.33, lv[4], zf, 7, 0.215, { pages: 'none' });
    });
    b.obj(() => { b.density(0.7); vase(b, 0.5, lv[1], 0.11, 0.95, [0.42, 0.4, 0.35]); });
    b.obj(() => { b.density(0.7); lidBox(b, 0.5, lv[3], 0.115, 8); });
    b.obj(() => { b.density(0.7); bowl(b, 0.16, lv[4], 0.115, 1.0, [0.2, 0.24, 0.22]); });
  };

  // ------------------------------------------------------------------ sideboard with lamp
  LR.props.room_sideboard = function (b) {
    const x0 = 1.25, x1 = 2.2, z0 = 0.02, zc = 0.438, y0 = 0.15, y1 = 0.62, W = x1 - x0;
    const wood = [0.36, 0.235, 0.135];
    b.density(0.6).mat('wood', wood[0], wood[1], wood[2]);
    b.boxAt(x0, y0, z0, W, y1 - y0, zc - z0, { r: 0.006, seg: 2, faces: 'xXyY' });
    // the carcase's front edges frame the doors and drawers, which sit in it
    const fe = 0.018, e0 = 0.0017, zq = zc - 0.0017;
    b.quad([x0 + e0, y1 - fe, zq], [W - 2 * e0, 0, 0], [0, fe - e0, 0]);
    b.quad([x0 + e0, y0 + e0, zq], [W - 2 * e0, 0, 0], [0, fe - e0, 0]);
    b.quad([x0 + e0, y0 + fe, zq], [fe - e0, 0, 0], [0, y1 - y0 - 2 * fe, 0]);
    b.quad([x1 - fe, y0 + fe, zq], [fe - e0, 0, 0], [0, y1 - y0 - 2 * fe, 0]);
    b.mat('wood', 0.012, 0.01, 0.008);
    b.boxAt(x0 + fe, y0 + fe, z0, W - 2 * fe, y1 - y0 - 2 * fe, zc - z0 - 0.0215, { faces: 'Z' });
    // legs
    b.mat('wood', wood[0] * 0.8, wood[1] * 0.8, wood[2] * 0.8); b.grain = 1;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const cx = (x0 + x1) / 2 + sx * (W / 2 - 0.07), cz = (z0 + zc) / 2 + sz * ((zc - z0) / 2 - 0.06);
      b.tube([[cx + sx * 0.018, 0, cz + sz * 0.014], [cx + sx * 0.009, 0.08, cz + sz * 0.007], [cx, 0.156, cz]], t => 0.011 + 0.009 * t, { seg: 10 });
    }
    b.grain = 0;
    // fronts: two doors and a column of three drawers, the same 2 mm shadow gap everywhere, softly rounded edges
    const g = 0.002, m = fe + g, fx0 = x0 + m, fy0 = y0 + m, fh = y1 - y0 - 2 * m, ft = 0.017, fz = zc - 0.0205, fr = 0.003;
    const cw = 0.31, dw = (x1 - m - fx0 - cw - 2 * g) / 2, kn = [];
    b.density(0.8).mat('wood', wood[0] * 1.06, wood[1] * 1.06, wood[2] * 1.06);
    b.grain = 1;
    for (let i = 0; i < 2; i++) {
      b.boxAt(fx0 + i * (dw + g), fy0, fz, dw, fh, ft, { r: fr, seg: 1, faces: 'xXyYZ' });
      kn.push([fx0 + dw + g / 2 + (i ? 0.03 : -0.03), y1 - 0.11]);
    }
    b.grain = 0;
    const cx0 = fx0 + 2 * (dw + g), dh = (fh - 2 * g) / 3;
    for (let i = 0; i < 3; i++) {
      b.boxAt(cx0, fy0 + i * (dh + g), fz, cw, dh, ft, { r: fr, seg: 1, faces: 'xXyYZ' });
      kn.push([cx0 + cw / 2, fy0 + i * (dh + g) + dh / 2]);
    }
    b.mat('metal', 0.42, 0.3, 0.14).density(1);
    for (const k of kn) b.at(() => b.move(k[0], k[1], fz + ft - 0.0005).rotX(90).lathe([[0.0045, 0, 'c'], [0.0045, 0.007], [0.0105, 0.012], [0.012, 0.0165], [0.0095, 0.02], [0, 0.0215]], { seg: 14 }));

    // table lamp (off): ceramic base, brass neck and socket, harp and finial, tapered fabric shade with rolled hems
    b.obj(() => {
      b.density(0.9);
      b.move(1.93, y1, 0.25);
      b.mat('ceramic', 0.17, 0.215, 0.18);
      b.lathe(smoothProf([[0.05, 0, 'c'], [0.056, 0.004], [0.074, 0.04], [0.082, 0.09], [0.075, 0.145], [0.052, 0.195], [0.032, 0.226], [0.0245, 0.238], [0.022, 0.2445], [0, 0.2445]], 3, 1, 2), { seg: 28 });
      const brass = [0.42, 0.3, 0.14];
      b.mat('metal', brass[0], brass[1], brass[2]);
      b.lathe([[0.0265, 0.2415, 'c'], [0.0275, 0.246], [0.026, 0.2505], [0.0145, 0.2525, 'c'], [0.0125, 0.262], [0.0105, 0.268], [0.0065, 0.27, 'c'], [0.0065, 0.318],
        [0.0095, 0.32, 'c'], [0.0095, 0.326], [0.017, 0.33, 'c'], [0.0185, 0.335], [0.0185, 0.378], [0.0165, 0.384], [0, 0.384]], { seg: 16 });
      b.at(() => {
        b.rotY(35);
        const hp = [[0.0205, 0.327, 0], [0.03, 0.342, 0], [0.047, 0.39, 0], [0.048, 0.45, 0], [0.032, 0.503, 0], [0.01, 0.5205, 0]];
        b.tube(B.curve(hp.map(p => [-p[0], p[1], 0]).concat(hp.slice().reverse()), 4), 0.0017, { seg: 5 });
      });
      b.lathe([[0.0, 0.5195], [0.011, 0.5195, 'c'], [0.011, 0.5235, 'c'], [0.004, 0.524, 'c'], [0.004, 0.531], [0.0075, 0.533], [0.009, 0.539], [0.0065, 0.546], [0.002, 0.5505], [0, 0.551]], { seg: 12 });
      for (let i = 0; i < 3; i++) b.at(() => b.rotY(i * 120 + 5).tube([[0.006, 0.5215, 0], [0.126, 0.531, 0]], 0.0016, { seg: 5 }));
      b.mat('ceramic', 0.55, 0.53, 0.47);
      b.lathe([[0.012, 0.384], [0.016, 0.395], [0.027, 0.42], [0.03, 0.44], [0.026, 0.462], [0.014, 0.478], [0, 0.482]], { seg: 14 });
      const rb = 0.151, rt = 0.127, yb = 0.326, yt = 0.535, ring = (R, y, q) => { const o = []; for (let i = 0; i <= 6; i++) { const a = -PI / 2 + 2 * PI * i / 6; o.push([R + q * cos(a), y + q * sin(a)]); } return o; };
      b.mat('fabric', 0.5, 0.45, 0.36).flag(F.F_TWOSIDED);
      b.lathe([[rb, yb], [(rb + rt) / 2, (yb + yt) / 2], [rt, yt]], { seg: 40 });
      b.flag(0);
      b.mat('fabric', 0.36, 0.32, 0.25);
      b.lathe(ring(rb, yb, 0.0034), { seg: 32 });
      b.lathe(ring(rt, yt, 0.0034), { seg: 32 });
      // flex: out of the back of the base, across the top and down behind the sideboard
      b.mat('rubber', 0.03, 0.03, 0.03);
      b.tube(B.curve([[0.004, 0.012, -0.048], [0.012, 0.0036, -0.075], [0.03, 0.0032, -0.13], [0.022, 0.0032, -0.2], [0.02, 0.003, -0.226], [0.02, -0.006, -0.2375], [0.02, -0.04, -0.2395], [0.02, -0.3, -0.2395]], 5), 0.003, { seg: 6 });
    });
    // books and a small dish
    b.obj(() => {
      b.density(0.9);
      flatBook(b, 1.5, y1, 0.24, 0.2, 0.03, 0.27, BOOKS[1], 96);
      flatBook(b, 1.505, y1 + 0.0305, 0.238, 0.185, 0.022, 0.25, BOOKS[4], 85, { paper: true });
      flatBook(b, 1.49, y1 + 0.053, 0.245, 0.15, 0.018, 0.215, BOOKS[2], 102);
    });
    b.obj(() => { b.density(0.9); bowl(b, 1.5, y1 + 0.0715, 0.245, 0.62, [0.5, 0.46, 0.38]); });
  };

  // ------------------------------------------------------------------ rug
  LR.props.room_rug = function (b) {
    // it stops in front of the desk's legs (its back edge is at z >= 0.85 all along)
    const w = 1.9, d = 1.25;
    b.move(0.0, 0, 1.53).rotY(-3);
    b.density(0.8).mat('rug', 0.34, 0.295, 0.235);
    b.at(() => { b.move(0, 0.006, 0).box(w, 0.012, d, { r: 0.006, seg: 2, faces: 'xXYzZ' }); });
    // woven border band, a hair above the pile
    b.mat('rug', 0.2, 0.15, 0.1);
    b.at(() => {
      b.move(0, 0.0125, 0);
      const m = 0.06, t = 0.035;
      b.boxAt(-w / 2 + m, 0, -d / 2 + m, w - 2 * m, 0.0006, t, { faces: 'Y' });
      b.boxAt(-w / 2 + m, 0, d / 2 - m - t, w - 2 * m, 0.0006, t, { faces: 'Y' });
      b.boxAt(-w / 2 + m, 0, -d / 2 + m + t, t, 0.0006, d - 2 * m - 2 * t, { faces: 'Y' });
      b.boxAt(w / 2 - m - t, 0, -d / 2 + m + t, t, 0.0006, d - 2 * m - 2 * t, { faces: 'Y' });
    });
    // knotted fringe on the two short sides: one strip a side, every tassel a narrow tongue lying on the floor
    b.mat('rug', 0.4, 0.36, 0.29);
    const rnd = lcg(5), n = 112, pitch = (d - 0.03) / n;
    for (const s of [-1, 1]) {
      const pts = [], vs = [];
      for (let i = 0; i < n; i++) {
        const za = -d / 2 + 0.015 + i * pitch, len = 0.03 + 0.009 * rnd(), sk = (rnd() - 0.5) * 0.009, wd = pitch * 0.74;
        const xi = s * (w / 2 - 0.004), xo = s * (w / 2 + len);
        const I = [xi, 0.0072, za], J = [xi, 0.0072, za + wd];
        pts.push([I, I], [I, [xo, 0.0012, za + 0.12 * wd + sk]], [J, [xo, 0.0012, za + 0.88 * wd + sk]], [J, J]);
        vs.push(i / n, i / n, (i + 0.74) / n, (i + 0.74) / n);
      }
      vs.push(1); pts.push(pts[pts.length - 1]);
      b.grid([0, 1], vs, (i, j) => { const p = pts[j][s > 0 ? 1 - i : i]; return [p[0], p[1], p[2], s * 0.18, 0.98, 0]; }, { lu: 0.036, lv: d });
    }
  };

  // ------------------------------------------------------------------ bed
  LR.props.room_bed = function (b) {
    const x0 = 1.25, x1 = 2.25, z0 = 2.0, z1 = 3.9, DN = 0.45;
    b.density(DN).mat('wood', 0.36, 0.235, 0.135);
    b.boxAt(x0, 0.11, z0, x1 - x0, 0.17, z1 - z0, { r: 0.012, seg: 2, faces: 'xyYz' });
    b.boxAt(x0 - 0.006, 0.11, z1, x1 - x0 + 0.006, 0.8, 0.045, { r: 0.012, seg: 2, faces: 'xyYz' });
    b.grain = 1;
    for (const x of [x0 + 0.05, x1 - 0.1]) for (const z of [z0 + 0.05, z1 - 0.1]) b.boxAt(x, 0, z, 0.05, 0.115, 0.05, { faces: 'xXzZ' });
    b.grain = 0;
    // mattress
    b.obj(() => {
      b.density(DN).mat('fabric', 0.5, 0.48, 0.44);
      b.at(() => { b.move(1.752, 0.38, 2.95); pillow(b, 0.975, 0.2, 1.87, { e1: 0.3, e2: 0.14, nu: 40, nv: 10 }); });
    });
    // duvet. Its section runs from a rolled hem against the bed frame, up the room side, over the top and down by the wall;
    // dv() is its outer surface, lifted by `lift` along the normal and drawn in to the bed by e < 1 (how the ends are closed).
    const prof = sampler([[1.258, 0.215, 0], [1.2545, 0.176, 0], [1.24, 0.152, 0], [1.222, 0.158, 0], [1.212, 0.19, 0], [1.209, 0.34, 0], [1.221, 0.465, 0], [1.275, 0.52, 0], [1.5, 0.535, 0],
      [1.9, 0.535, 0], [2.19, 0.522, 0], [2.248, 0.49, 0], [2.256, 0.4, 0]], 8);
    const zA = 2.035, zB = 3.3;
    const dv = (u, z, lift, e) => {
      const p = prof(u), q = prof(u + 0.004), q0 = prof(u - 0.004);
      let tx = q[0] - q0[0], ty = q[1] - q0[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      const nx = -ty, ny = tx, w = (z - zA) / (zB - zA);              // w: 0 at the foot, 1 at the fold by the pillows
      const side = 1 - sm(1.225, 1.33, p[0]);                         // the part hanging down the room side
      let dsp = 0.013 * sin(2 * PI * (2.3 * w + 0.9 * u) + 1.5 * sin(5 * u)) + 0.008 * sin(2 * PI * (5.3 * w - 2.1 * u) + 1) + 0.005 * sin(2 * PI * (9 * w + 4 * u));
      dsp += side * (0.013 * sin(2 * PI * 5.5 * w + 0.7) + 0.008 * sin(2 * PI * 12.5 * w));
      dsp *= sm(0.035, 0.11, u) * sm(1, 0.93, u);
      let x = p[0] + nx * (dsp + lift), y = p[1] + ny * (dsp + lift);
      if (e < 1) { const cx = max(x, 1.256), cy = min(y, 0.474); x = cx + (x - cx) * e; y = cy + (y - cy) * e; }
      return [x, y, z];
    };
    // where things are along the section
    let uHem = 0, uSide = 0, uTop = 0, uWall = 0, uThrow = 0, uThrowEnd = 0;
    for (let i = 400; i >= 0; i--) {
      const u = i / 400, p = prof(u);
      if (p[0] < 1.3) { if (p[1] > 0.44) uSide = u; if (p[1] > 0.2) uHem = u; if (p[1] > 0.285) uThrow = u; }
      if (p[0] > 1.3) uTop = u; if (p[0] > 2.17) uWall = u; if (p[0] > 2.215) uThrowEnd = u;
    }
    b.obj(() => {
      b.density(DN).mat('fabric', 0.42, 0.39, 0.335);
      const us = lin(0, uHem, 8).concat(lin(uHem, uSide, 7), lin(uSide, uTop, 7), lin(uTop, uWall, 20), lin(uWall, 1, 4), [1]);
      const rows = [];
      for (const dz of [0, 0.003, 0.01, 0.022, 0.04]) rows.push([zA + dz, 0, Math.sqrt(1 - Math.pow(1 - dz / 0.04, 2))]);   // foot end rolls down onto the bed
      for (let i = 1; i <= 36; i++) rows.push([zA + 0.04 + (2.99 - zA - 0.04) * i / 36, 0, 1]);
      rows.push([3.15, 0, 1], [zB, 0, 1]);
      const T = 0.046;                                                // the turned-back band: a soft roll, the flap, its edge
      for (let i = 1; i <= 7; i++) { const a = PI * i / 7; rows.push([zB + 0.032 * sin(a), T / 2 * (1 - cos(a)), 1]); }
      for (let i = 1; i <= 8; i++) rows.push([zB - 0.25 * i / 8, T, 1]);
      for (let i = 1; i <= 5; i++) { const a = PI / 2 * i / 5; rows.push([zB - 0.25 - 0.024 * sin(a), T * cos(a) - 0.004 * (i === 5), 1]); }
      loft(b, us, rows, (u, r) => {
        const p = dv(u, r[0], r[1], r[2]);
        p[2] += r[1] > 0.04 ? 0.012 * sin(9 * u + 2) * sm(zB - 0.02, zB - 0.2, r[0]) : 0;   // the flap's edge wanders
        return p;
      });
    });
    // pillows and an accent cushion
    b.obj(() => {
      b.density(DN).mat('fabric', 0.5, 0.48, 0.44);
      b.at(() => { b.move(1.74, 0.53, 3.565).rotY(4).rotX(-5); softPillow(b, 0.72, 0.2, 0.46, { nu: 36, nv: 12, sag: 0.8 }); });
    });
    b.obj(() => {
      b.density(DN).mat('fabric', 0.46, 0.44, 0.4);
      b.at(() => { b.move(1.78, 0.69, 3.8).rotY(-5).rotX(-64); softPillow(b, 0.7, 0.19, 0.44, { nu: 36, nv: 12, sag: 0.95 }); });
    });
    b.obj(() => {
      b.density(DN).mat('fabric', 0.3, 0.115, 0.066);
      b.at(() => { b.move(1.55, 0.672, 3.45).rotY(16).rotX(-58); softPillow(b, 0.42, 0.17, 0.42, { nu: 28, nv: 10, k: 0.004, sag: 1 }); });
    });
    // folded throw across the foot: a thick band with the fold showing along both edges, lying on the duvet's own surface
    b.obj(() => {
      b.density(DN).mat('fabric', 0.3, 0.2, 0.06);
      const zc = 2.33, hw = 0.165, T = 0.034;
      b.surf(40, 20, (u, v) => {
        const a = 2 * PI * v, uu = uThrow + (uThrowEnd - uThrow) * u, end = Math.sqrt(1 - Math.pow(1 - min(1, min(u, 1 - u) / 0.035), 2));
        const c = sp(cos(a), 0.28), s = sp(sin(a), 0.28);
        let off = T / 2 * (1 + s) * (0.12 + 0.88 * end);
        const mid = Math.exp(-Math.pow((off - T / 2 * (0.12 + 0.88 * end)) / 0.0045, 2));
        const zz = zc + (hw + 0.007 * sin(11 * u + 1) - 0.006 * mid) * c * (1 + 0.03 * sin(5 * u));
        off += (0.004 * sin(31 * u + 5 * c) + 0.003 * sin(13 * u + 2)) * (0.5 + 0.5 * s) * end;
        return dv(uu, zz, 0.003 + off, 1);
      });
    });
  };

  // ------------------------------------------------------------------ door (right wall)
  LR.props.room_door = function (b, ctx) {
    const X = ctx.L.room.x1, za = 0.75, zb = 1.6, H = 2.02, fw = 0.065, fp = 0.03;
    b.density(0.6).mat('paint', 0.7, 0.69, 0.66);
    b.boxAt(X - fp, 0, za - fw, fp, H + fw, fw, { r: 0.004, seg: 1, faces: 'xzZ' });
    b.boxAt(X - fp, 0, zb, fp, H + fw, fw, { r: 0.004, seg: 1, faces: 'xzZ' });
    b.boxAt(X - fp, H, za, fp, fw, zb - za, { r: 0.004, seg: 1, faces: 'xyY' });
    b.mat('paint', 0.66, 0.65, 0.62);
    b.boxAt(X - 0.02, 0.007, za + 0.003, 0.05, H - 0.01, zb - za - 0.006, { r: 0.003, seg: 1, faces: 'xy' });
    // dark slit under and around the leaf
    b.mat('paint', 0.02, 0.02, 0.02);
    b.boxAt(X - 0.0145, 0, za, 0.01, H, zb - za, { faces: 'x' });
    // lever handle and rose, keyhole plate
    b.mat('metal', 0.4, 0.38, 0.35).density(1);
    const hy = 1.03, hz = za + 0.075, hx = X - 0.02;
    b.at(() => b.move(hx, hy, hz).rotZ(90).lathe([[0.026, 0, 'c'], [0.026, 0.005], [0.023, 0.008, 'c'], [0.0085, 0.008], [0.0085, 0.03]], { seg: 20 }));
    b.tube(B.curve([[hx - 0.026, hy, hz], [hx - 0.045, hy, hz + 0.003], [hx - 0.053, hy, hz + 0.02], [hx - 0.053, hy, hz + 0.06], [hx - 0.05, hy, hz + 0.125]], 6),
      t => 0.0085 * min(1, Math.sqrt((1 - t) * 25 + 0.02)), { seg: 10 });
    b.at(() => b.move(hx, hy - 0.09, hz).rotZ(90).lathe([[0.016, 0, 'c'], [0.016, 0.004], [0.013, 0.006], [0, 0.006]], { seg: 16 }));
    // two hinges on the far edge
    for (const y of [0.25, 1.75]) b.at(() => b.move(X - 0.021, y, zb - 0.0015).lathe([[0.0, -0.045], [0.006, -0.045, 'c'], [0.006, 0.045, 'c'], [0, 0.045]], { seg: 8 }));
  };

  // ------------------------------------------------------------------ pendant lamp (off)
  LR.props.room_pendant = function (b, ctx) {
    const H = ctx.L.room.h;
    b.density(0.7).move(0.6, 0, 1.9);
    b.mat('paint', 0.6, 0.59, 0.56);
    b.lathe([[0.0, H - 0.03], [0.012, H - 0.03, 'c'], [0.045, H - 0.02], [0.052, H - 0.004], [0.052, H]], { seg: 20 });
    b.mat('rubber', 0.03, 0.03, 0.03);
    b.tube([[0, H - 0.03, 0], [0, 2.27, 0]], 0.0028, { seg: 6 });
    // shade: a shallow spun dish under a small neck
    b.mat('paint', 0.17, 0.21, 0.16).flag(F.F_TWOSIDED);
    b.lathe([[0.006, 2.275, 'c'], [0.024, 2.27], [0.03, 2.245], [0.03, 2.2], [0.04, 2.172], [0.085, 2.13], [0.16, 2.07], [0.213, 2.0], [0.222, 1.972], [0.225, 1.965]], { seg: 40 });
    b.flag(0);
    // opal bulb
    b.mat('ceramic', 0.6, 0.58, 0.52);
    b.lathe([[0.0, 2.035], [0.02, 2.04], [0.036, 2.058], [0.04, 2.08], [0.032, 2.105], [0.02, 2.13], [0.016, 2.17], [0.016, 2.2]], { seg: 16 });
  };

  // ------------------------------------------------------------------ small things
  LR.props.room_extras = function (b, ctx) {
    // waste-paper basket beside the desk: coiled rope, pale
    b.density(0.8).mat('fabric', 0.36, 0.29, 0.185);
    basket(b, 0.99, 0, 0.44, 0.1, 0.128, 0.29, 13, 26);
    // crumpled paper in it
    b.obj(() => {
      b.density(0.6).mat('paper', 0.6, 0.58, 0.52);
      b.at(() => { b.move(1.0, 0.048, 0.455); pillow(b, 0.09, 0.075, 0.085, { e1: 0.9, e2: 0.8, nu: 14, nv: 8, def: (p) => { const k = 1 + 0.18 * sin(70 * p[0] + 40 * p[1]) * sin(55 * p[2]); p[0] *= k; p[1] *= k; p[2] *= k; } }); });
    });
    // a pair of felt slippers on the rug by the chair: a welted sole and a rounded toe box with a rolled opening
    const slipper = (x, z, rot, mir) => b.obj(() => {
      b.density(0.9).move(x, 0.012, z).rotY(rot);
      const Ls = 0.272, zt = -Ls / 2;
      const hw = (zz) => { const q = zz / (Ls / 2); return (0.049 - 0.009 * sm(-0.25, 0.85, q)) * Math.sqrt(max(0, 1 - Math.pow(abs(q), q < 0 ? 2.5 : 3.2))); };
      const cx = (zz) => mir * 0.008 * sin((zz / Ls + 0.5) * PI * 1.15);
      b.mat('fabric', 0.085, 0.078, 0.07);
      loft(b, 30, [[1, 0], [1, 0.002], [1, 0.009], [0.992, 0.0125], [0.965, 0.0148], [0.9, 0.0158], [0.5, 0.016], [0, 0.016]], (u, row) => {
        const a = -2 * PI * u, zz = zt * cos(a), x = (sin(a) < 0 ? -1 : 1) * hw(zz);
        return [(cx(zz) + x) * row[0], row[1], zz * row[0]];
      });
      b.mat('fabric', 0.2, 0.19, 0.175);
      const us = []; for (let i = 0; i <= 16; i++) us.push(i / 16);
      loft(b, us, [[0, 0], [0.012, 0], [0.04, 0], [0.09, 0], [0.17, 0], [0.29, 0], [0.43, 0], [0.58, 0], [0.74, 0], [0.88, 0], [0.97, 0], [1, 0.0008], [1.016, 0.0035], [1, 0.0068], [0.93, 0.0072], [0.8, 0.0072]], (u, row) => {
        const f = row[0], sU = sin(PI * u), zz = zt + 0.003 + f * (0.158 - 0.03 * sU * sU);
        const W = max(0.0002, hw(zz) - 0.0028 - row[1]), H = max(0, 0.058 * Math.pow(max(0, 1 - Math.pow(1 - min(1, f), 2)), 0.5) * (1 - 0.1 * f) - row[1] * 0.9);
        return [cx(zz) + W * cos(PI * u), 0.0135 + H * Math.pow(sU, 0.72), zz];
      });
    });
    slipper(0.37, 1.72, 160, 1);
    slipper(0.5, 1.66, 138, -1);

    // radiator under the window (left wall): fluted steel panel
    b.obj(() => {
      const X = ctx.L.room.x0, za = 1.3, zb = 2.1, ya = 0.14, yb = 0.7, N = 16;
      b.density(0.6).mat('paint', 0.66, 0.65, 0.62);
      const sec = sampler([[0.028, ya + 0.012, 0], [0.04, ya, 0], [0.068, ya, 0], [0.08, ya + 0.012, 0], [0.08, (ya + yb) / 2, 0], [0.08, yb - 0.012, 0], [0.068, yb, 0], [0.04, yb, 0], [0.028, yb - 0.012, 0]], 6);
      b.surf(N * 8, 24, (u, v) => {
        const p = sec(v), front = sm(0.03, 0.065, p[0]) * sm(ya, ya + 0.03, p[1]) * sm(yb, yb - 0.03, p[1]);
        const fl = 0.5 + 0.5 * cos(2 * PI * N * u);
        return [X + p[0] + front * 0.011 * (Math.pow(fl, 0.6) - 1), p[1], zb + (za - zb) * u];
      });
      b.boxAt(X + 0.024, ya - 0.004, za - 0.01, 0.062, yb - ya + 0.008, 0.012, { r: 0.004, seg: 1, faces: 'XyYzZ' });
      b.boxAt(X + 0.024, ya - 0.004, zb - 0.002, 0.062, yb - ya + 0.008, 0.012, { r: 0.004, seg: 1, faces: 'XyYzZ' });
      // wall brackets, pipe and valve
      b.boxAt(X, 0.55, za + 0.15, 0.03, 0.03, 0.03, { faces: 'yYzZ' });
      b.boxAt(X, 0.55, zb - 0.18, 0.03, 0.03, 0.03, { faces: 'yYzZ' });
      b.mat('metal', 0.4, 0.38, 0.35);
      b.tube(B.curve([[X + 0.055, 0, za - 0.04], [X + 0.055, 0.15, za - 0.04], [X + 0.055, 0.185, za - 0.03], [X + 0.055, 0.19, za - 0.008]], 4), 0.008, { seg: 8 });
      b.mat('plastic', 0.6, 0.6, 0.58);
      b.at(() => b.move(X + 0.055, 0.19, za - 0.04).lathe([[0.0, 0], [0.014, 0, 'c'], [0.016, 0.03], [0.012, 0.045], [0, 0.046]], { seg: 12 }));
    });
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Soft furnishings: window, curtains, floor plant, framed pictures.
(function (G) {
  'use strict';
  const LR = G.LR, B = LR.Builder, F = LR.FLAGS;
  const PI = Math.PI, sin = Math.sin, cos = Math.cos;
  const lerp = (a, b, t) => a + (b - a) * t;
  const sm = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

  // art atlas regions [u0, v0, u1, v1] (v = 0 at the top); src/art.js holds the same table
  const REG = {
    ridges: [0 / 1024, 0 / 1024, 400 / 1024, 632 / 1024],
    arcs: [408 / 1024, 0 / 1024, 1024 / 1024, 410 / 1024],
    sprig: [704 / 1024, 418 / 1024, 1024 / 1024, 906 / 1024],
    blocks: [0 / 1024, 640 / 1024, 576 / 1024, 1024 / 1024]
  };
  const regions = () => LR.artRegions || REG;

  // ------------------------------------------------------------------ window
  LR.props.soft_a_window = function (b, ctx) {
    const W = ctx.L.window, x0 = ctx.L.room.x0;
    const z0 = W.z0, z1 = W.z1, y0 = W.y0, y1 = W.y1;
    const xf = x0 - 0.14;                      // frame centre plane
    // window board: sits on the sill, nose projects 3 cm into the room
    const bt = 0.024;
    b.mat('paint', 0.76, 0.75, 0.72).density(0.8);
    b.boxAt(xf + 0.02, y0, z0, x0 - (xf + 0.02) + 0.001, bt, z1 - z0, { faces: 'Y' });
    b.boxAt(x0, y0 - 0.012, z0 - 0.045, 0.03, bt + 0.012, z1 - z0 + 0.09, { r: 0.006, seg: 2, faces: 'XYyzZ' });
    const by = y0 + bt;                        // frame stands on the board
    // fixed outer frame
    const fo = 0.045, fd = 0.07;
    const member = (cx, cy, cz, w, h, d, faces, r) => b.at(() => b.move(cx, cy, cz).box(w, h, d, { r: r || 0.004, seg: 2, faces }));
    member(xf, (by + y1) / 2, z0 + fo / 2, fd, y1 - by, fo, 'XZ');
    member(xf, (by + y1) / 2, z1 - fo / 2, fd, y1 - by, fo, 'Xz');
    member(xf, y1 - fo / 2, (z0 + z1) / 2, fd, fo, z1 - z0 - 2 * fo, 'Xy');
    member(xf, by + fo / 2, (z0 + z1) / 2, fd, fo, z1 - z0 - 2 * fo, 'XY');
    // casement (sash), a little proud of the frame
    const a0 = z0 + fo, a1 = z1 - fo, c0 = by + fo, c1 = y1 - fo, sw = 0.05, sd = 0.05, xs = xf + 0.014;
    b.color(0.78, 0.77, 0.74);
    member(xs, (c0 + c1) / 2, a0 + sw / 2 + 0.003, sd, c1 - c0 - 0.006, sw, 'XZz');
    member(xs, (c0 + c1) / 2, a1 - sw / 2 - 0.003, sd, c1 - c0 - 0.006, sw, 'XZz');
    member(xs, c1 - sw / 2 - 0.003, (a0 + a1) / 2, sd, sw, a1 - a0 - 2 * sw - 0.006, 'XyY');
    member(xs, c0 + sw / 2 + 0.003, (a0 + a1) / 2, sd, sw + 0.01, a1 - a0 - 2 * sw - 0.006, 'XyY');
    // glazing bars: one vertical, one horizontal (set above the middle)
    const g0 = a0 + sw + 0.003, g1 = a1 - sw - 0.003, h0 = c0 + sw + 0.008, h1 = c1 - sw - 0.003, bw = 0.022;
    const hb = lerp(h0, h1, 0.60);
    // moulded bar: flat fillet at the glass, an ovolo each side, a narrow flat nose (one chart per bar)
    const bar = (vert) => {
      const xg = xs - 0.0075, d0 = 0.005, d1 = 0.0175, hw = bw / 2, nose = 0.0035, pr = [];
      pr.push([-hw, 0, -1, 0], [-hw, d0, -1, 0], [-hw, d0, -0.5, 0.87]);
      for (let k = 1; k <= 5; k++) { const t = k / 5 * PI / 2; pr.push([-hw + (hw - nose) * (1 - cos(t)), d0 + (d1 - d0) * sin(t), -cos(t) * 0.85 - 0.15, sin(t) * 0.9 + 0.1]); }
      const n = pr.length; for (let k = n - 1; k >= 0; k--) pr.push([-pr[k][0], pr[k][1], -pr[k][2], pr[k][3]]);
      const ls = [0]; for (let i = 1; i < pr.length; i++) ls.push(ls[i - 1] + Math.hypot(pr[i][0] - pr[i - 1][0], pr[i][1] - pr[i - 1][1]) + 1e-5);
      const tot = ls[ls.length - 1], len = vert ? h1 - h0 : g1 - g0, zc = (g0 + g1) / 2;
      b.grid(ls.map(x => x / tot), [0, 1], (i, j) => {
        const q = pr[i];
        return vert ? [xg + q[1], lerp(h0, h1, j), zc - q[0], q[3], 0, -q[2]] : [xg + q[1], hb + q[0], lerp(g0, g1, j), q[3], q[2], 0];
      }, { lu: tot, lv: len });
    };
    bar(true); bar(false);
    // small stay/handle on the closing stile
    b.mat('metal', 0.30, 0.27, 0.20).density(1.2);
    b.at(() => b.move(xs + sd / 2 + 0.004, lerp(c0, c1, 0.42), a0 + sw / 2 + 0.003).box(0.008, 0.05, 0.014, { r: 0.003, faces: 'XyYzZ' }));
    b.at(() => b.move(xs + sd / 2 + 0.02, lerp(c0, c1, 0.42) - 0.035, a0 + sw / 2 + 0.003).box(0.01, 0.10, 0.012, { r: 0.004, faces: 'xXyYzZ' }));
    // glass
    b.mat('glass', 0.02, 0.02, 0.02).flag(F.F_NOBAKE | F.F_NOCAST);
    b.quad([xs - 0.008, h0 - 0.01, g1 + 0.01], [0, 0, -(g1 - g0 + 0.02)], [0, h1 - h0 + 0.02, 0]);
    // night sky far outside
    b.mat('sky', 0.01, 0.012, 0.02).flag(F.F_NOBAKE | F.F_NOCAST).density(0.1);
    const sx = x0 - 0.62, sz0 = -0.9, sz1 = 4.3, sy0 = -0.6, sy1 = 3.6;
    b.quad([sx, sy0, sz1], [0, 0, sz0 - sz1], [0, sy1 - sy0, 0], { texFn: (i, j) => [lerp(sz1, sz0, i), lerp(sy0, sy1, j), 0] });
    b.flag(0);
  };

  // ------------------------------------------------------------------ curtains
  LR.props.soft_b_curtains = function (b, ctx) {
    const W = ctx.L.window, x0 = ctx.L.room.x0;
    const xr = x0 + 0.075, yr = 2.335, rz0 = W.z0 - 0.50, rz1 = W.z1 + 0.50;
    // rod, finials, brackets
    b.mat('metal', 0.05, 0.047, 0.043).density(0.8);
    b.tube([[xr, yr, rz0], [xr, yr, rz1]], 0.011, { seg: 10 });
    for (const [z, s] of [[rz0, -1], [rz1, 1]]) {
      b.at(() => b.move(xr, yr, z).rotX(90 * s).lathe([[0.011, -0.002], [0.016, 0.004], [0.019, 0.016], [0.016, 0.028], [0.008, 0.034], [0, 0.036]], { seg: 12 }));
    }
    for (const z of [W.z0 - 0.42, W.z1 + 0.42]) {
      b.tube([[x0, yr - 0.004, z], [xr - 0.02, yr - 0.004, z], [xr, yr - 0.016, z]], 0.006, { seg: 6 });
      b.at(() => b.move(x0, yr - 0.004, z).rotZ(-90).lathe([[0.024, 0], [0.024, 0.004], [0.018, 0.007], [0, 0.007]], { seg: 12 }));
    }
    // pinch-pleat curtain: tight regular pleats under the rings, folds that open, deepen and wander on the way down
    const curtain = (zA, zB, seed) => {
      const r = LR.rng(seed), p1 = r() * 6, p2 = r() * 6, p3 = r() * 6, p4 = r() * 6, p5 = r() * 6;
      const np = 5, yTop = yr - 0.024, zc = (zA + zB) / 2, wFull = zB - zA - 0.058, xc = x0 + 0.089, lim = 0.050;
      const f = (u, v) => {
        const g = sm((v - 0.02) / 0.20);                         // 0 in the stiffened heading, 1 in the free drop
        const open = sm(v * 1.25);
        const uw = u + 0.016 * sin(u * 2 * PI * 0.9 + p2 + v * 1.4) * open * sin(PI * u);
        const th = 2 * PI * (np * uw - 0.5);
        const psi = open * (0.55 * sin(v * 2.2 + p3) + 0.30 * sin(v * 4.9 + p4));
        const pleat = 1.7 * Math.pow(0.5 + 0.5 * cos(th), 3) * (1 + 0.10 * cos(3 * th)) - 0.45;
        const soft = cos(th + psi) + 0.16 * cos(2 * (th + psi) + 0.6);
        const low = 0.42 * sin(2 * PI * 1.5 * uw + p1 + 1.2 * sin(v * 2.3 + p2)) + 0.26 * sin(2 * PI * 2.6 * uw + p5 + 0.9 * sin(v * 3.1 + p1));
        const fm = 0.80 + 0.20 * sin(uw * 2 * PI * 2.2 + p4 + v * 0.8);
        const amp = lerp(0.013, 0.036, open) * (1 + 0.10 * sin(v * 3.3 + p2));
        const edge = sm(u * 12) * sm((1 - u) * 12);              // leading edges hang flatter
        let dx = amp * lerp(pleat, soft * fm + low * open * 0.75, g) * lerp(0.6, 1, edge);
        dx = lim * Math.tanh(dx / lim);
        const dz = -amp * 0.15 * sin(2 * (th + psi)) * g;        // rounds the folds
        const wid = wFull * lerp(0.90, 1.0, sm(v * 1.8)) * (1 + 0.012 * sin(v * 2.6 + p1));
        const sway = 0.006 * sin(v * 2.1 + p1) * v;
        const hem = 0.020 + 0.007 * (0.5 - 0.5 * cos(th + psi)) + 0.002 * sin(u * 9 + p3);
        const y = lerp(yTop, hem, v) - 0.004 * Math.pow(0.5 + 0.5 * cos(th), 3) * (1 - g);
        return [xc - 0.008 * (1 - g) + dx + 0.003 * sin(v * 4 + p3) * v, y, zc + (uw - 0.5) * wid + dz + sway];
      };
      const vs = []; for (let j = 0; j <= 32; j++) { const t = j / 32; vs.push(t * (0.5 + 0.5 * t)); }
      b.mat('fabric', 0.56, 0.52, 0.45).density(1.25).flag(F.F_TWOSIDED);
      b.surf(72, 32, f, { vs });
      b.flag(0);
      // one ring per pleat
      b.mat('metal', 0.05, 0.047, 0.043).density(0.6);
      for (let k = 0; k < np; k++) {
        const z = f((k + 0.5) / np, 0)[2], path = [];
        for (let i = 0; i <= 12; i++) { const a = 2 * PI * i / 12; path.push([xr + 0.0175 * sin(a), yr - 0.0065 - 0.0175 * cos(a), z + 0.002 * sin(a)]); }
        b.tube(path, 0.0022, { seg: 5 });
      }
    };
    curtain(0.66, 1.11, 71);
    curtain(2.29, 2.74, 137);
  };

  // ------------------------------------------------------------------ floor plant
  LR.props.soft_c_plant = function (b, ctx) {
    const px = -1.36, pz = 0.52, r = LR.rng(977), pot0 = 0.006;
    const mon = [ctx.L.screen.cx, ctx.L.screen.cy, ctx.L.screen.cz];
    // saucer
    b.mat('ceramic', 0.27, 0.245, 0.22).density(1);
    b.at(() => b.move(px, 0, pz).lathe([
      [0.146, 0.0], [0.160, 0.0015], [0.170, 0.008], [0.1745, 0.018], [0.1745, 0.023], [0.172, 0.0255], [0.168, 0.0245],
      [0.164, 0.016], [0.156, 0.008], [0.14, 0.0055], [0.10, 0.005]], { seg: 40 }));
    // planter: tapered stoneware pot, turned foot, rolled rim
    b.mat('ceramic', 0.30, 0.27, 0.24);
    b.at(() => b.move(px, pot0, pz).lathe([
      [0.124, 0.0], [0.134, 0.0], [0.138, 0.004], [0.138, 0.012], [0.134, 0.017], [0.140, 0.022], [0.150, 0.032], [0.157, 0.055],
      [0.171, 0.20], [0.186, 0.35], [0.189, 0.380], [0.1885, 0.389], [0.193, 0.3925], [0.199, 0.397], [0.2005, 0.403], [0.198, 0.4085],
      [0.193, 0.412], [0.187, 0.412], [0.1825, 0.4085], [0.180, 0.403], [0.1795, 0.396], [0.178, 0.375]], { seg: 44 }));
    const rimY = pot0 + 0.412, soilY = rimY - 0.020, soilR = 0.1792;
    const soilH = (x, z) => { const q = Math.hypot(x, z) / soilR; return soilY + 0.007 * (1 - q * q) + 0.0035 * sin(x * 55 + 1.3) * sin(z * 47 + 0.4) * (1 - q * q * q); };
    b.mat('soil', 0.035, 0.026, 0.02);
    b.at(() => b.move(px, 0, pz).surf(30, 7, (u, v) => { const a = 2 * PI * u, q = soilR * v, x = q * cos(a), z = q * sin(a); return [x, soilH(x, z), z]; }));
    // a few clay pebbles and bark chips on the soil
    for (let k = 0; k < 9; k++) {
      const a = r() * 6.283, q = lerp(0.05, 0.155, Math.sqrt(r())), x = q * cos(a), z = q * sin(a), s = lerp(0.006, 0.012, r()), fl = lerp(0.55, 0.95, r());
      if (k % 3 === 2) b.mat('wood', 0.10, 0.065, 0.04); else b.mat('plaster', 0.20 + 0.1 * r(), 0.15 + 0.05 * r(), 0.11);
      b.at(() => b.move(px + x, soilH(x, z) - s * 0.15, pz + z).rotY(r() * 360).rotX((r() - 0.5) * 30).lathe(
        [[s, 0], [s * 0.96, s * 0.35 * fl], [s * 0.72, s * 0.72 * fl], [s * 0.36, s * 0.93 * fl], [0, s * fl]], { seg: 7 }));
    }

    const stemCol = [0.085, 0.07, 0.04];
    const V = LR.math, lf = [];              // lf: sample points of the leaves placed so far
    const stemPaths = [];
    const wn = (v) => {
      const q = Math.pow(Math.min(1, v / 0.9), 0.85);
      return Math.pow(Math.max(0, sin(PI * q)), 0.8) + 0.07 * sm((v - 0.6) / 0.25) * Math.pow(1 - v, 0.55);
    };
    // one leaf. o: p (base), az, a0 (pitch at the base), droop, sc (S-curve), L, W, fold (radians each side), roll, twist, curl, wave, ph
    const leafGeom = (o) => {
      const h = [cos(o.az), 0, sin(o.az)], side = [-h[2], 0, h[0]];
      const ang = (v) => o.a0 + o.sc * sin(2 * PI * v) * (1 - 0.4 * v) - o.droop * Math.pow(v, 1.5);
      const NT = 48, tab = [[0, 0]];
      for (let k = 0; k < NT; k++) { const a = ang((k + 0.5) / NT); tab.push([tab[k][0] + cos(a) * o.L / NT, tab[k][1] + sin(a) * o.L / NT]); }
      const mid2 = (v) => { const x = Math.min(NT - 1e-6, Math.max(0, v * NT)), i = Math.floor(x), fr = x - i; return [lerp(tab[i][0], tab[i + 1][0], fr), lerp(tab[i][1], tab[i + 1][1], fr)]; };
      const tf = Math.tan(o.fold);
      const frame = (v) => {
        const a = ang(v), ro = o.roll + o.twist * v, n = [-h[0] * sin(a), cos(a), -h[2] * sin(a)];
        const sd = [side[0] * cos(ro) + n[0] * sin(ro), n[1] * sin(ro), side[2] * cos(ro) + n[2] * sin(ro)];
        const nn = [-side[0] * sin(ro) + n[0] * cos(ro), n[1] * cos(ro), -side[2] * sin(ro) + n[2] * cos(ro)];
        const m = mid2(v);
        return { c: [o.p[0] + h[0] * m[0], o.p[1] + m[1], o.p[2] + h[2] * m[0]], sd, nn };
      };
      const f = (u, v) => {
        const s = 2 * u - 1, as = Math.abs(s), w = o.W * 0.5 * wn(v), F = frame(v);
        const vfold = (Math.sqrt(s * s + 0.006) - 0.0775) * w * tf * (0.55 + 0.45 * sin(PI * Math.min(1, v * 1.15)));
        const wave = o.wave * o.W * (sin(2 * PI * 3.4 * v + o.ph + (s > 0 ? 0 : 2.1)) + 0.4 * sin(2 * PI * 6.1 * v + o.ph * 1.7)) * as * as * as * sm(v * 5) * sm((1 - v) * 6);
        const up = vfold - o.curl * w * s * s * s * s + wave;
        const lat = s * w * (1 - 0.06 * as * tf);
        return [F.c[0] + F.sd[0] * lat + F.nn[0] * up, F.c[1] + F.sd[1] * lat + F.nn[1] * up, F.c[2] + F.sd[2] * lat + F.nn[2] * up];
      };
      return { f, frame };
    };
    const NU = 10, NV = 22, VS = []; for (let j = 0; j <= NV; j++) VS.push(1 - Math.pow(1 - j / NV, 1.25));
    const inRoom = (p) => p[0] > -1.93 && p[0] < -0.895 && p[2] > 0.115 && p[2] < 1.04 && p[1] < 1.605 && (p[1] < 1.25 || p[2] > 0.345) &&
      (p[1] > rimY + 0.03 || Math.hypot(p[0] - px, p[2] - pz) > 0.215 && p[1] > 0.10);
    // score a candidate: Infinity if it leaves the allowed volume, otherwise how badly it crowds other leaves and stems
    const score = (g, own) => {
      let bad = 0; const pts = [];
      for (let j = 1; j <= 8; j++) for (const u of [0.04, 0.27, 0.5, 0.73, 0.96]) {
        const p = g.f(u, j / 8); if (!inRoom(p)) return { bad: Infinity };
        pts.push(p);
      }
      for (const p of pts) {
        for (const q of lf) { const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (d < 0.034) bad += (0.034 - d) * 30; }
        for (let si = 0; si < stemPaths.length; si++) for (const q of stemPaths[si]) {
          const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (d < 0.03 && !(si === own && Math.hypot(p[0] - g.frame(0).c[0], p[1] - g.frame(0).c[1], p[2] - g.frame(0).c[2]) < 0.07)) bad += (0.03 - d) * 60;
        }
      }
      return { bad, pts };
    };

    // stems: base offset in the pot, top position relative to the pot centre, sideways bow, number of leaves
    const stems = [
      { off: [-0.01, 0.01], top: [-0.05, 1.40, 0.10], bow: [0.05, 0.03], n: 10, r0: 0.0125 },
      { off: [-0.07, -0.03], top: [-0.30, 1.16, 0.02], bow: [-0.03, 0.06], n: 9, r0: 0.0105 },
      { off: [0.07, -0.02], top: [0.24, 1.02, 0.02], bow: [0.05, -0.03], n: 8, r0: 0.0095 },
      { off: [0.01, 0.08], top: [0.02, 0.80, 0.30], bow: [-0.04, 0.03], n: 7, r0: 0.008 }
    ];
    // paths first, so that leaves can avoid every stem
    stems.forEach((S) => {
      const b0 = [px + S.off[0], soilH(S.off[0], S.off[1]) - 0.012, pz + S.off[1]], H = S.top[1] - b0[1], pts = [];
      for (const t of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
        const e = Math.pow(t, 1.7), wob = sin(t * PI);
        pts.push([b0[0] + (S.top[0] - S.off[0]) * e + S.bow[0] * wob, b0[1] + H * t, b0[2] + (S.top[2] - S.off[1]) * e + S.bow[1] * wob]);
      }
      S.path = B.curve(pts, 8); stemPaths.push(S.path);
    });
    let count = 0;
    stems.forEach((S, si) => {
      const path = S.path, np = path.length - 1;
      const at = (t) => { const x = Math.min(np - 1e-6, t * np), i = Math.floor(x), fr = x - i; return [0, 1, 2].map(c => lerp(path[i][c], path[i + 1][c], fr)); };
      // nodes: one per leaf, plus a few bare leaf scars lower down
      const ts = [];
      for (let k = 0; k < S.n; k++) ts.push(k === S.n - 1 ? 0.992 : lerp(0.30, 0.965, Math.pow(Math.max(0, (k + 0.3 * (r() - 0.5)) / (S.n - 1)), 0.88)));
      const scars = [0.07, 0.14, 0.215].map(x => x + 0.02 * (r() - 0.5));
      const rad = (t) => {
        let s = lerp(S.r0, 0.0042, Math.pow(t, 0.85)) * (1 + 0.5 * Math.exp(-t * 28));
        let bump = 0; for (const q of ts) bump += Math.exp(-Math.pow((t - q) / 0.011, 2)); for (const q of scars) bump += 0.7 * Math.exp(-Math.pow((t - q) / 0.008, 2));
        return s * (1 + 0.22 * Math.min(1, bump));
      };
      b.mat('wood', lerp(stemCol[0], 0.06, si * 0.2), stemCol[1], stemCol[2]).density(1); b.grain = 1;
      b.tube(path, rad, { seg: 8 });
      b.grain = 0;
      // growing tip: the rolled sheath of the next leaf
      const tp = path[np], tq = path[np - 2], td = V.nrm(V.sub(tp, tq)), sl = 0.055 - si * 0.006;
      b.mat('leaf', 0.13, 0.075, 0.04);
      b.tube([tp, V.add(tp, V.mulS(td, sl * 0.35)), V.add(tp, [td[0] * sl * 0.7 + 0.003, td[1] * sl * 0.7, td[2] * sl * 0.7]), V.add(tp, [td[0] * sl + 0.007, td[1] * sl, td[2] * sl + 0.003])],
        (t) => lerp(0.0042, 0.0006, Math.pow(t, 1.3)), { seg: 6 });
      let az = r() * 6.283;
      for (let k = 0; k < S.n; k++) {
        const t = ts[k], sp = at(t), fromTop = S.n - 1 - k, young = fromTop < (si < 2 ? 2 : 1);
        az += 2.4 + (r() - 0.5) * 0.5;                              // spiral phyllotaxis, about 137 degrees
        const age = 1 - k / (S.n - 1);                              // 1 = oldest, lowest
        const L0 = young ? lerp(0.14, 0.185, r()) + (fromTop ? 0.03 : 0) : lerp(0.235, 0.335, Math.pow(age, 0.8)) * lerp(0.92, 1.06, r()) * (1 - si * 0.035);
        const base = {
          L: Math.min(0.34, Math.max(0.14, L0)), fold: (young ? lerp(11, 15, r()) : lerp(6, 12, r())) * PI / 180,
          curl: lerp(0.02, 0.10, r()), wave: lerp(0.018, 0.034, r()) * (young ? 0.5 : 1), ph: r() * 6.283, tone: lerp(0.82, 1.15, r()) * (young ? 1.18 : 1),
          wr: lerp(0.40, 0.50, r()) * (young ? 0.86 : 1), pl: lerp(0.022, 0.042, r()), ra: r(), rb: r(), rc: r(), rd: r()
        };
        let best = null;
        for (let tr = 0; tr < 26 && !(best && best.bad < 0.02); tr++) {
          const o = Object.assign({}, base);
          o.az = az + (tr % 2 ? 1 : -1) * Math.ceil(tr / 2) * 0.24;
          if (tr > 14) o.L = Math.max(0.14, base.L * 0.84);
          o.W = o.L * o.wr;
          const h = [cos(o.az), 0, sin(o.az)], side = [-h[2], 0, h[0]];
          const tm = V.nrm([mon[0] - sp[0], 0, mon[2] - sp[2]]), cm = h[0] * tm[0] + h[2] * tm[2], sdm = side[0] * tm[0] + side[2] * tm[2];
          // leaves turn their upper face to the light: those reaching towards it arch over, those behind stand up, those beside it roll
          o.a0 = young ? lerp(1.0, 1.32, o.ra) - 0.12 * cm : lerp(0.72, 0.16, Math.pow(age, 0.9)) + (o.ra - 0.5) * 0.3 - 0.30 * cm;
          o.droop = young ? lerp(0.1, 0.35, o.rb) + 0.15 * Math.max(0, cm) : lerp(0.45, 1.0, age) * lerp(0.75, 1.25, o.rb) + 0.35 * Math.max(0, cm);
          o.sc = young ? 0.05 : lerp(0.10, 0.24, o.rc);
          o.roll = -0.50 * sdm + (o.rd - 0.5) * 0.5; o.twist = (o.rc - 0.5) * 0.5;
          const a0 = o.a0 + 0.25, rs = rad(t);
          o.p = [sp[0] + h[0] * (rs + cos(a0) * o.pl), sp[1] + sin(a0) * o.pl + 0.003, sp[2] + h[2] * (rs + cos(a0) * o.pl)];
          const g = leafGeom(o), sc = score(g, si);
          if (sc.bad !== Infinity && (!best || sc.bad < best.bad)) best = { o, g, bad: sc.bad, pts: sc.pts };
        }
        if (!best) continue;
        const o = best.o, g = best.g; count++;
        for (const p of best.pts) lf.push(p);
        const lc = young ? [0.060, 0.150, 0.036] : [0.040, 0.112, 0.030];
        b.mat('leaf', lc[0] * o.tone, lc[1] * o.tone, lc[2] * o.tone).flag(F.F_TWOSIDED).density(1);
        b.surf(NU, NV, g.f, { vs: VS, texFn: (i, j) => [(2 * i / NU - 1) * o.W * 0.5 * wn(VS[j]), VS[j] * o.L, 0] });
        b.flag(0);
        // petiole with a swollen joint at the stem, continuing as the midrib under the blade
        const pr = 0.0030 + 0.004 * o.L, pth = [sp, [lerp(sp[0], o.p[0], 0.55), lerp(sp[1], o.p[1], 0.5) + 0.002, lerp(sp[2], o.p[2], 0.55)]];
        for (let j = 0; j <= 16; j += 2) { const F = g.frame(VS[j]), q = pr * lerp(1, 0.25, j / 16) * 1.05; pth.push([F.c[0] - F.nn[0] * q, F.c[1] - F.nn[1] * q, F.c[2] - F.nn[2] * q]); }
        const path2 = B.curve(pth.slice(0, 3), 4).concat(pth.slice(3)), fp = o.pl / (o.pl + VS[16] * o.L);
        b.mat('leaf', 0.075 * o.tone, 0.115 * o.tone, 0.04).density(1);
        b.tube(path2, (tt) => (tt < fp ? pr * (1 + 0.75 * Math.exp(-Math.pow(tt / fp / 0.32, 2))) : pr * lerp(1, 0.22, (tt - fp) / (1 - fp))), { seg: 5 });
      }
    });
    LR.softPlantLeaves = count;
  };

  // ------------------------------------------------------------------ pictures
  // sweep a profile [[inset, z, n_inset, n_z], ...] around a w x h rectangle (mitred corners), one chart
  function sweepRect(b, w, h, prof, lv) {
    const cor = [[-1, -1], [1, -1], [1, 1], [-1, 1]];                     // counter-clockwise seen from +z
    const inw = [[0, 1], [-1, 0], [0, -1], [1, 0]];                       // inward direction of each side
    const per = 2 * (w + h), us = [], cols = [];
    let acc = 0;
    for (let s = 0; s < 4; s++) {
      const len = s % 2 ? h : w;
      us.push(acc / per); cols.push([s, s]); acc += len; us.push(acc / per); cols.push([s, (s + 1) % 4]);
    }
    us[us.length - 1] = 1;
    const ls = [0];
    for (let i = 1; i < prof.length; i++) ls.push(ls[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]));
    const tot = ls[ls.length - 1], vs = ls.map(x => x / tot);
    b.grid(us, vs, (i, j) => {
      const [s, c] = cols[i], p = prof[j], k = cor[c];
      return [k[0] * (w / 2 - p[0]), k[1] * (h / 2 - p[0]), p[1], inw[s][0] * p[2], inw[s][1] * p[2], p[3]];
    }, { lu: per, lv: lv || tot });
  }
  function picture(b, o) {
    const reg = regions()[o.art], fw = o.fw || 0.018, fz = o.fz || 0.026, rr = 0.0025, mz = 0.012;
    b.at(() => {
      b.move(o.x, o.y, o.z || 0).rotY(o.ry || 0).rotZ(o.tilt || 0);
      // frame moulding
      if (o.black) b.mat('paint', 0.022, 0.022, 0.024); else { b.mat('wood', o.col[0], o.col[1], o.col[2]); }
      b.density(1.2);
      const bo = 0.0035, bi = 0.0045;   // bevels on the outer and inner arrises
      sweepRect(b, o.w, o.h, [
        [0, 0.0005, -1, 0], [0, fz - bo, -1, 0], [0, fz - bo, -0.7, 0.7], [bo * 0.8, fz, -0.7, 0.7], [bo * 0.8, fz, 0, 1],
        [fw - bi, fz, 0, 1], [fw - bi, fz, 0.6, 0.8], [fw, fz - bi * 0.75, 0.6, 0.8], [fw, fz - bi * 0.75, 1, 0], [fw, mz, 1, 0]]);
      // card mount with a bevelled window
      const iw = o.w - 2 * fw, ih = o.h - 2 * fw, m = o.m, mb = o.mb === undefined ? m * 1.18 : o.mb;
      const aw = iw - 2 * m, ah = ih - m - mb, cy = (mb - m) / 2;
      b.mat('paper', 0.80, 0.79, 0.75);
      // four mount strips as one chart each would waste charts: sweep with unequal borders handled by offsetting
      b.at(() => {
        // top/bottom borders differ, so build the mount as a sweep around the art window, outwards
        const cor = [[-1, -1], [1, -1], [1, 1], [-1, 1]], per = 2 * (aw + ah), us = [], cols = [];
        let acc = 0;
        for (let s = 0; s < 4; s++) { const len = s % 2 ? ah : aw; us.push(acc / per); cols.push(s); acc += len; us.push(acc / per); cols.push((s + 1) % 4); }
        us[us.length - 1] = 1;
        const bev = 0.0016, inw = [[0, 1], [-1, 0], [0, -1], [1, 0]];
        b.grid(us, [0, 0.93, 0.93, 0.98, 0.98, 1], (i, j) => {
          const k = cor[cols[i]], d = inw[i >> 1];
          // 45 degree bevel showing the card's core, then a 1 mm drop to the print (the shadow gap)
          if (j === 5) return [k[0] * aw / 2, cy + k[1] * ah / 2, mz - bev - 0.001, d[0], d[1], 0];
          if (j >= 3) return [k[0] * aw / 2, cy + k[1] * ah / 2, mz - bev, d[0] * (j === 3 ? 0.7 : 1), d[1] * (j === 3 ? 0.7 : 1), j === 3 ? 0.7 : 0];
          if (j > 0) return [k[0] * (aw / 2 + bev), cy + k[1] * (ah / 2 + bev), mz, j === 2 ? d[0] * 0.7 : 0, j === 2 ? d[1] * 0.7 : 0, j === 2 ? 0.7 : 1];
          return [k[0] * iw / 2, k[1] * ih / 2, mz, 0, 0, 1];
        }, { lu: per, lv: Math.max(m, mb) });
      });
      // the print
      b.mat('art', 0.55, 0.52, 0.47);
      b.quad([-aw / 2 - 0.001, cy - ah / 2 - 0.001, mz - 0.0026], [aw + 0.002, 0, 0], [0, ah + 0.002, 0], {
        texFn: (i, j) => [lerp(reg[0], reg[2], i), lerp(reg[3], reg[1], j), 0]
      });
    });
  }
  LR.props.soft_d_pictures = function (b, ctx) {
    // back wall: a loose, slightly asymmetric hang around the monitor
    picture(b, { art: 'ridges', x: -0.655, y: 1.615, w: 0.50, h: 0.70, m: 0.062, mb: 0.078, col: [0.36, 0.25, 0.15], fw: 0.02, fz: 0.03 });
    picture(b, { art: 'arcs', x: 0.075, y: 1.775, w: 0.46, h: 0.34, m: 0.036, mb: 0.042, black: true, fw: 0.014, fz: 0.024 });
    picture(b, { art: 'sprig', x: 0.585, y: 1.86, w: 0.30, h: 0.42, m: 0.032, mb: 0.04, col: [0.40, 0.29, 0.17], fw: 0.016, fz: 0.026 });
    // right wall
    picture(b, { art: 'blocks', x: ctx.L.room.x1, y: 1.52, z: 2.72, ry: -90, w: 0.66, h: 0.47, m: 0.05, mb: 0.058, black: true, fw: 0.016, fz: 0.028 });
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Wall art: four original prints painted into one 1024 x 1024 atlas with canvas drawing code.
(function (G) {
  'use strict';
  const LR = G.LR = G.LR || {};
  // [u0, v0, u1, v1], v = 0 at the top of the atlas
  LR.artRegions = {
    ridges: [0 / 1024, 0 / 1024, 400 / 1024, 632 / 1024],
    arcs: [408 / 1024, 0 / 1024, 1024 / 1024, 410 / 1024],
    sprig: [704 / 1024, 418 / 1024, 1024 / 1024, 906 / 1024],
    blocks: [0 / 1024, 640 / 1024, 576 / 1024, 1024 / 1024]
  };

  LR.paintArt = function () {
    const S = 1024, cv = document.createElement('canvas'); cv.width = cv.height = S;
    const g = cv.getContext('2d');
    const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
    const hash = (i, s) => { let t = Math.imul(i ^ (s * 374761393), 668265263); t = Math.imul(t ^ (t >>> 13), 1274126177); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; };
    const n1 = (x, s) => { const i = Math.floor(x), f = x - i, w = f * f * (3 - 2 * f); return hash(i, s) * (1 - w) + hash(i + 1, s) * w; };
    const fbm = (x, s) => n1(x, s) * 0.5 + n1(x * 2.03 + 7.1, s + 1) * 0.25 + n1(x * 4.07 + 3.3, s + 2) * 0.125 + n1(x * 8.11 + 1.7, s + 3) * 0.0625 + n1(x * 16.3, s + 4) * 0.03;
    const PAPER = '#ece5d4';
    g.fillStyle = PAPER; g.fillRect(0, 0, S, S);
    const region = (x, y, w, h, fn) => { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); fn(w, h); g.restore(); };

    // the impression a printing plate leaves in damp paper: a faint tone inside, a shadow line and a lit line at its edge
    const plate = (x, y, w, h, tone) => {
      g.save(); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      g.fillStyle = 'rgba(150,128,92,' + (tone === undefined ? 0.05 : tone) + ')'; g.fillRect(x, y, w, h);
      g.lineWidth = 1.2; g.strokeStyle = 'rgba(92,80,60,0.30)'; g.strokeRect(x - 0.6, y - 0.6, w + 1.2, h + 1.2);
      g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,253,244,0.55)'; g.strokeRect(x + 1.2, y + 1.2, w - 2.4, h - 2.4);
      g.restore();
    };

    // ---- 1. layered ink ridges, mist between them
    region(0, 0, 405, 637, (w, h) => {
      g.scale(w / 400, h / 632); w = 400; h = 632;        // bleed a few pixels past the sheet's edge
      g.fillStyle = '#ebe4d3'; g.fillRect(0, 0, w, h);
      let sky = g.createLinearGradient(0, 0, 0, h * 0.55);
      sky.addColorStop(0, 'rgba(60,62,66,0.20)'); sky.addColorStop(0.5, 'rgba(60,62,66,0.04)'); sky.addColorStop(1, 'rgba(60,62,66,0)');
      g.fillStyle = sky; g.fillRect(0, 0, w, h);
      const layers = 7;
      for (let k = 0; k < layers; k++) {
        const t = k / (layers - 1);
        const base = h * (0.30 + 0.56 * Math.pow(t, 0.9)), amp = h * (0.20 - 0.07 * t), fr = 0.0042 + 0.0022 * t;
        const pk = w * (0.30 + 0.5 * hash(k, 91));
        const ridge = (x) => base - amp * (fbm(x * fr + k * 13.7, 20 + k * 5) - 0.42) * 1.5 - amp * 0.9 * Math.exp(-Math.pow((x - pk) / (w * (0.16 + 0.1 * t)), 2)) * (1 - t * 0.6);
        let top = h;
        g.beginPath(); g.moveTo(-2, h + 2);
        for (let x = -2; x <= w + 2; x += 2) { const y = ridge(x); if (y < top) top = y; g.lineTo(x, y); }
        g.lineTo(w + 2, h + 2); g.closePath();
        const dark = 0.20 + 0.78 * Math.pow(t, 1.25);
        const gr = g.createLinearGradient(0, top, 0, top + h * (0.20 + 0.25 * t));
        gr.addColorStop(0, 'rgba(22,24,28,' + dark.toFixed(3) + ')');
        gr.addColorStop(0.45, 'rgba(22,24,28,' + (dark * 0.62).toFixed(3) + ')');
        gr.addColorStop(1, 'rgba(22,24,28,' + (k === layers - 1 ? dark : dark * 0.06).toFixed(3) + ')');
        // the paper shows through as mist at the foot of each ridge
        g.save(); g.clip();
        g.fillStyle = 'rgba(235,228,211,' + (0.55 + 0.3 * t).toFixed(2) + ')'; g.fillRect(0, 0, w, h);
        g.fillStyle = gr; g.fillRect(0, 0, w, h);
        // dry-brush streaks running down the slopes
        const r = rng(300 + k);
        g.lineCap = 'round';
        for (let i = 0; i < 90 + 60 * t; i++) {
          const x = r() * w, y0 = ridge(x) + 1, len = (8 + r() * 46) * (0.5 + t), lean = (r() - 0.5) * 16;
          g.strokeStyle = 'rgba(16,18,22,' + (0.05 + 0.20 * r() * (0.4 + t)).toFixed(3) + ')'; g.lineWidth = 0.6 + r() * 1.8;
          g.beginPath(); g.moveTo(x, y0); g.quadraticCurveTo(x + lean * 0.3, y0 + len * 0.5, x + lean, y0 + len); g.stroke();
        }
        g.restore();
      }
      // a soft band of mist across the middle
      const mist = g.createLinearGradient(0, h * 0.50, 0, h * 0.70);
      mist.addColorStop(0, 'rgba(236,229,212,0)'); mist.addColorStop(0.5, 'rgba(236,229,212,0.30)'); mist.addColorStop(1, 'rgba(236,229,212,0)');
      g.fillStyle = mist; g.fillRect(0, h * 0.5, w, h * 0.2);
    });

    // ---- 2. overlapping arcs, printed in three inks
    region(408, 0, 616, 410, (w, h) => {
      g.fillStyle = '#ede6d6'; g.fillRect(0, 0, w, h);
      plate(15, 14, w - 30, h - 28, 0.045);
      g.beginPath(); g.rect(16.5, 15.5, w - 33, h - 31); g.clip();
      g.globalCompositeOperation = 'multiply';
      const ink = '#1d1f24', rust = '#b4583a', ochre = '#c99a45', slate = '#5f7480';
      const wedge = (cx, cy, r0, r1, a0, a1, col, al) => {
        g.globalAlpha = al; g.fillStyle = col; g.beginPath();
        g.arc(cx, cy, r1, a0, a1); if (r0 > 0) g.arc(cx, cy, r0, a1, a0, true); else g.lineTo(cx, cy); g.closePath(); g.fill();
      };
      const P = Math.PI;
      wedge(w * 0.34, h * 0.86, 0, h * 0.60, P, 2 * P, ink, 0.94);                 // big dark half disc resting on a baseline
      wedge(w * 0.60, h * 0.86, h * 0.34, h * 0.70, P * 1.08, 2 * P, rust, 0.88);   // rust band crossing it
      wedge(w * 0.745, h * 0.33, 0, h * 0.215, 0, 2 * P, ochre, 0.90);              // ochre disc
      wedge(w * 0.20, h * 0.30, h * 0.10, h * 0.20, P * 0.5, P * 1.55, slate, 0.85);
      wedge(w * 0.86, h * 0.86, 0, h * 0.26, P, P * 1.5, ink, 0.9);
      g.globalAlpha = 0.9; g.strokeStyle = ink; g.lineWidth = 2.2;
      for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(w * 0.60, h * 0.86, h * (0.74 + i * 0.035), P * 1.12, P * 1.62); g.stroke(); }
      g.lineWidth = 3; g.beginPath(); g.moveTo(w * 0.07, h * 0.86 + 1.5); g.lineTo(w * 0.93, h * 0.86 + 1.5); g.stroke();
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    });

    // ---- 3. two-colour relief print: one bold branch across a low sun
    region(704, 418, 320, 488, (w, h) => {
      g.fillStyle = '#eee8d9'; g.fillRect(0, 0, w, h);
      plate(17, 17, w - 34, h - 34, 0.10);
      g.save(); g.beginPath(); g.rect(18.5, 18.5, w - 37, h - 37); g.clip();
      g.globalCompositeOperation = 'multiply';
      // first colour: a large sun and a band of ground
      g.fillStyle = '#c0613c'; g.globalAlpha = 0.92;
      g.beginPath(); g.arc(w * 0.60, h * 0.335, w * 0.285, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#c79a4a'; g.globalAlpha = 0.9;
      g.beginPath(); g.moveTo(0, h * 0.80); g.bezierCurveTo(w * 0.3, h * 0.755, w * 0.62, h * 0.835, w, h * 0.775); g.lineTo(w, h); g.lineTo(0, h); g.closePath(); g.fill();
      // second colour, slightly out of register: the branch
      const INK = '#16231d', PAPER2 = 'rgba(238,232,216,0.92)';
      g.translate(2.2, -1.6); g.globalAlpha = 0.96;
      const stem = (t) => [w * (0.30 + 0.34 * t + 0.10 * Math.sin(t * 3.0 + 0.2)), h * (0.985 - 0.86 * t)];
      g.lineCap = 'round'; g.lineJoin = 'round'; g.fillStyle = INK; g.strokeStyle = INK;
      g.beginPath();
      for (let i = 0; i <= 40; i++) { const t = i / 40, p = stem(t), q = stem(t + 0.01), d = Math.atan2(q[1] - p[1], q[0] - p[0]) + Math.PI / 2, r2 = 5.2 - 3.6 * t; g.lineTo(p[0] + Math.cos(d) * r2, p[1] + Math.sin(d) * r2); }
      for (let i = 40; i >= 0; i--) { const t = i / 40, p = stem(t), q = stem(t + 0.01), d = Math.atan2(q[1] - p[1], q[0] - p[0]) - Math.PI / 2, r2 = 5.2 - 3.6 * t; g.lineTo(p[0] + Math.cos(d) * r2, p[1] + Math.sin(d) * r2); }
      g.closePath(); g.fill();
      const leaf = (bx, by, ang, len, wid, sd) => {
        g.save(); g.translate(bx, by); g.rotate(ang); g.scale(1, sd);
        g.fillStyle = INK; g.beginPath(); g.moveTo(-len * 0.10, 0);
        g.bezierCurveTo(len * 0.02, -wid * 0.25, len * 0.10, -wid * 1.05, len * 0.42, -wid);
        g.bezierCurveTo(len * 0.70, -wid * 0.95, len * 0.86, -wid * 0.30, len, wid * 0.06);
        g.bezierCurveTo(len * 0.80, wid * 0.42, len * 0.62, wid * 0.86, len * 0.36, wid * 0.82);
        g.bezierCurveTo(len * 0.12, wid * 0.78, len * 0.02, wid * 0.22, -len * 0.10, 0);
        g.closePath(); g.fill();
        // midrib and veins cut out of the block: the paper shows
        g.globalCompositeOperation = 'source-over'; g.strokeStyle = PAPER2; g.fillStyle = PAPER2;
        g.beginPath(); g.moveTo(len * 0.06, -1.7); g.quadraticCurveTo(len * 0.5, -wid * 0.10, len * 0.90, wid * 0.03); g.quadraticCurveTo(len * 0.5, -wid * 0.10 + 2.2, len * 0.06, 1.7); g.closePath(); g.fill();
        for (let i = 0; i < 5; i++) {
          const x = len * (0.18 + 0.13 * i), yy = -wid * 0.09 * Math.sin(Math.PI * (0.18 + 0.13 * i));
          for (const s2 of [-1, 1]) {
            const reach = wid * (s2 < 0 ? 0.80 : 0.62) * Math.sin(Math.PI * Math.min(1, 0.30 + 0.16 * i + (s2 < 0 ? 0 : 0.1)));
            g.lineWidth = 2.1 - 0.2 * i; g.beginPath(); g.moveTo(x, yy + s2 * 2.5); g.quadraticCurveTo(x + len * 0.07, yy + s2 * reach * 0.6, x + len * 0.15, yy + s2 * reach); g.stroke();
          }
        }
        g.restore();
      };
      // [t on the stem, side, length, half width, angle away from the stem]
      const LV = [[0.17, -1, 0.44, 0.115, 0.95], [0.30, 1, 0.47, 0.125, 0.80], [0.47, -1, 0.45, 0.12, 0.92], [0.60, 1, 0.42, 0.11, 0.72], [0.75, -1, 0.36, 0.095, 0.85], [0.86, 1, 0.31, 0.082, 0.62]];
      for (const [t, sd, ln, wd, da] of LV) {
        const p = stem(t), q = stem(t + 0.02), dir = Math.atan2(q[1] - p[1], q[0] - p[0]);
        leaf(p[0], p[1], dir + sd * da, w * ln, w * wd, sd);
      }
      const tp = stem(0.985), tq = stem(1.0); leaf(tp[0], tp[1], Math.atan2(tq[1] - tp[1], tq[0] - tp[0]) - 0.12, w * 0.25, w * 0.066, 1);
      g.restore(); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    });

    // ---- 4. block print: a grid of stamped shapes, second colour slightly out of register
    region(0, 640, 576, 384, (w, h) => {
      g.fillStyle = '#ece5d5'; g.fillRect(0, 0, w, h);
      plate(13, 11, w - 26, h - 22, 0.04);
      const r = rng(905), cols = 6, rows = 4, mx = 34, my = 30, cw = (w - 2 * mx) / cols, ch = (h - 2 * my) / rows;
      const inks = ['#1b2230', '#1b2230', '#1b2230', '#a9502f', '#c2933f', '#2f4a44'];
      g.globalCompositeOperation = 'multiply';
      const shape = (kind, s, rot) => {
        g.rotate(rot * Math.PI / 2); g.beginPath();
        if (kind === 0) g.arc(0, 0, s, 0, Math.PI * 2);
        else if (kind === 1) { g.arc(0, s * 0.5, s, Math.PI, 2 * Math.PI); g.closePath(); }
        else if (kind === 2) { g.moveTo(-s, s); g.arc(-s, s, 2 * s, -Math.PI / 2, 0); g.closePath(); }
        else if (kind === 3) { g.moveTo(-s, s); g.lineTo(-s, 0); g.arc(0, 0, s, Math.PI, 2 * Math.PI); g.lineTo(s, s); g.closePath(); }
        else { g.moveTo(-s, -s * 0.36); g.lineTo(s, -s * 0.36); g.lineTo(s, s * 0.36); g.lineTo(-s, s * 0.36); g.closePath(); }
        g.fill();
      };
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const cx = mx + (i + 0.5) * cw, cy = my + (j + 0.5) * ch, s = Math.min(cw, ch) * 0.39;
        const kind = Math.floor(r() * 5), rot = Math.floor(r() * 4), col = inks[Math.floor(r() * inks.length)];
        const two = r() < 0.45;
        if (two) {
          g.save(); g.translate(cx + 4 + (r() - 0.5) * 3, cy + 3 + (r() - 0.5) * 3); g.globalAlpha = 0.85;
          g.fillStyle = col === '#c2933f' ? '#a9502f' : '#c2933f'; shape((kind + 1 + Math.floor(r() * 3)) % 5, s * 0.9, rot + 1); g.restore();
        }
        g.save(); g.translate(cx + (r() - 0.5) * 2.5, cy + (r() - 0.5) * 2.5); g.rotate((r() - 0.5) * 0.05); g.globalAlpha = 0.9 + 0.08 * r();
        g.fillStyle = col; shape(kind, s, rot); g.restore();
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    });

    // ---- hand-made finish over everything: slightly uneven ink edges, paper grain, roller mottle, fibres
    const im = g.getImageData(0, 0, S, S), d = im.data, src = new Uint8ClampedArray(d), rr = rng(5);
    const field = (cell) => {                                 // smooth random field with features of about `cell` pixels
      const n = Math.ceil(S / cell) + 2, a = new Float32Array(n * n); for (let i = 0; i < a.length; i++) a[i] = rr();
      return (x, y) => {
        const fx = x / cell, fy = y / cell, ix = fx | 0, iy = fy | 0; let ax = fx - ix, ay = fy - iy; ax = ax * ax * (3 - 2 * ax); ay = ay * ay * (3 - 2 * ay);
        const k = iy * n + ix; return (a[k] * (1 - ax) + a[k + 1] * ax) * (1 - ay) + (a[k + n] * (1 - ax) + a[k + n + 1] * ax) * ay;
      };
    };
    const wx1 = field(5), wy1 = field(5), wx2 = field(23), wy2 = field(23), g3 = field(2.6), g30 = field(37), gRoll = field(52), gSalt = field(1.7);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = (y * S + x) * 4;
      // wobble the drawing by about a pixel so no edge is ruler-straight or compass-perfect
      let sx = x + (wx1(x, y) - 0.5) * 1.3 + (wx2(x, y) - 0.5) * 2.0, sy = y + (wy1(x, y) - 0.5) * 1.3 + (wy2(x, y) - 0.5) * 2.0;
      sx = sx < 0 ? 0 : sx > S - 1.001 ? S - 1.001 : sx; sy = sy < 0 ? 0 : sy > S - 1.001 ? S - 1.001 : sy;
      const ix = sx | 0, iy = sy | 0, ax = sx - ix, ay = sy - iy, k0 = (iy * S + ix) * 4;
      const fine = rr(), c3 = g3(x, y), c30 = g30(x, y), roll = gRoll(x, y), salt = gSalt(x, y);
      let lum = 0; const px = [0, 0, 0];
      for (let q = 0; q < 3; q++) {
        px[q] = (src[k0 + q] * (1 - ax) + src[k0 + 4 + q] * ax) * (1 - ay) + (src[k0 + S * 4 + q] * (1 - ax) + src[k0 + S * 4 + 4 + q] * ax) * ay; lum += px[q];
      }
      lum /= 765;
      const inked = 1 - lum;
      // paper: fine tooth and a faint cloudiness; ink: uneven roller pressure and the paper's tooth showing through as pale flecks
      const m = 1 + (fine - 0.5) * 0.050 + (c3 - 0.5) * 0.045 + (c30 - 0.5) * 0.022;
      const fleck = Math.max(0, salt - 0.70) * Math.max(0, c3 - 0.35) * 260;
      const lift = inked * ((roll - 0.5) * 22 + (c3 - 0.5) * 10 + fleck * (0.5 + roll));
      for (let q = 0; q < 3; q++) d[k + q] = Math.max(0, Math.min(255, px[q] * m + lift));
    }
    g.putImageData(im, 0, 0);
    g.lineWidth = 0.7;
    for (let i = 0; i < 700; i++) {
      const x = rr() * S, y = rr() * S, a = rr() * 6.28, l = 3 + rr() * 11;
      g.strokeStyle = rr() < 0.5 ? 'rgba(120,105,80,0.09)' : 'rgba(255,252,240,0.11)';
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + 2, y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    return cv;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);

// GLSL sources.
(function (G) {
  'use strict';
  const LR = G.LR;
  const H = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2DArray;\n';

  const FSQ = H + `
out vec2 vUv;
void main(){ vec2 p = vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); vUv = p; gl_Position = vec4(p*2.0-1.0, 0.0, 1.0); }`;

  // ---- page (sRGB) -> small linear texture
  const LIN = H + `
uniform sampler2D uPage; in vec2 vUv; out vec4 o;
vec3 toLin(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(0.04045, c)); }
void main(){
  vec2 px = 1.0/vec2(textureSize(uPage,0));
  vec2 uv = vec2(vUv.x, 1.0-vUv.y);
  vec3 s = vec3(0.0);
  // 4x4 taps of a trilinear lookup: a decent box filter without mip dependence on gamma
  for(int j=0;j<4;j++) for(int i=0;i<4;i++){
    vec2 d = (vec2(float(i),float(j))-1.5) * uTap();
    s += toLin(texture(uPage, uv + d).rgb);
  }
  o = vec4(s/16.0, 1.0);
}`.replace('uTap()', 'vec2(1.0/2048.0, 1.0/1024.0)');

  // ---- node colours -> basis coefficients. One output texel per layer.
  const COEF = H + `
uniform sampler2D uLin;      // linear page, mip chain
uniform sampler2D uW;        // weights: x = node, y = layer
uniform ivec4 uInfo;         // nDirLayers, nDirNodesX, nDirNodesY, dirLod
uniform ivec4 uInfo2;        // nIndLayers, nIndNodesX, nIndNodesY, indLod
uniform float uGain;
in vec2 vUv; out vec4 o;
void main(){
  int k = int(gl_FragCoord.x);
  vec3 s = vec3(0.0);
  if (k < uInfo.x) {
    for (int y=0;y<uInfo.z;y++) for (int x=0;x<uInfo.y;x++) {
      vec3 c = texelFetch(uLin, ivec2(x, uInfo.z-1-y), uInfo.w).rgb;
      s += c * texelFetch(uW, ivec2(y*uInfo.y+x, k), 0).r;
    }
  } else {
    for (int y=0;y<uInfo2.z;y++) for (int x=0;x<uInfo2.y;x++) {
      vec3 c = texelFetch(uLin, ivec2(x, uInfo2.z-1-y), uInfo2.w).rgb;
      s += c * texelFetch(uW, ivec2(y*uInfo2.y+x, k), 0).r;
    }
  }
  o = vec4(s*uGain, 1.0);
}`;

  // ---- combine baked layers into the light map
  const COMBINE = H + `
uniform sampler2DArray uDir;   // R8 layers
uniform sampler2DArray uInd;   // RGB8 layers
uniform sampler2D uScale;      // per-texel log scale (R)
uniform sampler2D uAmb;        // night sky light, encoded
uniform sampler2D uCoef;       // per-layer RGB coefficients
uniform ivec2 uN;              // nDir, nInd
uniform vec4 uDec;             // scale decode: lo, range ; amb decode max, amb gain
in vec2 vUv; out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 e = vec3(0.0);
  for (int k=0;k<uN.x;k++) e += (texelFetch(uDir, ivec3(p,k), 0).r - 0.5) * texelFetch(uCoef, ivec2(k,0), 0).rgb;
  e = max(e, 0.0);
  vec3 ind = vec3(0.0);
  for (int k=0;k<uN.y;k++) ind += texelFetch(uInd, ivec3(p,k), 0).rgb * texelFetch(uCoef, ivec2(uN.x+k,0), 0).rgb;
  // bounce light: a little weaker and less saturated than the bake's bright paint gives, so the room keeps its falloff
  ind = mix(vec3(dot(ind, vec3(0.2126, 0.7152, 0.0722))), ind, 0.66) * 0.56;
  e += ind;
  float s = exp(uDec.x + uDec.y * texelFetch(uScale, p, 0).r);
  vec3 a = texelFetch(uAmb, p, 0).rgb; a = a*a*uDec.z*uDec.w;
  o = vec4(max(e, 0.0)*s + a, 1.0);
}`;

  // ---- scene
  const SCENE_VS = H + `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec2 aUv;
layout(location=3) in vec3 aTex; layout(location=4) in vec4 aCol; layout(location=5) in vec2 aKey;
uniform mat4 uVP; uniform sampler2D uKeys; uniform vec2 uJit;
out vec3 vPos; out vec3 vNor; out vec2 vUv; out vec3 vTex; out vec4 vCol; flat out float vFlags;
void main(){
  vec3 p = aPos;
  if (aKey.x > 0.5) p.y -= 0.0032 * texelFetch(uKeys, ivec2(int(aKey.x), 0), 0).r;
  vPos = p; vNor = aNor; vUv = aUv; vTex = aTex; vCol = aCol; vFlags = aKey.y;
  gl_Position = uVP * vec4(p, 1.0);
  gl_Position.xy += uJit * gl_Position.w;
}`;

  const SCENE_FS = H + `
in vec3 vPos; in vec3 vNor; in vec2 vUv; in vec3 vTex; in vec4 vCol; flat in float vFlags;
uniform sampler2D uLight, uNoise, uLin, uPage, uArt, uLegend, uGrain;
uniform vec4 uKb;
uniform vec3 uOccMin[12], uOccMax[12]; uniform int uOccN;
uniform vec3 uCam, uSO, uSU, uSV, uSN;
uniform float uExposure, uPreview, uTime, uDbg;
uniform vec4 uSky;
out vec4 o;
const float PI = 3.14159265;
vec3 toLin(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(0.04045, c)); }
vec4 nz(vec2 p){ return texture(uNoise, p); }
float fbm(vec2 p){ return nz(p).r*0.5 + nz(p*2.03+0.31).g*0.25 + nz(p*4.01+0.71).b*0.125 + nz(p*8.07+0.13).a*0.0625; }
// inverse of the display curve, so the monitor shows the page as authored
vec3 invTone(vec3 y){
  float l = dot(y, vec3(0.2126,0.7152,0.0722)); y = clamp(mix(vec3(l), y, 1.0/1.12), 0.0, 0.985);
  vec3 x = y;                                   // undo the contrast curve: three Newton steps
  for (int i = 0; i < 3; i++) { vec3 f = mix(x, x*x*(3.0-2.0*x), 0.38) - y; vec3 df = 0.62 + 0.38*6.0*x*(1.0-x); x = clamp(x - f/df, 0.0, 0.985); }
  x = 18.0*(-(1.0-x) + sqrt((1.0-x)*(1.0-x) + x/9.0));          // undo the shoulder
  return 0.5*(x + sqrt(x*x + 4.0*x*0.035));                       // undo the toe
}
// what is outside the window, as display colour: deep blue, a few stars, a far-off row of lights
vec3 h3(vec2 p){ vec3 q = fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973)); q += dot(q, q.yxz+33.33); return fract((q.xxy+q.yzz)*q.zyx); }
vec3 nightSky(vec3 d){
  float el = d.y / max(length(d.xz), 1e-3), az = atan(d.z, -d.x);
  vec3 c = mix(vec3(0.018,0.026,0.052), vec3(0.002,0.004,0.016), smoothstep(-0.05, 0.6, el));
  c += vec3(0.070,0.040,0.018) * exp(-max(el + 0.02, 0.0)*10.0) * 0.55;                 // glow of a town over the horizon
  vec2 g = vec2(az, el) * 34.0; vec2 id = floor(g); vec2 f = fract(g) - 0.5; vec3 r = h3(id);
  float st = smoothstep(0.05, 0.0, length(f - (r.xy - 0.5)*0.7)) * step(0.86, r.z) * (0.3 + 0.7*fract(r.z*37.0)) * smoothstep(0.10, 0.3, el);
  c += vec3(0.85,0.9,1.0) * st * 0.35;
  // rooftops against the glow, and a scatter of far lights, soft as through a wet pane
  float col = az*46.0; vec3 hb = h3(vec2(floor(col), 3.0)), hb2 = h3(vec2(floor(col*0.37), 5.0));
  float roof = -0.075 + 0.05*hb.x*hb.x + 0.035*hb2.y;
  float land = smoothstep(roof + 0.004, roof - 0.004, el);
  c = mix(c, vec3(0.0035,0.0045,0.008), land);
  vec2 q = vec2(az, el) * 70.0; vec2 qi = floor(q); vec3 lr = h3(qi + 11.0);
  vec2 lp = fract(q) - 0.5 - (lr.xy - 0.5)*0.6;
  float on = step(0.90, lr.z) * step(el, roof - 0.004) * step(-0.17, el);
  float rad = 0.05 + 0.06*fract(lr.z*91.0);
  c += mix(vec3(1.0,0.66,0.34), vec3(0.72,0.86,1.0), step(0.78, fract(lr.z*53.0))) * on * exp(-dot(lp,lp)/(rad*rad)) * (0.25 + 0.5*fract(lr.z*17.0));
  return c * uSky.x;
}
vec3 screenRefl(vec3 P, vec3 R, float rough, float spread, out float cov){
  cov = 0.0;
  float dn = dot(R, uSN); if (dn > -1e-3) return vec3(0.0);
  float t = dot(uSO - P, uSN) / dn; if (t <= 1e-4) return vec3(0.0);
  vec3 h = P + R*t - uSO;
  vec2 uv = vec2(dot(h,uSU)/dot(uSU,uSU), dot(h,uSV)/dot(uSV,uSV));
  float rad = (t * (rough*rough*0.9 + 0.0015 + spread)) / length(uSU);  // blur radius in screen widths
  vec2 r2 = vec2(rad, rad*length(uSU)/length(uSV));
  vec2 d = max(-uv, uv-1.0);
  // how much of the blur kernel falls on the screen (box against box), so wide lobes lose energy as they should
  vec2 c = clamp((min(uv + r2, 1.0) - max(uv - r2, 0.0)) / (2.0*r2), 0.0, 1.0);
  cov = c.x*c.y;
  if (cov <= 0.0) return vec3(0.0);
  float lod = clamp(log2(max(rad*512.0*1.6, 1.0)), 0.0, 8.0);
  vec2 q = clamp(uv, r2*0.5, 1.0-r2*0.5);
  // five overlapping taps: one mip tap alone shows its square texels in a wide reflection
  vec2 o = r2*0.55, qq = vec2(q.x, 1.0-q.y); float l2 = max(lod - 0.6, 0.0);
  vec3 acc = textureLod(uLin, qq, l2).rgb*0.28
    + (textureLod(uLin, clamp(qq + vec2( o.x,  o.y*0.45), 0.0, 1.0), l2).rgb + textureLod(uLin, clamp(qq + vec2(-o.x, -o.y*0.45), 0.0, 1.0), l2).rgb
     + textureLod(uLin, clamp(qq + vec2(-o.x*0.45,  o.y), 0.0, 1.0), l2).rgb + textureLod(uLin, clamp(qq + vec2( o.x*0.45, -o.y), 0.0, 1.0), l2).rgb)*0.18;
  return acc * cov * (-dn);
}

void shade(){
  int kind = int(vCol.a + 0.5);
  vec3 N = normalize(vNor);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCam - vPos);
  vec3 alb = vCol.rgb; float rough = 0.6; float F0 = 0.04; float metal = 0.0; float specScale = 1.0;
  vec3 T = vTex; float bumpH = 0.0, bumpA = 0.0;

  if (kind == 9) {            // the monitor: show the page as authored, whatever the exposure
    vec3 h = vPos - uSO; vec2 uv = vec2(dot(h,uSU)/dot(uSU,uSU), dot(h,uSV)/dot(uSV,uSV));
    vec3 c = toLin(texture(uPage, uv).rgb);
    // faint black level and angle falloff of an LCD
    float nv = max(dot(N,V), 0.0);
    c = c * mix(0.55, 1.0, smoothstep(0.0, 0.7, nv)) + vec3(0.0022, 0.0024, 0.0030);
    // the glass in front of the panel: a faint, soft picture of the lit desk below, stronger at a glancing view
    vec3 Rg = reflect(-V, N); float fr = 0.04 + 0.96*pow(1.0 - nv, 5.0);
    vec3 avg = textureLod(uLin, vec2(0.5), 7.0).rgb;
    c += avg * fr * (0.10 + 0.55*smoothstep(0.15, -0.5, Rg.y)) * (0.35 + 0.65*(1.0 - uv.y));
    o = vec4(invTone(c) / uExposure, 1.0);
    if (uPreview > 0.5) o = vec4(c, 1.0);
    return;
  }
  if (kind == 17) {           // night sky outside the window
    vec3 c = nightSky(normalize(vPos - uCam));
    o = vec4(invTone(c) / uExposure, 1.0); if (uPreview > 0.5) o = vec4(c*8.0, 1.0); return;
  }

  if (kind == 1) {            // wood: grain runs along T.x
    vec2 w = vec2(T.x, T.z + T.y*0.73);
    vec4 g1 = texture(uGrain, w*9.0), g2 = texture(uGrain, w*vec2(2.3, 3.1) + 0.37);
    float fig = fbm(vec2(w.x*0.5, w.y*1.6));
    float rings = w.y*26.0 + (g2.b - 0.5)*10.0 + fig*6.0; float rg = fract(rings);
    float late = smoothstep(0.40, 0.90, rg) * (1.0 - smoothstep(0.93, 1.0, rg));
    float pore = smoothstep(0.56, 0.78, g1.r) * (0.35 + 0.65*late);
    alb *= mix(0.90, 1.07, g1.g) * mix(0.90, 1.08, g2.g) * mix(1.0, 0.76, late*0.7) * mix(1.0, 0.58, pore*0.6) * mix(0.90, 1.09, fig);
    vec4 g3 = texture(uGrain, w*23.0 + 0.61);
    alb *= mix(1.0, 0.80, smoothstep(0.55, 0.80, g3.r)*0.7) * mix(0.96, 1.04, g3.a);
    vec4 g4 = texture(uGrain, w*vec2(47.0, 61.0) + 0.13);
    float fineP = smoothstep(0.58, 0.84, g4.r);
    alb *= mix(1.0, 0.74, fineP*0.55);
    bumpH = -(pore*0.6 + smoothstep(0.55, 0.80, g3.r)*0.5 + fineP*0.35) + late*0.25; bumpA = 0.00006;
    rough = 0.27 + 0.06*g2.g; specScale = 0.62 - 0.25*pore - 0.15*smoothstep(0.55, 0.80, g3.r);
  } else if (kind == 2) {     // floor planks, running along T.z
    float pw = 0.14; float row = floor(T.x/pw); float off = fract(sin(row*12.9898)*43758.5453);
    float along = T.z/1.6 + off; float seg = floor(along);
    float id = fract(sin((row*7.13+seg*3.71))*9173.31);
    vec2 w = vec2(T.z + id*3.1, T.x + id*1.7);
    vec4 g1 = texture(uGrain, w*7.0), g2 = texture(uGrain, w*vec2(1.9, 2.6) + 0.21);
    float fig = fbm(vec2(w.x*0.45, w.y*1.5));
    float rg = fract(w.y*22.0 + (g2.b - 0.5)*10.0 + fig*6.0);
    float late = smoothstep(0.40, 0.90, rg) * (1.0 - smoothstep(0.93, 1.0, rg));
    float pore = smoothstep(0.56, 0.78, g1.r) * (0.35 + 0.65*late);
    alb *= mix(0.88, 1.08, g1.g) * mix(0.90, 1.08, g2.g) * mix(1.0, 0.74, late*0.7) * mix(1.0, 0.6, pore*0.6) * mix(0.78, 1.18, id) * mix(0.90, 1.08, fig);
    float gx = abs(fract(T.x/pw)-0.5)*pw, gz = abs(fract(along)-0.5)*1.6;
    float gap = min(smoothstep(pw*0.5-0.0010, pw*0.5-0.0028, gx), smoothstep(0.8-0.0010, 0.8-0.0028, gz));
    alb *= mix(0.30, 1.0, gap);
    rough = 0.34; specScale = (1.0 - 0.35*pore - 0.15*late) * gap;
  } else if (kind == 13) {    // painted plaster
    float f = fbm(T.xy*1.3 + T.zx*1.1); float fine = nz((T.xy+T.zy)*23.0).r;
    alb *= mix(0.975, 1.02, f) * mix(0.99, 1.01, fine);
    rough = 0.9; specScale = 0.25;
  } else if (kind == 0) {     // satin paint
    rough = 0.5; specScale = 0.6;
  } else if (kind == 3) {     // plastic
    float fine = nz((T.xy+T.yz)*60.0).r; rough = 0.36 + 0.08*fine;
  } else if (kind == 12) {    // rubber, soft touch
    rough = 0.75; specScale = 0.5;
  } else if (kind == 16) {    // key caps
    float fine = nz((T.xz)*90.0).r; rough = 0.46 + 0.1*fine;
    float la = texture(uLegend, (T.xz - uKb.xy)*uKb.zw, -0.9).r, lw = clamp(fwidth(la)*0.8, 0.03, 0.22);
    float lg = smoothstep(0.40 - lw, 0.40 + lw, la) * smoothstep(0.86, 0.97, N.y);
    alb = mix(alb, dot(alb, vec3(0.333)) > 0.2 ? alb*0.09 : vec3(0.58, 0.60, 0.62), lg);
  } else if (kind == 4) {     // metal
    metal = 1.0; float fine = nz(vec2(T.x*4.0, T.y*220.0 + T.z*220.0)).r; rough = 0.30 + 0.12*fine;
    alb = max(alb, vec3(0.02));
  } else if (kind == 5 || kind == 14) {   // fabric, rug: irregular threads rather than a printed grid
    vec2 g = T.xz + T.y*vec2(0.71, 0.37);
    float k = kind == 14 ? 0.45 : 1.0;
    float warpT = nz(vec2(g.x*30.0*k, g.y*1.7*k)).r, weftT = nz(vec2(g.x*1.7*k, g.y*30.0*k)).g;
    float slub = nz(g*2.6*k).b, f = fbm(g*1.3);
    alb *= mix(0.80, 1.14, 0.5*(warpT + weftT)) * mix(0.90, 1.08, slub) * mix(0.90, 1.07, f);
    rough = 0.95; specScale = 0.12;
  } else if (kind == 6) {     // glazed ceramic
    rough = 0.12; F0 = 0.05;
  } else if (kind == 7) {     // paper, card
    float f = nz((T.xy+T.zx)*14.0).r; alb *= mix(0.95, 1.03, f); rough = 0.8; specScale = 0.3;
  } else if (kind == 8) {     // leaf
    float vein = abs(fract(T.y*14.0 + abs(T.x)*6.0)-0.5);
    float mid = smoothstep(0.012, 0.0, abs(T.x));
    alb *= mix(1.0, 1.25, smoothstep(0.08,0.0,vein)*0.5 + mid) * mix(0.8, 1.1, fbm(T.xy*3.0));
    rough = 0.38; F0 = 0.045;
  } else if (kind == 10) {    // framed picture
    alb = toLin(texture(uArt, T.xy).rgb); rough = 0.7; specScale = 0.4;
  } else if (kind == 15) {    // soil
    float f = nz(T.xz*40.0).r; alb *= mix(0.5, 1.3, f); rough = 1.0; specScale = 0.0;
  } else if (kind == 11) {    // window glass
    rough = 0.02; alb = vec3(0.0); F0 = 0.06;
  }

  if (bumpA > 0.0) {          // fine relief from a height value: only the sheen sees it, the baked light does not
    vec3 dpx = dFdx(vPos), dpy = dFdy(vPos); float hx = dFdx(bumpH), hy = dFdy(bumpH);
    vec3 r1 = cross(dpy, N), r2 = cross(N, dpx); float det = dot(dpx, r1);
    vec3 nb = abs(det)*N - sign(det)*(hx*r1 + hy*r2)*bumpA;
    if (dot(nb, nb) > 0.0) N = normalize(mix(N, normalize(nb), 0.85));
  }
  if (uPreview > 0.5) {
    float l = 0.25 + 0.75*max(dot(N, V), 0.0);
    o = vec4(alb*l*1.6 + (metal>0.5?0.05:0.0), 1.0); return;
  }

  // geometric highlight anti-aliasing: tiny rounded edges would otherwise sparkle
  // a bevel narrower than a pixel reflects a whole sweep of directions: spread the lookup by that sweep
  float spread; { vec3 dx = dFdx(N), dy = dFdy(N); spread = min(2.0*sqrt(dot(dx,dx) + dot(dy,dy)), 2.0); }
  vec3 E = texture(uLight, vUv).rgb;
  {  // the thin lip between bezel and panel sits too close to the screen for the baked cells: give it a plain local glow
    vec3 hs = vPos - uSO; vec2 suv = vec2(dot(hs,uSU)/dot(uSU,uSU), dot(hs,uSV)/dot(uSV,uSV));
    if (abs(dot(hs, uSN)) < 0.03 && all(greaterThan(suv, vec2(-0.08))) && all(lessThan(suv, vec2(1.08)))) {
      float inner = 1.0 - abs(dot(N, uSN));
      vec3 loc = textureLod(uLin, vec2(clamp(suv.x, 0.0, 1.0), 1.0 - clamp(suv.y, 0.0, 1.0)), 4.6).rgb;
      E = mix(vec3(0.0015), loc*0.004, inner); specScale = 0.0;   // the baked value here can be anything, so it is not used at all
      if (uDbg > 2.5) { o = vec4(vec3(1.0, 0.0, 1.0)/uExposure, 1.0); return; }
    }
  }
  vec3 Lenv = E / PI;
  vec3 col = (1.0-metal) * alb * Lenv;

  // glossy response to the monitor, and a rough stand-in for everything else
  float nv = clamp(dot(N,V), 0.0, 1.0);
  vec3 f0 = mix(vec3(F0), alb, metal);
  vec3 F = f0 + (max(vec3(1.0-rough), f0) - f0) * pow(1.0-nv, 5.0);
  vec3 R = reflect(-V, N);
  float cov;
  vec3 sr = screenRefl(vPos, R, rough, spread, cov);
  if (cov > 0.0) {            // things standing on the desk hide the screen's reflection behind them
    float vis = 1.0; vec3 inv = 1.0 / (R + vec3(equal(R, vec3(0.0)))*1e-6);
    for (int i = 0; i < 12; i++) {
      if (i >= uOccN) break;
      vec3 lo = uOccMin[i], hi = uOccMax[i];
      if (all(greaterThan(vPos, lo - 0.0015)) && all(lessThan(vPos, hi + 0.0015))) continue;   // the thing itself
      vec3 t0 = (lo - vPos)*inv, t1 = (hi - vPos)*inv, ta = min(t0, t1), tb = max(t0, t1);
      float pen = min(min(tb.x, tb.y), tb.z) - max(max(max(ta.x, ta.y), ta.z), 0.0);
      vis *= 1.0 - smoothstep(0.0, 0.015 + rough*0.12, pen);
    }
    sr *= vis;
  }
  // do not reflect the screen from surfaces that the screen light barely reaches
  // an edge whose normal turns a long way inside one pixel cannot be resolved: let its glint go instead of letting it crawl
  float glint = 1.0 - smoothstep(0.18, 0.75, spread);
  vec3 spec = F * specScale * glint * (sr + Lenv * (1.0-cov) * (metal>0.5 ? 1.0 : 0.6*(1.0-rough)));
  if (uDbg > 1.5) col = spec; else if (uDbg < 0.5) col += spec;
  if (kind == 11) {           // window pane: the night outside plus what the glass reflects
    vec3 c = nightSky(-V);
    o = vec4(invTone(c) / uExposure + F * sr, 1.0); return;
  }
  o = vec4(col, 1.0);
}
// colours are compressed before the multisample resolve and expanded after it, so that one very bright
// sample on a thin edge cannot outweigh its neighbours (which shows as dotted edges)
void main(){ shade(); o.rgb = max(o.rgb, 0.0); if (uPreview < 0.5) o.rgb /= (1.0 + uExposure*max(o.r, max(o.g, o.b))); o.a = length(vPos - uCam); }`;

  const EXPAND = H + `
uniform sampler2D uTex; uniform float uExposure; in vec2 vUv; out vec4 o;
void main(){ vec4 c = texture(uTex, vUv); c.rgb /= max(1.0 - uExposure*max(c.r, max(c.g, c.b)), 0.004); o = c; }`;

  // ---- post
  const DOWN = H + `
uniform sampler2D uTex; uniform vec2 uPx; uniform float uFirst; in vec2 vUv; out vec4 o;
void main(){
  vec3 a = texture(uTex, vUv + uPx*vec2(-1.0,-1.0)).rgb, b = texture(uTex, vUv + uPx*vec2(1.0,-1.0)).rgb;
  vec3 c = texture(uTex, vUv + uPx*vec2(-1.0,1.0)).rgb, d = texture(uTex, vUv + uPx*vec2(1.0,1.0)).rgb;
  vec3 e = texture(uTex, vUv).rgb;
  vec3 s = (a+b+c+d)*0.2 + e*0.2;
  if (uFirst > 0.5) s = min(s, vec3(40.0));
  o = vec4(s, 1.0);
}`;
  const UP = H + `
uniform sampler2D uTex; uniform vec2 uPx; in vec2 vUv; out vec4 o;
void main(){
  vec3 s = texture(uTex, vUv).rgb*4.0;
  s += (texture(uTex, vUv+uPx*vec2(1.0,0.0)).rgb + texture(uTex, vUv+uPx*vec2(-1.0,0.0)).rgb + texture(uTex, vUv+uPx*vec2(0.0,1.0)).rgb + texture(uTex, vUv+uPx*vec2(0.0,-1.0)).rgb)*2.0;
  s += texture(uTex, vUv+uPx*vec2(1.0,1.0)).rgb + texture(uTex, vUv+uPx*vec2(-1.0,1.0)).rgb + texture(uTex, vUv+uPx*vec2(1.0,-1.0)).rgb + texture(uTex, vUv+uPx*vec2(-1.0,-1.0)).rgb;
  o = vec4(s/16.0, 1.0);
}`;
  const DOF = H + `
uniform sampler2D uTex; uniform vec2 uPx; uniform vec3 uDof;   // focus distance, aperture (px), largest blur (px)
in vec2 vUv; out vec4 o;
float cocOf(float d){ return clamp(uDof.y * abs(d - uDof.x) / max(d, 0.05), 0.0, uDof.z); }
void main(){
  vec4 c0 = texture(uTex, vUv); float coc0 = cocOf(c0.a);
  vec3 acc = c0.rgb; float ws = 1.0;
  for (int i = 1; i < 32; i++) {
    float r = sqrt(float(i)/32.0) * uDof.z, a = float(i)*2.39996;
    vec4 sm = texture(uTex, vUv + vec2(cos(a), sin(a))*r*uPx);
    float cs = cocOf(sm.a);
    if (sm.a > c0.a + 0.03) cs = min(cs, coc0);          // what is behind must not smear over what is sharp in front
    float w = smoothstep(r - 1.0, r + 1.0, cs);
    acc += min(sm.rgb, vec3(60.0)) * w; ws += w;
  }
  o = vec4(acc/ws, coc0);
}`;
  const POST = H + `
uniform sampler2D uTex, uBloom, uDofTex; uniform float uExposure, uTime, uBloomK, uPreview, uDofOn; uniform vec2 uRes;
in vec2 vUv; out vec4 o;
vec3 tone(vec3 x){ x = max(x, 0.0); x = x*x/(x+0.035); return min(x*(1.0 + x/36.0)/(1.0 + x), 1.0); }
vec3 toSrgb(vec3 c){ return mix(c*12.92, 1.055*pow(c, vec3(1.0/2.4))-0.055, step(0.0031308, c)); }
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx)*0.1031); q += dot(q, q.yzx+33.33); return fract((q.x+q.y)*q.z); }
void main(){
  vec3 c = texture(uTex, vUv).rgb;
  if (uPreview > 0.5) { o = vec4(toSrgb(c), 1.0); return; }
  if (uDofOn > 0.5) { vec4 d = texture(uDofTex, vUv); c = mix(c, d.rgb, smoothstep(0.7, 2.6, d.a)); }
  vec3 b = texture(uBloom, vUv).rgb;
  c += b * uBloomK;
  c *= uExposure;
  vec2 q = vUv-0.5; float vig = 1.0 - dot(q,q)*0.55;
  c *= vig;
  c = tone(c);
  // print-like contrast and a little more colour
  c = mix(c, c*c*(3.0-2.0*c), 0.38);
  float l = dot(c, vec3(0.2126,0.7152,0.0722)); c = max(mix(vec3(l), c, 1.12), 0.0);
  // a touch of sensor grain, stronger in the dark
  float g = hash(gl_FragCoord.xy + fract(uTime)*vec2(113.0, 71.0)) - 0.5;
  c = toSrgb(c);
  c += g * mix(0.022, 0.006, dot(c, vec3(0.333)));
  o = vec4(c, 1.0);
}`;

  LR.GLSL = { FSQ, LIN, COEF, COMBINE, SCENE_VS, SCENE_FS, EXPAND, DOWN, UP, DOF, POST };
})(typeof globalThis !== 'undefined' ? globalThis : this);
