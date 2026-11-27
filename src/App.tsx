import React, { useEffect, useCallback } from 'react';
import { Hero } from './components/Hero/Hero';
import { Discover } from './components/Discover/Discover';
import { DownloadSection } from './components/Download/DownloadSection';
import { Footer } from './components/Footer/Footer';
import { AmbientLighting } from './components/Effects/AmbientLighting';
import { initScrollTriggers } from './animations/scrollAnimations';
import { smoothScrollTo } from './animations/transitions';

export const App: React.FC = () => {
  useEffect(() => {
    // Initialize GSAP scroll triggers for continuous parallax & reveals
    const cleanupScrollTriggers = initScrollTriggers();

    return () => {
      cleanupScrollTriggers();
    };
  }, []);

  const handleScrollToDiscover = useCallback(() => {
    smoothScrollTo('discover-section', 800);
  }, []);

  const handleScrollToDownload = useCallback(() => {
    smoothScrollTo('download-section', 800);
  }, []);

  return (
    <div className="relative min-h-screen w-full bg-black text-white overflow-x-hidden selection:bg-spotifly-green selection:text-black">
      {/* Dynamic ambient canvas particles & glow background */}
      <AmbientLighting />

      {/* Main vertical continuous scroll presentation */}
      <main className="relative z-10 w-full flex flex-col">
        {/* 1. Hero: 100vh Centered SpotiFly Logo & Cinematic Entrance */}
        <Hero onDiscoverClick={handleScrollToDiscover} />

        {/* 2. Discover SpotiFly: 3D Android Mockup Showcases */}
        <Discover onGoToDownload={handleScrollToDownload} />

        {/* 3. Download SpotiFly: Trial & Premium Options */}
        <DownloadSection />

        {/* 4. Minimalist Footer */}
        <Footer />
      </main>
    </div>
  );
};

export default App;
