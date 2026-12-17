// Background for the content pages: deep space, like a map of word embeddings drawn as a starfield.
// Star clusters sit to either side of the text, each with a faint nebula, constellation lines and the names
// of tools floating in it. Twinkling field stars fill the rest. Scrolling
// flies the camera forward through the clusters, so the one beside what you're reading lights up.
// Pages pick their clusters with <body data-latent="...">. Plain WebGL2, no libraries. Without WebGL2 the
// page keeps its plain background; with reduced motion the picture stays still.
(function () {
  if (!window.WebGL2RenderingContext) return;
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Each cluster: a colour and the words that float in it, in page order. Colours match --c1 to --c5 in style.css.
  var COLORS = [[.30, .62, .52], [.95, .78, .50], [.50, .70, 1.0], [1.0, .52, .40], [.78, .95, .66]];
  var WORDS = {
    about: [["python", "sql", "data", "engineer"], ["airflow", "kafka", "elasticsearch", "grafana"], ["gaia", "sre", "ansible", "openshift"], ["moat", "buffett", "streamlit"], ["glove", "pca", "vector", "token"]],
    projects: [["python", "streamlit", "pandas", "yfinance", "sec edgar", "dcf"], ["gensim", "scikit-learn", "glove", "pca", "vector"], ["gaia", "ansible", "iis", "windows", "sre"], ["apriori", "k-means", "python", "cholesterol"]],
    experience: [["snowflake", "airflow", "openshift", "ansible", "kubernetes", "github actions"], ["kafka", "logstash", "kibana", "dynatrace", "servicenow"], ["magicinfo", "signage", "design docs"], ["code", "camp", "debug"], ["tmu", "java", "c", "sql"]],
    moat: [["moat", "roe", "debt", "margin"], ["buffett", "pricing", "power", "safety"], ["s&p 500", "tsx", "sector"], ["edgar", "yahoo", "finviz", "median"]]
  };
  var words = WORDS[document.body.getAttribute("data-latent")] || WORDS.about;
  var N = words.length, GAP = 11, SPAN = (N - 1) * GAP + 6;

  var gc = document.createElement("canvas"), tc = document.createElement("canvas");
  gc.className = tc.className = "latent";
  gc.setAttribute("aria-hidden", "true"); tc.setAttribute("aria-hidden", "true");
  var gl = gc.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return;
  var ctx = tc.getContext("2d");
  document.body.prepend(gc, tc);
  document.documentElement.classList.add("has-latent");

  // ---- the cloud ----
  var seed = 11;
  function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  function gauss() { return (rnd() + rnd() + rnd() + rnd() - 2) * 1.2; }
  var centers = [];
  for (var i = 0; i < N; i++) centers.push([(i % 2 ? 1 : -1) * (5.6 + rnd() * 1.4), (rnd() - .5) * 2.6, -4 - i * GAP]);

  var pts = [];   // x, y, z, cluster, size
  centers.forEach(function (c, k) {
    for (var j = 0; j < 700; j++) pts.push(c[0] + gauss() * 2.3, c[1] + gauss() * 1.8, c[2] + gauss() * 2.4, k, rnd());
  });
  centers.forEach(function (c, k) {   // haze: size 2 marks them for the shader
    for (var j = 0; j < 7; j++) pts.push(c[0] + gauss() * 1.2, c[1] + gauss() * 1, c[2] + gauss() * 1.2, k, 2);
  });
  for (var j = 0; j < 5200; j++) pts.push((rnd() - .5) * 60, (rnd() - .5) * 34, 9 - rnd() * (SPAN + 40), -1, rnd());   // field stars
  var lines = [];   // constellation lines: each star joined to its nearest neighbour
  centers.forEach(function (c) {
    var p = [];
    for (var j = 0; j < 40; j++) p.push([c[0] + gauss() * 2, c[1] + gauss() * 1.5, c[2] + gauss() * 2]);
    p.forEach(function (a, ia) {
      var best = null, bd = 1e9;
      p.forEach(function (b, ib) { if (ib > ia) { var d = (a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2]); if (d < bd) { bd = d; best = b; } } });
      if (best) lines.push(a[0], a[1], a[2], best[0], best[1], best[2]);
    });
  });
  var labels = [];
  words.forEach(function (ws, k) {
    ws.forEach(function (w) {
      var c = centers[k], p;
      do { p = [c[0] + gauss() * 2.4, c[1] + gauss() * 1.9, c[2] + gauss() * 2.2]; } while (Math.abs(p[0]) < 3);
      labels.push({ w: w, k: k, p: p });
    });
  });

  // ---- shaders ----
  function prog(vs, fs) {
    function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, "#version 300 es\nprecision highp float;\n" + src); gl.compileShader(s); return s; }
    var p = gl.createProgram();
    var v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && /[?&]debug/.test(location.search))
      console.warn("latent shader", gl.getShaderInfoLog(v), gl.getShaderInfoLog(f), gl.getProgramInfoLog(p));
    return p;
  }
  var COMMON = "uniform mat4 vp;uniform vec3 eye;uniform float time,dpr;uniform vec3 cp[5],cc[5];uniform float act[5];\n";
  var pointProg = prog(COMMON +
    "in vec3 pos;in float cl,sz;out vec3 vC;out float vH;\n" +
    "void main(){vec3 p=pos+vec3(sin(time*.2+sz*30.),cos(time*.17+sz*20.),sin(time*.13+sz*9.))*.04;\n" +
    " vec4 c4=vp*vec4(p,1.);gl_Position=c4;float depth=max(c4.w,.5);\n" +
    " float fog=exp(-max(depth-5.,0.)*.045);vH=0.;\n" +
    // nebula: large, faint points in the cluster's colour
    " if(sz>1.5){int k=int(cl);vH=1.;vC=cc[k]*(.011+.038*act[k])*fog;gl_PointSize=min(560.,210.*dpr*(9./depth));return;}\n" +
    " float h=fract(sz*137.31),tw=.65+.35*sin(time*(1.2+h*2.6)+sz*80.);\n" +
    " vec3 tint=h<.22?vec3(1.,.8,.6):h<.68?vec3(.93,.95,1.):vec3(.68,.8,1.);\n" +
    // field stars: mostly faint, a few bright, all twinkling
    " if(cl<-.5){vC=tint*(.012+1.4*pow(sz,12.))*tw*(.35+.65*fog);gl_PointSize=(1.3+3.4*pow(sz,5.))*dpr;return;}\n" +
    // cluster stars: tinted by their cluster, brighter while it is the one beside the text
    " int k=int(cl);\n" +
    " vC=mix(tint,cc[k],.45)*(.05+1.6*pow(sz,5.))*(.45+1.3*act[k])*tw*fog;\n" +
    " gl_PointSize=(1.5+4.2*pow(sz,3.))*dpr*clamp(9./depth,.6,2.2);}",
    "in vec3 vC;in float vH;out vec4 o;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;\n" +
    " float a=vH>.5?exp(-d*d*4.)*(1.-d):exp(-d*d*6.)+.18*exp(-d*d*1.5);\n" +
    " o=vec4(pow(vC*a,vec3(1./2.2)),1.);}");   // light is added up in linear terms, shown in sRGB
  var lineProg = prog(COMMON +
    "in vec3 pos;out float f;void main(){vec4 c4=vp*vec4(pos,1.);gl_Position=c4;f=exp(-max(c4.w-5.,0.)*.06);}",
    "in float f;out vec4 o;void main(){o=vec4(pow(vec3(.012,.015,.026)*f,vec3(1./2.2)),1.);}");

  function buffer(data, p, attrs, stride) {
    var vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    var off = 0;
    attrs.forEach(function (a) {
      var loc = gl.getAttribLocation(p, a[0]);
      if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, a[1], gl.FLOAT, false, stride * 4, off * 4); }
      off += a[1];
    });
    return vao;
  }
  var pointVao = buffer(pts, pointProg, [["pos", 3], ["cl", 1], ["sz", 1]], 5);
  var lineVao = buffer(lines, lineProg, [["pos", 3]], 3);
  var cp = [], cc = [];
  for (var i = 0; i < 5; i++) { var c = centers[i] || [0, 0, 999]; cp.push(c[0], c[1], c[2]); cc.push.apply(cc, COLORS[i]); }

  // ---- camera and drawing ----
  var W = 0, H = 0, DPR = 1, act = [0, 0, 0, 0, 0], camZ = null;
  function size() {
    DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    W = innerWidth; H = innerHeight;
    gc.width = tc.width = Math.round(W * DPR); gc.height = tc.height = Math.round(H * DPR);
    draw(performance.now() / 1000);
  }
  function progress() { var m = document.documentElement.scrollHeight - innerHeight; return m > 0 ? Math.min(1, Math.max(0, scrollY / m)) : 0; }
  function matrices(eye, t) {
    var asp = W / H, f = 1 / Math.tan(25 * Math.PI / 180), n = .1, fa = 200;
    var yaw = reduce ? 0 : .05 * Math.sin(t * .11), pitch = reduce ? 0 : .03 * Math.sin(t * .07);
    // view looking down -z, turned slightly by yaw and pitch
    var cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch);
    var r = [cy, 0, -sy], u = [sy * sx, cx, cy * sx], b = [sy * cx, -sx, cy * cx];   // right, up, back
    var view = [r[0], u[0], b[0], 0, r[1], u[1], b[1], 0, r[2], u[2], b[2], 0,
      -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]), -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]), -(b[0] * eye[0] + b[1] * eye[1] + b[2] * eye[2]), 1];
    var proj = [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (fa + n) / (n - fa), -1, 0, 0, 2 * fa * n / (n - fa), 0];
    var m = new Array(16);
    for (var c = 0; c < 4; c++) for (var row = 0; row < 4; row++) {
      var s = 0; for (var k = 0; k < 4; k++) s += proj[k * 4 + row] * view[c * 4 + k]; m[c * 4 + row] = s;
    }
    return m;
  }
  function draw(t) {
    // the camera eases toward the point that matches how far down the page you are
    var goal = reduce ? 6 : 6 - progress() * SPAN;
    camZ = camZ === null || reduce ? goal : camZ + (goal - camZ) * .08;
    var eye = [0, 0, camZ];
    var vp = matrices(eye, t);
    for (var i = 0; i < 5; i++) {
      var c = centers[i]; var target = c ? Math.exp(-Math.pow(c[2] - (camZ - 9), 2) / 50) : 0;
      act[i] += (target - act[i]) * (reduce ? 1 : .08);
    }
    gl.viewport(0, 0, gc.width, gc.height);
    gl.clearColor(.02, .027, .047, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    [lineProg, pointProg].forEach(function (p) {
      gl.useProgram(p);
      gl.uniformMatrix4fv(gl.getUniformLocation(p, "vp"), false, vp);
      gl.uniform1f(gl.getUniformLocation(p, "time"), reduce ? 0 : t);
      gl.uniform1f(gl.getUniformLocation(p, "dpr"), DPR);
      gl.uniform3fv(gl.getUniformLocation(p, "cp"), cp);
      gl.uniform3fv(gl.getUniformLocation(p, "cc"), cc);
      gl.uniform1fv(gl.getUniformLocation(p, "act"), act);
    });
    gl.useProgram(lineProg); gl.bindVertexArray(lineVao); gl.drawArrays(gl.LINES, 0, lines.length / 3);
    gl.useProgram(pointProg); gl.bindVertexArray(pointVao); gl.drawArrays(gl.POINTS, 0, pts.length / 5);

    // the words, drawn on a 2D canvas on top
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    labels.forEach(function (l) {
      var p = l.p, x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12], y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13], w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
      if (w < .8) return;
      var sx = (x / w * .5 + .5) * W, sy = (.5 - y / w * .5) * H;
      var a = (.16 + .5 * act[l.k]) * Math.exp(-Math.max(w - 5, 0) * .06) * Math.min(1, (w - .8) / 2);
      if (a < .02) return;
      var c = COLORS[l.k];
      ctx.font = "500 " + Math.max(10, Math.min(30, 150 / w)).toFixed(1) + "px 'Instrument Sans', system-ui, sans-serif";
      ctx.fillStyle = "rgba(" + Math.round(175 + 80 * c[0]) + "," + Math.round(175 + 80 * c[1]) + "," + Math.round(175 + 80 * c[2]) + "," + a.toFixed(3) + ")";
      ctx.fillText(l.w, sx, sy);
    });
  }

  // ---- loop: about 30 frames a second, only while the page is visible ----
  var last = 0;
  function loop(now) {
    if (now - last > 30) { last = now; draw(now / 1000); }
    requestAnimationFrame(loop);
  }
  addEventListener("resize", size);
  size();
  if (!reduce) requestAnimationFrame(loop);
  if (document.fonts) document.fonts.ready.then(function () { draw(performance.now() / 1000); });
})();
