import homeScreen from '../assets/images/captura_1_inicio.webp';
import searchScreen from '../assets/images/captura_2_busqueda.webp';
import playerScreen from '../assets/images/captura_3_reproductor.webp';
import lyricsScreen from '../assets/images/captura_4_letras.webp';
import downloadsScreen from '../assets/images/captura_5_downloads_play.webp';
import appIcon from '../assets/logos/spotifly-logo.svg';

export interface VersionPlan {
  id: 'trial' | 'premium';
  name: string;
  badge: string;
  description: string;
  buttonText: string;
  buttonUrl: string;
  features: string[];
}

export interface ShowcaseSlide {
  id: string;
  title: string;
  description: string;
  image: string;
  alt: string;
  highlights: string[];
}

const contactUrl = 'https://t.me/lt64x';

export const siteConfig = {
  brand: {
    name: 'SpotiFly',
    tagline: 'TU MÚSICA. TU MUNDO. SIN LÍMITES.',
    heroSubtitle: 'Descubre música, sigue las letras y escucha tus archivos sin conexión.',
    heroCtaText: 'DESCUBRE SPOTIFLY',
    year: 2026,
    version: 'v1.3.1',
    compatibility: 'Android 7.0 o posterior',
    logo: {
      src: appIcon,
      alt: 'Logotipo de SpotiFly',
    },
    developers: ['By. MrDeep', 'By. Rh3N'],
  },

  urls: {
    privacyPolicy: '/politica-de-privacidad.html',
  },

  plans: {
    trial: {
      id: 'trial',
      name: 'Prueba SpotiFly',
      badge: 'Prueba gratuita',
      description: 'Instala el APK y activa la prueba desde la pantalla de activación.',
      buttonText: 'Solicitar APK',
      buttonUrl: contactUrl,
      features: [
        '48 horas o 10 descargas, lo que ocurra primero.',
        'Una prueba por dispositivo.',
        'Acceso a las funciones durante el período de prueba.',
      ],
    },
    premium: {
      id: 'premium',
      name: 'SpotiFly Premium',
      badge: 'Licencia',
      description: 'Solicita tu licencia por Telegram y actívala con la clave que recibas.',
      buttonText: 'Solicitar licencia',
      buttonUrl: contactUrl,
      features: [
        'Licencias de 1 mes, 6 meses o 1 año.',
        'Activación vinculada al identificador de tu dispositivo.',
        'Descargas MP3 y reproducción local con Downloads Play.',
      ],
    },
  } satisfies Record<'trial' | 'premium', VersionPlan>,

  showcase: [
    {
      id: 'home',
      title: 'Descubre música',
      description: 'Explora sugerencias y novedades desde Inicio. Entra a tus playlists y a tu música sin conexión desde los accesos rápidos.',
      image: homeScreen,
      alt: 'Pantalla de inicio de SpotiFly con el acceso a Downloads Play y recomendaciones',
      highlights: ['Selecciones para ti', 'Acceso rápido a tu biblioteca y a Downloads Play'],
    },
    {
      id: 'search',
      title: 'Encuentra canciones y artistas',
      description: 'Busca en el catálogo y filtra los resultados por canciones, artistas, álbumes o playlists.',
      image: searchScreen,
      alt: 'Resultados de búsqueda con filtros de canciones, artistas, álbumes y playlists',
      highlights: ['Filtros por tipo de contenido', 'Perfiles con canciones populares y discografía'],
    },
    {
      id: 'player',
      title: 'Controla lo que suena',
      description: 'Abre el reproductor para ver la portada, cambiar el orden de reproducción o consultar la cola. Desliza hacia abajo para volver al minirreproductor.',
      image: playerScreen,
      alt: 'Reproductor de SpotiFly con portada, controles y accesos a letras y cola',
      highlights: ['Cola de reproducción', 'Modo aleatorio y repetición'],
    },
    {
      id: 'lyrics',
      title: 'Sigue la letra mientras escuchas',
      description: 'Abre el panel de letras desde el reproductor. Cuando hay una versión sincronizada, la app resalta cada línea a medida que avanza la canción.',
      image: lyricsScreen,
      alt: 'Panel de letras con una línea resaltada durante la reproducción',
      highlights: ['Letras sincronizadas cuando están disponibles', 'Vista de texto para letras sin sincronización'],
    },
    {
      id: 'downloads',
      title: 'Escucha sin conexión con Downloads Play',
      description: 'Reproduce el audio guardado en Android. La biblioteca detecta música del dispositivo con tu permiso y también permite añadir carpetas o archivos.',
      image: downloadsScreen,
      alt: 'Downloads Play con canciones locales y filtros por artista y álbum',
      highlights: ['Búsqueda por canción, artista o álbum', 'Reproducción en orden o en modo aleatorio'],
    },
  ] satisfies ShowcaseSlide[],
};
