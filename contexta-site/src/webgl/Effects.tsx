import { EffectComposer, Bloom, Noise, Vignette } from "@react-three/postprocessing";
import { BlendFunction } from "postprocessing";
import * as THREE from "three";

// HDR-selective bloom: only shader-pushed emissive (values > 1) blooms, so the
// glow stays on the signal and never smears the (DOM) type. Grain unifies the material.
export default function Effects() {
  return (
    <EffectComposer multisampling={0} frameBufferType={THREE.HalfFloatType}>
      <Bloom
        intensity={0.72}
        luminanceThreshold={1.0}
        luminanceSmoothing={0.3}
        mipmapBlur
        radius={0.75}
      />
      <Noise opacity={0.035} blendFunction={BlendFunction.OVERLAY} />
      <Vignette eskil={false} offset={0.28} darkness={0.62} />
    </EffectComposer>
  );
}
