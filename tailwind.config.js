/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        spotifly: {
          black: "#000000",
          deep: "#080808",
          surface: "#121212",
          surfaceElevated: "#181818",
          surfaceBorder: "#242424",
          green: "#1ED760",
          greenHover: "#1db954",
          neon: "#39FF14",
          neonGlow: "rgba(57, 255, 20, 0.4)",
          muted: "#999999",
          textLight: "#E0E0E0",
        }
      },
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif"
        ],
        cinematic: [
          "Cinzel",
          "-apple-system",
          "BlinkMacSystemFont",
          "sans-serif"
        ]
      },
      boxShadow: {
        'glow-green': '0 0 35px rgba(30, 215, 96, 0.4)',
        'glow-neon': '0 0 45px rgba(57, 255, 20, 0.45)',
        'glow-subtle': '0 0 25px rgba(30, 215, 96, 0.2)',
        'mockup': '0 30px 80px rgba(0, 0, 0, 0.9), 0 0 40px rgba(30, 215, 96, 0.25)',
      },
      animation: {
        'pulse-glow': 'pulseGlow 3s ease-in-out infinite',
        'float-slow': 'floatSlow 6s ease-in-out infinite',
        'wave-bar': 'waveBar 1.2s ease-in-out infinite alternate',
      },
      keyframes: {
        pulseGlow: {
          '0%, 100%': { filter: 'drop-shadow(0 0 20px rgba(30, 215, 96, 0.4))' },
          '50%': { filter: 'drop-shadow(0 0 45px rgba(57, 255, 20, 0.75))' },
        },
        floatSlow: {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-12px)' },
        },
        waveBar: {
          '0%': { height: '20%' },
          '100%': { height: '100%' }
        }
      }
    },
  },
  plugins: [],
}
