import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { scroll } from "../lib/scrollStore";

// ~520 luminous motes drifting in a shallow field — depth, never density.
const COUNT = 520;

const VERT = /* glsl */ `
uniform float uTime;
uniform float uDawn;
attribute float aSeed;
attribute float aSize;
varying float vAlpha;
varying float vTeal;
void main(){
  vec3 p = position;
  float s = aSeed * 6.2831;
  p.x += sin(uTime*0.12 + s) * 0.5;
  p.y += cos(uTime*0.09 + s*1.3) * 0.35;
  p.z += sin(uTime*0.07 + s*0.7) * 0.4;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * (150.0 / -mv.z), 1.0, 26.0) * (1.0 - uDawn);
  float depth = smoothstep(-6.0, 1.0, mv.z);
  vAlpha = depth * (1.0 - uDawn);
  vTeal = fract(aSeed * 3.7);
}
`;

const FRAG = /* glsl */ `
precision highp float;
varying float vAlpha;
varying float vTeal;
void main(){
  vec2 uv = gl_PointCoord - 0.5;
  float d = exp(-dot(uv,uv) * 9.0);
  vec3 teal = vec3(0.18, 0.72, 0.62);
  vec3 indigo = vec3(0.42, 0.44, 0.95);
  vec3 col = mix(teal, indigo, step(0.86, vTeal)); // a few patient-indigo motes
  gl_FragColor = vec4(col * d * 1.1, d * vAlpha * 0.34);
}
`;

export default function GlyphMotes() {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(COUNT * 3);
    const seed = new Float32Array(COUNT);
    const size = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 9;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 5;
      pos[i * 3 + 2] = -Math.random() * 6 + 0.5;
      seed[i] = Math.random();
      // cubic falloff: most motes fine, a few soft bokeh — depth, not soup
      size[i] = 0.35 + Math.pow(Math.random(), 3) * 3.2;
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    return g;
  }, []);

  const uniforms = useMemo(
    () => ({ uTime: { value: 0 }, uDawn: { value: 0 } }),
    [],
  );

  useFrame((state, dt) => {
    if (!matRef.current) return;
    matRef.current.uniforms.uTime.value = state.clock.elapsedTime;
    const dawn = THREE.MathUtils.smoothstep(scroll.progress, 0.3, 0.46);
    matRef.current.uniforms.uDawn.value = THREE.MathUtils.damp(
      matRef.current.uniforms.uDawn.value,
      dawn,
      4,
      dt,
    );
  });

  return (
    <points geometry={geo}>
      <shaderMaterial
        ref={matRef}
        vertexShader={VERT}
        fragmentShader={FRAG}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
}
