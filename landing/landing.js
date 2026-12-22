// The landing page: a black monolith on a salt flat at dawn, after 2001: A Space Odyssey.
// HELLO WORLD types itself on the slab's face, which then becomes a live amber terminal with links into the site.
// The face is real HTML (#face in index.html), drawn into the scene with HTML-in-Canvas where the browser has it
// (see html-layer.js) and laid over the scene with a CSS transform everywhere else.
import * as THREE from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';
import {Reflector} from 'three/addons/objects/Reflector.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {Water, Shafts, Meteor, Gate} from './effects.js';


const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarse = matchMedia('(pointer: coarse)').matches;
const DPR = Math.min(window.devicePixelRatio || 1, coarse ? 1.25 : 1.75);

/* ---------- renderer ---------- */
const canvas = document.getElementById('gl');
let R;
try { R = new THREE.WebGLRenderer({canvas, antialias:false, powerPreference:'high-performance'}); }
catch (e) { location.replace('home.html'); throw e; }   // no usable WebGL2: go to the text version
R.setPixelRatio(DPR);
R.setClearColor(0x000000);
R.toneMapping = THREE.ACESFilmicToneMapping;
R.toneMappingExposure = 1.05;
const S = new THREE.Scene();
const C = new THREE.PerspectiveCamera(42, 1, 0.1, 3000);


/* ---------- the face page, live in the canvas ---------- */
const FW = 660, FH = 1150;
const H = HTMLLayer(canvas, R.getContext(), {afterGL:()=>R.resetState()});
const face = document.getElementById('face');
const L = H.add(face, FW, FH);
const pageTex = new THREE.Texture();
const typedEl = document.getElementById('typed'), curEl = document.getElementById('cur'), whoEl = document.getElementById('who');

/* ---------- shared GLSL ---------- */
const NOISE = `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float hash3(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise2(vec2 x){vec2 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm2(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise2(p);p=p*2.07+vec2(5.1,1.3);a*=.5;}return s;}
float noise3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm3(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise3(p);p=p*2.03+vec3(1.7,9.2,3.1);a*=.5;}return s;}
`;
const HOR = new THREE.Vector3(.012,.021,.045);
const GLOW_DIR = new THREE.Vector3(.75,0,-.66).normalize();
const MW_N = new THREE.Vector3(.6625,-.4975,-.4775).normalize();
const MW_C = new THREE.Vector3(-.45,.3,-.84).normalize();
const SKY_FN = `
uniform vec3 glowDir, mwN, mwC, hor;
vec3 sky(vec3 d){
 float y=d.y, h=max(y,0.);
 vec3 zen=vec3(.0010,.0018,.0055);
 vec3 c=mix(hor,zen,pow(h,.42));
 vec2 dxz=normalize(d.xz+1e-5);
 float g=pow(max(dot(dxz,glowDir.xz),0.),5.);
 c+=vec3(.20,.07,.028)*g*exp(-h*16.);
 c+=vec3(.045,.026,.05)*g*exp(-h*4.5);
 float g2=pow(max(dot(dxz,-glowDir.xz),0.),2.);
 c+=vec3(0.,.010,.018)*g2*exp(-h*6.);
 float b=dot(d,mwN);
 float band=exp(-b*b/.012), wide=exp(-b*b/.07);
 float cl=fbm3(d*5.5), fine=fbm3(d*21.+3.);
 float lane=smoothstep(.40,.70,fbm3(d*8.+11.))*exp(-(b-.012)*(b-.012)/.0035);
 float core=exp(-dot(d-mwC,d-mwC)/.2);
 float mw=(band*smoothstep(.28,.85,cl)*(.45+.95*fine)*1.3+wide*.16*cl)*(.4+1.7*core);
 vec3 mwc=mix(vec3(.50,.60,.90),vec3(1.,.80,.60),core);
 c+=mwc*mw*.15*(1.-lane*.85)*smoothstep(-.02,.15,y);
 c=mix(c,hor*1.05,smoothstep(.05,-.03,y));
 return c;
}`;

