import { useMemo } from "react";
import { useSmoothScroll } from "./lib/useSmoothScroll";
import { hasWebGL } from "./lib/webgl";
import CanvasRoot from "./webgl/CanvasRoot";
import StaticHero from "./fallback/StaticHero";
import Loader from "./components/Loader";
import EcgProgress from "./components/EcgProgress";
import Nav from "./components/Nav";
import Hero from "./sections/Hero";
import Problem from "./sections/Problem";
import HowItWorks from "./sections/HowItWorks";
import HumanNet from "./sections/HumanNet";
import Showcase from "./sections/Showcase";
import Numbers from "./sections/Numbers";
import Close from "./sections/Close";

export default function App() {
  useSmoothScroll();
  const webgl = useMemo(() => hasWebGL(), []);

  return (
    <>
      <Loader />
      {webgl ? <CanvasRoot /> : <StaticHero />}
      <EcgProgress />
      <div className="content-layer">
        <Nav />
        <main>
          <Hero />
          <Problem />
          <HowItWorks />
          <HumanNet />
          <Showcase />
          <Numbers />
          <Close />
        </main>
      </div>
    </>
  );
}
