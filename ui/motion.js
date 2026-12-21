// Prepd's motion, built on GSAP. app.js calls window.motion.* at the moments that matter.
// If GSAP didn't load, or "Reduce motion" is on, each call falls back to placing things directly,
// so the app works the same, only without movement.
(() => {
  const gsap = window.gsap;
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ok = () => Boolean(gsap) && !still();
  if (gsap && window.SplitText) gsap.registerPlugin(window.SplitText);
  const glow = () => window.glow || { rise: 0, power: 1 };

  // How high the sunrise sits on each page: it climbs as you go deeper into practice.
  const SKY = { setup: 0, interview: 0.3, chat: 0.18, fit: 0.22 };

  // Headline: words rise out of a mask and un-blur, one after another.
  // Headlines with a counting number inside are lifted as a whole instead (splitting would copy the number).
  const splits = new WeakMap(); // heading -> { split, tween } while its words are animating
  function headline(h) {
    if (!ok() || !h || !h.textContent.trim()) return;
    settle(h);
    if (h.querySelector("[data-count]") || !window.SplitText) {
      gsap.fromTo(h, { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8, ease: "expo.out", clearProps: "transform,opacity" });
      return;
    }
    const split = window.SplitText.create(h, { type: "words", mask: "words" });
    const tween = gsap.from(split.words, {
      yPercent: 110, opacity: 0, filter: "blur(6px)", duration: 0.9, ease: "expo.out", stagger: 0.05,
      onComplete: () => settle(h),
    });
    splits.set(h, { split, tween });
  }

  // Finish a heading's animation now and put its plain text back. The app calls this before it
  // changes a heading's text, so the animation can never restore old words over new ones.
  function settle(h) {
    const live = h && splits.get(h);
    if (!live) return;
    splits.delete(h);
    live.tween.kill();
    if (h.contains(live.split.words[0])) live.split.revert();
  }

  // A page (or interview view) just appeared: sky moves, headline rises, panels float in.
  function page(name, scope) {
    const root = scope || document.getElementById(`page-${name}`);
    if (!root) return;
    if (gsap && name in SKY) gsap.to(glow(), { rise: SKY[name], power: 1, duration: still() ? 0 : 1.6, ease: "power2.inOut", overwrite: true });
    if (!ok()) return;
    const h = [...root.querySelectorAll("h1")].find((x) => x.offsetParent);
    headline(h);
    const panels = [...root.querySelectorAll(".panel, .band, .ai-opt, .starter")].filter((x) => x.offsetParent && !x.closest("[hidden]"));
    gsap.fromTo(panels, { y: 34, opacity: 0, scale: 0.98 }, { y: 0, opacity: 1, scale: 1, duration: 0.9, ease: "expo.out", stagger: 0.07, delay: 0.12, clearProps: "transform,opacity" });
    const foot = [...root.querySelectorAll(".page-foot > *")].filter((x) => x.offsetParent);
    gsap.fromTo(foot, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7, ease: "expo.out", stagger: 0.06, delay: 0.35, clearProps: "transform,opacity" });
  }

  // The selection ring glides from one AI card to the next.
  let ringPlaced = false;
  function ring(el, box) {
    if (!ok() || !ringPlaced) {
      if (gsap) gsap.set(el, { ...box, opacity: 1 });
      else Object.assign(el.style, { opacity: "1", transform: `translate(${box.x}px, ${box.y}px)`, width: `${box.width}px`, height: `${box.height}px` });
      if (ok()) gsap.fromTo(el, { scale: 1.06, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.6, ease: "back.out(2)" });
      ringPlaced = true;
      return;
    }
    gsap.to(el, { ...box, opacity: 1, duration: 0.55, ease: "power3.inOut" });
  }

  // A score lands: the sunrise flares, then settles.
  function flare() {
    if (!gsap) return;
    const g = glow();
    if (still()) return;
    gsap.timeline({ overwrite: true })
      .to(g, { power: 1.55, rise: Math.max(g.rise, 0.4), duration: 0.5, ease: "power2.out" })
      .to(g, { power: 1, duration: 2.2, ease: "power2.inOut" });
  }

  // The AI is thinking: the glow brightens a little and breathes until the answer arrives.
  let thinkingTween = null;
  function thinking(on) {
    if (!gsap || still()) return;
    if (thinkingTween) { thinkingTween.kill(); thinkingTween = null; }
    if (on) thinkingTween = gsap.to(glow(), { power: 1.3, duration: 1.4, ease: "sine.inOut", yoyo: true, repeat: -1 });
    else gsap.to(glow(), { power: 1, duration: 0.8 });
  }

  // A keyword chip turns green: a small elastic pop.
  function pop(el) {
    if (ok()) gsap.fromTo(el, { scale: 1.3 }, { scale: 1, duration: 0.6, ease: "elastic.out(1, 0.4)", clearProps: "transform" });
  }

  // Buttons press in slightly and spring back, like real ones.
  function press() {
    if (!gsap) return;
    document.addEventListener("pointerdown", (e) => {
      const b = e.target.closest(".btn, .ai-opt, .starter, .send, .speak, .gap");
      if (!b || b.disabled || !ok()) return;
      gsap.to(b, { scale: 0.97, duration: 0.12, ease: "power2.out" });
      const up = () => { gsap.to(b, { scale: 1, duration: 0.5, ease: "elastic.out(1, 0.5)", clearProps: "transform" }); removeEventListener("pointerup", up); };
      addEventListener("pointerup", up);
    });
  }

  // Something new appears inside the current screen (the follow-up card): it rises in.
  function reveal(el) {
    if (ok() && el) gsap.fromTo(el, { y: 18, opacity: 0, scale: 0.98 }, { y: 0, opacity: 1, scale: 1, duration: 0.7, ease: "expo.out", clearProps: "transform,opacity" });
  }

  window.motion = { page, headline, settle, ring, flare, thinking, pop, reveal };
  press();
})();
