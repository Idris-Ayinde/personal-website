// Set pieces for the landing scene, each self-contained: the water simulation, the sun shafts, the shooting
// stars and the Star Gate. landing.js owns the scene and drives them every frame.
import * as THREE from 'three';
import {Pass, FullScreenQuad} from 'three/addons/postprocessing/Pass.js';

const QUAD_VS = `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`;

/* ---------- water: a height field that obeys the wave equation, with the slab standing in it ---------- */
// The red channel is the height now, green the height one step ago. The ground shader reads its slope.
export class Water {
  constructor(renderer, {n, span, center, slab}) {
    this.R = renderer; this.n = n; this.span = span; this.center = center; this.drops = []; this.acc = 0; this.awake = 0;
    const o = {type:THREE.HalfFloatType, format:THREE.RGBAFormat, minFilter:THREE.LinearFilter, magFilter:THREE.LinearFilter, depthBuffer:false};
    this.a = new THREE.WebGLRenderTarget(n, n, o); this.b = new THREE.WebGLRenderTarget(n, n, o);
    this.mat = new THREE.ShaderMaterial({
      depthTest:false, depthWrite:false,
      uniforms:{s:{value:null}, px:{value:1/n}, drops:{value:Array.from({length:6}, () => new THREE.Vector4())},
        box:{value:new THREE.Vector4(.5 - center.x/span, .5 - center.y/span, slab.x/span, slab.y/span)}},
      vertexShader:QUAD_VS,
      fragmentShader:`uniform sampler2D s;uniform float px;uniform vec4 drops[6],box;varying vec2 vUv;
      bool solid(vec2 p){vec2 q=abs(p-box.xy);return q.x<box.z&&q.y<box.w;}
      float at(vec2 p,float me){return solid(p)?me:texture2D(s,p).r;}   // waves bounce off the slab
      void main(){vec2 c=texture2D(s,vUv).rg;
       if(solid(vUv)){gl_FragColor=vec4(0.);return;}
       float sum=at(vUv+vec2(px,0.),c.r)+at(vUv-vec2(px,0.),c.r)+at(vUv+vec2(0.,px),c.r)+at(vUv-vec2(0.,px),c.r);
       float h=(2.*c.r-c.g+.24*(sum-4.*c.r))*.9925;
       for(int i=0;i<6;i++){vec2 d=vUv-drops[i].xy;h+=drops[i].w*exp(-dot(d,d)/(drops[i].z*drops[i].z));}
       vec2 e=min(vUv,1.-vUv);float rim=smoothstep(0.,.08,min(e.x,e.y));   // and fade away at the rim
       gl_FragColor=vec4(clamp(h,-1.,1.)*mix(.9,1.,rim),c.r*mix(.9,1.,rim),0.,1.);}`
    });
    this.quad = new FullScreenQuad(this.mat);
  }
  // a push on the surface at world x, z
  drop(x, z, amp, radius = .16) {
    if (this.drops.length > 23) return;
    this.drops.push([(x - this.center.x)/this.span + .5, (z - this.center.y)/this.span + .5, radius/this.span, amp]); this.awake = 9;
  }
  step(dt) {
    if (this.awake <= 0) return;   // flat again: nothing to compute
    this.awake -= dt; this.acc = Math.min(this.acc + dt, 1/20);
    const was = this.R.getRenderTarget();
    while (this.acc >= 1/60) {
      this.acc -= 1/60;
      for (const u of this.mat.uniforms.drops.value) { const d = this.drops.shift(); d ? u.set(...d) : u.set(0, 0, 1, 0); }
      this.mat.uniforms.s.value = this.a.texture;
      this.R.setRenderTarget(this.b); this.quad.render(this.R);
      [this.a, this.b] = [this.b, this.a];
    }
    this.R.setRenderTarget(was);
  }
  get texture() { return this.a.texture; }
}

