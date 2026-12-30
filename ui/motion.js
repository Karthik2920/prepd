// Two small movements on GSAP: the ring that glides between AI cards, and a keyword that pops when you use it.
// Rooms and doors are hall.js. With "Reduce motion" on, or without GSAP, things are simply placed.
(() => {
  const gsap = window.gsap;
  const ok = () => Boolean(gsap) && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  let placed = false;
  window.motion = {
    ring(el, box) {
      if (ok() && placed) return void gsap.to(el, { ...box, opacity: 1, duration: 0.55, ease: "power3.inOut" });
      if (gsap) gsap.set(el, { ...box, opacity: 1 });
      else Object.assign(el.style, { opacity: "1", transform: `translate(${box.x}px, ${box.y}px)`, width: `${box.width}px`, height: `${box.height}px` });
      placed = true;
    },
    pop(el) { if (ok()) gsap.fromTo(el, { scale: 1.3 }, { scale: 1, duration: 0.6, ease: "elastic.out(1, 0.4)", clearProps: "transform" }); },
  };
})();
