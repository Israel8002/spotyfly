import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { siteConfig } from '../../config/site';
import { PhoneMockup } from '../AppShowcase/PhoneMockup';

interface DiscoverProps {
  onGoToDownload: () => void;
}

export const Discover: React.FC<DiscoverProps> = ({ onGoToDownload }) => {
  const { showcase } = siteConfig;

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
        <button
          type="button"
          onClick={onGoToDownload}
          className="mt-3 inline-flex min-h-11 items-center text-sm font-bold text-spotifly-green hover:text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-spotifly-green"
        >
          Ir a la descarga
        </button>
      </div>

      <div className="relative mx-auto max-w-5xl divide-y divide-white/10">
        {showcase.map((slide, index) => (
          <article
            key={slide.id}
            aria-labelledby={`showcase-${slide.id}-title`}
            className="grid items-center gap-8 py-12 first:pt-0 last:pb-0 md:grid-cols-2 md:gap-12 md:py-16 lg:gap-20"
          >
            <div className="mx-auto w-full max-w-md">
              <h3 id={`showcase-${slide.id}-title`} className="mb-3 text-2xl font-extrabold leading-tight sm:text-4xl">
                {slide.title}
              </h3>
              <p className="mb-5 text-base leading-relaxed text-spotifly-muted">{slide.description}</p>
              <ul className="space-y-2">
                {slide.highlights.map((highlight) => (
                  <li key={highlight} className="flex items-start gap-3 font-semibold text-gray-200">
                    <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-spotifly-green" />
                    <span>{highlight}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className={`mx-auto w-full max-w-[260px] sm:max-w-[280px] ${index % 2 === 0 ? 'md:-order-1' : ''}`}>
              <PhoneMockup imageSrc={slide.image} altText={slide.alt} />
            </div>
          </article>
        ))}
      </div>
    </section>
  );
};
