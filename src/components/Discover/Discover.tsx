import React from 'react';
import { siteConfig } from '../../config/site';
import { PhoneMockup } from '../AppShowcase/PhoneMockup';
import { Sparkles, CheckCircle2 } from 'lucide-react';

interface DiscoverProps {
  onGoToDownload: () => void;
}

export const Discover: React.FC<DiscoverProps> = ({ onGoToDownload }) => {
  return (
    <section
      id="discover-section"
      className="relative w-full py-28 sm:py-36 px-6 sm:px-12 bg-spotifly-deep z-10 overflow-hidden"
    >
      {/* Background Section Glows */}
      <div className="absolute top-10 left-1/2 -translate-x-1/2 w-[800px] h-[400px] bg-gradient-to-b from-[#1ED760]/10 to-transparent blur-[120px] pointer-events-none" />

      {/* Section Header */}
      <div className="max-w-4xl mx-auto text-center mb-24 sm:mb-32">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/5 border border-white/10 text-spotifly-green text-xs font-black uppercase tracking-[0.2em] mb-6">
          <Sparkles className="w-3.5 h-3.5" />
          <span>EXPERIENCIA VISUAL &amp; AUDITIVA</span>
        </div>

        <h2 className="text-3xl sm:text-5xl md:text-6xl font-black uppercase tracking-tight text-white font-cinematic">
          DESCUBRE <span className="text-spotifly-green text-glow-green">SPOTIFLY</span>
        </h2>

        <p className="mt-4 text-base sm:text-xl text-spotifly-muted font-medium max-w-2xl mx-auto">
          Todo lo que buscas en tu experiencia musical.
        </p>
      </div>

      {/* Showcase Stream: Alternating Phones and Feature Details */}
      <div className="max-w-6xl mx-auto flex flex-col gap-28 sm:gap-40">
        {siteConfig.showcase.map((item, index) => {
          const isEven = index % 2 === 0;

          return (
            <div
              key={item.id}
              className={`showcase-item flex flex-col ${
                isEven ? 'lg:flex-row' : 'lg:flex-row-reverse'
              } items-center justify-between gap-12 sm:gap-16`}
            >
              {/* Phone Mockup Column */}
              <div className="w-full lg:w-1/2 flex justify-center mockup-phone">
                <div className="relative group">
                  <div className="absolute -inset-4 rounded-[52px] bg-gradient-to-r from-spotifly-green/20 to-spotifly-neon/20 blur-2xl opacity-60 group-hover:opacity-100 transition-opacity duration-700 pointer-events-none" />
                  <PhoneMockup imageSrc={item.image} altText={item.title} />
                </div>
              </div>

              {/* Text Description Column */}
              <div className="w-full lg:w-1/2 showcase-text-col max-w-xl">
                <div className="text-xs sm:text-sm font-black uppercase tracking-[0.25em] text-spotifly-green mb-3">
                  {item.tag}
                </div>

                <h3 className="text-2xl sm:text-4xl font-extrabold text-white leading-tight mb-3">
                  {item.title}
                </h3>

                <h4 className="text-base sm:text-xl font-semibold text-spotifly-neon/90 mb-6">
                  {item.subtitle}
                </h4>

                <p className="text-sm sm:text-base text-spotifly-muted leading-relaxed mb-8">
                  {item.description}
                </p>

                {/* Highlight Checkmarks */}
                <div className="space-y-3 mb-8">
                  {item.highlights.map((highlight, hIndex) => (
                    <div key={hIndex} className="flex items-center gap-3 text-sm sm:text-base font-semibold text-gray-200">
                      <CheckCircle2 className="w-5 h-5 text-spotifly-green flex-shrink-0" />
                      <span>{highlight}</span>
                    </div>
                  ))}
                </div>

                {/* Quick Action Button */}
                <button
                  type="button"
                  onClick={onGoToDownload}
                  className="inline-flex items-center gap-2 text-sm font-bold uppercase tracking-widest text-spotifly-green hover:text-white transition-colors group"
                >
                  <span>Obtener esta experiencia</span>
                  <span className="transition-transform duration-300 group-hover:translate-x-1.5">→</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
