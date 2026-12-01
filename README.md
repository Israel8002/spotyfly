# Spotifly

Spotifly es un reproductor de música para Android. Puedes buscar canciones, álbumes y artistas, organizar tu biblioteca y escuchar archivos de audio sin conexión.

**[Descargar Spotifly v1.4.5 para Android](https://github.com/Israel8002/spotyfly/releases/download/Spotifly/Spotifly-v1.4.5.apk)** · [Ver GitHub Releases](https://github.com/Israel8002/spotyfly/releases/latest) · [Soporte por Telegram](https://t.me/lt64x)

## Funciones de la app

- **Búsqueda y descubrimiento.** Explora recomendaciones y busca canciones, álbumes, artistas y listas de reproducción.
- **Reproductor y biblioteca.** Gestiona la cola, guarda favoritos, crea listas y consulta las letras sincronizadas cuando estén disponibles. La v1.4.5 prepara la siguiente canción y añade un resplandor detrás de la carátula.
- **Canciones sin conexión.** Reproduce archivos de audio guardados en tu dispositivo. La licencia anual de 6 USD habilita la descarga de canciones y colas en MP3, con carátula cuando está disponible.
- **Integración con Android.** Consulta el título, el artista y la carátula en dispositivos Bluetooth compatibles. Puedes ajustar la calidad de audio y elegir entre temas negro, azul oscuro y claro.
- **Actualizaciones.** Spotifly busca nuevas versiones al abrirse. También puedes consultar desde **Ajustes → Buscar actualizaciones**. Cuando aceptas una actualización, la app verifica la APK y abre el instalador de Android.

## Capturas de la app

| Inicio | Búsqueda | Reproductor |
| :---: | :---: | :---: |
| <img src="./src/assets/images/01-inicio.jpg" alt="Inicio de Spotifly con accesos a música local y recomendaciones" width="180"> | <img src="./src/assets/images/03-busqueda.jpg" alt="Búsqueda de música con filtros y resultados por tipo" width="180"> | <img src="./src/assets/images/04-player.jpg" alt="Reproductor de Spotifly con carátula y controles de reproducción" width="180"> |

| Letras sincronizadas | Canciones sin conexión | Actualizaciones |
| :---: | :---: | :---: |
| <img src="./src/assets/images/06-letras.jpg" alt="Vista de letras con la línea en reproducción resaltada" width="180"> | <img src="./src/assets/images/10-canciones-sin-conexion.jpg" alt="Biblioteca de archivos de audio locales con filtros de canciones, artistas y álbumes" width="180"> | <img src="./src/assets/images/13-actualizaciones.jpg" alt="Aviso de actualización a Spotifly v1.4.5" width="180"> |

La galería del sitio incluye las 13 capturas de la app, desde Inicio hasta Actualizaciones.

## Instalación y soporte

1. Descarga e instala la APK desde GitHub Releases en un dispositivo con Android 7.0 o superior. Si usas la v1.4.3, instala la versión actual manualmente una vez para habilitar el actualizador. Si ya tienes la v1.4.4, actualiza desde **Ajustes → Buscar actualizaciones**.
2. Si quieres activar una licencia de descargas, abre **Ajustes → Gestionar licencia de descargas** y usa el contacto de Telegram de la app.

---

## Sitio web del repositorio

Página web de **SpotiFly**, concebida como una experiencia inmersiva continua de scroll vertical, sin menús tradicionales, sin sidebar y con animaciones de nivel cinematográfico impulsadas por GSAP y Tailwind CSS.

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
│   │   ├── images/               # Capturas 1 a 13 de SpotiFly y gráfico 1024x500
│   │   └── logos/                # Vector SVG y PNG de SpotiFly
│   ├── components/
│   │   ├── AppShowcase/
│   │   │   └── PhoneMockup.tsx   # Frame 3D de teléfono Android con bisel y reflejo
│   │   ├── Discover/
│   │   │   └── Discover.tsx      # Galería navegable de capturas reales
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
│   │       └── VersionCard.tsx   # Tarjetas de descarga y licencia anual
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

El archivo de configuración central reúne la información de marca, los enlaces y las versiones que muestra el sitio web.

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