/* ---------- sky dome ---------- */
const skyMat = new THREE.ShaderMaterial({
  side:THREE.BackSide, depthWrite:false,
  uniforms:{glowDir:{value:GLOW_DIR}, mwN:{value:MW_N}, mwC:{value:MW_C}, hor:{value:HOR}},
  vertexShader:`varying vec3 vD;void main(){vD=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`varying vec3 vD;${NOISE}${SKY_FN}
  void main(){vec3 d=normalize(vD);vec3 c=sky(d);
   vec3 q=d*430.;vec3 ci=floor(q);float r=hash3(ci);
   if(r>.955){vec3 sp=ci+vec3(hash3(ci+1.3),hash3(ci+2.7),hash3(ci+4.1));
     c+=vec3(.55,.65,1.)*smoothstep(.5,0.,length(q-sp))*.22*(r-.955)/.045*smoothstep(-.02,.2,d.y);}
   gl_FragColor=vec4(c,1.);}`
});
S.add(new THREE.Mesh(new THREE.SphereGeometry(1000,96,48), skyMat));

/* ---------- stars ---------- */
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647, (seed - 1) / 2147483646);
let starMat;
{
  const N = 5200, pos = [], tint = [], size = [], phase = [];
  const u = new THREE.Vector3().crossVectors(MW_N, new THREE.Vector3(0,1,0)).normalize();
  const v = new THREE.Vector3().crossVectors(MW_N, u).normalize();
  const d = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    if (rnd() < .38) {
      const a = rnd()*Math.PI*2, off = (rnd()+rnd()+rnd()-1.5)*.16;
      d.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a)).addScaledVector(MW_N, off).normalize();
    } else {
      const y = rnd()*2-1, a = rnd()*Math.PI*2, r = Math.sqrt(1-y*y);
      d.set(Math.cos(a)*r, y, Math.sin(a)*r);
    }
    if (d.y < -.03) { i--; continue; }
    pos.push(d.x*900, d.y*900, d.z*900);
    const m = Math.pow(rnd(), 9), warm = rnd();
    const b = .22 + m*3.2;
    const tc = warm < .25 ? [1,.78,.58] : warm < .7 ? [.95,.95,1] : [.7,.82,1];
    tint.push(tc[0]*b, tc[1]*b, tc[2]*b);
    size.push(1.7 + m*4.5 + rnd()*.8);
    phase.push(rnd());
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('tint', new THREE.Float32BufferAttribute(tint,3));
  g.setAttribute('size', new THREE.Float32BufferAttribute(size,1));
  g.setAttribute('phase', new THREE.Float32BufferAttribute(phase,1));
  starMat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    uniforms:{time:{value:0}, dpr:{value:DPR}},
    vertexShader:`attribute vec3 tint;attribute float size,phase;uniform float time,dpr;varying vec3 vC;
    void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
     float alt=normalize(position).y;
     float tw=.72+.28*sin(time*(1.3+phase*2.4)+phase*40.)*(1.-.5*smoothstep(.0,.5,alt));
     vC=tint*tw*mix(.18,1.,smoothstep(-.02,.22,alt));
     gl_PointSize=size*dpr;}`,
    fragmentShader:`varying vec3 vC;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;
     float a=exp(-d*d*5.5)+.25*exp(-d*d*1.6);gl_FragColor=vec4(vC*a,1.);}`
  });
  S.add(new THREE.Points(g, starMat));
}

/* ---------- the slab ---------- */
// the slab keeps the monolith's proportions, 1 : 4 : 9 (depth : width : height)
const W = 3.6, SH = 8.1, D = .9;
const TW = 3.0, TH = TW*FH/FW, TEXT_Y = 4.25;
const slabMat = new THREE.MeshPhysicalMaterial({
  color:0x020203, roughness:.24, metalness:0, clearcoat:1, clearcoatRoughness:.035,
  envMapIntensity:3.2, specularIntensity:1
});
const slab = new THREE.Mesh(new RoundedBoxGeometry(W, SH, D, 6, .035), slabMat);
slab.position.y = SH/2;
S.add(slab);
{
  const pm = new THREE.PMREMGenerator(R);
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(100,64,32), skyMat));
  S.environment = pm.fromScene(env, 0, .1, 300).texture;
  pm.dispose();
}

/* ---------- the face: the live page as an emissive screen ---------- */
const faceMat = new THREE.ShaderMaterial({
  transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
  uniforms:{map:{value:pageTex}, live:{value:0}, boost:{value:2.4}, glitch:{value:0}, time:{value:0}},
  vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`uniform sampler2D map;uniform float live,boost,glitch,time;varying vec2 vUv;
  float h(float n){return fract(sin(n*91.7)*437.58);}
  void main(){vec2 uv=vec2(vUv.x,1.-vUv.y);
   // the picture tears for a moment when the terminal boots, runs a command or comes apart
   float row=floor(uv.y*46.),tick=floor(time*24.);
   uv.x+=(h(row+tick)-.5)*step(.62,h(row*1.7+tick*3.1))*glitch*.16;
   float sp=glitch*.006;
   vec3 c=vec3(0.);
   if(live>.5&&uv.x>0.&&uv.x<1.)c=vec3(texture2D(map,uv+vec2(sp,0.)).r,texture2D(map,uv).g,texture2D(map,uv-vec2(sp,0.)).b);
   float rb=(fract(uv.y+time*.09)-.5)*14.,roll=1.+.10*exp(-rb*rb);   // a faint band rolls down the tube
   gl_FragColor=vec4(pow(c,vec3(2.2))*boost*roll,1.);}`
});
const facePlane = new THREE.Mesh(new THREE.PlaneGeometry(TW, TH), faceMat);
facePlane.position.set(0, TEXT_Y, D/2 + .004);
S.add(facePlane);

/* ---------- the alignment: the sun clears the slab's top edge beneath a crescent moon ---------- */
// They sit along the opening shot's line of sight, so from that low camera they stack up over the slab.
const A_AZ = .3;                                                 // azimuth of the opening camera
const toSlab = new THREE.Vector3(-Math.sin(A_AZ), 0, -Math.cos(A_AZ));
const camA0 = new THREE.Vector3(Math.sin(A_AZ)*14.9, .38, Math.cos(A_AZ)*14.9);
const sky = (dist, elev) => camA0.clone().addScaledVector(toSlab, Math.cos(elev)*dist).add(new THREE.Vector3(0, Math.sin(elev)*dist, 0));
const DEG = Math.PI/180;
const sunMat = new THREE.ShaderMaterial({
  transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
  uniforms:{time:{value:0}, k:{value:1}},
  vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`uniform float time,k;varying vec2 vUv;
  void main(){vec2 p=vUv*2.-1.;float r=length(p),a=atan(p.y,p.x);
   float core=smoothstep(.07,.045,r)*30.;
   float glow=exp(-r*10.)*5.+exp(-r*3.4)*.45;
   float rays=(pow(abs(cos(a*3.+time*.04)),110.)*1.7+pow(abs(cos(a*5.-.4+time*.025)),190.)*.9)*exp(-r*2.4);
   vec3 c=vec3(1.,.93,.82)*(core+glow+rays)*smoothstep(1.,.72,r)*k;
   gl_FragColor=vec4(c,1.);}`
});
const sun = new THREE.Mesh(new THREE.PlaneGeometry(150,150), sunMat);
S.add(sun);
const moonL = toSlab.clone().multiplyScalar(.9).add(new THREE.Vector3(0,-.45,0)).normalize();   // lit from behind and below: a thin crescent
const moon = new THREE.Mesh(new THREE.SphereGeometry(21,64,32), new THREE.ShaderMaterial({
  uniforms:{l:{value:moonL}},
  vertexShader:`varying vec3 vN,vP;void main(){vN=normalize(mat3(modelMatrix)*normal);vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`uniform vec3 l;varying vec3 vN,vP;${NOISE}
  void main(){float d=dot(normalize(vN),l);
   float lit=smoothstep(-.03,.16,d);
   float m=.72+.28*fbm3(vP*.11+3.);
   gl_FragColor=vec4(vec3(.95,.93,.9)*m*lit*2.4+vec3(.003,.004,.007),1.);}`
}));
moon.position.copy(sky(620, 36.5*DEG));
S.add(moon);

