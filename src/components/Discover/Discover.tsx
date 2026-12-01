import React, { useState } from 'react';
import { CheckCircle2, ChevronDown } from 'lucide-react';
import { siteConfig } from '../../config/site';
import { PhoneMockup } from '../AppShowcase/PhoneMockup';

interface DiscoverProps {
  onGoToDownload: () => void;
}

export const Discover: React.FC<DiscoverProps> = ({ onGoToDownload }) => {
  const { showcase } = siteConfig;
  const [index, setIndex] = useState(0);
  const slide = showcase[index];
  const move = (direction: number) => {
    setIndex((current) => (current + direction + showcase.length) % showcase.length);
  };

  return (
    <section
      id="discover-section"
      aria-labelledby="discover-title"
      className="relative w-full py-24 sm:py-32 px-6 sm:px-12 bg-spotifly-deep z-10 overflow-hidden"
    >
      <div className="absolute top-10 left-1/2 -translate-x-1/2 w-[800px] h-[400px] bg-gradient-to-b from-[#1ED760]/10 to-transparent blur-[120px] pointer-events-none" />

      <div className="relative max-w-4xl mx-auto text-center mb-10 sm:mb-14">
        <h2 id="discover-title" className="text-3xl sm:text-5xl md:text-6xl font-black uppercase tracking-tight text-white font-cinematic">
          DESCUBRE <span className="text-spotifly-green text-glow-green">SPOTIFLY</span>
        </h2>
        <p className="mt-4 text-base sm:text-xl text-spotifly-muted font-medium">
          Explora las pantallas de SpotiFly para Android.
        </p>
      </div>

      <div className="relative max-w-6xl mx-auto">
        <div className="max-w-md mx-auto mb-10 sm:mb-14">
          <label htmlFor="showcase-screen" className="block mb-2 text-sm font-semibold text-gray-200">
            Pantalla
          </label>
          <div className="relative">
            <select
              id="showcase-screen"
              value={index}
              onChange={(event) => setIndex(Number(event.target.value))}
              className="w-full min-h-12 appearance-none rounded-xl border border-white/20 bg-[#121212] px-4 py-3 pr-10 text-base font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-spotifly-green"
            >
              {showcase.map((item, itemIndex) => (
                <option key={item.id} value={itemIndex}>{item.title}</option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-spotifly-green" />
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => move(-1)}
              className="min-h-11 rounded-full border border-white/15 px-4 text-sm font-bold text-white hover:border-spotifly-green hover:text-spotifly-green focus-visible:outline focus-visible:outline-2 focus-visible:outline-spotifly-green"
            >
              Anterior
            </button>
            <p role="status" aria-atomic="true" className="text-sm tabular-nums text-gray-300">
              <span className="sr-only">{slide.title}, pantalla </span>
              {index + 1} de {showcase.length}
            </p>
            <button
              type="button"
              onClick={() => move(1)}
              className="min-h-11 rounded-full border border-white/15 px-4 text-sm font-bold text-white hover:border-spotifly-green hover:text-spotifly-green focus-visible:outline focus-visible:outline-2 focus-visible:outline-spotifly-green"
            >
              Siguiente
            </button>
          </div>
        </div>

        <div className="showcase-item flex flex-col lg:flex-row items-center justify-center gap-10 lg:gap-16">
          <div className="w-full lg:w-1/2 flex justify-center mockup-phone">
            <div className="relative group w-full max-w-[280px] sm:max-w-[320px] md:max-w-[360px]">
              <div className="absolute -inset-4 rounded-[52px] bg-gradient-to-r from-spotifly-green/20 to-spotifly-neon/20 blur-2xl opacity-60 group-hover:opacity-100 transition-opacity duration-700 pointer-events-none" />
              <PhoneMockup imageSrc={slide.image} altText={slide.alt} />
            </div>
          </div>

          <div className="w-full lg:w-1/2 showcase-text-col max-w-xl">
            <h3 className="text-2xl sm:text-4xl font-extrabold text-white leading-tight mb-3">{slide.title}</h3>
            <p className="text-base text-spotifly-muted leading-relaxed mb-6">{slide.description}</p>

            <ul className="space-y-3 mb-6">
              {slide.highlights.map((highlight) => (
                <li key={highlight} className="flex items-start gap-3 text-base font-semibold text-gray-200">
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 w-5 h-5 text-spotifly-green flex-shrink-0" />
                  <span>{highlight}</span>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={onGoToDownload}
              className="inline-flex items-center min-h-11 text-sm font-bold uppercase tracking-widest text-spotifly-green hover:text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-spotifly-green"
            >
              Descargar SpotiFly
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