/* ---------- sun shafts: light from the sun smeared away from it, so the slab cuts shadows through the haze ---------- */
// Works at a quarter of the resolution and leaves its picture in .texture; the final pass adds it.
export class Shafts extends Pass {
  constructor() {
    super(); this.needsSwap = false; this.strength = 0;
    const o = {type:THREE.HalfFloatType, depthBuffer:false};
    this.a = new THREE.WebGLRenderTarget(4, 4, o); this.b = new THREE.WebGLRenderTarget(4, 4, o);
    this.pick = new THREE.ShaderMaterial({
      uniforms:{t:{value:null}, sun:{value:new THREE.Vector2()}, asp:{value:1}}, vertexShader:QUAD_VS, depthTest:false,
      fragmentShader:`uniform sampler2D t;uniform vec2 sun;uniform float asp;varying vec2 vUv;
      void main(){vec3 c=min(texture2D(t,vUv).rgb,vec3(6.));vec2 d=(vUv-sun)*vec2(asp,1.);
       gl_FragColor=vec4(max(c-.05,0.)*smoothstep(.45,.75,c.b/max(c.r,.001))*exp(-dot(d,d)*16.),1.);}`   // only white light near the sun: not the stars, not the amber face
    });
    this.smear = new THREE.ShaderMaterial({
      uniforms:{t:{value:null}, sun:{value:new THREE.Vector2()}, len:{value:1}}, vertexShader:QUAD_VS, depthTest:false,
      fragmentShader:`uniform sampler2D t;uniform vec2 sun;uniform float len;varying vec2 vUv;
      float h(vec2 p){p=fract(p*vec2(443.897,441.423));p+=dot(p,p+19.19);return fract(p.x*p.y);}
      void main(){vec2 st=(sun-vUv)*len/20.;vec2 p=vUv+st*h(gl_FragCoord.xy*.017);vec3 c=vec3(0.);float w=1.,s=0.;
       for(int i=0;i<20;i++){c+=texture2D(t,p).rgb*w;s+=w;w*=.95;p+=st;}
       gl_FragColor=vec4(c/s,1.);}`
    });
    this.quad = new FullScreenQuad(this.pick);
  }
  setSize(w, h) { for (const r of [this.a, this.b]) r.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2)); this.pick.uniforms.asp.value = w/h; }
  render(R, _w, read) {
    if (this.strength <= 0) return;
    const go = (mat, from, to) => { mat.uniforms.t.value = from; this.quad.material = mat; R.setRenderTarget(to); this.quad.render(R); };
    go(this.pick, read.texture, this.a);
    this.smear.uniforms.len.value = .9; go(this.smear, this.a.texture, this.b);
    this.smear.uniforms.len.value = .25; go(this.smear, this.b.texture, this.a);   // a second, short pass smooths the steps
  }
  aim(x, y) { this.pick.uniforms.sun.value.set(x, y); this.smear.uniforms.sun.value.set(x, y); }
  get texture() { return this.a.texture; }
}

/* ---------- a shooting star now and then ---------- */
export class Meteor extends THREE.Mesh {
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0,-1,0, 1,-1,0, 0,1,0, 1,1,0], 3)); g.setIndex([0,1,2, 2,1,3]);
    super(g, new THREE.ShaderMaterial({
      transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide,
      uniforms:{head:{value:new THREE.Vector3()}, tail:{value:new THREE.Vector3()}, k:{value:0}, asp:{value:1}},
      vertexShader:`uniform vec3 head,tail;uniform float asp;varying vec2 q;
      void main(){q=position.xy;vec4 a=projectionMatrix*viewMatrix*vec4(tail,1.),b=projectionMatrix*viewMatrix*vec4(head,1.);
       vec2 d=(b.xy/b.w-a.xy/a.w)*vec2(asp,1.);d=normalize(d+1e-6);
       vec4 c=position.x>.5?b:a;c.xy+=vec2(-d.y/asp,d.x)*position.y*.0045*c.w;gl_Position=c;}`,
      fragmentShader:`uniform float k;varying vec2 q;void main(){float a=pow(q.x,3.)*exp(-q.y*q.y*5.);
       gl_FragColor=vec4(mix(vec3(.45,.65,1.),vec3(1.,.95,.85),q.x)*a*k*3.2,1.);}`
    }));
    this.frustumCulled = false; this.visible = false; this.next = 0; this.t0 = -9;
    this.from = new THREE.Vector3(); this.dir = new THREE.Vector3();
  }
  update(t, camera, asp) {
    if (!this.next) this.next = t + 2.5;
    if (t > this.next) {
      const view = camera.getWorldDirection(new THREE.Vector3()), az = Math.atan2(view.x, view.z) + (Math.random() - .5)*1.1, el = .28 + Math.random()*.3;
      this.from.set(Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el)).multiplyScalar(850);
      const s = Math.random() < .5 ? -1 : 1;
      this.dir.set(Math.cos(az)*s, -.25 - Math.random()*.4, -Math.sin(az)*s).normalize();
      this.t0 = t; this.next = t + 5 + Math.random()*9;
    }
    const x = (t - this.t0)/.95; this.visible = x < 1;
    if (!this.visible) return;
    const u = this.material.uniforms, run = 330*x;
    u.head.value.copy(this.from).addScaledVector(this.dir, run);
    u.tail.value.copy(this.from).addScaledVector(this.dir, Math.max(0, run - 130));
    u.k.value = Math.sin(Math.PI*Math.min(1, x))*(1 - x*.4); u.asp.value = asp;
  }
}