/* ---------- salt flat with a film of water ---------- */
const groundShader = {
  name:'SaltFlat',
  uniforms:{
    color:{value:null}, tDiffuse:{value:null}, textureMatrix:{value:null},
    time:{value:0}, glow:{value:0}, glowCol:{value:new THREE.Vector3(1,.52,.2)},
    tp:{value:new THREE.Vector3(0,TEXT_Y,D/2)}, hb:{value:new THREE.Vector2(W/2,D/2)},
    glowDir:{value:GLOW_DIR}, hor:{value:HOR},
    waves:{value:null}, wc:{value:new THREE.Vector4(0,0,1,1)}   // the water simulation: centre x, z, width, one texel
  },
  vertexShader:`uniform mat4 textureMatrix;varying vec4 vUv;varying vec3 vW;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main(){vUv=textureMatrix*vec4(position,1.);vW=(modelMatrix*vec4(position,1.)).xyz;
   gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  #include <logdepthbuf_vertex>
  }`,
  fragmentShader:`uniform vec3 color,glowCol,tp,glowDir,hor;uniform vec2 hb;uniform sampler2D tDiffuse,waves;uniform vec4 wc;uniform float time,glow;
  varying vec4 vUv;varying vec3 vW;
  #include <logdepthbuf_pars_fragment>
  ${NOISE}
  vec2 vor(vec2 p){vec2 n=floor(p),f=fract(p);float m1=8.,m2=8.;
   for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 g=vec2(i,j);vec2 o=vec2(hash(n+g),hash(n+g+19.7));
    vec2 r=g+o-f;float d=dot(r,r);if(d<m1){m2=m1;m1=d;}else if(d<m2)m2=d;}
   return vec2(sqrt(m1),sqrt(m2));}
  void main(){
   #include <logdepthbuf_fragment>
   vec2 p=vW.xz;
   vec3 toC=cameraPosition-vW;float dist=length(toC);vec3 V=toC/dist;
   vec2 vr=vor(p*.5);
   float edge=vr.y-vr.x;
   float ridge=(1.-smoothstep(0.,.09,edge))*smoothstep(60.,12.,dist);
   float wet=clamp(.62+.6*(fbm2(p*.07+vec2(3.,1.))-.5)*2.,0.,1.);
   vec2 rp=vec2(fbm2(p*1.6+vec2(time*.07,0.)),fbm2(p*1.6+vec2(4.,time*.06)))-.5;
   rp+=(vec2(noise2(p*9.+time*.3),noise2(p*9.-time*.25+5.))-.5)*.12;
   vec2 wu=(p-wc.xy)/wc.z+.5,we=vec2(wc.w,0.);
   float wm=smoothstep(.5,.4,max(abs(wu.x-.5),abs(wu.y-.5)))*smoothstep(60.,14.,dist);
   vec2 slope=vec2(texture2D(waves,wu+we).r-texture2D(waves,wu-we).r,texture2D(waves,wu+we.yx).r-texture2D(waves,wu-we.yx).r)*wm;
   rp+=slope*14.;
   vec4 uv=vUv;uv.xy+=rp*.028*uv.w;
   vec3 refl=texture2DProj(tDiffuse,uv).rgb;
   float fres=.03+.97*pow(1.-clamp(V.y,0.,1.),5.);
   vec3 dry=color*(.7+.6*fbm2(p*2.1))*(1.+ridge*.9);
   float k=mix(.35,1.,fres)*wet*(1.-ridge*.7);
   vec3 col=mix(dry,refl*.9,k);
   vec3 L=tp-vW;float ld=length(L);
   float front=smoothstep(-.1,.5,(vW.z-hb.y)/ld);
   col+=glowCol*glow*front*(2.4/(1.+ld*ld*.09))*.03*(1.-k*.55)*(1.+ridge);
   // ripples catch the light of the face and of the sky
   vec3 wn=normalize(vec3(-slope.x*7.,1.,-slope.y*7.)),wr=reflect(-V,wn);
   col+=glowCol*glow*front*pow(max(dot(wr,L/ld),0.),26.)*min(1.,length(slope)*26.)*.55/(1.+ld*.10);
   float crest=max(dot(slope,vec2(-.55,.84)),0.);   // moonlight on the side of each wave that faces it
   col+=vec3(.34,.44,.66)*(crest*2.2+crest*crest*30.)*smoothstep(34.,8.,dist);
   vec2 q=abs(p)-hb;float sd=length(max(q,0.))+min(max(q.x,q.y),0.);
   col*=mix(.25,1.,smoothstep(0.,1.1,sd));
   vec3 vd=normalize(vW-cameraPosition);vec2 dxz=normalize(vd.xz);
   vec3 haze=hor+vec3(.20,.07,.028)*pow(max(dot(dxz,glowDir.xz),0.),5.)*.6;
   col=mix(col,haze,1.-exp(-dist*.011));
   gl_FragColor=vec4(col,1.);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
  }`
};
const ground = new Reflector(new THREE.PlaneGeometry(900,900), {
  color:0x1a2130, textureWidth:1024, textureHeight:1024, clipBias:.002, shader:groundShader, multisample:coarse ? 0 : 4
});
ground.rotation.x = -Math.PI/2;
S.add(ground);
const GU = ground.material.uniforms;
const water = new Water(R, {n:coarse ? 320 : 512, span:30, center:new THREE.Vector2(0, 3), slab:new THREE.Vector2(W/2, D/2)});
GU.wc.value.set(0, 3, 30, 1/water.n);

/* ---------- a shooting star, and what is behind the face ---------- */
const meteor = new Meteor(); if (!reduce) S.add(meteor);
const gate = new Gate({half:W/2, height:SH, z:D/2}); S.add(gate);
const GT = gate.material.uniforms;

/* ---------- low mist ---------- */
const mistMats = [];
[.06,.28,.55,.9].forEach((y,i)=>{
  const m = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false,
    uniforms:{time:{value:0}, layer:{value:i}, glow:{value:0}, tp:{value:new THREE.Vector3(0,TEXT_Y,D/2)},
      tint:{value:new THREE.Vector3(.028,.04,.065)}, glowCol:{value:new THREE.Vector3(1,.5,.2)}, amt:{value:[.26,.2,.14,.08][i]}},
    vertexShader:`varying vec3 vW;void main(){vW=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);}`,
    fragmentShader:`uniform float time,layer,glow,amt;uniform vec3 tp,tint,glowCol;varying vec3 vW;${NOISE}
    void main(){vec2 p=vW.xz;
     float n=fbm2(p*.08+vec2(time*.018+layer*3.1,time*.011));
     float n2=fbm2(p*.3-vec2(time*.045,layer*7.));
     float a=smoothstep(.42,.86,n*.78+n2*.34);
     float dc=length(vW-cameraPosition);
     a*=smoothstep(2.5,10.,dc)*exp(-dc*.006);
     float dl=length(vW-tp);
     vec3 c=tint+glowCol*glow*.22/(1.+dl*dl*.05);
     gl_FragColor=vec4(c,a*amt);}`
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(500,500), m);
  mesh.rotation.x = -Math.PI/2; mesh.position.y = y; mesh.renderOrder = 2;
  S.add(mesh); mistMats.push(m);
});

