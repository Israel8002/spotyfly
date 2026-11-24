import React from 'react';
import { VersionPlan } from '../../config/site';
import { Check, AlertCircle, ArrowUpRight } from 'lucide-react';

interface VersionCardProps {
  plan: VersionPlan;
  isPopular?: boolean;
}

export const VersionCard: React.FC<VersionCardProps> = ({ plan, isPopular = false }) => {
  const isFree = plan.id === 'free';

  return (
    <div
      className={`plan-card relative flex flex-col justify-between w-full max-w-md rounded-3xl p-8 sm:p-10 transition-all duration-500 backdrop-blur-xl ${
        isPopular
          ? 'bg-gradient-to-b from-[#181818] via-[#121212] to-[#0a0a0a] border-2 border-spotifly-green shadow-glow-green hover:shadow-glow-neon'
          : 'bg-[#121212]/90 border border-white/10 hover:border-white/20'
      }`}
    >
      {/* Top Badge */}
      <div className="flex items-center justify-between mb-6">
        <span
          className={`px-4 py-1 rounded-full text-xs font-black uppercase tracking-wider ${
            isFree
              ? 'bg-spotifly-neon/15 text-spotifly-neon border border-spotifly-neon/30'
              : 'bg-spotifly-green/20 text-spotifly-green border border-spotifly-green/40 shadow-sm'
          }`}
        >
          {plan.badge}
        </span>

        {isPopular && (
          <span className="text-xs font-bold uppercase tracking-widest text-spotifly-green animate-pulse">
            ★ RECOMENDADO
          </span>
        )}
      </div>

      {/* Title & Tagline */}
      <div className="mb-6">
        <h3
          className={`text-2xl sm:text-3xl font-black uppercase tracking-tight ${
            isFree ? 'text-white' : 'text-white'
          }`}
        >
          {plan.name}
        </h3>
        <p className="mt-1 text-sm font-semibold text-spotifly-muted">
          {plan.tagline}
        </p>
      </div>

      {/* Description */}
      <p className="text-sm sm:text-base text-gray-300 mb-8 leading-relaxed">
        {plan.description}
      </p>

      {/* Features List */}
      <div className="space-y-4 mb-10 flex-1">
        <div className="text-xs font-black uppercase tracking-wider text-spotifly-muted">
          Características incluidas:
        </div>
        {plan.features.map((feature, idx) => (
          <div key={idx} className="flex items-start gap-3 text-sm sm:text-base text-gray-200">
            <div
              className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${
                isFree ? 'bg-spotifly-neon/20 text-spotifly-neon' : 'bg-spotifly-green/20 text-spotifly-green'
              }`}
            >
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            </div>
            <span>{feature}</span>
          </div>
        ))}
      </div>

      {/* Action CTA Button */}
      <div>
        {plan.isAvailable ? (
          <a
            href={plan.buttonUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-3 py-4 sm:py-5 px-6 rounded-full font-black text-sm sm:text-base uppercase tracking-widest text-black bg-gradient-to-r from-spotifly-green to-spotifly-neon hover:from-spotifly-neon hover:to-spotifly-green transition-all duration-300 transform hover:scale-[1.02] active:scale-[0.98] shadow-glow-green"
          >
            <span>{plan.buttonText}</span>
            <ArrowUpRight className="w-5 h-5 stroke-[2.5]" />
          </a>
        ) : (
          <div className="space-y-3">
            <button
              disabled
              type="button"
              className="w-full inline-flex items-center justify-center gap-2 py-4 sm:py-5 px-6 rounded-full font-bold text-sm sm:text-base uppercase tracking-wider text-gray-400 bg-white/5 border border-white/10 cursor-not-allowed opacity-60"
            >
              <span>{plan.buttonText}</span>
            </button>
            <div className="flex items-center justify-center gap-2 text-xs font-semibold text-yellow-500/90 text-center">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{plan.unavailableNotice || 'Temporalmente fuera de servicio'}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
