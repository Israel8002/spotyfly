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

  // 2. Discover section mockups entrance and depth
  const showcaseItems = document.querySelectorAll('.showcase-item');
  showcaseItems.forEach((item, index) => {
    const phone = item.querySelector('.mockup-phone');
    const text = item.querySelector('.showcase-text-col');

    if (phone && text) {
      const isEven = index % 2 === 0;
      const initialRotation = isEven ? 8 : -8;
      const initialX = isEven ? -60 : 60;

      gsap.set(phone, {
        opacity: 0,
        y: 80,
        x: initialX,
        rotateY: initialRotation,
        rotateX: 6,
        scale: 0.9,
      });

      gsap.set(text, {
        opacity: 0,
        y: 60,
      });

      const st = ScrollTrigger.create({
        trigger: item as HTMLElement,
        start: 'top 80%',
        end: 'top 35%',
        scrub: 0.8,
        onUpdate: (self) => {
          const p = self.progress;
          gsap.to(phone, {
            opacity: p,
            y: 80 * (1 - p),
            x: initialX * (1 - p),
            rotateY: initialRotation * (1 - p),
            rotateX: 6 * (1 - p),
            scale: 0.9 + 0.1 * p,
            duration: 0.1,
            overwrite: 'auto',
          });
          gsap.to(text, {
            opacity: p,
            y: 60 * (1 - p),
            duration: 0.1,
            overwrite: 'auto',
          });
        },
      });
      triggers.push(st);
    }
  });

  // 3. Download section entrance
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
