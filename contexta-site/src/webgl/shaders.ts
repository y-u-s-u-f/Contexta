// GLSL for the "Verified Signal" — a living ECG/waveform ribbon.
// One uniform, uPhase ∈ [0,4], drives carry → echo → reconcile → verify.

export const NOISE = /* glsl */ `
// Ashima 2D simplex noise
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec2 mod289(vec2 x){return x-floor(x*(1.0/289.0))*289.0;}
vec3 permute(vec3 x){return mod289(((x*34.0)+1.0)*x);}
float snoise(vec2 v){
  const vec4 C=vec4(0.211324865405187,0.366025403784439,-0.577350269189626,0.024390243902439);
  vec2 i=floor(v+dot(v,C.yy));
  vec2 x0=v-i+dot(i,C.xx);
  vec2 i1=(x0.x>x0.y)?vec2(1.0,0.0):vec2(0.0,1.0);
  vec4 x12=x0.xyxy+C.xxzz; x12.xy-=i1;
  i=mod289(i);
  vec3 p=permute(permute(i.y+vec3(0.0,i1.y,1.0))+i.x+vec3(0.0,i1.x,1.0));
  vec3 m=max(0.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.0);
  m=m*m; m=m*m;
  vec3 x=2.0*fract(p*C.www)-1.0;
  vec3 h=abs(x)-0.5;
  vec3 ox=floor(x+0.5);
  vec3 a0=x-ox;
  m*=1.79284291400159-0.85373472095314*(a0*a0+h*h);
  vec3 g;
  g.x=a0.x*x0.x+h.x*x0.y;
  g.yz=a0.yz*x12.xz+h.yz*x12.yw;
  return 130.0*dot(m,g);
}
float hash12(vec2 p){
  vec3 p3=fract(vec3(p.xyx)*0.1031);
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
`;

export const ECG = /* glsl */ `
// Stylized P-QRS-T complex — the shape that makes this Contexta, not an audio viz.
float ecg(float t){
  float p  =  0.12*exp(-pow((t+1.6)*3.0, 2.0));
  float q  = -0.18*exp(-pow((t+0.35)*9.0, 2.0));
  float r  =  1.00*exp(-pow( t        *8.0, 2.0));
  float s  = -0.25*exp(-pow((t-0.35)*9.0, 2.0));
  float tw =  0.22*exp(-pow((t-1.5) *2.5, 2.0));
  return p+q+r+s+tw;
}
float win(float a, float b, float p){
  return smoothstep(a, a+0.18, p) * (1.0 - smoothstep(b-0.25, b, p));
}
`;

export const WAVE_VERT = /* glsl */ `
uniform float uTime;
uniform float uPhase;
uniform float uAmp;
uniform float uAmpScale;
uniform float uReveal;
uniform vec2  uCursor;

varying float vAcross;
varying float vXn;
varying float vEnergy;

${NOISE}
${ECG}

void main(){
  vec3 pos = position;
  vAcross = position.y / 0.25;           // -1..1 across ribbon height
  float xn = position.x / 2.3;           // -1..1 along length
  vXn = xn;

  // 1) calm noise — strict amplitude hierarchy, slow time (a resting ECG, not a rave)
  float warp = snoise(vec2(xn*0.4, uTime*0.05));
  float n = 0.60 * snoise(vec2(xn*0.35 + warp*0.30, uTime*0.06))
          + 0.28 * snoise(vec2(xn*1.30,             uTime*0.14))
          + 0.12 * snoise(vec2(xn*4.00,             uTime*0.45));
  n *= uAmp * uAmpScale;

  // resting heartbeat — one calm QRS per second at center
  float beat = exp(-pow(xn*3.0, 2.0)) * ecg((fract(uTime) - 0.16) * 6.0) * 0.045 * uAmpScale;

  // 2) carry — forward gaussian pulse carrying the QRS
  float carryT = clamp(uPhase, 0.0, 1.0);
  float pPos   = mix(-1.15, 1.15, carryT);
  float carry  = win(0.0, 1.35, uPhase) * exp(-pow((xn - pPos)*6.5, 2.0)) * ecg((xn - pPos)*9.0) * 0.55;

  // 3) echo — reversed, dimmer, wider (a memory, not a copy)
  float echoT  = clamp(uPhase - 1.0, 0.0, 1.0);
  float ePos   = mix(1.15, -1.15, echoT);
  float echo   = win(1.0, 2.35, uPhase) * exp(-pow((xn - ePos)*5.0, 2.0)) * ecg((xn - ePos)*9.0) * 0.19;

  // 4) reconcile — noise damps toward stillness as the pulses meet
  float rec = win(2.0, 3.2, uPhase);
  n *= 1.0 - 0.75 * rec;

  // 5) cursor — soft, tiny attraction
  float cur = exp(-pow((xn - uCursor.x)*2.5, 2.0)) * uCursor.y * 0.05 * uAmpScale;

  pos.y += (n + beat + carry + echo + cur);

  // intro draw-in: reveal from center outwards
  float rev = smoothstep(uReveal, uReveal-0.35, abs(xn));
  pos.y *= rev;

  vEnergy = (carry*2.2 + echo*1.6 + beat*3.0);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

export const WAVE_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uPhase;
uniform float uOpacity;
uniform float uDawn;      // 0 dark/emissive, 1 faded for light sections

varying float vAcross;
varying float vXn;
varying float vEnergy;

${ECG}

void main(){
  // two-tier cross-section: a crisp bright line inside a soft halo — reads as a
  // signal, never a band. The line carries brightness; the halo only carries glow.
  float line = exp(-pow(vAcross * 4.6, 2.0));
  float halo = exp(-pow(vAcross * 1.6, 2.0));

  // verify mask expands from center during phase 3→4
  float vr    = 1.6 * win(3.0, 4.2, uPhase);
  float vMask = smoothstep(vr, vr-0.35, abs(vXn));

  vec3 teal    = vec3(0.051, 0.580, 0.529);   // #0D9488
  vec3 emerald = vec3(0.063, 0.725, 0.506);   // #10B981
  vec3 col = mix(teal, emerald, vMask);

  // incandescence — hot cores go white, never more saturated
  col = mix(col, vec3(0.93, 0.99, 0.96), line*line * clamp(vEnergy, 0.0, 1.0));

  // HDR push — only pulse cores exceed the bloom threshold
  float hdr = 1.0 + 3.0*vEnergy + 1.2*vMask*win(3.0,3.6,uPhase);

  vec3 rgb = col * (line + halo * 0.28) * hdr;
  rgb += (fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898,78.233)))*43758.5453) - 0.5)/200.0; // dither

  float alpha = (line + halo * 0.16) * uOpacity * (1.0 - uDawn);
  gl_FragColor = vec4(rgb, alpha);
}
`;

// Full-screen animated film grain (final pass, keeps canvas + DOM one material)
export const GRAIN_FRAG = /* glsl */ `
uniform float uIntensity;
${NOISE}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){
  float g = hash12(uv * resolution.xy + fract(time)*vec2(311.7, 127.1));
  outputColor = vec4(inputColor.rgb + (g - 0.5) * uIntensity, inputColor.a);
}
`;
