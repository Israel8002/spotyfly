import React from 'react';
import { ArrowUpRight, Check } from 'lucide-react';
import type { VersionPlan } from '../../config/site';

interface VersionCardProps {
  plan: VersionPlan;
}

export const VersionCard: React.FC<VersionCardProps> = ({ plan }) => {
  const isPremium = plan.id === 'premium';

  return (
    <div
      className={`plan-card relative flex flex-col w-full max-w-md rounded-3xl p-8 sm:p-10 transition-all duration-500 backdrop-blur-xl ${
        isPremium
          ? 'bg-gradient-to-b from-[#181818] via-[#121212] to-[#0a0a0a] border-2 border-spotifly-green shadow-glow-green hover:shadow-glow-neon'
          : 'bg-[#121212]/90 border border-white/10 hover:border-white/20'
      }`}
    >
      <span className="self-start mb-6 px-4 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-spotifly-green/20 text-spotifly-green border border-spotifly-green/40">
        {plan.badge}
      </span>

      <h3 className="text-2xl sm:text-3xl font-black uppercase tracking-tight text-white mb-3">
        {plan.name}
      </h3>
      <p className="text-sm sm:text-base text-gray-300 mb-8 leading-relaxed">
        {plan.description}
      </p>

      <ul className="space-y-4 mb-10 flex-1">
        {plan.features.map((feature) => (
          <li key={feature} className="flex items-start gap-3 text-sm sm:text-base text-gray-200">
            <span className="w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 bg-spotifly-green/20 text-spotifly-green" aria-hidden="true">
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            </span>
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      <a
        href={plan.buttonUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="w-full inline-flex items-center justify-center gap-3 py-4 sm:py-5 px-6 rounded-full font-black text-sm sm:text-base uppercase tracking-widest text-black bg-gradient-to-r from-spotifly-green to-spotifly-neon hover:from-spotifly-neon hover:to-spotifly-green transition-all duration-300 transform hover:scale-[1.02] active:scale-[0.98] shadow-glow-green"
      >
        <span>{plan.buttonText}</span>
        <ArrowUpRight className="w-5 h-5 stroke-[2.5]" aria-hidden="true" />
      </a>
    </div>
  );
};
