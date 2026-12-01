import homeScreen from '../assets/images/01-inicio.jpg';
import artistScreen from '../assets/images/02-artista.jpg';
import searchScreen from '../assets/images/03-busqueda.jpg';
import playerScreen from '../assets/images/04-player.jpg';
import controlsScreen from '../assets/images/05-reproductor.jpg';
import lyricsScreen from '../assets/images/06-letras.jpg';
import playlistScreen from '../assets/images/07-crear-playlist.jpg';
import discoveryScreen from '../assets/images/08-made-for-you.jpg';
import libraryScreen from '../assets/images/09-biblioteca.jpg';
import downloadsScreen from '../assets/images/10-canciones-sin-conexion.jpg';
import licenseScreen from '../assets/images/11-licencias.png';
import settingsScreen from '../assets/images/12-ajustes.png';
import updateScreen from '../assets/images/13-actualizaciones.jpg';
import appIcon from '../assets/logos/spotifly-logo.svg';

export interface VersionPlan {
  id: 'android' | 'license';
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

const version = 'v1.4.5';
const compatibility = 'Android 7.0 o posterior';
const contactUrl = 'https://t.me/lt64x';

export const siteConfig = {
  brand: {
    name: 'SpotiFly',
    tagline: 'TU MÚSICA EN ANDROID',
    heroSubtitle: 'Descubre canciones, crea listas de reproducción y escucha tus archivos sin conexión.',
    heroCtaText: 'DESCUBRE SPOTIFLY',
    year: 2026,
    version,
    compatibility,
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
    android: {
      id: 'android',
      name: 'SpotiFly para Android',
      badge: compatibility,
      description: 'Instala la APK oficial para escuchar música, crear listas y reproducir archivos guardados en tu dispositivo.',
      buttonText: 'Descargar APK',
      buttonUrl: `https://github.com/Israel8002/spotyfly/releases/download/Spotifly/Spotifly-${version}.apk`,
      features: [
        'Busca canciones, artistas, álbumes y playlists.',
        'Escucha tus archivos locales en Canciones sin conexión.',
        'Busca actualizaciones desde Ajustes después de instalar la app.',
      ],
    },
    license: {
      id: 'license',
      name: 'Licencia de descargas',
      badge: '6 USD al año',
      description: 'Solicita la licencia por Telegram e ingresa la clave en Ajustes, en Gestionar licencia de descargas.',
      buttonText: 'Solicitar licencia',
      buttonUrl: contactUrl,
      features: [
        'Descarga canciones y colas en MP3.',
        'Activación vinculada al identificador de tu dispositivo.',
        'Pago por SPEI o PayPal.',
      ],
    },
  } satisfies Record<'android' | 'license', VersionPlan>,

  showcase: [
    {
      id: 'home',
      title: 'Inicio',
      description: 'Retoma lo que estabas escuchando y descubre recomendaciones a partir de tus escuchas.',
      image: homeScreen,
      alt: 'Inicio de SpotiFly con accesos rápidos, canciones sin conexión y una recomendación musical',
      highlights: ['Accesos a favoritos, artistas y playlists', 'Canciones sin conexión desde Inicio'],
    },
    {
      id: 'artist',
      title: 'Perfil del artista',
      description: 'Explora los temas populares y la discografía de un artista. Guarda el perfil en tu biblioteca para volver cuando quieras.',
      image: artistScreen,
      alt: 'Perfil de un artista con sus canciones populares y la opción de guardarlo en la biblioteca',
      highlights: ['Canciones populares', 'Discografía y artistas guardados'],
    },
    {
      id: 'search',
      title: 'Búsqueda de música',
      description: 'Encuentra música en el catálogo y filtra los resultados por el tipo de contenido que buscas.',
      image: searchScreen,
      alt: 'Resultados de búsqueda con filtros para canciones, artistas, álbumes y playlists',
      highlights: ['Filtros por tipo de contenido', 'Acceso a perfiles y álbumes desde los resultados'],
    },
    {
      id: 'player',
      title: 'Reproductor en pantalla completa',
      description: 'Disfruta la carátula con un resplandor sutil mientras suena la canción. Desliza hacia abajo para volver al minirreproductor.',
      image: playerScreen,
      alt: 'Reproductor de SpotiFly a pantalla completa con la carátula y los accesos a letras y cola',
      highlights: ['Efecto de carátula que respeta el ajuste de movimiento', 'Favoritos y acceso directo a playlists'],
    },
    {
      id: 'controls',
      title: 'Controles de reproducción',
      description: 'La v1.4.5 prepara la siguiente pista mientras suena la actual para reducir la espera entre canciones.',
      image: controlsScreen,
      alt: 'Controles del reproductor con barra de avance, repetición, orden aleatorio y cola',
      highlights: ['Cola de reproducción y más del artista', 'Modo aleatorio y repetición'],
    },
    {
      id: 'lyrics',
      title: 'Letras sincronizadas',
      description: 'Sigue la línea que está sonando cuando hay letra sincronizada o abre la letra disponible como texto.',
      image: lyricsScreen,
      alt: 'Panel de letras con la línea en reproducción resaltada',
      highlights: ['Línea actual resaltada durante la reproducción', 'Acceso desde el reproductor'],
    },
    {
      id: 'playlist',
      title: 'Crear y guardar en playlists',
      description: 'Desde el reproductor, guarda la canción en una playlist existente o crea una nueva.',
      image: playlistScreen,
      alt: 'Diálogo para elegir una playlist o crear una nueva antes de agregar la canción',
      highlights: ['Crear playlists sin salir del reproductor', 'Añadir la pista que estás escuchando'],
    },
    {
      id: 'discovery',
      title: 'Made for You',
      description: 'Descubre mezclas, novedades y recomendaciones personalizadas según lo que escuchas.',
      image: discoveryScreen,
      alt: 'Pantalla de descubrimiento con Daily Mix 1, Discovery Weekly y Release Radar',
      highlights: ['Daily Mix 1', 'Discovery Weekly y Release Radar'],
    },
    {
      id: 'library',
      title: 'Tu biblioteca',
      description: 'Encuentra tus favoritos, escuchas recientes, playlists y canciones sin conexión en un mismo lugar.',
      image: libraryScreen,
      alt: 'Biblioteca de SpotiFly con favoritos, escuchas recientes y playlists',
      highlights: ['Favoritos e historial de reproducción', 'Creación y gestión de playlists'],
    },
    {
      id: 'downloads',
      title: 'Canciones sin conexión',
      description: 'Reproduce el audio guardado en Android. Añade carpetas o archivos y explora tu música local.',
      image: downloadsScreen,
      alt: 'Biblioteca de archivos locales con filtros por canciones, artistas y álbumes',
      highlights: ['Búsqueda por canción, artista o álbum', 'Reproducción en orden o en modo aleatorio'],
    },
    {
      id: 'license',
      title: 'Licencia de descargas',
      description: 'Gestiona la licencia anual que habilita la descarga de canciones y colas en MP3.',
      image: licenseScreen,
      alt: 'Pantalla de activación de la licencia de descargas con la opción de solicitarla por Telegram',
      highlights: ['Activación desde Ajustes', '6 USD al año por SPEI o PayPal'],
    },
    {
      id: 'settings',
      title: 'Ajustes',
      description: 'Elige la calidad de audio y la apariencia. Consulta la licencia, gestiona la caché o desactiva los efectos de movimiento.',
      image: settingsScreen,
      alt: 'Ajustes de SpotiFly con opciones de calidad de audio, licencia y actualizaciones',
      highlights: ['Calidad automática o de 96, 160 y 320 kbps', 'Temas negro, azul oscuro y claro'],
    },
    {
      id: 'updates',
      title: 'Actualizaciones',
      description: 'SpotiFly busca nuevas versiones al abrirse. También puedes buscarlas desde Ajustes, revisar las novedades y abrir el instalador desde la app.',
      image: updateScreen,
      alt: 'Aviso de la actualización a SpotiFly v1.4.5 con las novedades y el botón Descargar e instalar',
      highlights: ['Ajustes → Buscar actualizaciones', 'Verificación de la APK antes de abrir el instalador'],
    },
  ] satisfies ShowcaseSlide[],
};
