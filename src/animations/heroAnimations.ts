import { gsap } from 'gsap';

export interface HeroAnimationRefs {
  containerRef: React.RefObject<HTMLDivElement | null>;
  logoRef: React.RefObject<HTMLDivElement | null>;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  subtitleRef: React.RefObject<HTMLParagraphElement | null>;
  ctaRef: React.RefObject<HTMLButtonElement | null>;
  scrollIndicatorRef: React.RefObject<HTMLDivElement | null>;
}

export const initHeroEntrance = (refs: HeroAnimationRefs) => {
  const {
    containerRef,
    logoRef,
    titleRef,
    subtitleRef,
    ctaRef,
    scrollIndicatorRef,
  } = refs;

  if (!containerRef.current || !logoRef.current) return null;

  const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });

  // 1. Initial states
  gsap.set(logoRef.current, { scale: 0.85, opacity: 0, filter: 'blur(10px)' });
  if (titleRef.current) gsap.set(titleRef.current, { y: 40, opacity: 0 });
  if (subtitleRef.current) gsap.set(subtitleRef.current, { y: 30, opacity: 0 });
  if (ctaRef.current) gsap.set(ctaRef.current, { y: 30, opacity: 0, scale: 0.95 });
  if (scrollIndicatorRef.current) gsap.set(scrollIndicatorRef.current, { opacity: 0 });

  // 2. Cinematic Entrance Sequence
  tl.to(logoRef.current, {
    scale: 1,
    opacity: 1,
    filter: 'blur(0px)',
    duration: 1.6,
    ease: 'expo.out',
  })
    .to(
      titleRef.current,
      {
        y: 0,
        opacity: 1,
        duration: 1.1,
      },
      '-=0.8'
    )
    .to(
      subtitleRef.current,
      {
        y: 0,
        opacity: 1,
        duration: 0.9,
      },
      '-=0.6'
    )
    .to(
      ctaRef.current,
      {
        y: 0,
        opacity: 1,
        scale: 1,
        duration: 0.8,
        ease: 'back.out(1.5)',
      },
      '-=0.5'
    )
    .to(
      scrollIndicatorRef.current,
      {
        opacity: 1,
        duration: 0.8,
      },
      '-=0.3'
    );

  // 3. Continuous floating & glowing ambient animation
  gsap.to(logoRef.current, {
    y: '-=10',
    duration: 3.5,
    repeat: -1,
    yoyo: true,
    ease: 'sine.inOut',
  });

  return tl;
};