/* ---------- drifting motes ---------- */
let moteMat;
{
  const N = 420, pos = [], sd = [];
  for (let i = 0; i < N; i++) { pos.push((rnd()-.5)*13, rnd()*8.5, (rnd()-.35)*11); sd.push(rnd()); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('seed', new THREE.Float32BufferAttribute(sd,1));
  moteMat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    uniforms:{time:{value:0}, dpr:{value:DPR}, glow:{value:0}, tp:{value:new THREE.Vector3(0,TEXT_Y,D/2+.6)}},
    vertexShader:`attribute float seed;uniform float time,dpr,glow;uniform vec3 tp;varying vec3 vC;
    void main(){vec3 p=position;
     p.y=mod(p.y+time*(.04+.07*seed),8.6)+.1;
     p.x+=sin(time*.21+seed*20.)*.35;p.z+=cos(time*.17+seed*13.)*.35;
     vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;
     gl_PointSize=(1.2+2.4*seed)*dpr*(12./-mv.z);
     float dl=length(p-tp);
     vC=(vec3(1.,.58,.26)*glow*3.2/(1.+dl*dl*.7)+vec3(.03,.04,.06))*smoothstep(.1,.8,p.y)*smoothstep(8.7,7.4,p.y);}`,
    fragmentShader:`varying vec3 vC;void main(){float d=length(gl_PointCoord-.5)*2.;if(d>1.)discard;gl_FragColor=vec4(vC*exp(-d*d*4.),1.);}`
  });
  S.add(new THREE.Points(g, moteMat));
}

/* ---------- post ---------- */
const rt = new THREE.WebGLRenderTarget(16,16,{type:THREE.HalfFloatType, samples:coarse ? 0 : 4});
const composer = new EffectComposer(R, rt);
composer.addPass(new RenderPass(S, C));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(256,256), .42, .12, .9));
const shafts = new Shafts(); composer.addPass(shafts);
composer.addPass(new OutputPass());
const finish = new ShaderPass({
  uniforms:{tDiffuse:{value:null}, time:{value:0}, fade:{value:0}, grain:{value:reduce?0:1}, rays:{value:null}, rayK:{value:0}, split:{value:.008}},
  vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`uniform sampler2D tDiffuse,rays;uniform float time,fade,grain,rayK,split;varying vec2 vUv;
  float h(vec2 p){p=fract(p*vec2(443.897,441.423));p+=dot(p,p+19.19);return fract(p.x*p.y);}

  void main(){vec2 c=vUv-.5;float r2=dot(c,c);vec2 o=c*r2*split;
   vec3 col=vec3(texture2D(tDiffuse,vUv+o).r,texture2D(tDiffuse,vUv).g,texture2D(tDiffuse,vUv-o).b);
   vec3 ray=1.-exp(-texture2D(rays,vUv).rgb*rayK);col+=ray*(1.-col);
   col*=mix(1.,1.-smoothstep(.12,.62,r2),.8);
   col+=(h(gl_FragCoord.xy*.013+fract(time*7.31))-.5)*.032*grain;
   gl_FragColor=vec4(max(col,0.)*fade,1.);}`
});
composer.addPass(finish);

/* ---------- sizing ---------- */
let asp = 1, quality = 1;
function setQuality(q){ quality = q; R.setPixelRatio(DPR*q); composer.setPixelRatio(DPR*q); starMat.uniforms.dpr.value = moteMat.uniforms.dpr.value = DPR*q; size(); }
function size(){
  const w = innerWidth, h = innerHeight;
  R.setSize(w,h,false); composer.setSize(w,h);
  asp = C.aspect = w/h; C.updateProjectionMatrix();
  ground.getRenderTarget().setSize(Math.round(w*DPR*quality*.6), Math.round(h*DPR*quality*.6));
}
addEventListener('resize', size); size();


/* ---------- language ---------- */
const root = document.documentElement;
const fr = () => root.lang === 'fr';
const pick = v => Array.isArray(v) ? v[fr() ? 1 : 0] : v;

/* ---------- the terminal line ---------- */
const cmd = document.getElementById('cmd'), cmdv = document.getElementById('cmdv'), out = document.getElementById('out'), cur2 = document.getElementById('cur2');
let lastCmd = '', typedAt = -9, said = null;
// text and strong may be one string, or [English, French]
function say(text, strong){
  said = [text, strong];
  out.textContent = '';
  const s = pick(strong || ''), x = pick(text || '');
  if (s) { const b = document.createElement('b'); b.textContent = s; out.append(b, x ? ' ' + x : ''); } else out.textContent = x;
}
const PAGES = {
  'projects.html': ['projects', 'projets', 'missions', 'project', 'projet'],
  'experience.html': ['experience', 'expérience', 'work', 'travail', 'cv', 'resume', 'résumé', 'jobs'],
  'home.html': ['about', 'à propos', 'a propos', 'apropos', 'about.txt', 'home', 'accueil']
};
const LINKS = {github:'https://github.com/Idris-Ayinde', linkedin:'https://www.linkedin.com/in/ru-idris-ayinde/'};
const EGGS = [
  [/^open the pod ?bay doors?/, ["Sorry, visitor. I'm afraid I can't do that.", "Désolé, visiteur. J'ai bien peur de ne pas pouvoir faire ça."]],
  [/^(ouvre|ouvrez) les portes/, ["Sorry, visitor. I'm afraid I can't do that.", "Désolé, visiteur. J'ai bien peur de ne pas pouvoir faire ça."]],
  [/^daisy/, 'Daisy, Daisy, give me your answer, do...'],
  [/^hal\b/, ['No one here by that name.', "Personne ici ne porte ce nom."]],
  [/^sudo\b/, ['Permission denied. Nice try.', 'Permission refusée. Bien essayé.']],
  [/^(hi|hello|hey|bonjour|salut|allo|allô)\b/, ['Hello, world.', 'Bonjour, le monde.']]
];
const GATE_WORDS = ['stargate', 'star gate', 'porte des étoiles', 'jupiter', 'warp'];
function run(raw){
  const c = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  cmd.value = ''; endLure(); cmdv.textContent = '';
  if (!c) return;
  lastCmd = c; glitch = .5; ripple(1);
  const target = c.replace(/^(open|cd|cat|ouvrir|ouvre)\s+/, '').replace(/\/$/, '');
  for (const [href, names] of Object.entries(PAGES)) if (names.includes(target)) { say(['opening ' + target + '...', 'ouverture de ' + target + '...']); return leave(href); }
  if (GATE_WORDS.includes(target)) { lured(); say(["My God, it's full of stars.", "Mon Dieu, c'est plein d'étoiles."]); if (!reduce && !trip) trip = {href:null, t0:t, dur:8.5}; return; }
  if (LINKS[target]) { say(['opening ' + target + ' in a new tab.', 'ouverture de ' + target + ' dans un nouvel onglet.']); window.open(LINKS[target], '_blank', 'noopener'); return; }
  if (c === 'help' || c === 'aide' || c === '?') return say(['projects, experience, about, github, linkedin, stargate', 'projets, expérience, à propos, github, linkedin, stargate'], ['try:', 'essayez\u00a0:']);
  if (c === 'ls') return say(['projects/  experience/  about.txt  github  linkedin', 'projets/  expérience/  about.txt  github  linkedin']);
  if (c === 'whoami') return say(['A visitor. Welcome aboard.', 'Un visiteur. Bienvenue à bord.']);
  if (c === 'clear') return say('');
  for (const [re, line] of EGGS) if (re.test(c)) return say(line);
  say([`${c.slice(0, 18)}: command not found. Type help.`, `${c.slice(0, 18)}\u00a0: commande introuvable. Tapez aide.`]);
}

