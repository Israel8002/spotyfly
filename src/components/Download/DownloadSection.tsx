import React from 'react';
import { siteConfig } from '../../config/site';
import { VersionCard } from '../VersionSelector/VersionCard';
import { Sparkles, ShieldCheck } from 'lucide-react';

export const DownloadSection: React.FC = () => {
  return (
    <section
      id="download-section"
      className="relative w-full py-28 sm:py-36 px-6 sm:px-12 bg-black z-10 overflow-hidden"
    >
      {/* Background ambient lighting */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[900px] h-[500px] bg-gradient-to-b from-[#1ED760]/12 via-[#39FF14]/5 to-transparent blur-[140px] pointer-events-none" />
      <div className="absolute bottom-10 left-10 w-96 h-96 bg-[#1ED760]/5 blur-[100px] pointer-events-none" />
      <div className="absolute top-20 right-10 w-96 h-96 bg-[#39FF14]/5 blur-[100px] pointer-events-none" />

      {/* Section Header */}
      <div className="max-w-4xl mx-auto text-center mb-16 sm:mb-24 relative z-10">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/5 border border-white/10 text-spotifly-neon text-xs font-black uppercase tracking-[0.2em] mb-6">
          <Sparkles className="w-3.5 h-3.5" />
          <span>ACCESO DIRECTO</span>
        </div>

        <h2 className="text-3xl sm:text-5xl md:text-6xl font-black uppercase tracking-tight text-white font-cinematic">
          TU MÚSICA <span className="text-spotifly-green text-glow-green">TE ESPERA.</span>
        </h2>

        <p className="mt-4 text-base sm:text-xl text-spotifly-muted font-medium max-w-xl mx-auto">
          Elige cómo quieres disfrutar SpotiFly.
        </p>
      </div>

      {/* Plans Comparison Grid - Balanced 2-Card Layout */}
      <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-8 lg:gap-12 items-stretch justify-items-center relative z-10">
        {/* SPOTIFLY FREE */}
        <VersionCard plan={siteConfig.plans.free} isPopular={false} />

        {/* SPOTIFLY PREMIUM */}
        <VersionCard plan={siteConfig.plans.premium} isPopular={true} />
      </div>

      {/* Security and Hardware Binding Notice */}
      <div className="max-w-2xl mx-auto mt-16 sm:mt-20 text-center relative z-10">
        <div className="inline-flex flex-wrap items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#121212]/80 border border-white/10 text-xs text-gray-400">
          <ShieldCheck className="w-4 h-4 text-spotifly-green flex-shrink-0" />
          <span>Activación protegida con cifrado de hardware UUID para uso exclusivo en tu dispositivo Android.</span>
          <a
            href={siteConfig.urls.privacyPolicy}
            target="_blank"
            rel="noopener noreferrer"
            className="text-spotifly-green hover:underline font-medium ml-1"
          >
            Política de Privacidad
          </a>
        </div>
      </div>
    </section>
  );
};
