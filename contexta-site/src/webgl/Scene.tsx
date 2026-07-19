import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useMemo } from "react";
import Waveform from "./Waveform";
import GlyphMotes from "./GlyphMotes";
import Effects from "./Effects";
import { scroll } from "../lib/scrollStore";

export default function Scene() {
  const { scene } = useThree();
  const dark = useMemo(() => new THREE.Color("#070c0d"), []);
  const paper = useMemo(() => new THREE.Color("#f7f7f4"), []);
  const tmp = useMemo(() => new THREE.Color(), []);

  useFrame(() => {
    // dawn: clear-color lerps dark → paper as the reader passes the dark sections.
    const light = THREE.MathUtils.smoothstep(scroll.progress, 0.34, 0.5);
    scroll.light = light;
    tmp.copy(dark).lerp(paper, light);
    scene.background = tmp;
  });

  return (
    <>
      <Waveform />
      <GlyphMotes />
      <Effects />
    </>
  );
}