/* ---------- the invitation: left alone, the monolith types its own way in ---------- */
// After a while with no input, a line of light flickers down the slab and the prompt slowly types "stargate" in dim
// amber. Enter accepts it, and so does a tap on the line; any other key clears it. Once per visit.
const LURE = 'stargate', LURE_AFTER = 10;   // seconds
let idleAt = 0, lure = null, beckoned = reduce || !!sessionStorage.getItem('lured');
function lured(){ beckoned = true; sessionStorage.setItem('lured', '1'); }
function endLure(){ if (lure) { lure = null; face.classList.remove('lure'); cmdv.textContent = cmd.value; } }
// runs every frame; returns how far the slab has cracked open
function beckon(){
  if (!lure) {
    if (beckoned || !state.menu || trip || cmd.value || t - idleAt < LURE_AFTER || C.position.z < D/2 + 1) return 0;   // it waits until the face is in view
    lured(); lure = {t0:t, n:0}; face.classList.add('lure');
  }
  const s = t - lure.t0, n = Math.min(LURE.length, Math.max(0, Math.floor((s - 1.8)/.19) + 1));
  if (n !== lure.n) { lure.n = n; cmdv.textContent = LURE.slice(0, n); typedAt = t; ripple(.35); }
  // it strains to open while the word is typed, then again every few seconds
  const u = s < 3.6 ? s/3.6 : ((s - 3.6) % 7 - 5)/2;
  return u <= 0 ? 0 : Math.sin(Math.PI*u)*(.62 + .38*Math.sin(s*8)*Math.sin(s*4.7))*.016;
}
const invited = () => lure && lure.n > 0 && !cmd.value;
const lastPointer = [0, 0];
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown']) addEventListener(ev, e => {
  // browsers repeat the last mouse position when the page changes under it: that is not someone moving
  if (ev === 'pointermove') { if (Math.hypot(e.clientX - lastPointer[0], e.clientY - lastPointer[1]) < 2) return; lastPointer[0] = e.clientX; lastPointer[1] = e.clientY; }
  idleAt = t;
}, {capture:true, passive:true});
{
  // a finger has no Enter key: a tap on the line accepts, without bringing up the keyboard
  const line = cmd.parentNode; let touch = false;
  line.addEventListener('pointerdown', e => { touch = e.pointerType !== 'mouse'; });
  line.addEventListener('mousedown', e => { if (touch && invited()) e.preventDefault(); });
  line.addEventListener('click', () => { if (touch && invited()) { cmd.blur(); run(LURE); } });
}

cmd.addEventListener('input', () => { endLure(); cmdv.textContent = cmd.value; typedAt = t; ripple(.45); });
cmd.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); run(invited() ? LURE : cmd.value); }
  else if (e.key === 'ArrowUp' && lastCmd) { e.preventDefault(); cmd.value = cmdv.textContent = lastCmd; }
  else if (e.key === 'Escape') { cmd.value = cmdv.textContent = ''; cmd.blur(); }
  typedAt = t;
});
// typing anywhere goes to the terminal; any key during the opening skips it
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (trip) { if (!e.repeat && t - trip.t0 > .2 && !/^(Tab|Shift)$/.test(e.key)) { e.preventDefault(); endTrip(); } return; }
  if (!state.menu) { if (e.key !== 'Tab') { e.preventDefault(); skipIntro(); } return; }
  if (e.key === 'Enter' && invited() && document.activeElement === document.body) { e.preventDefault(); return run(LURE); }   // on a focused link, Enter is the link's
  if (!/^(Enter|Tab|Shift)$/.test(e.key)) endLure();
  if (e.key.length === 1 && e.key !== ' ' && document.activeElement !== cmd && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) cmd.focus();
});
const skipBtn = document.getElementById('skip');
skipBtn.addEventListener('click', skipIntro);
skipBtn.addEventListener('pointerdown', e => e.stopPropagation());
if (reduce) skipBtn.hidden = true;
for (const el of document.querySelectorAll('.ui')) el.addEventListener('pointerdown', e => e.stopPropagation());

