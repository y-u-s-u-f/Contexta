import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { WAVE_VERT, WAVE_FRAG } from "./shaders";
import { scroll } from "../lib/scrollStore";

// Three stacked ribbons: back (soft, wide), mid (the signal), front (crisp, small).
const RIBBONS = [
  { z: -0.45, ampScale: 1.4, opacity: 0.22 },
  { z: 0.0, ampScale: 1.0, opacity: 0.4 },
  { z: 0.3, ampScale: 0.7, opacity: 0.34 },
];

function makeUniforms(ampScale: number, opacity: number) {
  return {
    uTime: { value: 0 },
    uPhase: { value: 0 },
    uAmp: { value: 0.11 },
    uAmpScale: { value: ampScale },
    uReveal: { value: 0.0 }, // 0 → hidden, 1.2 → fully drawn from center
    uCursor: { value: new THREE.Vector2(0, 0) },
    uOpacity: { value: opacity },
    uDawn: { value: 0 },
  };
}

export default function Waveform() {
  const group = useRef<THREE.Group>(null);
  const mats = useRef<THREE.ShaderMaterial[]>([]);

  // shared intro/ambient phase clock
  const clock = useRef({ reveal: 0, started: 0, phase: 0, cx: 0, cy: 0 });

  const geometry = useMemo(
    () => new THREE.PlaneGeometry(4.6, 0.5, 1024, 1),
    [],
  );

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const c = clock.current;

    // intro: reveal draws the line out from the center over ~1.6s
    c.reveal = THREE.MathUtils.damp(c.reveal, 1.25, 1.6, dt);

    // phase timeline: intro sweep 0→4 (~6.5s), then ambient loop every ~10s
    c.started += dt;
    const introDur = 6.5;
    if (c.started < introDur) {
      // eased 0→4 across the intro
      const p = c.started / introDur;
      const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      c.phase = eased * 4.0;
    } else {
      const loop = (c.started - introDur) % 10.0;
      // carry→verify over 4s, then rest at 0 for 6s
      c.phase = loop < 4.0 ? loop : 0.0;
    }

    // pointer damping (framerate independent)
    scroll.px = THREE.MathUtils.damp(scroll.px, scroll.ptx, 3, dt);
    scroll.py = THREE.MathUtils.damp(scroll.py, scroll.pty, 3, dt);

    // dawn: line fades as we scroll past the dark sections
    const dawn = THREE.MathUtils.smoothstep(scroll.progress, 0.34, 0.5);

    for (const m of mats.current) {
      if (!m) continue;
      const u = m.uniforms;
      u.uTime.value = t;
      u.uPhase.value = scroll.reduced ? 3.6 : c.phase;
      u.uReveal.value = c.reveal;
      u.uCursor.value.set(scroll.px, scroll.py);
      u.uDawn.value = dawn;
    }

    if (group.current) {
      // whisper of camera-parallax from the cursor
      group.current.rotation.y = THREE.MathUtils.damp(
        group.current.rotation.y,
        scroll.px * 0.02,
        3,
        dt,
      );
      group.current.rotation.x = THREE.MathUtils.damp(
        group.current.rotation.x,
        -scroll.py * 0.015,
        3,
        dt,
      );
      // sit low as a horizon beneath the type; drift gently as the page scrolls
      group.current.position.y = -0.42 + scroll.progress * 0.5;
    }
  });

  return (
    <group ref={group}>
      {RIBBONS.map((r, i) => {
        const uniforms = makeUniforms(r.ampScale, r.opacity);
        return (
          <mesh key={i} geometry={geometry} position={[0, 0, r.z]}>
            <shaderMaterial
              ref={(m) => {
                if (m) mats.current[i] = m;
              }}
              vertexShader={WAVE_VERT}
              fragmentShader={WAVE_FRAG}
              uniforms={uniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
        );
      })}
    </group>
  );
}
