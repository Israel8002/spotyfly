import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

export const initScrollTriggers = () => {
  // Check if reduced motion is requested
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReducedMotion) {
    return () => {};
  }

  const triggers: ScrollTrigger[] = [];

  // 1. Hero transition to Discover
  const heroSection = document.getElementById('hero-section');
  const heroLogo = document.getElementById('hero-logo-container');
  const heroContent = document.getElementById('hero-text-content');

  if (heroSection && heroLogo && heroContent) {
    const heroSt = ScrollTrigger.create({
      trigger: heroSection,
      start: 'top top',
      end: 'bottom top',
      scrub: 1.2,
      onUpdate: (self) => {
        const progress = self.progress;
        gsap.to(heroContent, {
          opacity: Math.max(0, 1 - progress * 2.2),
          y: -80 * progress,
          duration: 0.1,
          overwrite: 'auto',
        });
        gsap.to(heroLogo, {
          scale: 1 - progress * 0.35,
          opacity: Math.max(0.1, 1 - progress * 1.5),
          y: -120 * progress,
          duration: 0.1,
          overwrite: 'auto',
        });
      },
    });
    triggers.push(heroSt);
  }

  // 2. Download section entrance
  const downloadSection = document.getElementById('download-section');
  const planCards = document.querySelectorAll('.plan-card');

  if (downloadSection && planCards.length > 0) {
    gsap.set(planCards, { opacity: 0, y: 70, scale: 0.92 });

    const downloadSt = ScrollTrigger.create({
      trigger: downloadSection,
      start: 'top 75%',
      end: 'top 40%',
      scrub: 0.9,
      onUpdate: (self) => {
        const p = self.progress;
        gsap.to(planCards, {
          opacity: p,
          y: 70 * (1 - p),
          scale: 0.92 + 0.08 * p,
          stagger: 0.15,
          duration: 0.1,
          overwrite: 'auto',
        });
      },
    });
    triggers.push(downloadSt);
  }

  // Return cleanup function
  return () => {
    triggers.forEach((t) => t.kill());
  };
};
