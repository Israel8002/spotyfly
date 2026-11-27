import React, { useEffect, useRef } from 'react';
import { siteConfig } from '../../config/site';
import { initHeroEntrance } from '../../animations/heroAnimations';
import { SoundWave } from './SoundWave';
import { ChevronDown, Sparkles } from 'lucide-react';

interface HeroProps {
  onDiscoverClick: () => void;
}

export const Hero: React.FC<HeroProps> = ({ onDiscoverClick }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const logoRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const subtitleRef = useRef<HTMLParagraphElement | null>(null);
  const ctaRef = useRef<HTMLButtonElement | null>(null);
  const scrollIndicatorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    initHeroEntrance({
      containerRef,
      logoRef,
      titleRef,
      subtitleRef,
      ctaRef,
      scrollIndicatorRef,
    });
  }, []);

  return (
    <section
      id="hero-section"
      ref={containerRef}
      className="relative w-full min-h-screen h-screen flex flex-col items-center justify-between px-6 py-10 z-10 overflow-hidden bg-radial-hero select-none"
    >
      {/* Abstract floating musical glyphs */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <span className="absolute top-[18%] left-[12%] text-2xl sm:text-3xl text-spotifly-green opacity-20 animate-float-slow">♫</span>
        <span className="absolute top-[28%] right-[14%] text-3xl sm:text-4xl text-spotifly-neon opacity-25 animate-float-slow" style={{ animationDelay: '2s' }}>♩</span>
        <span className="absolute bottom-[24%] left-[18%] text-3xl text-spotifly-green opacity-15 animate-float-slow" style={{ animationDelay: '4s' }}>♬</span>
        <span className="absolute bottom-[30%] right-[20%] text-2xl text-spotifly-neon opacity-20 animate-float-slow" style={{ animationDelay: '1s' }}>♪</span>
      </div>

      {/* Top Brand Micro Badge */}
      <div className="pt-2 sm:pt-4 flex items-center gap-2 text-xs tracking-[0.25em] font-extrabold uppercase text-spotifly-green opacity-80">
        <Sparkles className="w-3.5 h-3.5 animate-pulse" />
        <span>{siteConfig.brand.version} • {siteConfig.brand.compatibility}</span>
      </div>

      {/* CENTERPIECE: HERO LOGO SPOTIFLY */}
      <div
        id="hero-logo-container"
        ref={logoRef}
        className="my-auto flex flex-col items-center justify-center relative cursor-pointer group"
        onClick={onDiscoverClick}
      >
        {/* Intense Multi-layer Radial Glow Aura */}
        <div className="absolute w-[320px] sm:w-[480px] h-[320px] sm:h-[480px] rounded-full bg-gradient-to-tr from-[#1ED760] to-[#39FF14] opacity-25 blur-[90px] sm:blur-[120px] pointer-events-none animate-pulse-glow" />
        <div className="absolute w-[200px] sm:w-[280px] h-[200px] sm:h-[280px] rounded-full bg-[#1ED760] opacity-35 blur-[60px] pointer-events-none" />

        {/* Centerpiece High-res SpotiFly Icon */}
        <div className="relative z-10 w-44 h-44 sm:w-60 sm:h-60 md:w-72 md:h-72 transition-transform duration-700 ease-out group-hover:scale-105">
          <img
            src={siteConfig.brand.logo.src}
            alt={siteConfig.brand.logo.alt}
            className="w-full h-full object-contain filter drop-shadow-[0_0_35px_rgba(30,215,96,0.55)] group-hover:drop-shadow-[0_0_60px_rgba(57,255,20,0.85)]"
          />
        </div>

        {/* Brand Name Typography */}
        <div className="mt-6 sm:mt-8 flex items-baseline tracking-tighter">
          <span className="text-4xl sm:text-6xl md:text-7xl font-black text-white">Spoti</span>
          <span className="text-4xl sm:text-6xl md:text-7xl font-black text-spotifly-green text-glow-green">Fly</span>
        </div>

        {/* Soundwave beneath the logo */}
        <div className="mt-4 sm:mt-5 w-48 sm:w-64 opacity-90">
          <SoundWave barCount={32} />
        </div>
      </div>

      {/* Cinematic Text, Subtitle, CTA and Scroll Indicator */}
      <div id="hero-text-content" className="w-full max-w-4xl text-center flex flex-col items-center pb-4 z-10">
        <h1
          ref={titleRef}
          className="text-2xl sm:text-4xl md:text-5xl font-black uppercase tracking-wider text-white max-w-3xl leading-tight font-cinematic"
        >
          {siteConfig.brand.tagline}
        </h1>

        <p
          ref={subtitleRef}
          className="mt-3 text-sm sm:text-lg md:text-xl text-spotifly-muted max-w-xl font-medium"
        >
          {siteConfig.brand.heroSubtitle}
        </p>

        {/* CTA Button: DESCUBRE SPOTIFLY */}
        <div className="mt-8 flex flex-col sm:flex-row items-center gap-4">
          <button
            ref={ctaRef}
            onClick={onDiscoverClick}
            type="button"
            className="group relative inline-flex items-center justify-center gap-3 px-10 py-4 sm:px-12 sm:py-5 rounded-full font-black text-sm sm:text-base uppercase tracking-widest text-black bg-gradient-to-r from-spotifly-green to-spotifly-neon hover:from-spotifly-neon hover:to-spotifly-green transition-all duration-300 transform hover:scale-105 active:scale-95 shadow-glow-green hover:shadow-glow-neon"
          >
            <span>{siteConfig.brand.heroCtaText}</span>
            <ChevronDown className="w-5 h-5 transition-transform duration-300 group-hover:translate-y-1" />
          </button>
        </div>

        {/* Animated Scroll Indicator */}
        <div
          ref={scrollIndicatorRef}
          onClick={onDiscoverClick}
          className="mt-8 flex flex-col items-center gap-2 text-xs font-bold tracking-[0.2em] uppercase text-spotifly-muted cursor-pointer hover:text-spotifly-green transition-colors duration-200"
        >
          <span>SCROLL</span>
          <div className="w-5 h-9 rounded-full border-2 border-white/20 flex items-start justify-center p-1">
            <div className="w-1.5 h-2.5 rounded-full bg-spotifly-green animate-bounce" />
          </div>
        </div>
      </div>
    </section>
  );
};
