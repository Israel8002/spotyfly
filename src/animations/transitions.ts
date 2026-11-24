import { gsap } from 'gsap';

export const smoothScrollTo = (elementId: string, durationMs = 800) => {
  const el = document.getElementById(elementId);
  if (!el) return;

  el.scrollIntoView({
    behavior: 'smooth',
    block: 'start',
  });
};

export const scrollToElement = smoothScrollTo;

export const animateSoundwaves = (bars: HTMLElement[]) => {
  bars.forEach((bar, index) => {
    const randomDuration = 0.6 + Math.random() * 0.7;
    const randomScale = 0.25 + Math.random() * 0.85;

    gsap.to(bar, {
      scaleY: randomScale,
      duration: randomDuration,
      repeat: -1,
      yoyo: true,
      ease: 'sine.inOut',
      delay: index * 0.08,
      transformOrigin: 'bottom center',
    });
  });
};
