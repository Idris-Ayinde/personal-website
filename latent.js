// Background for the content pages: deep space, like a map of word embeddings drawn as a starfield.
// Star clusters sit to either side of the text, each inside a nebula, with the names of tools wired into a small
// network whose edges carry pulses of light, like data moving through pipelines. Field stars fill the rest.
// Scrolling flies the camera forward through the clusters, so the one beside what you're reading lights up, and
// the stars streak with the camera's speed. Opening a page arrives at speed and slows down; coming from the
// landing page's Star Gate, faster and in colour.
// Pages pick their clusters with <body data-latent="...">. Plain WebGL2, no libraries. Without WebGL2 the
// page keeps its plain background; with reduced motion the picture stays still.
(function () {
  if (!window.WebGL2RenderingContext) return;
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Each cluster: a colour and the words that float in it, in page order. Colours match --c1 to --c5 in style.css.
  var COLORS = [[.30, .62, .52], [.95, .78, .50], [.50, .70, 1.0], [1.0, .52, .40], [.78, .95, .66]];
  var WORDS = {
    about: [["python", "sql", "data", "engineer"], ["airflow", "kafka", "elasticsearch", "grafana"], ["gaia", "sre", "ansible", "openshift"], ["moat", "buffett", "streamlit"], ["pytorch", "lora", "flan-t5", "token"]],
    projects: [["pytorch", "hugging face", "flan-t5", "lora", "rouge", "tokens"], ["gaia", "fastapi", "rest", "iis", "windows", "sre"], ["python", "streamlit", "pandas", "yfinance", "sec edgar", "dcf"]],
    experience: [["pytorch", "hugging face", "lora", "streamlit", "llm"], ["snowflake", "airflow", "openshift", "ansible", "kubernetes", "github actions"], ["kafka", "logstash", "kibana", "dynatrace", "servicenow"], ["magicinfo", "signage", "design docs"], ["tmu", "java", "c", "sql"]],
    moat: [["moat", "roe", "debt", "margin"], ["buffett", "pricing", "power", "safety"], ["s&p 500", "tsx", "sector"], ["edgar", "yahoo", "finviz", "median"]]
  };
  // a second colour for each nebula, deeper in the gas
  var DEEP = [[.10, .30, .62], [.80, .26, .30], [.42, .26, .95], [.72, .16, .52], [.16, .52, .50]];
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
  for (var j = 0; j < 5200; j++) pts.push((rnd() - .5) * 60, (rnd() - .5) * 34, 9 - rnd() * (SPAN + 40), -1, rnd());   // field stars
  var labels = [];
  words.forEach(function (ws, k) {
    ws.forEach(function (w) {
      var c = centers[k], p;
      do { p = [c[0] + gauss() * 2.4, c[1] + gauss() * 1.9, c[2] + gauss() * 2.2]; } while (Math.abs(p[0]) < 3 || Math.abs(p[0]) > 7.4);   // beside the text, but not off the screen
      labels.push({ w: w, k: k, p: p });
    });
  });

  // the network: each cluster's words plus some plain nodes, every node wired to its two nearest neighbours
  var edges = [], pulses = [];   // edges: x, y, z, along, phase, cluster; pulses: from xyz, to xyz, phase, cluster
  centers.forEach(function (c, k) {
    var p = labels.filter(function (l) { return l.k === k; }).map(function (l) { return l.p; });
    while (p.length < 34) p.push([c[0] + gauss() * 2.1, c[1] + gauss() * 1.6, c[2] + gauss() * 2]);
    var done = {};
    p.forEach(function (a, ia) {
      p.map(function (b, ib) { return [ib, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])]; })
        .sort(function (m, n) { return m[1] - n[1]; }).slice(1, 3).forEach(function (m) {
          var id = Math.min(ia, m[0]) + "-" + Math.max(ia, m[0]); if (done[id]) return; done[id] = 1;
          var b = p[m[0]], ph = rnd();
          edges.push(a[0], a[1], a[2], 0, ph, k, b[0], b[1], b[2], 1, ph, k);
          pulses.push(a[0], a[1], a[2], b[0], b[1], b[2], ph, k);
        });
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
    p.u = {};   // uniform locations, looked up once
    for (var i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i < n; i++) { var name = gl.getActiveUniform(p, i).name; p.u[name.replace("[0]", "")] = gl.getUniformLocation(p, name); }
    return p;
  }
  var COMMON = `uniform mat4 vp,vpWas;uniform vec2 res,mouse;uniform float time,dpr,gate;uniform vec3 cp[5],cc[5],cd[5];uniform float act[5];
    // how close a point on screen is to the pointer, 0 to 1
    float near(vec4 c){vec2 d=(c.xy/c.w-mouse)*vec2(res.x/res.y,1.);return exp(-dot(d,d)*14.);}
  `;
  var OUT = "vec3 show(vec3 c){return pow(max(c,0.),vec3(1./2.2));}\n";   // light is worked out in linear terms, shown in sRGB

  // Stars: each is a small quad stretched from where it was to where it is, so speed draws streaks.
  var starProg = prog(COMMON + `
    in vec3 pos;in float cl,sz;out vec3 vC;out vec2 vQ;flat out vec2 vL;
    vec3 rainbow(float x){return .5+.5*cos(6.2832*(x+vec3(0.,.33,.62)));}
    void main(){
      vec3 p=pos+vec3(sin(time*.2+sz*30.),cos(time*.17+sz*20.),sin(time*.13+sz*9.))*.04;
      vec4 A=vp*vec4(p,1.),B=vpWas*vec4(p,1.);
      gl_Position=vec4(2.,2.,2.,1.);
      if(min(A.w,B.w)<.12)return;
      float depth=max(A.w,.5),fog=exp(-max(depth-5.,0.)*.045),size;
      float h=fract(sz*137.31),tw=.65+.35*sin(time*(1.2+h*2.6)+sz*80.);
      vec3 tint=h<.22?vec3(1.,.8,.6):h<.68?vec3(.93,.95,1.):vec3(.68,.8,1.);
      if(cl<-.5){   // field stars: mostly faint, a few bright, all twinkling
        vC=tint*(.012+1.4*pow(sz,12.))*tw*(.35+.65*fog);size=(1.3+3.4*pow(sz,5.))*dpr;
        vC=mix(vC,rainbow(h*.5+depth*.012)*(.10+.9*pow(sz,5.)),gate);
      }else{        // cluster stars: tinted by their cluster, brighter while it is the one beside the text
        int k=int(cl);
        vC=mix(tint,cc[k],.45)*(.05+1.6*pow(sz,5.))*(.45+1.3*act[k])*tw*fog*(1.+1.5*near(A));
        size=(1.5+4.2*pow(sz,3.))*dpr*clamp(9./depth,.6,2.2);
      }
      vec2 a=A.xy/A.w*res*.5,b=B.xy/B.w*res*.5,d=a-b;float len=length(d),r=size*.5;
      vec2 dir=len>.01?d/len:vec2(1.,0.),side=vec2(-dir.y,dir.x);
      int v=gl_VertexID&3;vec2 q=vec2(v&1,v>>1)*2.-1.;
      vec2 o=(q.x>0.?a+dir*r:b-dir*r)+side*q.y*r;
      vQ=vec2(q.x>0.?len+r:-r,q.y*r);vL=vec2(len,r);
      vC/=1.+len/(r*14.);
      gl_Position=vec4(o/(res*.5),0.,1.);}`,
    OUT + `in vec3 vC;in vec2 vQ;flat in vec2 vL;out vec4 o;
    void main(){float x=clamp(vQ.x,0.,vL.x),d=length(vQ-vec2(x,0.))/vL.y;if(d>1.)discard;
      float a=(exp(-d*d*6.)+.18*exp(-d*d*1.5))*mix(1.,.12+.88*x/max(vL.x,1.),min(1.,vL.x/(vL.y*3.)));
      o=vec4(show(vC*a),1.);}`);

  var edgeProg = prog(COMMON + `
    in vec3 pos;in float along,phase,cl;out float f,vA;out vec3 vC;flat out float vP;
    void main(){vec4 c=vp*vec4(pos,1.);gl_Position=c;int k=int(cl);float fog=exp(-max(c.w-5.,0.)*.06)*smoothstep(.4,2.5,c.w);
      f=fog*(.35+1.1*act[k]+2.6*near(c)*act[k]);vA=along;vP=phase;vC=mix(vec3(.5,.62,1.),cc[k],.6);}`,
    OUT + `uniform float time;in float f,vA;in vec3 vC;flat in float vP;out vec4 o;
    void main(){float w=fract(time*(.10+.12*vP)+vP*7.)*1.6-.3,d=(vA-w)*7.;   // the glow trailing each pulse
      o=vec4(show(vC*f*(.026+.26*exp(-d*d))),1.);}`);

  var pulseProg = prog(COMMON + `
    in vec3 from,to;in float phase,cl;out vec3 vC;
    void main(){float w=fract(time*(.10+.12*phase)+phase*7.)*1.6-.3;int k=int(cl);
      vec4 c=vp*vec4(mix(from,to,clamp(w,0.,1.)),1.);gl_Position=c;
      float on=smoothstep(-.02,.06,w)*smoothstep(1.02,.94,w)*smoothstep(.5,2.,c.w);
      vC=mix(cc[k],vec3(1.),.45)*on*(.06+1.1*act[k])*exp(-max(c.w-5.,0.)*.06)*(1.+near(c));
      gl_PointSize=9.*dpr*clamp(9./c.w,.5,2.);}`,
    OUT + `in vec3 vC;out vec4 o;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;o=vec4(show(vC*(exp(-d*d*22.)*1.6+.12*exp(-d*d*4.))),1.);}`);

  // Nebulae: a short march through each cluster's gas, drawn small and scaled up (it is soft anyway).
  var FULL = "out vec2 uv;void main(){vec2 p=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;uv=p;gl_Position=vec4(p,0.,1.);}";
  var gasProg = prog(FULL, `in vec2 uv;out vec4 o;uniform vec3 eye,ax,ay,az,cp[5],cc[5],cd[5];uniform float act[5],time;uniform vec2 tn;uniform int count;
    float h3(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
    float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
      return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
                 mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
    float fbm(vec3 p){return n3(p)*.52+n3(p*2.1+3.1)*.27+n3(p*4.3+7.7)*.14+n3(p*8.9+1.3)*.07;}
    void main(){vec3 rd=normalize(ax*uv.x*tn.x+ay*uv.y*tn.y-az),sum=vec3(0.);
      float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));   // spreads the banding evenly, so the blur below hides it
      const float R=4.9;
      for(int k=0;k<count;k++){
        vec3 oc=eye-cp[k];float b=dot(oc,rd),disc=b*b-dot(oc,oc)+R*R;
        if(disc<=0.)continue;
        float s=sqrt(disc),t0=max(-b-s,.3),t1=-b+s;
        float w=(.07+.93*act[k])*exp(-max(t0-4.,0.)*.07);
        if(t1<=t0||w<.012)continue;
        float st=(t1-t0)/15.,t=t0+st*j,T=1.;vec3 c=vec3(0.);
        for(int i=0;i<15;i++,t+=st){
          vec3 q=eye+rd*t-cp[k];q.y*=1.2;float r=length(q)/R;if(r>1.)continue;
          vec3 g=q*.42+float(k)*13.;
          vec3 wp=vec3(n3(g*1.3+time*.021),n3(g*1.3+5.2-time*.017),n3(g*1.3+9.4))-.5;
          float n=fbm(g+wp*1.7),fall=(1.-r)*(1.-r),rg=1.-abs(2.*n3(g*2.3+wp*3.4+31.)-1.);
          rg=rg*rg*rg;   // thin bright folds in the gas
          float den=smoothstep(.42,.80,n+fall*.24)*fall*(.45+1.9*rg);
          float dust=smoothstep(.50,.72,n3(g*2.6-wp*2.2+20.))*fall*1.4;   // dark lanes
          float lit=.30+2.6*exp(-r*r*16.);                                 // hot young stars at the core
          vec3 hot=pow(cc[k],vec3(1.7)),deep=pow(cd[k],vec3(1.25));
          c+=T*den*mix(deep,hot,smoothstep(.62,.10,r+(n-.5)*1.1))*lit*st;
          T*=exp(-(den*.55+dust*1.5)*st);
        }
        sum+=c*w*.62;
      }
      sum=sum/(1.+sum*.55);
      o=vec4(pow(sum,vec3(1./2.2))+(j-.5)/255.,1.);}`);
  var copyProg = prog(FULL, `uniform sampler2D gas;in vec2 uv;out vec4 o;void main(){vec2 p=uv*.5+.5,e=1.1/vec2(textureSize(gas,0));vec4 c=vec4(0.);
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++)c+=texture(gas,p+vec2(x,y)*e)*float((2-abs(x))*(2-abs(y)));o=c/16.;}`);

  // attrs: [name, size]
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
  // Four corners a star in one indexed batch: thousands of tiny instances are very slow without a real GPU.
  var corners = [], quads = [];
  for (var i = 0; i < pts.length / 5; i++) {
    var star = pts.slice(i * 5, i * 5 + 5), v = i * 4;
    for (var j = 0; j < 4; j++) corners.push.apply(corners, star);
    quads.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
  }
  var starVao = buffer(corners, starProg, [["pos", 3], ["cl", 1], ["sz", 1]], 5);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(quads), gl.STATIC_DRAW);
  var edgeVao = buffer(edges, edgeProg, [["pos", 3], ["along", 1], ["phase", 1], ["cl", 1]], 6);
  var pulseVao = buffer(pulses, pulseProg, [["from", 3], ["to", 3], ["phase", 1], ["cl", 1]], 8);
  var bare = gl.createVertexArray();
  var gasTex = gl.createTexture(), gasBuf = gl.createFramebuffer(), GW = 0, GH = 0;
  var cp = [], cc = [], cd = [];
  for (var i = 0; i < 5; i++) { var c = centers[i] || [0, 0, 999]; cp.push(c[0], c[1], c[2]); cc.push.apply(cc, COLORS[i]); cd.push.apply(cd, DEEP[i]); }

  // ---- camera and drawing ----
  var W = 0, H = 0, DPR = 1, act = [0, 0, 0, 0, 0], camZ = null, vel = 0, gate = 0;
  var mouse = [9, 9], lean = [0, 0], leanTo = [0, 0];
  function size() {
    // phones resize the window as the address bar hides; don't rebuild the canvases for that
    if (W === innerWidth && Math.abs(H - innerHeight) < 120 && matchMedia("(pointer: coarse)").matches) return;
    DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    W = innerWidth; H = innerHeight;
    gc.width = tc.width = Math.round(W * DPR); gc.height = tc.height = Math.round(H * DPR);
    GW = Math.max(2, Math.round(W * .3)); GH = Math.max(2, Math.round(H * .3));
    gl.bindTexture(gl.TEXTURE_2D, gasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, GW, GH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach(function (f) { gl.texParameteri(gl.TEXTURE_2D, f, gl.LINEAR); });
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function (f) { gl.texParameteri(gl.TEXTURE_2D, f, gl.CLAMP_TO_EDGE); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, gasBuf); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gasTex, 0);
    draw(performance.now() / 1000, 0);
  }
  function progress() { var m = document.documentElement.scrollHeight - innerHeight; return m > 0 ? Math.min(1, Math.max(0, scrollY / m)) : 0; }
  // How far along the clusters the camera should be. When the page has one .item per cluster, follow the item
  // being read, so the lit cluster matches its colour; otherwise follow the scroll position.
  var items = Array.prototype.slice.call(document.querySelectorAll(".item"));
  function goalZ() {
    var shown = items.filter(function (el) { return el.offsetParent; });
    if (shown.length !== N) return 6 - progress() * SPAN;
    var y = H * .5, mids = shown.map(function (el) { var r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; });
    var k = y <= mids[0] ? 0 : N - 1;
    for (var i = 0; i < N - 1; i++) if (y > mids[i] && y <= mids[i + 1]) {
      // change over around the boundary between the two items, and rest while inside one
      var edge = shown[i + 1].getBoundingClientRect().top, f = Math.min(1, Math.max(0, (y - edge) / (H * .5) + .5));
      k = i + f * f * (3 - 2 * f);
    }
    // the last items can be too short to reach the middle of the screen: finish the trip at the page's end
    var p = progress(); if (p > .9) k += (N - 1 - k) * (p - .9) * 10;
    return 5 - k * GAP;
  }
  var axes;   // the camera's right, up and back, for the nebula rays
  function matrices(eye, t) {
    var asp = W / H, f = 1 / Math.tan(25 * Math.PI / 180), n = .1, fa = 200;
    var yaw = reduce ? 0 : .05 * Math.sin(t * .11), pitch = reduce ? 0 : .03 * Math.sin(t * .07);
    // view looking down -z, turned slightly by yaw and pitch
    var cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch);
    var r = [cy, 0, -sy], u = [sy * sx, cx, cy * sx], b = [sy * cx, -sx, cy * cx];   // right, up, back
    axes = [r, u, b];
    var view = [r[0], u[0], b[0], 0, r[1], u[1], b[1], 0, r[2], u[2], b[2], 0,
      -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]), -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]), -(b[0] * eye[0] + b[1] * eye[1] + b[2] * eye[2]), 1];
    var proj = [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (fa + n) / (n - fa), -1, 0, 0, 2 * fa * n / (n - fa), 0];
    var m = new Array(16);
    for (var c = 0; c < 4; c++) for (var row = 0; row < 4; row++) {
      var s = 0; for (var k = 0; k < 4; k++) s += proj[k * 4 + row] * view[c * 4 + k]; m[c * 4 + row] = s;
    }
    return m;
  }
  function use(p, vp, vpWas, t) {
    var u = p.u; gl.useProgram(p);
    if (u.vp) gl.uniformMatrix4fv(u.vp, false, vp);
    if (u.vpWas) gl.uniformMatrix4fv(u.vpWas, false, vpWas);
    if (u.res) gl.uniform2f(u.res, gc.width, gc.height);
    if (u.mouse) gl.uniform2f(u.mouse, mouse[0], mouse[1]);
    if (u.time) gl.uniform1f(u.time, reduce ? 0 : t);
    if (u.dpr) gl.uniform1f(u.dpr, DPR);
    if (u.gate) gl.uniform1f(u.gate, gate);
    if (u.cp) gl.uniform3fv(u.cp, cp);
    if (u.cc) gl.uniform3fv(u.cc, cc);
    if (u.cd) gl.uniform3fv(u.cd, cd);
    if (u.act) gl.uniform1fv(u.act, act);
    return u;
  }
  function draw(t, dt) {
    // the camera eases toward the point that matches how far down the page you are
    var goal = reduce ? 6 : goalZ(), was = camZ, ease = 1 - Math.pow(.085, dt);
    if (camZ === null || reduce) camZ = was = goal; else camZ += (goal - camZ) * ease;
    vel = dt > 0 ? (camZ - was) / dt : 0;   // units a second; negative is forward
    gate *= Math.pow(.16, dt);
    for (var i = 0; i < 2; i++) lean[i] += (leanTo[i] - lean[i]) * (1 - Math.pow(.05, dt));
    var eye = [lean[0] * .55, -lean[1] * .35, camZ];
    // the shutter stays open for a moment: streaks run from where the camera was then
    var vpWas = matrices([eye[0], eye[1], camZ - Math.max(-9, Math.min(9, vel * .075))], t), vp = matrices(eye, t);
    for (var i = 0; i < 5; i++) {
      var c = centers[i]; var target = c ? Math.exp(-Math.pow(c[2] - (camZ - 9), 2) / 50) : 0;
      act[i] += (target - act[i]) * (reduce || !dt ? 1 : ease);
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gasBuf); gl.viewport(0, 0, GW, GH);
    var g = use(gasProg, vp, vpWas, t), tan = Math.tan(25 * Math.PI / 180);
    gl.uniform3fv(g.eye, eye); gl.uniform3fv(g.ax, axes[0]); gl.uniform3fv(g.ay, axes[1]); gl.uniform3fv(g.az, axes[2]);
    gl.uniform2f(g.tn, tan * W / H, tan); gl.uniform1i(g.count, N);
    gl.bindVertexArray(bare); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gc.width, gc.height);
    gl.clearColor(.02, .027, .047, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindTexture(gl.TEXTURE_2D, gasTex); use(copyProg); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    use(edgeProg, vp, vpWas, t); gl.bindVertexArray(edgeVao); gl.drawArrays(gl.LINES, 0, edges.length / 6);
    if (!reduce) { use(pulseProg, vp, vpWas, t); gl.bindVertexArray(pulseVao); gl.drawArrays(gl.POINTS, 0, pulses.length / 8); }
    use(starProg, vp, vpWas, t); gl.bindVertexArray(starVao); gl.drawElements(gl.TRIANGLES, quads.length, gl.UNSIGNED_SHORT, 0);

    // the words, drawn on a 2D canvas on top
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    var col = Math.min(W, 760) / 2 - 40;   // half the text column
    labels.forEach(function (l) {
      var p = l.p, x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12], y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13], w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
      if (w < .8) return;
      var sx = (x / w * .5 + .5) * W, sy = (.5 - y / w * .5) * H;
      var a = (.16 + .66 * act[l.k]) * Math.exp(-Math.max(w - 5, 0) * .06) * Math.min(1, (w - .8) / 2);
      if (a < .02) return;
      var c = COLORS[l.k];
      ctx.font = "500 " + Math.max(10, Math.min(30, 150 / w)).toFixed(1) + "px 'Instrument Sans', system-ui, sans-serif";
      // fade a word out as it reaches the text column, so it never sits behind the copy
      a *= Math.min(1, Math.max(0, (Math.abs(sx - W / 2) - ctx.measureText(l.w).width / 2 - col) / 40));
      if (a < .02) return;
      ctx.fillStyle = "rgba(" + Math.round(175 + 80 * c[0]) + "," + Math.round(175 + 80 * c[1]) + "," + Math.round(175 + 80 * c[2]) + "," + a.toFixed(3) + ")";
      ctx.fillText(l.w, sx, sy - Math.max(9, 90 / w));   // just above its node
    });
  }

  // ---- loop: every frame while something moves, about 30 a second otherwise, and only while the page is visible ----
  var last = 0;
  function loop(now) {
    var busy = Math.abs(vel) > .15 || Math.abs(leanTo[0] - lean[0]) + Math.abs(leanTo[1] - lean[1]) > .02;
    if (now - last > (busy ? 1 : 30)) { var dt = Math.min(.05, Math.max(0, (now - last) / 1000)); last = now; draw(now / 1000, dt); }
    requestAnimationFrame(loop);
  }
  function arrive() {   // drop in from further back and slow down
    var fromGate = false;
    try { fromGate = !!sessionStorage.getItem("from-gate"); sessionStorage.removeItem("from-gate"); } catch (e) {}
    camZ = goalZ() + (fromGate ? 58 : 20); gate = fromGate ? 1 : 0;
  }
  addEventListener("resize", size);
  size();
  if (!reduce) {
    arrive();
    addEventListener("pageshow", function (e) { if (e.persisted) arrive(); });
    addEventListener("pointermove", function (e) {
      if (e.pointerType !== "mouse") return;
      mouse = [e.clientX / W * 2 - 1, 1 - e.clientY / H * 2]; leanTo = [mouse[0], -mouse[1]];
    }, { passive: true });
    requestAnimationFrame(loop);
  }
  if (document.fonts) document.fonts.ready.then(function () { if (reduce) draw(0, 0); });
})();
