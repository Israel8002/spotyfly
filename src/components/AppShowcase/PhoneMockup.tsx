import React from 'react';

interface PhoneMockupProps {
  imageSrc: string;
  altText: string;
  glowColor?: string;
  className?: string;
}

export const PhoneMockup: React.FC<PhoneMockupProps> = ({
  imageSrc,
  altText,
  glowColor = 'rgba(30, 215, 96, 0.25)',
  className = '',
}) => {
  return (
    <div
      className={`relative mx-auto w-[280px] sm:w-[320px] md:w-[360px] aspect-[9/19.5] rounded-[44px] bg-[#0c0c0c] border-[7px] border-[#222222] shadow-mockup overflow-hidden select-none phone-mockup-frame transition-all duration-500 ${className}`}
      style={{
        boxShadow: `0 30px 80px rgba(0, 0, 0, 0.95), 0 0 50px ${glowColor}`,
      }}
    >
      {/* Speaker and Camera Punch Hole */}
      <div className="absolute top-0 inset-x-0 h-7 flex items-center justify-center z-30 pointer-events-none">
        <div className="w-16 h-4 bg-[#1a1a1a] rounded-full flex items-center justify-center gap-2 px-2">
          <div className="w-2.5 h-2.5 rounded-full bg-[#080808] border border-[#2b2b2b]" />
          <div className="w-6 h-1 bg-[#222222] rounded-full" />
        </div>
      </div>

      {/* Screen Glass Glare / Gloss highlight */}
      <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/[0.03] to-transparent pointer-events-none z-20" />

      {/* Actual App Screenshot */}
      <div className="w-full h-full overflow-hidden bg-[#121212]">
        <img
          src={imageSrc}
          alt={altText}
          loading="lazy"
          className="w-full h-full object-cover object-top"
        />
      </div>

      {/* Android Bottom Navigation Bar Indicator */}
      <div className="absolute bottom-2 inset-x-0 h-4 flex items-center justify-center z-30 pointer-events-none">
        <div className="w-28 h-1 bg-white/30 rounded-full" />
      </div>
    </div>
  );
};