/* ---------- the Star Gate: a slit-scan corridor of light behind the slab's face ---------- */
// Drawn as one full-screen triangle pair. Each pixel's ray is followed through the opening in the face to the
// corridor walls, so the view inside has true parallax from outside and simply fills the screen once you are in.
export class Gate extends THREE.Mesh {
  constructor({half, height, z}) {
    super(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      transparent:true, depthTest:false, depthWrite:false,
      uniforms:{open:{value:0}, travel:{value:0}, turn:{value:0}, hue:{value:0}, gain:{value:1}, size:{value:new THREE.Vector3(half, height, z)}},
      vertexShader:`varying vec3 vR;void main(){
       vec3 r=vec3((position.x+projectionMatrix[2][0])/projectionMatrix[0][0],(position.y+projectionMatrix[2][1])/projectionMatrix[1][1],-1.);
       vR=r*mat3(viewMatrix);gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader:`uniform float open,travel,turn,hue,gain;uniform vec3 size;varying vec3 vR;
      float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
      float n2(vec2 x){vec2 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
       return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
      vec3 pal(float x){return max(.5+.5*cos(6.2832*(x+vec3(0.,.33,.62))),0.);}
      void main(){vec3 ro=cameraPosition,rd=normalize(vR);float mask=1.,rim=0.;
       if(ro.z>size.z){   // still outside: look through the opening
        if(rd.z>=-1e-4)discard;
        vec3 p=ro+rd*(size.z-ro.z)/rd.z;
        float ex=size.x*open-abs(p.x),ey=min(p.y-.02,size.y-.02-p.y);
        if(ey<0.)discard;
        mask=smoothstep(0.,.03,ex)*smoothstep(0.,.03,ey);
        rim=exp(-abs(ex)*9.)*(1.-.75*open)*smoothstep(0.,.03,open);
        if(mask+rim<.004)discard;}
       else if(open<1.)discard;   // level with the slab or behind it, not flown in: nothing to see yet
       vec2 q=ro.xy-vec2(0.,size.y*.5);float ca=cos(turn),sa=sin(turn);mat2 m=mat2(ca,-sa,sa,ca);q=m*q;vec2 d=m*rd.xy;
       float side=d.x<0.?-1.:1.,t=(side*size.x-q.x)/(abs(d.x)<1e-4?side*1e-4:d.x);
       float deep=max(size.z-ro.z-rd.z*t,0.),v=q.y+d.y*t,u=deep+travel;
       float ahead=ro.z>size.z?deep:max(-rd.z*t,0.),far=smoothstep(140.,20.,ahead);   // the pattern gets too fine to draw in the distance
       float s1=n2(vec2(v*1.3+side*17.,u*.05)),s2=n2(vec2(v*5.5+side*5.,u*.11)),s3=n2(vec2(v*19.,u*.23+side*9.)),s4=n2(vec2(v*44.,u*.6));
       float l=.012+.42*pow(s1,4.)+1.5*pow(s2,6.)*far+4.2*pow(s3,9.)*far+3.2*pow(s4,10.)*far;
       float cells=step(.80,hash(floor(vec2(v*2.2,u*.28)+side*3.)))*step(.45,fract(v*2.2))*far;   // blocks of light, like the film's
       l+=cells*(.10+.5*s4*s4);
       vec3 c=pow(pal(s1*.55+s2*.35+v*.05+u*.0035+hue),vec3(1.9))*l*1.5;
       c+=vec3(1.)*pow(s3,16.)*far*5.;   // the brightest threads burn white
       c*=exp(-ahead*.02)*.40;
       float mid=abs(d.x)/max(length(vec2(d.y,rd.z)),1e-3);
       c+=mix(vec3(1.,.72,.42),vec3(.7,.85,1.),.5+.5*sin(hue*6.28))*(exp(-mid*75.)*1.6+exp(-mid*15.)*.16);   // the slit everything pours out of
       c=c*gain*mask+vec3(1.,.8,.52)*rim*2.6;
       gl_FragColor=vec4(c,max(mask,min(1.,rim)));}`
    }));
    this.frustumCulled = false; this.renderOrder = 10; this.visible = false;
  }
}