/* ---------- through the Star Gate ---------- */
// The face splits along a line of light and the camera flies in. With an href the trip ends on that page, which
// picks up the motion (see latent.js); without one (the stargate command) it comes back to the terminal.
let trip = null;
function leave(href){
  if (trip) return;
  endLure();
  sessionStorage.setItem('monolith-seen', '1');
  if (reduce) { location.href = href; return; }
  const p = document.createElement('link'); p.rel = 'prefetch'; p.href = href; document.head.append(p);
  // the full flight once per visit, a quicker one after that
  trip = {href, t0:t, dur:sessionStorage.getItem('gate-seen') ? 1.15 : 2.1};
  sessionStorage.setItem('gate-seen', '1');
}
function endTrip(){
  if (trip.gone) return;
  if (!trip.href) { trip = null; T0 = idleAt = t; glitch = 1; return; }
  trip.gone = true;
  sessionStorage.setItem('from-gate', '1');
  location.href = trip.href;
}
// a second click or key press during the flight goes straight to the end
addEventListener('pointerdown', () => {
  if (!trip || t - trip.t0 <= .2) return;
  endTrip();
  // the click this press turns into has done its job: on a phone it would still land on a link of the returning face
  const eat = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  addEventListener('click', eat, {capture:true, once:true});
  setTimeout(() => removeEventListener('click', eat, true), 700);
});
face.addEventListener('click', e => {
  const a = e.target.closest('a[data-go]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault(); leave(a.getAttribute('href'));
});
// coming back with the Back button restores this page from the cache, mid-fade
addEventListener('pageshow', e => { if (e.persisted) { trip = null; T0 = idleAt = t; } });

/* ---------- input ---------- */
let yaw = 0, pitch = .02, yawVel = 0, zoom = 1, drag = null, touched = false;
const hint = document.getElementById('hint');
function hideHint(){ if(!touched){ touched = true; hint.classList.add('off'); } }
const pts = new Map(); let pinch0 = 0, zoom0 = 1;
addEventListener('pointerdown', e => {
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pts.size === 2) { const [a,b] = [...pts.values()]; pinch0 = Math.hypot(a[0]-b[0], a[1]-b[1]); zoom0 = zoom; drag = null; }
  else { drag = [e.clientX, e.clientY, performance.now()]; yawVel = 0; }
  document.body.classList.add('drag'); if (state.menu) hideHint();
});
addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) return;
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pts.size === 2) { const [a,b] = [...pts.values()]; zoom = THREE.MathUtils.clamp(zoom0*pinch0/Math.max(1,Math.hypot(a[0]-b[0], a[1]-b[1])), .6, 2.4); return; }
  if (!drag) return;
  const now = performance.now(), dx = e.clientX - drag[0], dy = e.clientY - drag[1], dt = Math.max(1, now - drag[2])/1000;
  yaw -= dx*.005; yawVel = -dx*.005/dt;
  pitch = THREE.MathUtils.clamp(pitch + dy*.0028, -.03, .62);
  drag = [e.clientX, e.clientY, now];
});
const up = e => { pts.delete(e.pointerId); if (!pts.size) { drag = null; document.body.classList.remove('drag'); } };
addEventListener('pointerup', up); addEventListener('pointercancel', up);
addEventListener('wheel', e => { e.preventDefault(); zoom = THREE.MathUtils.clamp(zoom*Math.exp(e.deltaY*.0011), .6, 2.4); if (state.menu) hideHint(); }, {passive:false});
// the pointer: the camera leans toward it, and it drags a wake through the water
const lean = [0, 0], leanTo = [0, 0], ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), flat = new THREE.Plane(new THREE.Vector3(0,1,0), 0), hitP = new THREE.Vector3(), lastP = new THREE.Vector3(0,0,999);
function onWater(e){
  ndc.set(e.clientX/innerWidth*2 - 1, 1 - e.clientY/innerHeight*2); ray.setFromCamera(ndc, C);
  if (!ray.ray.intersectPlane(flat, hitP) || hitP.distanceTo(C.position) > 26) return false;
  const s = ray.ray, k = (D/2 - s.origin.z)/s.direction.z;   // not through the slab
  return !(k > 0 && Math.abs(s.origin.x + s.direction.x*k) < W/2 && s.origin.y + s.direction.y*k > 0 && s.origin.y + s.direction.y*k < SH);
}
if (!reduce) {
  addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse') { leanTo[0] = e.clientX/innerWidth*2 - 1; leanTo[1] = e.clientY/innerHeight*2 - 1; }
    if (trip || !onWater(e)) return;
    const m = hitP.distanceTo(lastP); if (m < .12) return;
    if (m < 4) water.drop(hitP.x, hitP.z, -.09*Math.min(1, .3 + m), .2);
    lastP.copy(hitP);
  });
  addEventListener('pointerdown', e => { if (!trip && onWater(e)) water.drop(hitP.x, hitP.z, -.6, .26); });
}
// a ring from the foot of the slab
function ripple(k){ if (!reduce) for (const x of [-1.2, -.4, .4, 1.2]) water.drop(x, D/2 + .22, -.16*k, .2); }
function showHint(){ if (!touched) { hint.classList.remove('off'); setTimeout(() => { touched = true; hint.classList.add('off'); }, 8000); } }

/* ---------- timeline: HELLO WORLD, then who, then the about text and the way in ---------- */
const KEYS = [.34,.24,.3,.26,.38,.64,.25,.31,.22,.29];
const OPEN = 4.2;   // the opening shot, before HELLO WORLD
const KT = []; { let a = 1.3 + OPEN; for (const k of KEYS) { a += k; KT.push(a); } }
const WHO = ["I'm <b>Idris Ayinde</b>.\nData engineer,\nnow exploring\nMachine Learning.", "Je suis <b>Idris Ayinde</b>.\nIngénieur de données,\nj'explore l'apprentissage\nautomatique."];
const plain = s => s.replace(/<[^>]+>/g, '');
const WHO_LEN = Math.max(...WHO.map(s => plain(s).length));
const WHO_T0 = KT[9] + .9, WHO_CPS = 38, MENU_T = WHO_T0 + WHO_LEN/WHO_CPS + .5;
const ease = x => (x = Math.min(1, Math.max(0, x)), x*x*(3-2*x));
function typedHTML(src, n){ // first n visible characters, keeping the <b> tags intact
  let out = '', seen = 0;
  for (let i = 0; i < src.length && seen < n; i++) {
    if (src[i] === '<') { const j = src.indexOf('>', i); out += src.slice(i, j+1); i = j; continue; }
    out += src[i] === '\n' ? '<br>' : src[i]; seen++;
  }
  return out;
}
let state = {hello:-1, who:-1, menu:false, cur:null, cur2:null};
function skipIntro(){ if (!state.menu) t = Math.max(t, MENU_T + 2.6); }
// switching language retypes the visible text in the other language
new MutationObserver(() => { state.who = -1; if (said) say(...said); H.request(); }).observe(root, {attributes:true, attributeFilter:['lang']});
document.fonts && document.fonts.ready.then(() => H.request());

