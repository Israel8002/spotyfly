# SpotiFly Immersive One-Page Experience

Página web promocional cinematográfica de **SpotiFly**, concebida como una experiencia inmersiva continua de scroll vertical, sin menús tradicionales, sin sidebar y con animaciones de nivel cinematográfico impulsadas por GSAP y Tailwind CSS.

Optimizada y lista para despliegue estático mediante **Cloudflare Workers Static Assets**.

---

## 🚀 Tecnologías Principales

- **React 18 + TypeScript**: Arquitectura tipada modular.
- **Vite 6**: Bundler ultrarrápido con división de chunks optimizada (`vendor`, `gsap`).
- **Tailwind CSS**: Sistema de diseño dark mode con paleta SpotiFly (`#000000`, `#080808`, `#121212`, `#1ED760`, `#39FF14`, `#999999`).
- **GSAP & GSAP ScrollTrigger**: Orquestación de animaciones al scroll, parallax 3D y revelaciones cinematográficas.
- **Canvas Particles**: Sistema de iluminación reactivo y partículas sutiles optimizado para consumo eficiente de batería en móviles.
- **Cloudflare Workers**: Configurado con `wrangler.jsonc` para servir activos estáticos desde `./dist`.

---

## 🎨 Arquitectura del Proyecto

```
spotifly-onepage/
├── public/
│   ├── favicon.png
│   └── favicon.svg
├── src/
│   ├── animations/
│   │   ├── heroAnimations.ts     # Entrada del logo, texto y aura
│   │   ├── scrollAnimations.ts   # ScrollTrigger para scrub 3D de mockups
│   │   └── transitions.ts        # Smooth scroll y utilidades GSAP
│   ├── assets/
│   │   ├── images/               # Capturas reales de SpotiFly (1 a 5) y gráfico 1024x500
│   │   └── logos/                # Vector SVG y PNG de SpotiFly
│   ├── components/
│   │   ├── AppShowcase/
│   │   │   └── PhoneMockup.tsx   # Frame 3D de teléfono Android con bisel y reflejo
│   │   ├── Discover/
│   │   │   └── Discover.tsx      # Presentación visual con mockups reales alternados
│   │   ├── Download/
│   │   │   └── DownloadSection.tsx # Sección de adquisición y descarga
│   │   ├── Effects/
│   │   │   └── AmbientLighting.tsx # Canvas interactivo de partículas verdes
│   │   ├── Footer/
│   │   │   └── Footer.tsx        # Cierre minimalista con logo centrado
│   │   ├── Hero/
│   │   │   ├── Hero.tsx          # Pantalla inicial 100vh con logo protagónico
│   │   │   └── SoundWave.tsx     # Ecualizador de ondas de audio animadas
│   │   └── VersionSelector/
│   │       └── VersionCard.tsx   # Tarjetas para versiones Free y Premium
│   ├── config/
│   │   └── site.ts               # Configuración centralizada de URLs, textos y planes
│   ├── styles/
│   │   └── index.css             # Estilos globales, glow effects y directivas Tailwind
│   ├── App.tsx                   # Ensamblador de la experiencia continua
│   └── main.tsx                  # Punto de entrada React
├── wrangler.jsonc                # Configuración Cloudflare Workers Static Assets
├── vite.config.ts                # Configuración de compilación y empaquetado
├── tailwind.config.js            # Tokens de color, sombras y tipografías
└── package.json                  # Scripts y dependencias
```

---

## ⚙️ Configuración Central (`src/config/site.ts`)

Todos los parámetros de la marca, enlaces y versiones se gestionan en un único archivo:

- **Versión Free**: Configurada con botón "DESCARGAR FREE" y aviso de *Temporalmente fuera de servicio*.
- **Versión Premium**: Configurada con botón "OBTENER PREMIUM" conectado directamente al bot oficial de Telegram: [`@SpotiFlyOfficial_bot`](https://t.me/SpotiFlyOfficial_bot).
- **Capturas de Pantalla**: Enlaza las 5 capturas reales del sistema SpotiFly y el gráfico de funciones 1024x500.

---

## 🛠️ Comandos de Desarrollo y Despliegue

```bash
# 1. Instalar dependencias
npm install

# 2. Iniciar servidor de desarrollo local
npm run dev

# 3. Compilar para producción (genera carpeta ./dist)
npm run build

# 4. Probar la compilación en local
npm run preview

# 5. Desplegar en Cloudflare Workers Static Assets
npm run deploy
```

---

## 📱 Responsividad y Accesibilidad

- **Móviles (Android / iOS)**: Escala dinámica de fuentes, mockups adaptables con rotación 3D reducida y reducción de partículas en canvas para garantizar 60 FPS estables.
- **`prefers-reduced-motion`**: Si el usuario tiene activa la preferencia de movimiento reducido en el sistema operativo, GSAP desactiva automáticamente las animaciones pesadas y presenta transiciones estáticas accesibles.
