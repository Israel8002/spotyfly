/**
 * SpotiFly Central Configuration File
 * Control central para URLs, versiones, textos y assets de la experiencia SpotiFly Immersive.
 */

import captura1 from '../assets/images/captura_1_inicio.png';
import captura2 from '../assets/images/captura_2_busqueda.png';
import captura3 from '../assets/images/captura_3_reproductor.png';
import captura4 from '../assets/images/captura_4_letras.png';
import captura5 from '../assets/images/captura_5_playlists_descargas.png';
import featureGraphic from '../assets/images/grafico_de_funciones_1024x500.png';
import logoSvg from '../assets/logos/spotifly-logo.svg';
import logoPng from '../assets/logos/spotifly-logo.png';

export interface PlanFeature {
  text: string;
  included: boolean;
}

export interface VersionPlan {
  id: 'free' | 'premium';
  name: string;
  badge: string;
  tagline: string;
  description: string;
  buttonText: string;
  buttonUrl: string;
  isAvailable: boolean;
  unavailableNotice?: string;
  themeColor: string;
  features: string[];
}

export interface ShowcaseSlide {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  description: string;
  image: string;
  highlights: string[];
}

export const siteConfig = {
  brand: {
    name: 'SpotiFly',
    tagline: 'TU MÚSICA. TU MUNDO. SIN LÍMITES.',
    heroSubtitle: 'Descubre una nueva forma de disfrutar tu música.',
    heroCtaText: 'DESCUBRE SPOTIFLY',
    year: 2026,
    version: 'v1.2.0 • VIP Edition',
    logo: {
      svg: logoSvg,
      png: logoPng,
      alt: 'SpotiFly Logo',
    },
    telegramBot: '@SpotiFlyOfficial_bot',
    telegramUrl: 'https://t.me/SpotiFlyOfficial_bot',
    developers: ['By. MrDeep', 'By. Rh3N'],
  },

  urls: {
    // Nota del requerimiento: el link de la versión Free está temporalmente fuera de servicio.
    apkFreeDownload: 'PENDING_CONFIGURATION_FREE_UNAVAILABLE',
    // Nota del requerimiento: el link de la versión Premium envía al bot oficial de Telegram
    premiumContact: 'https://t.me/SpotiFlyOfficial_bot',
    privacyPolicy: '#', // Documento en APKPure/politica-de-privacidad.html
  },

  plans: {
    free: {
      id: 'free',
      name: 'SPOTIFLY FREE',
      badge: 'Versión Gratuita',
      tagline: 'Música esencial con anuncios',
      description: 'Descubre SpotiFly y disfruta de tu música con publicidad.',
      buttonText: 'DESCARGAR FREE',
      buttonUrl: '#',
      isAvailable: false,
      unavailableNotice: 'Temporalmente fuera de servicio',
      themeColor: '#39FF14',
      features: [
        'Versión gratuita con acceso básico.',
        'Publicidad integrada en la aplicación.',
        'Funcionalidades habilitadas para Free.',
        'Streaming con interrupciones publicitarias.',
        'Límite de descargas temporales.',
      ],
    } as VersionPlan,

    premium: {
      id: 'premium',
      name: 'SPOTIFLY PREMIUM',
      badge: 'Acceso VIP Oficial',
      tagline: 'Libertad absoluta y audio Hi-Fi',
      description: 'Disfruta una experiencia Premium.',
      buttonText: 'OBTENER PREMIUM',
      buttonUrl: 'https://t.me/SpotiFlyOfficial_bot',
      isAvailable: true,
      themeColor: '#1ED760',
      features: [
        'Experiencia sin publicidad, según las condiciones de la licencia.',
        'Funciones Premium disponibles sin restricciones.',
        'Licenciamiento correspondiente (1 Mes, 6 Meses y 1 Año).',
        'Descargas MP3 directas a tu almacenamiento para escuchar sin internet.',
        'Audio en alta fidelidad (Hi-Fi 320 Kbps) con ecualización dinámica.',
        'Letras sincronizadas en tiempo real en modo Karaoke.',
        'Activación segura y personalizada vinculada al hardware de tu dispositivo.',
      ],
    } as VersionPlan,
  },

  showcase: [
    {
      id: 'home',
      tag: '01 / EXPLORACIÓN',
      title: 'Pantalla de Inicio & Descubrimiento',
      subtitle: 'Música seleccionada para tu estado de ánimo',
      description: 'Accede a tus mezclas diarias, nuevos lanzamientos de tus artistas favoritos y recomendaciones personalizadas que evolucionan con cada escucha.',
      image: captura1,
      highlights: ['Recomendaciones en tiempo real', 'Mixes curados diarios', 'Acceso rápido con un toque'],
    },
    {
      id: 'search',
      tag: '02 / BÚSQUEDA INTELIGENTE',
      title: 'Catálogo Ilimitado en Segundos',
      subtitle: 'Canciones, artistas y discografías completas',
      description: 'Motor de búsqueda optimizado con carátulas en alta resolución y navegación por géneros para encontrar exactamente la canción que tienes en mente.',
      image: captura2,
      highlights: ['Búsqueda instantánea', 'Perfiles de artistas verificados', 'Portadas HD originales'],
    },
    {
      id: 'player',
      tag: '03 / REPRODUCTOR HI-FI',
      title: 'Reproductor Cinematográfico Inmersivo',
      subtitle: 'Sonido Lossless y gestos fluidos',
      description: 'Diseño minimalista con arte de vinilo giratorio, controles táctiles gestuales para minimizar y reproducción continua en segundo plano con control de notificaciones.',
      image: captura3,
      highlights: ['Audio 320 Kbps sin pérdida', 'Deslizar para minimizar', 'Segundo plano ininterrumpido'],
    },
    {
      id: 'lyrics',
      tag: '04 / MODO KARAOKE',
      title: 'Letras Sincronizadas en Tiempo Real',
      subtitle: 'Canta cada verso con precisión de milisegundos',
      description: 'Integración automática con bases de datos globales de letras que se desplazan dinámicamente al compás de la voz del artista.',
      image: captura4,
      highlights: ['Sincronización verso a verso', 'Efecto karaoke con brillo', 'Traducción y lectura fluida'],
    },
    {
      id: 'offline',
      tag: '05 / MODO OFFLINE',
      title: 'Descargas MP3 Directas a tu Teléfono',
      subtitle: 'Tu música favorita disponible en todo momento',
      description: 'Baja pistas individuales o colas completas a tu memoria pública de Android para escuchar sin datos móviles, sin señal y con cualquier reproductor.',
      image: captura5,
      highlights: ['Archivos MP3 320 Kbps estándar', 'Metadatos y carátulas integrados', 'Cero consumo de datos'],
    },
  ] as ShowcaseSlide[],

  featureGraphic,
};
