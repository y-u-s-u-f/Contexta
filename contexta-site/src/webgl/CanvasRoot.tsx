import { Canvas } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import Scene from "./Scene";

// Fixed WebGL layer behind the DOM. Pauses when the tab is hidden.
export default function CanvasRoot() {
  const [active, setActive] = useState(true);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onVis = () => setActive(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  return (
    <div className="canvas-layer" ref={wrap} aria-hidden="true">
      <Canvas
        dpr={[1, 1.75]}
        gl={{ antialias: false, alpha: false, powerPreference: "high-performance" }}
        camera={{ position: [0, 0, 3.1], fov: 42 }}
        frameloop={active ? "always" : "never"}
      >
        <Scene />
      </Canvas>
    </div>
  );
}
