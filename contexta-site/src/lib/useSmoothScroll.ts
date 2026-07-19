import { useEffect } from "react";
import Lenis from "lenis";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { scroll, setPointerTarget } from "./scrollStore";

gsap.registerPlugin(ScrollTrigger);

// Wires Lenis smooth scroll into GSAP's ticker + ScrollTrigger, feeds the
// frame-mutable scroll store, and sets up global reveal + pointer tracking.
export function useSmoothScroll() {
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroll.reduced = reduced;

    const lenis = new Lenis({
      duration: 1.15,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: !reduced,
      wheelMultiplier: 0.95,
      touchMultiplier: 1.5,
    });

    lenis.on("scroll", ({ scroll: s, limit, velocity }: any) => {
      scroll.progress = limit > 0 ? s / limit : 0;
      scroll.velocity = gsap.utils.clamp(-1, 1, velocity / 60);
      ScrollTrigger.update();
    });

    (window as unknown as { __lenis?: Lenis }).__lenis = lenis;

    const tick = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    // Global reveal-on-enter for anything tagged .reveal / .reveal-line
    const revealEls = gsap.utils.toArray<HTMLElement>(".reveal, .reveal-line");
    const observers: ScrollTrigger[] = [];
    revealEls.forEach((el) => {
      // already in view on load / after an anchor jump → show immediately
      if (el.getBoundingClientRect().top < window.innerHeight * 0.92) {
        el.classList.add("is-in");
        return;
      }
      const show = () => el.classList.add("is-in");
      observers.push(
        ScrollTrigger.create({
          trigger: el,
          start: "top 88%",
          onEnter: show,
          onEnterBack: show,
        }),
      );
    });

    // Pointer target (smoothed inside the R3F loop)
    const onMove = (e: PointerEvent) => {
      setPointerTarget(
        (e.clientX / window.innerWidth) * 2 - 1,
        -((e.clientY / window.innerHeight) * 2 - 1),
      );
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    ScrollTrigger.refresh();

    return () => {
      window.removeEventListener("pointermove", onMove);
      gsap.ticker.remove(tick);
      observers.forEach((o) => o.kill());
      lenis.destroy();
    };
  }, []);
}
