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
      className={`relative mx-auto w-full rounded-[44px] bg-[#121212] border-[7px] border-[#222222] overflow-hidden select-none phone-mockup-frame transition-all duration-500 ${className}`}
      style={{
        boxShadow: `0 30px 80px rgba(0, 0, 0, 0.95), 0 0 50px ${glowColor}`,
      }}
    >
      <img
        src={imageSrc}
        alt={altText}
        width={608}
        height={1344}
        loading="lazy"
        decoding="async"
        className="block w-full h-auto"
      />
    </div>
  );
};