const look = new THREE.Vector3(), _pA = new THREE.Vector3(), _lA = new THREE.Vector3(), _lB = new THREE.Vector3();
const _sun = new THREE.Vector3(), TAN = Math.tan(C.fov/2*DEG);
let glowS = 0, glitch = 0, drip = 0;
function update(t, dt){
  const T = reduce ? 99 : t;
  let n = 0, last = -9; for (let i = 0; i < 10; i++) if (T >= KT[i]) { n = i+1; last = KT[i]; }
  if (n !== state.hello) { if (n > 0 && t - last < .3) ripple(1.5); state.hello = n; const s = 'HELLOWORLD'.slice(0, n); typedEl.textContent = s.slice(0,5) + (n > 5 ? '\n' + s.slice(5) : ''); }
  const who = WHO[fr() ? 1 : 0];
  const w = T < WHO_T0 ? 0 : Math.min(plain(who).length, Math.floor((T - WHO_T0)*WHO_CPS));
  if (w !== state.who) { state.who = w; whoEl.innerHTML = typedHTML(who, w); if (T - WHO_T0 < WHO_LEN/WHO_CPS) last = Math.max(last, T); }
  if (T >= MENU_T && !state.menu) { state.menu = true; face.classList.add('menu'); skipBtn.hidden = true; showHint(); glitch = 1; ripple(2); idleAt = t; }
  if (gateAt && t > gateAt) { gateAt = 0; if (!trip) run(LURE); }
  const slit = beckon();
  const since = T - last;
  const on = reduce || since < .5 || Math.floor(T*1.8) % 2 === 0;
  // once the terminal is up, the cursor moves down to its prompt
  const bigOn = on && !state.menu;
  if (bigOn !== state.cur) { state.cur = bigOn; curEl.classList.toggle('off', !bigOn); }
  const on2 = state.menu && (t - typedAt < .6 || Math.floor(t*1.8) % 2 === 0);
  if (on2 !== state.cur2) { state.cur2 = on2; cur2.classList.toggle('off', !on2); }
  const flash = 1 + .5*Math.exp(-Math.max(0, since)*10);
  faceMat.uniforms.boost.value = 2.4*flash;
  const target = Math.min(1, n/10*.6 + w/WHO_LEN*.2 + (state.menu ? .25 : 0) + (on ? .1 : 0))*flash;
  glowS += (target - glowS)*Math.min(1, dt*10);

  const tm = reduce ? 0 : t;
  starMat.uniforms.time.value = tm;
  GU.time.value = tm; GU.glow.value = glowS;
  mistMats.forEach(m => { m.uniforms.time.value = tm; m.uniforms.glow.value = glowS; });
  moteMat.uniforms.time.value = tm; moteMat.uniforms.glow.value = glowS;
  finish.uniforms.time.value = t;
  let fade = reduce ? 1 : ease((t - T0)/(T0 > 1 ? 1.2 : 2.6));
  // the flight: x runs from 0 to 1, cam brings the camera to the face, then depth carries it inside
  let x = 0, cam = 0, depth = 0, open = 0;
  if (trip) {
    const s = t - trip.t0, lead = trip.href ? trip.dur*.62 : 1.7;
    x = Math.min(1, s/trip.dur); open = ease(s/(lead*.8)); cam = Math.pow(Math.min(1, s/lead), 2.6);
    depth = Math.max(0, s - lead)*26;
    fade *= 1 - ease((s - trip.dur + .4)/.4);
    GT.travel.value = s*s*5 + s*8; GT.hue.value = trip.href ? .22 + s*.07 : s*.09;
    GT.turn.value = trip.href ? 0 : Math.PI/2*ease((s - 4)/1.6);   // halfway through the long trip the walls become floor and ceiling
    GT.gain.value = 1 + .35*x;
  } else if (slit) { GT.travel.value = t*3; GT.hue.value = .25; GT.turn.value = 0; GT.gain.value = 1; }
  document.body.classList.toggle('trip', !!trip);
  GT.open.value = Math.max(open, slit); gate.visible = GT.open.value > 0;
  finish.uniforms.fade.value = fade; finish.uniforms.split.value = .008 + .05*cam;
  glitch = Math.max(0, glitch - dt*2.2);
  faceMat.uniforms.glitch.value = reduce ? 0 : Math.max(glitch*glitch, open*1.2); faceMat.uniforms.time.value = tm;
  faceMat.uniforms.boost.value *= 1 - ease(open*1.6);
  if (!reduce) {
    if (t > drip) { drip = t + 1.6 + Math.random()*2.6; water.drop((Math.random() - .5)*13, 1.5 + Math.random()*7, -.34, .17); }
    water.step(dt); meteor.update(t, C, asp);
  }
  GU.waves.value = water.texture;
  sunMat.uniforms.time.value = tm;
  sun.position.copy(sky(800, (reduce ? 30.5 : THREE.MathUtils.lerp(20, 30.5, 1 - Math.pow(1 - Math.min(1, Math.max(0, (t - .6)/5.4)), 3)))*DEG));
  sun.quaternion.copy(C.quaternion);
  sunMat.uniforms.k.value = reduce ? .4 : THREE.MathUtils.lerp(.4, 1, 1 - ease((t - OPEN - 1)/4));   // the rays calm down once the opening is over

  // camera: the wide shot of the original, then a slow push in until the face is readable
  if (!drag) { yaw += yawVel*dt; yawVel *= Math.pow(.03, dt); }
  const intro = reduce ? 1 : ease(t/8);
  const near = reduce ? 1 : ease((t - (MENU_T - 3.5))/5);
  const tall = THREE.MathUtils.clamp((1 - asp)/.5, 0, 1);   // 0 on wide screens, 1 on a phone held upright
  const wideD = (asp < .75 ? 21*Math.sqrt(.75/Math.max(asp,.4)) : 21)*(1 + .3*(1-intro));
  // close enough that the face fills most of the height, or most of the width on narrow screens
  const nearD = Math.max(TH/(THREE.MathUtils.lerp(.52, .8, tall)*2*TAN), TW/(.82*2*TAN*asp));
  const d = THREE.MathUtils.lerp(wideD, nearD, near)*zoom;
  for (let i = 0; i < 2; i++) lean[i] += (leanTo[i] - lean[i])*Math.min(1, dt*2.5);
  let a = yaw + lean[0]*.045 + THREE.MathUtils.lerp(.3, .1, near)*(1 - .7*tall) + (reduce ? 0 : THREE.MathUtils.lerp(.16, .06, near)*Math.sin(t*.045));
  a -= (a - 2*Math.PI*Math.round(a/(2*Math.PI)))*ease(cam*4);   // the flight starts from the front, wherever the camera was
  const p = pitch + lean[1]*.012 + (reduce ? 0 : .025*Math.sin(t*.07));
  const eyeY = THREE.MathUtils.lerp(1.1, 1.25, near);
  C.position.set(Math.sin(a)*Math.cos(p)*d, eyeY + Math.sin(p)*d, Math.cos(a)*Math.cos(p)*d);
  _lB.set(0, THREE.MathUtils.lerp(1.6 + Math.sin(p)*d*.35, THREE.MathUtils.lerp(3.6, TEXT_Y, tall) + Math.sin(p)*d*.2, near), 0);
  // the opening: low on the water, looking up past the slab's edge at the sun and moon
  const wA = reduce ? 0 : 1 - ease((t - OPEN)/3.4);
  if (wA > 0) {
    const aA = yaw + A_AZ + .015*Math.sin(t*.3), dA = 15.5 - t*.2;
    _pA.set(Math.sin(aA)*dA, .38, Math.cos(aA)*dA); _lA.set(0, 9.4 + t*.05, 0);
    C.position.lerp(_pA, wA); _lB.lerp(_lA, wA);
  }
  if (cam > 0) { _pA.set(0, SH/2, D/2 - depth); C.position.lerp(_pA, cam); _lA.set(0, SH/2, -60 - depth); _lB.lerp(_lA, Math.min(1, cam*1.6)); }
  const fov = 42 + 34*cam; if (C.fov !== fov) { C.fov = fov; C.updateProjectionMatrix(); }
  look.copy(_lB);
  if (H.overlay) H.overlay.style.opacity = fade*(1 - ease(open*4));
  C.lookAt(look);
  C.updateMatrixWorld();
  // the sun shafts start from where the sun is on screen
  _sun.copy(sun.position).project(C);
  const sunK = _sun.z < 1 ? 1 - ease((Math.max(Math.abs(_sun.x), Math.abs(_sun.y)) - 1)/.35) : 0;
  shafts.strength = sunK*(1 - open)*(.25 + .75*sunMat.uniforms.k.value); shafts.aim(_sun.x*.5 + .5, _sun.y*.5 + .5);
  finish.uniforms.rayK.value = shafts.strength*2.2; finish.uniforms.rays.value = shafts.texture;

  // hand the live texture to three, and tell the browser where the page is drawn
  if (L.tex) {
    const pr = R.properties.get(pageTex); if (pr.__webglTexture !== L.tex) { pr.__webglTexture = L.tex; pr.__webglInit = true; }
    faceMat.uniforms.live.value = 1;
  }
  placeFace();
  if (trip && x >= 1) endTrip();
}

