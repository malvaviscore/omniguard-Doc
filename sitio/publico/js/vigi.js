// Vigi en 3D, dibujado por la tarjeta gráfica y sin librerías. Mismo modelo que brand/video/_generador/vigi3d.js.
const VERTICES = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const FRAGMENTOS = `
precision highp float;
uniform vec2 uRes; uniform float uT,uYaw,uWave,uHappy,uLidTop,uLidBot,uPupil,uBob,uScale;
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
  vec3 ro=vec3(0.,0.2,4.6), ta=vec3(0.,0.2,0.);
  vec3 ww=normalize(ta-ro), uu=normalize(cross(ww,vec3(0.,1.,0.))), vv=cross(uu,ww);
  vec3 rd=normalize(uv.x*uu+uv.y*vv+uScale*ww);
  ro=rotY(ro,-uYaw); rd=rotY(rd,-uYaw);
  vec3 L1=rotY(normalize(vec3(-0.5,0.8,0.75)),-uYaw), L2=rotY(normalize(vec3(0.9,0.1,0.4)),-uYaw), L3=rotY(normalize(vec3(0.2,0.5,-1.)),-uYaw);
  // Solo se recorren los rayos que pasan cerca de Vigi.
  float cerca=length(cross(rd,vec3(0.,0.1,0.)-ro));
  float t=3.; vec2 hit=vec2(-1.);
  if(cerca<1.4) for(int i=0;i<90;i++){vec2 h=map(ro+rd*t); if(h.x<0.0007){hit=vec2(t,h.y);break;} t+=h.x*0.8; if(t>6.2) break;}
  vec3 lp=LEDP+vec3(0.,uBob,0.); vec3 w2=lp-ro; float along=dot(w2,rd); float dl=length(w2-rd*along);
  float glow=(0.010/(dl*dl+0.004))*0.55*smoothstep(0.5,0.38,abs(uv.x))*smoothstep(0.5,0.38,abs(uv.y));
  vec4 o=vec4(0.);
  if(hit.x>0.){
    vec3 p=ro+rd*hit.x, n=nrm(p), v=-rd; float m=hit.y;
    vec3 alb=vec3(0.047,0.147,1.0); float ks=0.45, sh=40.; vec3 emi=vec3(0.);
    if(m>5.5&&m<6.5) alb=vec3(0.028,0.10,0.87);
    if(m>3.5&&m<4.5){alb=vec3(0.015,0.017,0.025);ks=0.6;sh=60.;}
    if(m>6.5){alb=vec3(0.92,0.93,0.96);ks=0.9;sh=90.;}
    if(m>4.5&&m<5.5){alb=uLed*0.35;emi=uLed*1.15;ks=1.0;sh=120.;}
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
const VERDE = [0.05, 0.9, 0.22], AMBAR = [1, 0.4, 0.02];
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Prepara el lienzo y devuelve dibujar(segundos, { x, y, feliz }), o null si el equipo no puede. */
export async function crearVigi(lienzo) {
  const gl = lienzo.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false, failIfMajorPerformanceCaveat: true });
  if (!gl) return null;
  const paralelo = gl.getExtension('KHR_parallel_shader_compile');
  const prog = gl.createProgram();
  for (const [tipo, codigo] of [[gl.VERTEX_SHADER, VERTICES], [gl.FRAGMENT_SHADER, FRAGMENTOS]]) {
    const s = gl.createShader(tipo);
    gl.shaderSource(s, codigo);
    gl.compileShader(s);
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  // Compila sin trabar la página; mientras tanto se ve la imagen fija.
  if (paralelo) while (!gl.isContextLost() && !gl.getProgramParameter(prog, paralelo.COMPLETION_STATUS_KHR)) await espera(30);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const u = (n, ...v) => gl[`uniform${v.length}f`](gl.getUniformLocation(prog, n), ...v);

  return (t, { x = 0, y = 0, feliz = 0 } = {}) => {
    const fase = (t % 3.7) / 3.7;
    const parpadeo = feliz < 0.5 && fase < 0.04 ? Math.sin((Math.PI * fase) / 0.04) : 0;
    gl.viewport(0, 0, lienzo.width, lienzo.height);
    u('uRes', lienzo.width, lienzo.height);
    u('uT', t);
    u('uYaw', x * 0.5);
    u('uGaze', x * 0.5, -y * 0.5);
    u('uPupil', 0.2);
    u('uLidTop', 0.5 - 0.52 * parpadeo);
    u('uLidBot', -0.5 + 0.46 * parpadeo);
    u('uHappy', feliz > 0.5 ? 1 : 0);
    u('uWave', feliz);
    u('uBob', Math.sin(t * 2.4) * 0.05);
    u('uScale', 1.65);
    u('uLed', ...AMBAR.map((c, i) => c + (VERDE[i] - c) * feliz));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
