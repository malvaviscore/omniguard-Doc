// Vigi 3D: escudo con ojo-lente, antena con LED y bracitos, renderizado por raymarching en WebGL (sin librerías).
(function () {
  const VS = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
  const FS = `
precision highp float;
uniform vec2 uRes; uniform float uT,uYaw,uWave,uHappy,uLidTop,uLidBot,uPupil,uBob,uTalk,uScale;
uniform vec2 uGaze; uniform vec3 uLed;
const vec3 CE=vec3(0.,0.2,0.2); const float RE=0.34; const vec3 LEDP=vec3(0.,1.08,0.);
float smax(float a,float b,float k){float h=clamp(.5-.5*(b-a)/k,0.,1.);return mix(b,a,h)+k*h*(1.-h);}
float sdShield(vec2 p){float d1=length(p-vec2(0.55,0.3))-1.3;float d2=length(p-vec2(-0.55,0.3))-1.3;return smax(smax(d1,d2,0.25),p.y-0.78,0.12);}
float sdCap(vec3 p,vec3 a,vec3 b,float r){vec3 pa=p-a,ba=b-a;float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.);return length(pa-ba*h)-r;}
float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}
vec2 opU(vec2 a,vec2 b){return a.x<b.x?a:b;}
vec2 map(vec3 p){
  p.y-=uBob;
  float d2=sdShield(p.xy)+0.12;
  float h=0.10+0.22*sqrt(clamp(-d2/0.6,0.,1.));
  vec2 w=vec2(d2,abs(p.z)-h);
  float body=min(max(w.x,w.y),0.)+length(max(w,0.))-0.12;
  float aL=sdCap(p,vec3(-0.70,0.02,0.),vec3(-0.98,-0.30,0.05),0.10);
  float ang=mix(-0.85,0.55+0.4*sin(uT*8.),uWave);
  vec3 rEnd=vec3(0.70,0.02,0.)+0.46*vec3(cos(ang),sin(ang),0.35);
  float aR=sdCap(p,vec3(0.70,0.02,0.),rEnd,0.10);
  float arms=min(aL,aR);
  vec2 r=vec2(smin(body,arms,0.07),arms<body?6.:1.);
  r=opU(r,vec2(length(p-CE)-RE,2.));
  vec3 q=p-CE; float sph=length(q)-(RE+0.02);
  float k=uHappy*2.4*q.x*q.x;
  r=opU(r,vec2(max(sph,(uLidTop-k)-q.y),3.));
  r=opU(r,vec2(max(sph,q.y-(uLidBot-k)),3.));
  vec3 tq=p-vec3(0.,0.2,0.39);
  r=opU(r,vec2(length(vec2(length(tq.xy)-0.39,tq.z))-0.05,7.));
  r=opU(r,vec2(sdCap(p,vec3(0.,0.72,0.),vec3(0.,1.0,0.),0.035),4.));
  r=opU(r,vec2(length(p-LEDP)-0.085,5.));
  return r;
}
vec3 nrm(vec3 p){vec2 e=vec2(1.,-1.)*0.0008;return normalize(e.xyy*map(p+e.xyy).x+e.yyx*map(p+e.yyx).x+e.yxy*map(p+e.yxy).x+e.xxx*map(p+e.xxx).x);}
float ao(vec3 p,vec3 n){float o=0.,s=1.;for(int i=1;i<=5;i++){float h=0.03*float(i);o+=(h-map(p+n*h).x)*s;s*=0.7;}return clamp(1.-2.5*o,0.,1.);}
vec3 rotY(vec3 v,float a){float c=cos(a),s=sin(a);return vec3(c*v.x+s*v.z,v.y,-s*v.x+c*v.z);}
void main(){
  vec2 uv=(gl_FragCoord.xy-0.5*uRes)/uRes.y;
  vec3 ro=vec3(0.,0.12,4.6), ta=vec3(0.,0.12,0.);
  vec3 ww=normalize(ta-ro), uu=normalize(cross(ww,vec3(0.,1.,0.))), vv=cross(uu,ww);
  vec3 rd=normalize(uv.x*uu+uv.y*vv+uScale*ww);
  ro=rotY(ro,-uYaw); rd=rotY(rd,-uYaw);
  vec3 L1=rotY(normalize(vec3(-0.5,0.8,0.75)),-uYaw), L2=rotY(normalize(vec3(0.9,0.1,0.4)),-uYaw), L3=rotY(normalize(vec3(0.2,0.5,-1.)),-uYaw);
  float t=0.; vec2 hit=vec2(-1.);
  for(int i=0;i<120;i++){vec2 h=map(ro+rd*t); if(h.x<0.0007){hit=vec2(t,h.y);break;} t+=h.x*0.8; if(t>9.) break;}
  vec3 lp=LEDP+vec3(0.,uBob,0.); vec3 w2=lp-ro; float along=dot(w2,rd); float dl=length(w2-rd*along);
  float glow=(0.010/(dl*dl+0.004))*(0.5+0.5*uTalk);
  vec4 o=vec4(0.);
  if(hit.x>0.){
    vec3 p=ro+rd*hit.x, n=nrm(p), v=-rd; float m=hit.y;
    vec3 alb=vec3(0.047,0.147,1.0); float ks=0.45, sh=40.; vec3 emi=vec3(0.);
    if(m>5.5&&m<6.5) alb=vec3(0.028,0.10,0.87);
    if(m>3.5&&m<4.5){alb=vec3(0.015,0.017,0.025);ks=0.6;sh=60.;}
    if(m>6.5){alb=vec3(0.92,0.93,0.96);ks=0.9;sh=90.;}
    if(m>4.5&&m<5.5){alb=uLed*0.35;emi=uLed*(1.1+0.9*uTalk);ks=1.0;sh=120.;}
    if(m>1.5&&m<2.5){
      vec3 ne=normalize(p-vec3(0.,uBob,0.)-CE); vec3 g=normalize(vec3(uGaze,1.));
      float a=acos(clamp(dot(ne,g),-1.,1.));
      alb=vec3(0.88,0.89,0.92); ks=1.0; sh=110.;
      float ir=uPupil+0.19;
      if(a<ir){ alb=mix(vec3(0.02,0.07,0.75),vec3(0.2,0.38,1.0),smoothstep(uPupil,ir,a)); if(a>ir-0.025) alb=vec3(0.005,0.01,0.04); }
      if(a<uPupil) alb=vec3(0.003,0.003,0.006);
      if(uHappy>0.5){ vec3 qe=p-vec3(0.,uBob,0.)-CE; float f=0.10-2.2*qe.x*qe.x; alb=vec3(0.047,0.147,1.0); ks=0.45; sh=40.; if(abs(qe.y-f)<0.038 && abs(qe.x)<0.23 && qe.z>0.) alb=vec3(0.95,0.96,0.98); }
    }
    float dif=max(dot(n,L1),0.), fil=max(dot(n,L2),0.), bk=max(dot(n,L3),0.);
    float fr=pow(1.-max(dot(n,v),0.),3.), oc=ao(p,n);
    float spc=pow(max(dot(n,normalize(L1+v)),0.),sh)*ks;
    vec3 col=alb*(0.10*oc+0.95*dif*vec3(1.,0.97,0.92)+0.35*fil*vec3(0.6,0.75,1.))+spc+bk*0.5*vec3(0.5,0.7,1.)+fr*0.55*vec3(0.45,0.6,1.)*oc+emi;
    col=pow(col,vec3(0.4545));
    o=vec4(col,1.);
  }
  vec3 gc=uLed*glow; float ga=clamp(glow*0.9,0.,1.);
  o.rgb=o.rgb+gc*(1.-o.a*0.6); o.a=max(o.a,ga);
  gl_FragColor=vec4(min(o.rgb,vec3(1.)),o.a);
}`;
  function sh(gl, type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
  const LED = { verde: [0.05, 0.9, 0.22], ambar: [1, 0.68, 0.04], rojo: [1, 0.14, 0.1] };
  function params(pose, t, talk, o = {}) {
    const blinkPh = (t % 3.7) / 3.7, b = blinkPh < 0.04 ? Math.sin(Math.PI * blinkPh / 0.04) : 0;
    let p = { gaze: [0.14 * Math.sin(t * 0.7), 0.07 * Math.sin(t * 0.9)], pupil: 0.2, led: LED.verde, top: 0.5 - 0.52 * b, bot: -0.5 + 0.46 * b, happy: 0, wave: 0, yaw: 0.3 * Math.sin(t * 0.55), shake: 0 };
    if (pose === 'buscando') Object.assign(p, { gaze: [0.45 * Math.cos(t * 1.1), 0.28 * Math.sin(t * 1.7)], led: LED.ambar, yaw: 0.45 * Math.sin(t * 0.8) });
    if (pose === 'alerta') { const f = (t * 2.5) % 1 < 0.5 ? 1 : 0.35; Object.assign(p, { pupil: 0.12, gaze: [0, 0], led: LED.rojo.map((c) => c * f), shake: 1, yaw: 0.12 * Math.sin(t * 0.7) }); }
    if (pose === 'feliz') Object.assign(p, { happy: 1, top: 0.5, bot: -0.5, wave: o.wave ? 1 : 0 });
    if (o.yaw !== undefined) p.yaw += o.yaw;
    return p;
  }
  window.makeVigi = function (cv) {
    const gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl, gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = {}; ['uRes', 'uT', 'uYaw', 'uWave', 'uHappy', 'uLidTop', 'uLidBot', 'uPupil', 'uBob', 'uTalk', 'uScale', 'uGaze', 'uLed'].forEach((n) => (U[n] = gl.getUniformLocation(pr, n)));
    return function draw(pose, t, talk = 0, o = {}) {
      const p = params(pose, t, talk, o);
      gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(U.uRes, cv.width, cv.height); gl.uniform1f(U.uT, t);
      gl.uniform1f(U.uYaw, p.yaw + (p.shake ? Math.sin(t * 55) * 0.05 : 0)); gl.uniform1f(U.uWave, p.wave); gl.uniform1f(U.uHappy, p.happy);
      gl.uniform1f(U.uLidTop, p.top); gl.uniform1f(U.uLidBot, p.bot); gl.uniform1f(U.uPupil, p.pupil);
      gl.uniform1f(U.uBob, Math.sin(t * 2.4) * 0.05 + talk * 0.04); gl.uniform1f(U.uTalk, talk); gl.uniform1f(U.uScale, o.zoom || 1.8);
      gl.uniform2f(U.uGaze, p.gaze[0], p.gaze[1]); gl.uniform3f(U.uLed, p.led[0], p.led[1], p.led[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.finish();
    };
  };
})();
