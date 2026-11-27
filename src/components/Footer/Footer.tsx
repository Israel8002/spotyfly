import React from 'react';
import { siteConfig } from '../../config/site';

export const Footer: React.FC = () => {
  return (
    <footer className="relative w-full py-16 px-6 bg-spotifly-deep border-t border-white/5 z-10 overflow-hidden select-none">
      <div className="max-w-4xl mx-auto flex flex-col items-center justify-center text-center space-y-6">
        {/* Small centered SpotiFly logo */}
        <div className="relative group">
          <div className="absolute inset-0 bg-[#1ED760]/20 blur-xl rounded-full pointer-events-none group-hover:bg-[#39FF14]/30 transition-all duration-500" />
          <img
            src={siteConfig.brand.logo.src}
            alt={siteConfig.brand.logo.alt}
            className="w-12 h-12 object-contain relative z-10 transition-transform duration-300 group-hover:scale-110"
          />
        </div>

        {/* Brand Name */}
        <div className="text-xl font-black tracking-tight text-white">
          <span>Spoti</span>
          <span className="text-spotifly-green">Fly</span>
        </div>

        {/* Philosophical tagline */}
        <p className="text-sm sm:text-base font-bold tracking-[0.2em] uppercase text-gray-400 font-cinematic">
          HECHO PARA LOS QUE VIVEN LA MÚSICA.
        </p>

        {/* Micro Divider */}
        <div className="w-16 h-0.5 bg-gradient-to-r from-transparent via-spotifly-green/40 to-transparent" />

        {/* Privacy Policy Link */}
        <div>
          <a
            href={siteConfig.urls.privacyPolicy}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-spotifly-muted hover:text-spotifly-green transition-colors duration-200 underline decoration-white/20 hover:decoration-spotifly-green underline-offset-4"
          >
            Política de Privacidad
          </a>
        </div>

        {/* Copyright */}
        <div className="text-xs text-spotifly-muted space-y-1">
          <p>© {siteConfig.brand.year} SpotiFly. Todos los derechos reservados.</p>
          <p className="text-[11px] text-gray-600">
            {siteConfig.brand.developers.join(' • ')} • {siteConfig.brand.version}
          </p>
        </div>
      </div>
    </footer>
  );
};