const _vp = new THREE.Matrix4(), _v4 = new THREE.Vector4(), _n = new THREE.Vector3();
function clip(p, w){ _v4.set(p.x, p.y, p.z, w).applyMatrix4(_vp); return [_v4.x, _v4.y, _v4.z, _v4.w]; }
function placeFace(){
  facePlane.updateMatrixWorld();
  _vp.multiplyMatrices(C.projectionMatrix, C.matrixWorldInverse);
  const wp = (x,y) => new THREE.Vector3(x,y,0).applyMatrix4(facePlane.matrixWorld);
  const o = wp(-TW/2, TH/2), u = wp(TW/2, TH/2).sub(o).divideScalar(FW), v = wp(-TW/2, -TH/2).sub(o).divideScalar(FH);
  _n.set(0,0,1).transformDirection(facePlane.matrixWorld);
  const facing = !(trip && C.position.z < D/2 + .4) && _n.dot(C.position.clone().sub(wp(0,0))) > .05;
  H.place(L, facing ? H.fromClip(clip(o,1), clip(u,0), clip(v,0)) : null);
}

// Someone who has already seen the opening in this visit starts at the finished terminal.
const Q = new URLSearchParams(location.search), DEBUG = Q.has('debug');
let t = +(Q.get('t') || (sessionStorage.getItem('monolith-seen') && !Q.has('intro') ? MENU_T + 2.6 : 0)), T0 = Q.has('t') ? -9 : t, prev = performance.now();
// ?stargate, the link to share: a moment with the monolith, then the long flight. The address is cleaned up so that
// Back and Reload don't fly again.
let gateAt = 0;
if (Q.has('stargate')) {
  t = T0 = MENU_T + 2.6; gateAt = t + 1.6;
  const rest = new URLSearchParams(Q); rest.delete('stargate');
  history.replaceState(null, '', location.pathname + (rest.size ? '?' + rest : '') + location.hash);
}
if (t >= MENU_T) skipBtn.hidden = true;
const seen = () => { if (state.menu) sessionStorage.setItem('monolith-seen', '1'); };
addEventListener('pagehide', seen);
// If this machine can't keep up, draw fewer pixels: at most two steps down, never back up.
let slow = 0, frames = 0, stalls = 0;
function watch(ms){
  stalls = ms > 120 ? stalls + 1 : 0;
  if ((stalls && stalls < 4) || quality < .6) return;   // a few long frames are a hidden tab or a shader compiling; a run of them is a slow machine
  frames++; slow += ms;
  if (frames < 60 && slow < 2500) return;
  if (slow/frames > 20.5) setQuality(quality*.76);
  frames = slow = 0;
}
function loop(now){
  watch(now - prev);
  const dt = Math.min(.05, Math.max(0, (now - prev)/1000)); prev = now; t += dt;   // a frame's timestamp can predate the last one
  update(t, dt); composer.render();
  requestAnimationFrame(loop);
}
// test hooks: ?t=seconds, ?intro, ?debug, ?fallback, ?cmd=..., ?audit, __render(seconds), __trip(href, seconds into it)
if (DEBUG) { const m = document.createElement('div'); m.id = 'mode'; m.className = 'ui'; m.textContent = H.live ? 'HTML-in-Canvas: live' : 'HTML-in-Canvas unavailable: CSS fallback'; document.body.append(m); }
if (Q.has('cmd')) setTimeout(() => { t = Math.max(t, MENU_T + 3); requestAnimationFrame(() => run(Q.get('cmd'))); }, 0);
if (Q.has('audit')) document.fonts.ready.then(() => {   // does the face fit, in both languages?
  const panel = face.querySelector('.panel'), res = [], was = root.lang;
  face.classList.add('menu');
  for (const lg of ['en', 'fr']) { root.lang = lg; res.push(lg + ':' + (panel.scrollHeight - panel.clientHeight) + '/' + (face.scrollHeight - face.clientHeight)); }
  root.lang = was; console.info('AUDIT ' + res.join(' '));
});
window.__trip = (href, s) => { trip = {href, t0:t - s, dur:href ? 2.1 : 8.5, gone:true}; };
window.__render = sec => { t = sec; update(sec, 1/60); composer.render(); };
requestAnimationFrame(loop);
