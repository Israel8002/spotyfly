import React, { useEffect, useRef } from 'react';
import { animateSoundwaves } from '../../animations/transitions';

interface SoundWaveProps {
  barCount?: number;
  className?: string;
  glowColor?: string;
}

export const SoundWave: React.FC<SoundWaveProps> = ({
  barCount = 28,
  className = '',
  glowColor = '#1ED760',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const bars = Array.from(containerRef.current.children) as HTMLElement[];
    animateSoundwaves(bars);
  }, []);

  return (
    <div
      ref={containerRef}
      className={`flex items-end justify-center gap-[4px] sm:gap-[6px] h-12 sm:h-16 ${className}`}
      aria-hidden="true"
    >
      {Array.from({ length: barCount }).map((_, index) => {
        // Natural curved base height pattern (higher in center)
        const centerDistance = Math.abs(index - barCount / 2);
        const normalized = 1 - centerDistance / (barCount / 2);
        const baseHeight = Math.max(15, Math.floor(normalized * 85));

        return (
          <div
            key={index}
            className="w-[3px] sm:w-[4px] rounded-full transition-transform duration-75"
            style={{
              height: `${baseHeight}%`,
              background: `linear-gradient(180deg, #39FF14 0%, ${glowColor} 100%)`,
              boxShadow: `0 0 10px ${glowColor}`,
            }}
          />
        );
      })}
    </div>
  );
};
