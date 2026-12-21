'use client';

import {
  type CarritoCliente,
  MAX_IDS_TARJETAS,
  type TarjetaProducto as Datos,
  type ValorRetroalimentacion,
} from '@interoffice/shared';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  type FormEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ClienteDelContacto, TextoConAsesores } from '../../componentes/asesores';
import { AvatarOffi } from '../../componentes/avatar-offi';
import { Contacto } from '../../componentes/contacto';
import { TextoAsesor } from '../../componentes/texto-asesor';
import { Aviso, Boton, FOCO, RegionMensaje } from '../../componentes/ui';
import { ErrorApi, esError, EVENTO_AUTORIZACION_PENDIENTE, mensajeDe } from '../../lib/api';
import { cantidadesDe, leerCarrito, sumarUnidad, unidades } from '../../lib/carrito';
import { enviarMensaje, pedirTarjetas } from '../../lib/chat';
import { marcarFinSesion, olvidarFinSesion, tomarBorrador } from '../../lib/fin-sesion';
import {
  actividad,
  idsRecomendados,
  RESPUESTA_VACIA,
  type Respuesta,
  textos,
} from '../../lib/flujo';
import { pesos, textoPlano } from '../../lib/formato';
import {
  estadoInactividad,
  horaDeCierre,
  REVISION_INACTIVIDAD_MS,
  suscribirActividad,
  ultimaActividad,
} from '../../lib/inactividad';
import { useTactil } from '../../lib/puntero';
import { useAjustes } from '../../lib/ajustes';
import type { ConversacionGuardada } from '../../lib/conversaciones';
import { calificar } from '../../lib/retroalimentacion';
import {
  CANAL_SESION,
  cerrarPorInactividad,
  leerSesion,
  MENSAJE_SALIDA,
  salir,
} from '../../lib/sesion';
import { AutorizacionPendiente } from './autorizacion-pendiente';
import { AvisoInactividad } from './aviso-inactividad';
import { Carrito } from './carrito';
import { Comparacion } from './comparacion';
import { ContactarAsesor } from './contactar-asesor';
import { VistaContacto } from './contacto-comercial';
import { VistaConversaciones } from './conversaciones';
import { Icono, ICONOS, ItemSalir, Riel } from './riel';
import { MAX_COMPARAR, TarjetaProducto } from './tarjeta-producto';
import { HASH_VISTA, TITULO_VISTA, type Vista, vistaDeHash } from './vistas';

type EstadoSesion =
  | { tipo: 'cargando' }
  | { tipo: 'error'; mensaje: string }
  | { tipo: 'listo'; nombre: string | null }
  /** Entró, pero falta aceptar la autorización de datos vigente (B94 punto 20). */
  | { tipo: 'autorizacion'; nombre: string | null };

type EstadoTarjetas = 'sin' | 'cargando' | 'listas' | 'error';

type Mensaje =
  | { id: string; rol: 'cliente'; texto: string }
  | {
      id: string;
      rol: 'asesor';
      respuesta: Respuesta;
      ids: string[];
      tarjetas: EstadoTarjetas;
      /** El voto que ya tenía, en una conversación guardada que se abre (ADR-037). */
      voto?: ValorRetroalimentacion | null;
    };

type MensajeAsesor = Extract<Mensaje, { rol: 'asesor' }>;

interface ErrorEnvio {
  mensaje: string;
  /** La conversación ya no sirve: se ofrece empezar otra. */
  nueva: boolean;
  /** El asesor no puede atender ahora: se muestran los teléfonos y el correo. */
  contacto: boolean;
}

/**
 * En el escritorio, el encabezado y la franja de escribir llevan su fondo de borde a borde de la
 * columna del chat, aunque su contenido vaya centrado: una sombra sin desenfoque que se corta
 * arriba y abajo (y a los lados lo corta `overflow-x: clip` de la columna). Sin bordes ni líneas:
 * el chat, más claro, queda entre los dos.
 */
const BANDA_ANCHA = 'lg:shadow-[0_0_0_100vmax_var(--color-sol)] lg:[clip-path:inset(0_-100vmax)]';
/** La misma banda en arena: la cabecera del escritorio contrasta con el chat (B93). */
const BANDA_ARENA = 'lg:shadow-[0_0_0_100vmax_var(--color-arena)] lg:[clip-path:inset(0_-100vmax)]';

/** A esta distancia del final, la página sigue la respuesta mientras llega. */
const MARGEN_SEGUIR_PX = 160;

/** Desde cuántos caracteres se muestra el contador: 200 antes del largo de Configuración. */
function avisoLargo(largo: number): number {
  return largo - Math.min(200, Math.floor(largo / 5));
}

/** Lo que se lee de una respuesta en el anuncio; el resto se lee en la conversación. */
const LARGO_ANUNCIO = 600;

/** Va igual mientras se lee la sesión y con ella lista: es el contenido más grande (LCP). */
const INTRODUCCION =
  'Cuéntenos qué necesita y le recomendamos productos con el precio de su lista.';

/**
 * El saludo de Offi lo pone la web, no el modelo: el nombre del cliente no viaja al proveedor de
 * IA (context/12 B55) y el prompt le dice a Offi que no se vuelva a presentar (skill offi).
 */
function saludoOffi(nombre: string | null): string {
  return `¡Hola${nombre ? `, ${nombre}` : ''}! 👋 Soy Offi, su asesor de Interoffice. Cuénteme qué necesita y le ayudo a escoger.`;
}

const EJEMPLOS = [
  'Busco una silla ergonómica para trabajar muchas horas',
  'Necesito sillas para una sala de espera',
  'Quiero comparar sillas de gerencia',
] as const;

const nuevoId = () => crypto.randomUUID();

/** Desde este ancho «Mi cotización» va fija a la derecha en vez de en un diálogo. */
const ANCHO_LATERAL = '(min-width: 64rem)';
const esAncho = () =>
  typeof window.matchMedia === 'function' && window.matchMedia(ANCHO_LATERAL).matches;
const suscribirAncho = (avisar: () => void) => {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const consulta = window.matchMedia(ANCHO_LATERAL);
  consulta.addEventListener('change', avisar);
  return () => consulta.removeEventListener('change', avisar);
};

/** La activación vino del teclado (un clic de ratón o un toque tiene `detail` mayor que 0). */
const conTeclado = (evento: { detail: number }) => evento.detail === 0;

/** Sin desplazar la página: el foco solo no debe caer al <body>. */
function enfocarSinDesplazar(destino: HTMLElement | null) {
  destino?.focus({ preventScroll: true });
}

/** El texto de una respuesta para el lector de pantalla, sin Markdown y con tope. */
function paraAnunciar(respuesta: Respuesta): string {
  const dicho = textos(respuesta.partes)
    .map((p) => textoPlano(p.texto))
    .filter(Boolean)
    .join(' ');
  return dicho.length > LARGO_ANUNCIO
    ? `${dicho.slice(0, LARGO_ANUNCIO).trimEnd()}… La respuesta sigue en la conversación.`
    : dicho;
}

/** El anuncio de las tarjetas, que va junto con el de la respuesta. */
function anuncioTarjetas(cuantas: number): string {
  if (cuantas === 0) return '';
  return cuantas === 1
    ? 'Se muestra 1 producto con el precio de su lista.'
    : `Se muestran ${cuantas} productos con el precio de su lista.`;
}

/** Lo que se toma del catálogo para «ver otra opción» (el admin escribe esos textos). */
const LARGO_NOMBRE_OTRA = 120;
const LARGO_REFERENCIA_OTRA = 60;
const recorte = (texto: string, largo: number) =>
  texto.length > largo ? `${texto.slice(0, largo).trimEnd()}…` : texto;

/** Tiempo en que un segundo clic sobre Enviar no cuenta como «Detener» (doble clic). */
const PAUSA_DETENER_MS = 400;

/** Los errores que dejan la conversación sin uso. */
const CONVERSACION_TERMINADA = new Set(['conversacion_llena', 'no_encontrado']);

/** Los errores en los que conviene ofrecer hablar con una persona. */
const CON_CONTACTO = new Set(['asesor_no_disponible', 'cupo_diario']);

/**
 * El asesor del cliente (tarea 6.2, ADR-022): chat con la respuesta en vivo, tarjetas de lo
 * recomendado con el precio de su lista, comparación y «ver otra opción». La sesión y la lista
 * las revisa la API en cada llamada (docs/03 §16); sin sesión, se vuelve al inicio.
 */
export function Asesor({ rielAbierto }: { rielAbierto: boolean }) {
  const router = useRouter();
  const idComposer = useId();
  const titulo = useRef<HTMLHeadingElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const seccion = useRef<HTMLElement>(null);
  // El botón que abrió la confirmación: al cancelar, el foco vuelve a él (WCAG 2.4.3).
  const origenConfirmar = useRef<HTMLElement | null>(null);
  const composer = useRef<HTMLDivElement>(null);
  // Largo del mensaje, máximo por línea y contacto de Configuración (ADR-042).
  const { limites, cotizacion } = useAjustes();
  const largoMensaje = limites.largoMensaje;
  const maxUnidades = cotizacion.maxUnidadesLinea;
  const AVISO_LARGO = avisoLargo(largoMensaje);
  const control = useRef<AbortController | null>(null);
  // Sube con cada conversación nueva, salida o vuelta al inicio: lo que llega tarde de antes no
  // toca la pantalla (ni el id de la conversación, ni anuncios, ni tarjetas).
  const generacion = useRef(0);
  const controlTarjetas = useRef<AbortController | null>(null);
  const inicioEnvio = useRef(0);
  const saliendoRef = useRef(false);
  const conversacion = useRef<string | null>(null);
  const seguir = useRef(true);

  const [sesion, setSesion] = useState<EstadoSesion>({ tipo: 'cargando' });
  const [intento, setIntento] = useState(0);
  /** El tipo de la sesión en pantalla, para los efectos que no deben depender de él. */
  const tipoSesion = useRef<EstadoSesion['tipo']>('cargando');
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [borrador, setBorrador] = useState('');
  /** Lo escrito, también cuando el campo no está en pantalla (la autorización, cargando). */
  const borradorRef = useRef('');
  useEffect(() => {
    borradorRef.current = borrador;
  }, [borrador]);
  // El borrador volvió de la sesión anterior: se dice, con un botón para borrarlo (docs/03 §32).
  const [recuperado, setRecuperado] = useState(false);
  // De quién es lo escrito (la etiqueta del cliente) y lo último que hizo la persona: el borrador
  // guardado al terminar la sesión solo vuelve al mismo cliente y dentro de 10 minutos.
  const etiqueta = useRef<string | null>(null);
  const actividad = useRef(0);
  const [enCurso, setEnCurso] = useState(false);
  const [errorEnvio, setErrorEnvio] = useState<ErrorEnvio | null>(null);
  const [tarjetas, setTarjetas] = useState<Record<string, Datos>>({});
  // Las ya cargadas, para no pedirlas otra vez desde un envío que empezó antes.
  const cargadas = useRef<Record<string, Datos>>({});
  const [ultimoMensaje, setUltimoMensaje] = useState<string | null>(null);
  const [comparar, setComparar] = useState<string[]>([]);
  const [comparacionAbierta, setComparacionAbierta] = useState(false);
  const [anuncio, setAnuncioCrudo] = useState('');
  const [saliendo, setSaliendo] = useState(false);
  const [errorSalir, setErrorSalir] = useState<string | null>(null);
  // El carrito de la sesión (tarea 6.3): lo cambian las tarjetas, el diálogo y el asesor.
  const [carrito, setCarrito] = useState<CarritoCliente | null>(null);
  // No se pudo leer el carrito: se ve en el diálogo, no en el chat.
  const [errorCarrito, setErrorCarrito] = useState<string | null>(null);
  // No se pudo agregar desde una tarjeta: se ve sobre el campo del mensaje.
  const [errorAgregar, setErrorAgregar] = useState<string | null>(null);
  const [carritoAbierto, setCarritoAbierto] = useState(false);
  // Los «Agregar» van en fila (uno tras otro) y nunca bloquean las tarjetas: cada uno suma una
  // unidad en el servidor, así no pisa lo que el asesor cambió entre tanto.
  const colaAgregar = useRef<Promise<void>>(Promise.resolve());
  // Empieza en `true`: la primera lectura sale apenas se confirma la sesión.
  const [cargandoCarrito, setCargandoCarrito] = useState(true);
  const controlCarrito = useRef<AbortController | null>(null);
  // Confirmación antes de salir con una conversación a la vista (queda guardada, ADR-037).
  const [confirmar, setConfirmar] = useState<'salir' | null>(null);
  // La vista del asesor (ADR-037), con el hash de la URL. Empieza en el chat (igual que el HTML
  // del servidor) y se lee el hash al montar.
  const [vista, setVista] = useState<Vista>('chat');
  const vistaActual = useRef<Vista>('chat');
  const tituloVista = useRef<HTMLHeadingElement>(null);
  // Dónde estaba el chat al dejarlo: al volver se queda ahí, o al final si lo seguía.
  const posicionChat = useRef<number | 'final'>('final');
  // Con el dedo no hay Mayús: Enter hace salto de línea y se envía con el botón.
  const tactil = useTactil();
  // En pantallas anchas el carrito va en la columna derecha; en las angostas, en un diálogo.
  const lateral = useSyncExternalStore(suscribirAncho, esAncho, () => false);
  if (lateral && carritoAbierto) setCarritoAbierto(false);

  // Se vacía la región antes de cada anuncio: así un texto igual al anterior también se lee.
  const relojAnuncio = useRef<number | undefined>(undefined);
  const setAnuncio = useCallback((texto: string) => {
    window.clearTimeout(relojAnuncio.current);
    setAnuncioCrudo('');
    if (texto) relojAnuncio.current = window.setTimeout(() => setAnuncioCrudo(texto), 50);
  }, []);
  useEffect(() => () => window.clearTimeout(relojAnuncio.current), []);

  /**
   * Corta lo que esté en curso y borra las tarjetas guardadas (traen precios de la sesión). Al
   * cambiar de conversación en la misma sesión se conservan: la lista de precios es la misma.
   */
  const olvidar = useCallback((conservarTarjetas = false) => {
    generacion.current += 1;
    const c = control.current;
    control.current = null;
    c?.abort();
    controlTarjetas.current?.abort();
    controlTarjetas.current = null;
    controlCarrito.current?.abort();
    controlCarrito.current = null;
    setCargandoCarrito(false);
    if (!conservarTarjetas) cargadas.current = {};
  }, []);

  /**
   * Vuelve al inicio. Si la sesión terminó mientras se usaba (vence, otra pestaña sale o se
   * identifica otra persona), el inicio lo avisa y lo escrito se recupera al volver (WCAG 2.2.1 y
   * 3.3.7); al cargar sin sesión no hay nada que avisar.
   */
  const alInicio = useCallback(
    (terminada = true, enviado = '') => {
      // Al salir a propósito no se guarda nada: el aviso de `salir` a las otras pestañas también
      // llega al canal de esta.
      if (terminada && !saliendoRef.current) {
        // Lo que no llegó a enviarse vuelve también al campo, antes de lo escrito después.
        const escrito = campo.current?.value ?? borradorRef.current;
        const texto = [enviado, escrito].filter((t) => t.trim()).join('\n\n');
        marcarFinSesion(texto, { etiqueta: etiqueta.current, actividad: actividad.current });
      }
      olvidar();
      setTarjetas({});
      setCarrito(null);
      router.replace('/');
    },
    [olvidar, router],
  );
  const alSinSesion = useCallback(() => alInicio(), [alInicio]);

  // La huella de la sesión con la que se cargó la página: si cambia (otra identificación en otra
  // pestaña), los precios a la vista ya no son de la lista de la sesión.
  const huella = useRef<string | null>(null);

  // Cierre por inactividad (ADR-037): la API cierra la sesión tras 30 minutos sin uso; aquí se
  // avisa antes, con la hora del cierre, y si nadie sigue se cierra también en el servidor (si no,
  // el inicio vería la sesión viva y volvería al asesor).
  const [cierreInactividad, setCierreInactividad] = useState<number | null>(null);
  const [confirmandoSesion, setConfirmandoSesion] = useState(false);
  const [errorInactividad, setErrorInactividad] = useState<string | null>(null);
  const cerrandoInactiva = useRef(false);
  // Un solo pedido a la vez, aunque Escape y el cierre del diálogo lleguen juntos; y mientras se
  // confirma, la revisión de los 28 minutos no cierra (la persona acaba de decir que sigue).
  const confirmando = useRef(false);
  const alInactivo = useCallback(() => {
    if (cerrandoInactiva.current || confirmando.current) return;
    cerrandoInactiva.current = true;
    setCierreInactividad(null);
    void cerrarPorInactividad().finally(() => alInicio());
  }, [alInicio]);

  const seguirConectado = useCallback(() => {
    if (confirmando.current) return;
    confirmando.current = true;
    setConfirmandoSesion(true);
    setErrorInactividad(null);
    leerSesion()
      .then((s) => {
        if (s.estado === 'ACCESO' && s.huella === huella.current) setCierreInactividad(null);
        else alInicio();
      })
      .catch((e: unknown) => {
        if (esSinSesion(e)) alInicio();
        else setErrorInactividad(mensajeDe(e));
      })
      .finally(() => {
        confirmando.current = false;
        setConfirmandoSesion(false);
      });
  }, [alInicio]);

  useEffect(() => {
    // Recargar (o que el navegador recargue una pestaña descartada) después del tiempo sin uso no
    // revive la sesión: leerla cuenta como uso.
    if (estadoInactividad(Date.now(), ultimaActividad()) === 'cerrar') {
      alInactivo();
      return;
    }
    const c = new AbortController();
    leerSesion(c.signal)
      .then((s) => {
        if (s.estado === 'ACCESO' && s.autorizacionPendiente) {
          huella.current = s.huella;
          etiqueta.current = s.etiqueta;
          setSesion({ tipo: 'autorizacion', nombre: s.nombre });
        } else if (s.estado === 'ACCESO') {
          huella.current = s.huella;
          etiqueta.current = s.etiqueta;
          setSesion({ tipo: 'listo', nombre: s.nombre });
          // Lo que este mismo cliente escribía cuando terminó su sesión anterior.
          const guardado = tomarBorrador(s.etiqueta);
          if (guardado) {
            setBorrador(guardado);
            setRecuperado(true);
          }
        } else alInicio(false);
      })
      .catch((e: unknown) => {
        if (!c.signal.aborted) setSesion({ tipo: 'error', mensaje: mensajeDe(e) });
      });
    return () => c.abort();
  }, [alInicio, alInactivo, intento]);

  useEffect(() => {
    if (sesion.tipo === 'listo') titulo.current?.focus();
  }, [sesion.tipo]);

  // Cada tecla y cada parte de una respuesta cuentan como actividad.
  useEffect(() => {
    actividad.current = Date.now();
  }, [borrador, mensajes]);

  /** Lee el carrito de la API; quien la llama marca la carga (la primera viene marcada). */
  const leerCarritoApi = useCallback(() => {
    controlCarrito.current?.abort();
    const c = new AbortController();
    controlCarrito.current = c;
    const gen = generacion.current;
    leerCarrito(c.signal)
      .then((nuevo) => {
        if (generacion.current !== gen || c.signal.aborted) return;
        setCarrito(nuevo);
        setErrorCarrito(null);
      })
      .catch((e: unknown) => {
        if (generacion.current !== gen || c.signal.aborted) return;
        if (esSinSesion(e)) return alInicio();
        setErrorCarrito(mensajeDe(e));
      })
      .finally(() => {
        // Una lectura más nueva lleva su propio estado de carga.
        if (controlCarrito.current === c) {
          controlCarrito.current = null;
          setCargandoCarrito(false);
        }
      });
  }, [alInicio]);

  /** Vuelve a leer el carrito (tras cada respuesta del asesor y al abrir el diálogo). */
  const recargarCarrito = useCallback(() => {
    setCargandoCarrito(true);
    // Sin el error anterior: si vuelve a fallar, el aviso aparece de nuevo y se anuncia.
    setErrorCarrito(null);
    leerCarritoApi();
  }, [leerCarritoApi]);

  /**
   * Un cambio guardado manda: si había una lectura en camino, traería el carrito de antes del
   * cambio y lo pisaría (revisión de la 6.3).
   */
  const aplicarCambio = useCallback((nuevo: CarritoCliente) => {
    controlCarrito.current?.abort();
    controlCarrito.current = null;
    setCargandoCarrito(false);
    setCarrito(nuevo);
    setErrorCarrito(null);
  }, []);

  useEffect(() => {
    if (sesion.tipo === 'listo') leerCarritoApi();
  }, [sesion.tipo, leerCarritoApi]);

  // Otra pestaña salió o se identificó, se volvió con «atrás» a una página guardada o se vuelve a
  // la pestaña: se revisa la sesión. Si cambió, o no se puede revisar, se vuelve al inicio.
  useEffect(() => {
    const canal =
      typeof BroadcastChannel === 'function' ? new BroadcastChannel(CANAL_SESION) : null;
    if (canal) {
      canal.onmessage = (evento: MessageEvent) => {
        // Salir a propósito en otra pestaña: aquí tampoco queda nada de lo escrito.
        if (evento.data === MENSAJE_SALIDA) {
          olvidarFinSesion();
          alInicio(false);
        } else alInicio();
      };
    }
    const revisar = () => {
      if (huella.current === null) return;
      // Volver a la pestaña después del tiempo sin uso no revive la sesión, y durante el aviso
      // tampoco la refresca: leerla cuenta como uso y solo «Seguir conectado» debe hacerlo.
      const estado = estadoInactividad(Date.now(), ultimaActividad());
      if (estado === 'cerrar') return alInactivo();
      if (estado === 'aviso') return;
      leerSesion()
        .then((s) => {
          if (s.estado !== 'ACCESO' || s.huella !== huella.current) return alInicio();
          // Otra pestaña ya la aceptó (o la versión cambió): se muestra lo que corresponde.
          if (s.autorizacionPendiente !== (tipoSesion.current === 'autorizacion')) {
            setSesion({ tipo: 'cargando' });
            setIntento((n) => n + 1);
          }
        })
        .catch(() => alInicio());
    };
    const alMostrar = (evento: PageTransitionEvent) => {
      if (evento.persisted) revisar();
    };
    const alVolver = () => {
      if (document.visibilityState === 'visible') revisar();
    };
    window.addEventListener('pageshow', alMostrar);
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      canal?.close();
      window.removeEventListener('pageshow', alMostrar);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [alInicio, alInactivo]);

  useEffect(() => {
    tipoSesion.current = sesion.tipo;
  }, [sesion.tipo]);

  // La API dijo que falta aceptar la autorización vigente (cambió con la página abierta): se
  // vuelve a leer la sesión y se muestra la autorización. Lo escrito y el chat se conservan.
  useEffect(() => {
    const alPedir = () => {
      if (tipoSesion.current !== 'listo') return;
      setErrorEnvio(null);
      setSesion({ tipo: 'cargando' });
      setIntento((n) => n + 1);
    };
    window.addEventListener(EVENTO_AUTORIZACION_PENDIENTE, alPedir);
    return () => window.removeEventListener(EVENTO_AUTORIZACION_PENDIENTE, alPedir);
  }, []);

  // El tiempo sin uso se revisa cada 15 s y cuando otra pestaña usa la sesión.
  useEffect(() => {
    if (sesion.tipo !== 'listo' && sesion.tipo !== 'autorizacion') return;
    const revisarUso = () => {
      const ultima = ultimaActividad();
      const estado = estadoInactividad(Date.now(), ultima);
      if (estado === 'cerrar') alInactivo();
      else {
        setCierreInactividad(estado === 'aviso' ? horaDeCierre(ultima) : null);
        if (estado === 'activo') setErrorInactividad(null);
      }
    };
    revisarUso();
    const reloj = window.setInterval(revisarUso, REVISION_INACTIVIDAD_MS);
    const quitar = suscribirActividad(revisarUso);
    return () => {
      window.clearInterval(reloj);
      quitar();
    };
  }, [sesion.tipo, alInactivo]);

  useEffect(
    () => () => {
      control.current?.abort();
      controlTarjetas.current?.abort();
      controlCarrito.current?.abort();
    },
    [],
  );

  /** Al final del chat, debajo del composer fijo: se va al fondo de la página. */
  const irAlFinal = useCallback(() => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
  }, []);

  // La página sigue la respuesta solo si el cliente está al final (no le quita lo que lee).
  useEffect(() => {
    const alDesplazar = () => {
      // En otra vista, el desplazamiento es de ella: el chat guarda el suyo.
      if (vistaActual.current !== 'chat') return;
      const { scrollY, innerHeight } = window;
      seguir.current =
        scrollY + innerHeight >= document.documentElement.scrollHeight - MARGEN_SEGUIR_PX;
      posicionChat.current = seguir.current ? 'final' : scrollY;
    };
    window.addEventListener('scroll', alDesplazar, { passive: true });
    return () => window.removeEventListener('scroll', alDesplazar);
  }, []);

  // Un desplazamiento por cuadro, no uno por trozo de la respuesta.
  const cuadroSeguir = useRef(0);
  useEffect(() => {
    if (!seguir.current || cuadroSeguir.current) return;
    cuadroSeguir.current = requestAnimationFrame(() => {
      cuadroSeguir.current = 0;
      if (seguir.current && vistaActual.current === 'chat') {
        irAlFinal();
      }
    });
  }, [mensajes, irAlFinal]);
  useEffect(
    () => () => {
      cancelAnimationFrame(cuadroSeguir.current);
      // En modo estricto el efecto se monta dos veces: sin esto, no se desplazaría más.
      cuadroSeguir.current = 0;
    },
    [],
  );

  // Lo que se enfoca al llegar a la vista, si quien la cambió lo pidió (si no, su título).
  const focoAlLlegar = useRef<(() => void) | null>(null);

  /** Cambia de vista por código (abrir una conversación, empezar otra): queda en el historial. */
  const irA = useCallback((destino: Vista, foco?: () => void) => {
    if (vistaDeHash(window.location.hash) !== destino) {
      window.history.pushState(null, '', HASH_VISTA[destino]);
    }
    focoAlLlegar.current = foco ?? null;
    vistaActual.current = destino;
    setVista(destino);
  }, []);

  // Los enlaces del menú y «atrás» cambian el hash: la vista lo sigue.
  useEffect(() => {
    const leer = () => {
      const destino = vistaDeHash(window.location.hash);
      if (!destino) return;
      focoAlLlegar.current = null;
      vistaActual.current = destino;
      setVista(destino);
    };
    leer();
    window.addEventListener('hashchange', leer);
    return () => window.removeEventListener('hashchange', leer);
  }, []);

  // Al cambiar de vista: el chat vuelve a donde estaba (o al final, si lo seguía) y las otras
  // empiezan arriba. El foco va al título de la vista o a la conversación (WCAG 2.4.3).
  const vistaAnterior = useRef<Vista>('chat');
  // El título de la pestaña dice en qué vista está (WCAG 2.4.2); el del chat es el de la página.
  const tituloPagina = useRef<string | null>(null);
  useEffect(() => {
    tituloPagina.current ??= document.title;
    document.title =
      vista === 'chat' ? tituloPagina.current : `${TITULO_VISTA[vista]} · ${tituloPagina.current}`;
  }, [vista]);
  useEffect(
    () => () => {
      if (tituloPagina.current) document.title = tituloPagina.current;
    },
    [],
  );
  useLayoutEffect(() => {
    const antes = vistaAnterior.current;
    vistaAnterior.current = vista;
    if (antes === vista) return;
    const foco = focoAlLlegar.current;
    focoAlLlegar.current = null;
    if (vista === 'chat') {
      const posicion = posicionChat.current;
      seguir.current = posicion === 'final';
      if (posicion === 'final') irAlFinal();
      else window.scrollTo(0, posicion);
      if (foco) foco();
      else enfocarSinDesplazar(seccion.current);
    } else {
      window.scrollTo(0, 0);
      if (foco) foco();
      else enfocarSinDesplazar(tituloVista.current);
    }
  }, [vista, irAlFinal]);

  // El alto de lo fijo abajo (el composer en el chat; en las otras vistas, el menú del celular),
  // para que el desplazamiento (al tabular o al seguir la respuesta) no deje lo enfocado debajo
  // de él (WCAG 2.4.11): lo usa `scroll-padding-bottom` en globals.css.
  const listo = sesion.tipo === 'listo';
  const barraAbajo = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const caja = vista === 'chat' ? composer.current : barraAbajo.current;
    if (!listo || !caja || typeof ResizeObserver !== 'function') return;
    const raiz = document.documentElement;
    const medir = () => {
      const fijo = getComputedStyle(caja).position === 'sticky';
      raiz.style.setProperty('--alto-composer', fijo ? `${caja.offsetHeight}px` : '0px');
    };
    const observador = new ResizeObserver(medir);
    observador.observe(caja);
    window.addEventListener('resize', medir);
    medir();
    return () => {
      observador.disconnect();
      window.removeEventListener('resize', medir);
      raiz.style.removeProperty('--alto-composer');
    };
  }, [listo, vista]);

  const cambiarAsesor = (id: string, cambio: (m: MensajeAsesor) => MensajeAsesor) =>
    setMensajes((lista) => lista.map((m) => (m.id === id && m.rol === 'asesor' ? cambio(m) : m)));

  /** Carga las tarjetas que faltan y anuncia `previo` (la respuesta) junto con cuántas hay. */
  async function cargarTarjetas(idMensaje: string, ids: string[], previo = '') {
    const anunciar = (cuantas: number) =>
      setAnuncio([previo, anuncioTarjetas(cuantas)].filter(Boolean).join(' '));
    const faltan = ids.filter((id) => !cargadas.current[id]);
    if (faltan.length === 0) {
      cambiarAsesor(idMensaje, (m) => ({ ...m, tarjetas: 'listas' }));
      anunciar(ids.length);
      return;
    }
    const gen = generacion.current;
    controlTarjetas.current ??= new AbortController();
    const senal = controlTarjetas.current.signal;
    cambiarAsesor(idMensaje, (m) => ({ ...m, tarjetas: 'cargando' }));
    try {
      const nuevas = await pedirTarjetas(faltan, senal);
      if (generacion.current !== gen) return;
      const todas = { ...cargadas.current };
      for (const t of nuevas) todas[t.id] = t;
      cargadas.current = todas;
      setTarjetas(todas);
      cambiarAsesor(idMensaje, (m) => ({ ...m, tarjetas: 'listas' }));
      anunciar(ids.filter((id) => todas[id]).length);
    } catch (e) {
      if (generacion.current !== gen) return;
      if (esSinSesion(e)) return alInicio();
      cambiarAsesor(idMensaje, (m) => ({ ...m, tarjetas: 'error' }));
      setAnuncio([previo, 'No pudimos mostrar los productos.'].filter(Boolean).join(' '));
    }
  }

  async function enviar(texto: string) {
    const mensaje = texto.trim();
    if (!mensaje || enCurso) return;
    if (mensaje.length > largoMensaje) {
      // Un borrador de antes (o escrito antes de llegar la configuración) puede pasar del largo.
      setAnuncio(`Su mensaje pasa de ${largoMensaje} caracteres: acórtelo para enviarlo.`);
      campo.current?.focus();
      return;
    }
    const idCliente = nuevoId();
    const idAsesor = nuevoId();
    const c = new AbortController();
    const gen = generacion.current;
    control.current = c;
    inicioEnvio.current = Date.now();
    setUltimoMensaje(mensaje);
    seguir.current = true;
    setErrorEnvio(null);
    setErrorAgregar(null);
    setBorrador('');
    setRecuperado(false);
    setEnCurso(true);
    setAnuncio('El asesor está respondiendo.');
    setMensajes((lista) => [
      ...lista,
      { id: idCliente, rol: 'cliente', texto: mensaje },
      { id: idAsesor, rol: 'asesor', respuesta: RESPUESTA_VACIA, ids: [], tarjetas: 'sin' },
    ]);
    try {
      const respuesta = await enviarMensaje({
        conversacionId: conversacion.current,
        mensaje,
        senal: c.signal,
        alCambiar: (r) => {
          if (generacion.current === gen) cambiarAsesor(idAsesor, (m) => ({ ...m, respuesta: r }));
        },
      });
      // Se empezó otra conversación (o se salió) mientras llegaba: esta respuesta ya no cuenta.
      if (generacion.current !== gen) return;
      if (respuesta.conversacionId) conversacion.current = respuesta.conversacionId;
      const ids = idsRecomendados(respuesta.partes);
      cambiarAsesor(idAsesor, (m) => ({ ...m, respuesta, ids }));
      const dicho = paraAnunciar(respuesta);
      const anuncioFinal =
        respuesta.fin === 'detenida'
          ? 'Respuesta detenida.'
          : respuesta.fin === 'error'
            ? [
                dicho ? `El asesor alcanzó a decir: ${dicho}` : '',
                respuesta.error ?? 'El asesor no pudo terminar la respuesta.',
              ]
                .filter(Boolean)
                .join(' ')
            : `Offi respondió: ${dicho}`;
      // Con tarjetas, un solo anuncio cuando lleguen: dos seguidos se cortan entre sí.
      if (ids.length > 0 && respuesta.fin !== 'error') {
        void cargarTarjetas(idAsesor, ids, anuncioFinal);
      } else setAnuncio(anuncioFinal);
    } catch (e) {
      if (generacion.current !== gen) return;
      if (esSinSesion(e)) return alInicio(true, mensaje);
      // No llegó a empezar: se quita el mensaje y el texto vuelve al campo.
      setMensajes((lista) => lista.filter((m) => m.id !== idCliente && m.id !== idAsesor));
      setBorrador(mensaje);
      setAnuncio('');
      setErrorEnvio({
        mensaje: mensajeDe(e),
        nueva: e instanceof ErrorApi && CONVERSACION_TERMINADA.has(e.codigo),
        contacto: e instanceof ErrorApi && CON_CONTACTO.has(e.codigo),
      });
    } finally {
      if (control.current === c) control.current = null;
      setEnCurso(false);
      // El asesor puede haber agregado o quitado productos (herramienta del cotizador).
      if (generacion.current === gen) recargarCarrito();
    }
  }

  /** Si el diálogo devolvió el foco a un botón que ya no está, el foco va al campo. */
  const alCerrarComparacion = useCallback(() => {
    setComparacionAbierta(false);
    requestAnimationFrame(() => {
      const enfocado = document.activeElement;
      if (!enfocado || enfocado === document.body) campo.current?.focus();
    });
  }, []);

  /** Deja la conversación a la vista (queda guardada en el servidor, ADR-037) y empieza otra. */
  function nuevaConversacion(evento: { detail: number }) {
    setConfirmar(null);
    origenConfirmar.current = null;
    olvidar(true);
    conversacion.current = null;
    setUltimoMensaje(null);
    setTarjetas({});
    setMensajes([]);
    setComparar([]);
    setErrorEnvio(null);
    setErrorAgregar(null);
    // Lo escrito y no enviado se queda: puede ser justo la primera pregunta de la nueva.
    setAnuncio('Nueva conversación.');
    // En táctil, el foco en el campo abriría el teclado: va a la conversación, salvo con teclado.
    posicionChat.current = 'final';
    if (vistaActual.current === 'chat') alQuitarControl(evento);
    else irA('chat', () => alQuitarControl(evento));
  }

  /** «Abrir» en la conversación que ya está en el chat: se vuelve a ella tal como está. */
  const alVolverAlChat = useCallback(() => irA('chat'), [irA]);

  /** Las tarjetas de una conversación guardada, en lotes del tope de la API, con un anuncio. */
  async function cargarTarjetasGuardadas(lista: MensajeAsesor[], titulo: string) {
    const gen = generacion.current;
    const abierta = `Se abrió la conversación «${titulo}».`;
    const conTarjetas = lista.filter((m) => m.ids.length > 0);
    if (conTarjetas.length === 0) return setAnuncio(abierta);
    controlTarjetas.current ??= new AbortController();
    const senal = controlTarjetas.current.signal;
    // Lotes uno tras otro (no en paralelo: comparten el límite de /tarjetas con el chat), con los
    // mensajes en orden; cada mensaje queda listo, o con su error, cuando llegan los suyos.
    const lotes: string[][] = [];
    let lote: string[] = [];
    const vistos = new Set<string>();
    for (const m of conTarjetas) {
      for (const id of m.ids) {
        if (vistos.has(id)) continue;
        vistos.add(id);
        lote.push(id);
        if (lote.length === MAX_IDS_TARJETAS) {
          lotes.push(lote);
          lote = [];
        }
      }
    }
    if (lote.length > 0) lotes.push(lote);
    const pedidos = new Set<string>();
    const fallidos = new Set<string>();
    const actualizar = () =>
      setMensajes((actual) =>
        actual.map((m) => {
          if (m.rol !== 'asesor' || m.ids.length === 0 || m.tarjetas !== 'cargando') return m;
          if (m.ids.some((id) => fallidos.has(id))) return { ...m, tarjetas: 'error' };
          return m.ids.every((id) => pedidos.has(id)) ? { ...m, tarjetas: 'listas' } : m;
        }),
      );
    for (const ids of lotes) {
      // Lo que ya está (de esta sesión) no se pide otra vez.
      const faltan = ids.filter((id) => !cargadas.current[id]);
      try {
        const nuevas = faltan.length > 0 ? await pedirTarjetas(faltan, senal) : [];
        if (generacion.current !== gen) return;
        const todas = { ...cargadas.current };
        for (const t of nuevas) todas[t.id] = t;
        cargadas.current = todas;
        setTarjetas(todas);
      } catch (e) {
        if (generacion.current !== gen) return;
        if (esSinSesion(e)) return alInicio();
        for (const id of ids) fallidos.add(id);
      }
      for (const id of ids) pedidos.add(id);
      actualizar();
    }
    setAnuncio(fallidos.size > 0 ? `${abierta} No pudimos mostrar algunos productos.` : abierta);
  }

  /**
   * Carga en el chat una conversación guardada que la API ya pasó a esta sesión: se sigue con
   * ella. Los precios de sus tarjetas se piden otra vez, con la lista de la sesión.
   */
  const alAbierta = (guardada: ConversacionGuardada, titulo: string) => {
    setConfirmar(null);
    origenConfirmar.current = null;
    olvidar(true);
    conversacion.current = guardada.id;
    setUltimoMensaje(null);
    setTarjetas({});
    setComparar([]);
    setErrorAgregar(null);
    setErrorEnvio(
      guardada.llena
        ? {
            mensaje:
              'Esta conversación llegó a su límite de mensajes. Para seguir, empiece una nueva.',
            nueva: true,
            contacto: false,
          }
        : null,
    );
    const lista: Mensaje[] = guardada.mensajes.map((m) =>
      m.rol === 'cliente'
        ? { id: m.id, rol: 'cliente', texto: m.texto }
        : {
            id: m.id,
            rol: 'asesor',
            respuesta: {
              ...RESPUESTA_VACIA,
              conversacionId: guardada.id,
              mensajeId: m.id,
              partes: [
                ...(m.texto
                  ? [
                      {
                        tipo: 'texto' as const,
                        id: `${m.id}-texto`,
                        texto: m.texto,
                        guardian: false,
                        abierta: false,
                      },
                    ]
                  : []),
                ...(m.nota
                  ? [
                      {
                        tipo: 'texto' as const,
                        id: 'guardian',
                        texto: m.nota,
                        guardian: true,
                        abierta: false,
                      },
                    ]
                  : []),
              ],
              fin: m.interrumpida ? 'detenida' : 'terminada',
            },
            ids: m.ids,
            tarjetas: m.ids.length > 0 ? 'cargando' : 'sin',
            voto: m.voto,
          },
    );
    setMensajes(lista);
    void cargarTarjetasGuardadas(
      lista.filter((m): m is MensajeAsesor => m.rol === 'asesor'),
      titulo,
    );
    posicionChat.current = 'final';
    // Con teclado, al campo para seguir; con el dedo, a la conversación (no abre el teclado).
    irA('chat', () => {
      if (tactil) enfocarSinDesplazar(seccion.current);
      else enfocarSinDesplazar(campo.current);
    });
  };

  async function cerrar() {
    if (saliendoRef.current) return;
    saliendoRef.current = true;
    setConfirmar(null);
    setSaliendo(true);
    setErrorSalir(null);
    olvidar();
    olvidarFinSesion();
    // `salir` avisa a las otras pestañas.
    if (await salir()) {
      setMensajes([]);
      setTarjetas({});
      router.replace('/');
      return;
    }
    saliendoRef.current = false;
    setSaliendo(false);
    setErrorSalir('No pudimos cerrar la sesión. Revise su conexión e intente de nuevo.');
  }

  function alEnviar(evento: FormEvent) {
    evento.preventDefault();
    void enviar(borrador);
  }

  const cerrarCarrito = useCallback(() => setCarritoAbierto(false), []);
  const alComparar = useCallback((id: string, elegido: boolean) => {
    setComparar((lista) =>
      elegido
        ? lista.includes(id) || lista.length >= MAX_COMPARAR
          ? lista
          : [...lista, id]
        : lista.filter((x) => x !== id),
    );
  }, []);
  const quitarDeComparacion = useCallback((id: string) => alComparar(id, false), [alComparar]);

  // Las funciones que reciben las respuestas son estables (por referencia a la última versión):
  // así, mientras llega el texto, solo se vuelve a pintar la respuesta en curso.
  const ultimas = useRef({ enviar, cargarTarjetas });
  useLayoutEffect(() => {
    ultimas.current = { enviar, cargarTarjetas };
  });
  const otraOpcion = useCallback((t: Datos) => {
    const nombre = recorte(t.nombre, LARGO_NOMBRE_OTRA);
    const referencia = recorte(t.referencia, LARGO_REFERENCIA_OTRA);
    void ultimas.current.enviar(`Muéstreme otra opción parecida a ${nombre} (${referencia}).`);
  }, []);
  const alOtraOpcion = enCurso ? null : otraOpcion;
  // «Su mensaje N» y «Respuesta N», cada uno con su cuenta: una conversación guardada puede tener
  // dos mensajes seguidos del cliente (una respuesta que no llegó a guardarse).
  const numeros = useMemo(() => {
    let cliente = 0;
    let asesor = 0;
    return mensajes.map((m) => (m.rol === 'cliente' ? ++cliente : ++asesor));
  }, [mensajes]);
  const leerConversacion = useCallback(() => conversacion.current, []);

  // Estables entre renders: así, mientras llega el texto, las respuestas ya dadas no se repintan.
  const cantidades = useMemo(() => cantidadesDe(carrito), [carrito]);
  const agregar = useCallback(
    (t: Datos) => {
      const gen = generacion.current;
      setErrorAgregar(null);
      colaAgregar.current = colaAgregar.current.then(async () => {
        if (generacion.current !== gen) return;
        try {
          const nuevo = await sumarUnidad(t);
          if (generacion.current !== gen) return;
          aplicarCambio(nuevo);
          const cantidad = cantidadesDe(nuevo)[t.id] ?? 1;
          setAnuncio(
            cantidad >= maxUnidades
              ? `${t.nombre} ya tiene el máximo de ${cantidad} unidades en la cotización.`
              : `Se agregó ${t.nombre} a la cotización. Lleva ${cantidad} ${cantidad === 1 ? 'unidad' : 'unidades'}.`,
          );
        } catch (e) {
          if (generacion.current !== gen) return;
          if (esSinSesion(e)) return alInicio();
          setErrorAgregar(mensajeDe(e));
        }
      });
    },
    [alInicio, aplicarCambio, maxUnidades, setAnuncio],
  );
  // Estable: agregar no espera a que el asesor termine ni a que se lea el carrito (antes las
  // tarjetas quedaban sin responder varios segundos). Un cambio guardado manda sobre una lectura
  // en camino (`aplicarCambio`) y, al terminar la respuesta, el carrito se vuelve a leer.
  const alAgregar = agregar;
  const alReintentarTarjetas = useCallback((id: string, ids: string[]) => {
    void ultimas.current.cargarTarjetas(id, ids);
  }, []);

  const alReintentar = useMemo(
    () => (enCurso || !ultimoMensaje ? null : () => void ultimas.current.enviar(ultimoMensaje)),
    [enCurso, ultimoMensaje],
  );

  /**
   * Tras quitar el control enfocado, el foco no cae al <body> (WCAG 2.4.3): va al campo, salvo
   * con un toque en táctil, donde abriría el teclado; ahí va a la conversación.
   */
  const alQuitarControl = (evento: { detail: number }) => {
    if (conTeclado(evento) || !tactil) campo.current?.focus();
    else enfocarSinDesplazar(seccion.current);
  };

  const vacio = !borrador.trim();

  const enComparacion = useMemo(
    () => comparar.flatMap((id) => tarjetas[id] ?? []),
    [comparar, tarjetas],
  );

  const alSalir = (e: { currentTarget: HTMLElement }) => {
    origenConfirmar.current = e.currentTarget;
    if (sesion.tipo !== 'listo' || mensajes.length === 0) void cerrar();
    else setConfirmar(confirmar === 'salir' ? null : 'salir');
  };
  const salirExpandido =
    sesion.tipo === 'listo' && mensajes.length > 0 ? confirmar === 'salir' : undefined;
  const abrirCarrito = () => {
    recargarCarrito();
    setErrorAgregar(null);
    setCarritoAbierto(true);
  };
  const menuCelular = (
    <MenuCelular
      vista={vista}
      unidades={unidades(carrito)}
      alCotizacion={abrirCarrito}
      alSalir={alSalir}
      saliendo={saliendo}
      salirExpandido={salirExpandido}
    />
  );
  const riel = (
    <Riel
      vista={vista}
      alNueva={sesion.tipo === 'listo' ? nuevaConversacion : null}
      alSalir={alSalir}
      saliendo={saliendo}
      salirExpandido={salirExpandido}
      inicialAbierto={rielAbierto}
    />
  );

  // Para los enlaces «Hablar con …» del chat: el mensaje de WhatsApp lleva su nombre y su cotización.
  const nombreSesion = 'nombre' in sesion ? sesion.nombre : null;
  const ultimaCotizacion = carrito?.ultimaCotizacion ?? null;
  const clienteContacto = useMemo(
    () => ({ nombre: nombreSesion, cotizacion: ultimaCotizacion }),
    [nombreSesion, ultimaCotizacion],
  );

  if (sesion.tipo === 'autorizacion') {
    return (
      <Marco riel={riel} derecha={null}>
        <AutorizacionPendiente
          nombre={sesion.nombre}
          alAceptar={() => {
            setSesion({ tipo: 'cargando' });
            setIntento((n) => n + 1);
          }}
          alSinSesion={() => alInicio()}
        />
        <RegionMensaje mensaje={errorSalir} />
        <AvisoInactividad
          cierre={cierreInactividad}
          ocupado={confirmandoSesion}
          error={errorInactividad}
          alSeguir={seguirConectado}
        />
      </Marco>
    );
  }

  if (sesion.tipo !== 'listo') {
    return (
      <Marco riel={riel} derecha={null}>
        <Cabecera />
        {/* El mismo párrafo que con la sesión lista, en el HTML del servidor: el contenido más
            grande se pinta sin esperar a leer la sesión (LCP, tarea 6.5). */}
        {sesion.tipo === 'cargando' ? <p className="text-suave">{INTRODUCCION}</p> : null}
        <RegionMensaje mensaje={sesion.tipo === 'error' ? sesion.mensaje : null} />
        {sesion.tipo === 'cargando' ? <p className="text-suave">Cargando…</p> : null}
        {sesion.tipo === 'error' ? (
          <div className="flex flex-col gap-3 sm:flex-row">
            <Boton
              onClick={() => {
                setSesion({ tipo: 'cargando' });
                setIntento((n) => n + 1);
              }}
            >
              Intentar de nuevo
            </Boton>
            <Boton variante="secundario" onClick={() => router.push('/')}>
              Volver al inicio
            </Boton>
          </div>
        ) : null}
        {/* Sin sesión no hay menú de abajo en el celular: el contacto queda a la vista. */}
        {sesion.tipo === 'error' ? <Contacto className="text-sm text-suave lg:hidden" /> : null}
        <RegionMensaje mensaje={errorSalir} />
        {/* Sin sesión, «Contacto» del menú también muestra los datos de comercial. */}
        {vista === 'contacto' ? <VistaContacto refTitulo={tituloVista} /> : null}
      </Marco>
    );
  }

  const productos = carrito?.lineas.length ?? 0;

  return (
    <ClienteDelContacto value={clienteContacto}>
      <Marco
        riel={riel}
        derecha={
          <Carrito
            lateral={lateral}
            abierto={carritoAbierto}
            nombre={sesion.nombre}
            carrito={carrito}
            errorCarga={errorCarrito}
            cargando={cargandoCarrito}
            leerConversacion={leerConversacion}
            alCerrar={cerrarCarrito}
            alCambiar={aplicarCambio}
            alRecargar={recargarCarrito}
            alSinSesion={alSinSesion}
          />
        }
      >
        <Cabecera titulo={titulo}>
          <button
            type="button"
            onClick={nuevaConversacion}
            // En el escritorio está en el menú lateral (B93): aquí solo en el celular y la tableta.
            className="ml-auto inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-boton bg-white text-sm font-semibold text-indigo shadow-boton hover:bg-lila focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white sm:px-3.5 lg:hidden"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinecap="round"
              aria-hidden="true"
              className="size-5 sm:size-4"
            >
              <path d={ICONOS.nueva} />
            </svg>
            {/* En el celular solo el «+»: con el texto, la cabecera ocupaba dos líneas. */}
            <span className="sr-only sm:not-sr-only">Nueva conversación</span>
          </button>
        </Cabecera>
        {confirmar ? (
          <Confirmacion
            texto="Se cierra la sesión. Su conversación queda guardada en Conversaciones. ¿Salir?"
            accion="Sí, salir"
            alConfirmar={() => void cerrar()}
            alCancelar={() => {
              setConfirmar(null);
              const origen = origenConfirmar.current;
              requestAnimationFrame(() => {
                if (origen?.isConnected) origen.focus();
              });
            }}
          />
        ) : null}
        <RegionMensaje mensaje={errorSalir} />

        {/* Anuncios para lector de pantalla: el progreso y la respuesta completa, no cada letra. */}
        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {anuncio}
        </div>

        {/* El chat queda montado en las otras vistas: no se pierde lo escrito ni la respuesta en
          curso, y al volver sigue donde estaba (ADR-037). */}
        <div hidden={vista !== 'chat'} className="flex flex-1 flex-col gap-4 lg:gap-5">
          <section
            ref={seccion}
            tabIndex={-1}
            aria-label="Conversación"
            className="flex flex-1 flex-col gap-5 outline-none"
          >
            <MensajeOffi>
              <p>{saludoOffi(sesion.nombre)}</p>
            </MensajeOffi>
            {mensajes.length === 0 ? (
              <div className="flex flex-col gap-3 rounded-tarjeta border border-filete bg-arena-clara p-4 sm:p-5">
                <p className="font-semibold">Puede empezar con una de estas preguntas:</p>
                <ul className="flex flex-col gap-2">
                  {EJEMPLOS.map((ejemplo) => (
                    <li key={ejemplo}>
                      <Boton
                        variante="secundario"
                        ancho
                        onClick={(e) => {
                          alQuitarControl(e);
                          void enviar(ejemplo);
                        }}
                      >
                        <span className="w-full text-left">{ejemplo}</span>
                      </Boton>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {mensajes.map((m, i) =>
              m.rol === 'cliente' ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[min(85%,440px)] rounded-[16px_16px_4px_16px] border-[1.5px] border-indigo bg-white px-4 py-2.5">
                    <h2 className="sr-only">Su mensaje {numeros[i]}</h2>
                    <p className="break-words whitespace-pre-wrap">{m.texto}</p>
                  </div>
                </div>
              ) : (
                <RespuestaAsesor
                  key={m.id}
                  numero={numeros[i] ?? 1}
                  ultima={i === mensajes.length - 1}
                  alReintentar={i === mensajes.length - 1 ? alReintentar : null}
                  mensaje={m}
                  tarjetas={tarjetas}
                  comparar={comparar}
                  alComparar={alComparar}
                  alOtraOpcion={alOtraOpcion}
                  alReintentarTarjetas={alReintentarTarjetas}
                  cantidades={cantidades}
                  alAgregar={alAgregar}
                  ofrecerAsesor={i === mensajes.length - 1 && productos > 0}
                  alSinSesion={alSinSesion}
                />
              ),
            )}
          </section>

          {/* Fijo abajo, salvo en ventanas bajas (zoom o teclado abierto), donde taparía todo. En el
          celular lleva también la barra de la cotización y el menú de abajo (diseño ChatCel). */}
          <div
            ref={composer}
            data-composer
            className={`sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 bg-sol px-4 pt-3 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0 lg:pt-4 lg:pb-[max(1.25rem,env(safe-area-inset-bottom))] ${BANDA_ANCHA} [@media(max-height:30rem)]:static`}
          >
            <RegionMensaje
              mensaje={errorEnvio ? errorEnvio.mensaje : carritoAbierto ? null : errorAgregar}
              className="has-[>div>*]:mb-1"
            />
            {errorEnvio?.contacto ? <Contacto className="text-sm" /> : null}
            {errorEnvio?.nueva ? (
              <div>
                <Boton variante="secundario" onClick={nuevaConversacion}>
                  Empezar una conversación nueva
                </Boton>
              </div>
            ) : null}

            {comparar.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span>
                  {comparar.length} de {MAX_COMPARAR} para comparar
                </span>
                <Boton
                  variante="enlace"
                  aria-disabled={comparar.length < 2 || undefined}
                  aria-describedby={comparar.length < 2 ? `${idComposer}-minimo` : undefined}
                  onClick={() => {
                    if (comparar.length >= 2) setComparacionAbierta(true);
                  }}
                >
                  Comparar
                </Boton>
                <Boton
                  variante="enlace"
                  onClick={(e) => {
                    alQuitarControl(e);
                    setComparar([]);
                  }}
                >
                  Quitar todos
                </Boton>
                {comparar.length < 2 ? (
                  <span id={`${idComposer}-minimo`} className="text-suave">
                    Elija al menos 2.
                  </span>
                ) : null}
              </div>
            ) : null}

            {!lateral && productos > 0 && carrito ? (
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={abrirCarrito}
                className="flex min-h-12 items-center gap-3 rounded-boton bg-marino px-4 text-left text-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accion-osc"
              >
                <span className="min-w-0 flex-1 font-semibold">
                  Mi cotización <span aria-hidden="true">·</span> {productos}{' '}
                  {productos === 1 ? 'producto' : 'productos'}
                </span>
                <span className="tabular-nums">
                  {pesos(carrito.totales.subtotal)} <span className="text-sm">+ IVA</span>
                </span>
                <span className="font-semibold underline underline-offset-2">Ver</span>
              </button>
            ) : null}

            <form onSubmit={alEnviar} className="flex flex-col gap-1.5">
              <label htmlFor={idComposer} className="sr-only">
                Escriba su mensaje
              </label>
              {recuperado && borrador ? (
                <div className="flex flex-wrap items-center gap-x-3 text-sm text-suave">
                  <p id={`${idComposer}-recuperado`}>Recuperamos lo que estaba escribiendo.</p>
                  <Boton
                    type="button"
                    variante="enlace"
                    onClick={() => {
                      setBorrador('');
                      setRecuperado(false);
                      campo.current?.focus();
                    }}
                  >
                    Borrarlo
                  </Boton>
                </div>
              ) : null}
              {/* La caja del diseño: borde índigo y sombra corrida; el anillo de foco va en la caja. */}
              <div className="flex items-end gap-2 rounded-tarjeta border-[1.5px] border-indigo bg-white py-2 pr-2 pl-4 shadow-[6px_6px_0_rgb(0_53_122/0.16)] has-[textarea:focus-visible]:outline-3 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-accion-osc">
                <textarea
                  ref={campo}
                  id={idComposer}
                  value={borrador}
                  rows={1}
                  placeholder="Escriba su mensaje…"
                  maxLength={largoMensaje}
                  aria-invalid={borrador.length > largoMensaje || undefined}
                  aria-describedby={`${recuperado && borrador ? `${idComposer}-recuperado ` : ''}${idComposer}-ayuda`}
                  enterKeyHint={tactil ? 'enter' : 'send'}
                  onChange={(e) => {
                    const texto = e.target.value;
                    if (texto.length >= AVISO_LARGO && borrador.length < AVISO_LARGO) {
                      setAnuncio(`Puede escribir hasta ${largoMensaje} caracteres.`);
                    }
                    setBorrador(texto);
                  }}
                  onKeyDown={(e) => {
                    // Safari confirma la composición (IME) con un Enter que trae keyCode 229.
                    const componiendo = e.nativeEvent.isComposing || e.keyCode === 229;
                    if (e.key === 'Enter' && !e.shiftKey && !componiendo && !tactil) {
                      e.preventDefault();
                      void enviar(borrador);
                    }
                  }}
                  className="max-h-40 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-base outline-none [field-sizing:content] placeholder:text-suave"
                />
                {/* Un solo botón que cambia de acción: así el foco no se pierde al cambiar. */}
                <Boton
                  type={enCurso ? 'button' : 'submit'}
                  variante={enCurso ? 'secundario' : 'principal'}
                  aria-disabled={(!enCurso && vacio) || undefined}
                  onClick={(e) => {
                    if (enCurso) {
                      e.preventDefault();
                      // El segundo clic de un doble clic sobre Enviar no detiene lo recién enviado.
                      if (Date.now() - inicioEnvio.current < PAUSA_DETENER_MS) return;
                      control.current?.abort();
                    } else if (vacio) e.preventDefault();
                  }}
                >
                  {enCurso ? 'Detener' : 'Enviar'}
                </Boton>
              </div>
              <p id={`${idComposer}-ayuda`} className="mt-1.5 text-xs text-suave">
                {tactil
                  ? 'Envíe con el botón Enviar.'
                  : 'Enter envía; Mayús + Enter hace un salto de línea.'}
                {borrador.length > largoMensaje ? (
                  <strong className="font-semibold text-error">
                    {` Su mensaje pasa de ${largoMensaje} caracteres (lleva ${borrador.length}): acórtelo para enviarlo.`}
                  </strong>
                ) : borrador.length >= AVISO_LARGO ? (
                  ` ${borrador.length} de ${largoMensaje} caracteres.`
                ) : null}
              </p>
            </form>

            {/* En el celular, el menú de abajo va con el campo del mensaje (diseño ChatCel). */}
            <div className="-mx-4 mt-1 sm:-mx-6 lg:hidden">{menuCelular}</div>
          </div>
        </div>

        {vista === 'conversaciones' ? (
          <VistaConversaciones
            refTitulo={tituloVista}
            actual={conversacionEnPantalla(mensajes)}
            respondiendo={enCurso}
            alAbierta={alAbierta}
            alVolver={alVolverAlChat}
            alSinSesion={alSinSesion}
          />
        ) : null}
        {vista === 'contacto' ? (
          <VistaContacto
            refTitulo={tituloVista}
            cliente={{ nombre: sesion.nombre, cotizacion: carrito?.ultimaCotizacion ?? null }}
            alSinSesion={alSinSesion}
          />
        ) : null}
        {vista !== 'chat' ? (
          // Fuera del chat, el menú de abajo queda pegado al borde inferior.
          <div ref={barraAbajo} className="sticky bottom-0 z-10 -mx-4 mt-auto sm:-mx-6 lg:hidden">
            {menuCelular}
          </div>
        ) : null}

        <Comparacion
          tarjetas={enComparacion}
          abierta={comparacionAbierta}
          alCerrar={alCerrarComparacion}
          alQuitar={quitarDeComparacion}
        />
        <AvisoInactividad
          cierre={cierreInactividad}
          ocupado={confirmandoSesion}
          error={errorInactividad}
          alSeguir={seguirConectado}
        />
      </Marco>
    </ClienteDelContacto>
  );
}

/**
 * La estructura del diseño aprobado (AsesorChat): el menú índigo a la izquierda, la conversación
 * al centro y «Mi cotización» a la derecha. En pantallas angostas la columna derecha no ocupa
 * lugar (`display: contents`): el carrito es un diálogo.
 */
function Marco({
  riel,
  derecha,
  children,
}: {
  riel: ReactNode;
  derecha: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex w-full flex-1">
      {riel}
      {/* tabIndex -1: el enlace «Saltar al contenido» deja el foco aquí. */}
      <main
        id="contenido"
        tabIndex={-1}
        className="flex min-w-0 flex-[999_1_560px] flex-col overflow-x-clip focus:outline-none"
      >
        <div className="mx-auto flex w-full max-w-[880px] flex-1 flex-col gap-4 px-4 sm:px-6 lg:gap-5 lg:px-11">
          {children}
        </div>
      </main>
      {/* Siempre está, también mientras carga: en el escritorio reserva su ancho (sin CLS). */}
      <div className="max-lg:contents lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-[clamp(340px,30vw,420px)] lg:shrink-0 lg:flex-col lg:border-l lg:border-filete lg:bg-white">
        {derecha}
      </div>
    </div>
  );
}

/**
 * El título: en el escritorio, «Offi · Tu asesor virtual» sobre el fondo; en el celular, la barra índigo
 * con el logo (ChatCel). Un solo h1 en los dos.
 */
function Cabecera({
  titulo,
  children,
}: {
  titulo?: React.Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  // Fija arriba: publica su alto para que lo enfocado no quede debajo
  // (WCAG 2.4.11, `scroll-padding-top` en globals.css), como el composer abajo.
  const caja = useRef<HTMLElement>(null);
  useEffect(() => {
    const cabecera = caja.current;
    if (!cabecera) return;
    const raiz = document.documentElement;
    const medir = () => {
      const fija = getComputedStyle(cabecera).position === 'sticky';
      raiz.style.setProperty('--alto-cabecera', fija ? `${cabecera.offsetHeight}px` : '0px');
    };
    const observador = new ResizeObserver(medir);
    observador.observe(cabecera);
    window.addEventListener('resize', medir);
    medir();
    return () => {
      observador.disconnect();
      window.removeEventListener('resize', medir);
      raiz.style.removeProperty('--alto-cabecera');
    };
  }, []);

  return (
    <header
      ref={caja}
      className={`sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-x-3 gap-y-2 bg-indigo px-4 py-3 text-white sm:-mx-6 sm:px-6 lg:mx-0 lg:bg-arena lg:px-0 lg:py-5 lg:text-tinta ${BANDA_ARENA} [@media(max-height:30rem)]:static`}
    >
      <span className="flex size-10 shrink-0 items-center overflow-hidden rounded-[10px] bg-white lg:hidden">
        <Image
          src="/marca/logo-interoffice.webp"
          alt="Interoffice"
          width={386}
          height={112}
          priority
          unoptimized
          className="h-7 w-[97px] max-w-none object-cover object-left pl-1"
        />
      </span>
      {/* Recibe el foco por código al cargar (lector de pantalla): no es un control, sin anillo. */}
      {/* El robot de Offi junto a su nombre; en la barra índigo del celular, sobre blanco. */}
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white lg:size-12 lg:bg-transparent">
        <AvatarOffi className="size-8 lg:size-12" />
      </span>
      <h1
        ref={titulo}
        tabIndex={-1}
        className="text-xl font-bold outline-none lg:text-2xl lg:text-indigo"
      >
        Offi{' '}
        <span className="font-sans text-[0.9375rem] font-medium text-white/80 lg:text-suave">
          <span aria-hidden="true">· </span>Tu asesor virtual
        </span>
      </h1>
      {children}
    </header>
  );
}

const ITEM_CELULAR =
  'relative flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-xs font-semibold text-suave hover:text-indigo aria-[current=page]:text-indigo aria-[current=page]:shadow-[inset_0_3px_0_var(--color-indigo)] focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-accion-osc';

/**
 * El menú de abajo del celular (diseño ChatCel): Offi, Historial (las conversaciones), Cotización,
 * Contacto y Salir. Las vistas son enlaces con el hash (ADR-037); Cotización abre el diálogo.
 */
function MenuCelular({
  vista,
  unidades: n,
  alCotizacion,
  alSalir,
  saliendo,
  salirExpandido,
}: {
  vista: Vista;
  unidades: number;
  alCotizacion: () => void;
  alSalir: (e: { currentTarget: HTMLElement }) => void;
  saliendo: boolean;
  salirExpandido: boolean | undefined;
}) {
  const actual = (v: Vista) => (vista === v ? ('page' as const) : undefined);
  return (
    <nav
      aria-label="Secciones"
      className="grid grid-cols-5 border-t border-filete bg-white pb-[env(safe-area-inset-bottom)]"
    >
      <a href={HASH_VISTA.chat} aria-current={actual('chat')} className={ITEM_CELULAR}>
        <Icono d={ICONOS.offi} />
        Offi
      </a>
      {/* «Conversaciones» no cabe en la quinta parte de un celular de 360 px. */}
      <a
        href={HASH_VISTA.conversaciones}
        aria-current={actual('conversaciones')}
        className={ITEM_CELULAR}
      >
        <Icono d={ICONOS.conversaciones} />
        Historial
      </a>
      <button type="button" aria-haspopup="dialog" onClick={alCotizacion} className={ITEM_CELULAR}>
        <Icono d={ICONOS.cotizacion} />
        Cotización
        {n > 0 ? (
          <span className="absolute top-1 left-[calc(50%+6px)] min-w-5 rounded-full bg-accion px-1 text-[0.6875rem] leading-5 text-white tabular-nums">
            {n}
            <span className="sr-only">{n === 1 ? ' unidad' : ' unidades'}</span>
          </span>
        ) : null}
      </button>
      <a href={HASH_VISTA.contacto} aria-current={actual('contacto')} className={ITEM_CELULAR}>
        <Icono d={ICONOS.contacto} />
        Contacto
      </a>
      <ItemSalir
        clase={ITEM_CELULAR}
        alSalir={alSalir}
        saliendo={saliendo}
        expandido={salirExpandido}
      >
        <Icono d={ICONOS.salir} />
      </ItemSalir>
    </nav>
  );
}

/** La conversación que está en el chat: la de la última respuesta que el servidor guardó. */
function conversacionEnPantalla(mensajes: Mensaje[]): string | null {
  for (let i = mensajes.length - 1; i >= 0; i--) {
    const m = mensajes[i];
    if (m?.rol === 'asesor' && m.respuesta.conversacionId) return m.respuesta.conversacionId;
  }
  return null;
}

function esSinSesion(error: unknown): boolean {
  return esError(error, 'sin_sesion') || (error instanceof ErrorApi && error.estado === 401);
}

type PropsRespuesta = {
  numero: number;
  /** Solo en la última respuesta, si terminó con error o detenida: reenvía el último mensaje. */
  alReintentar: (() => void) | null;
  /** La última respuesta: solo ella lleva la nota de la calificación (no se repite). */
  ultima: boolean;
  mensaje: MensajeAsesor;
  tarjetas: Record<string, Datos>;
  comparar: string[];
  alComparar: (id: string, elegido: boolean) => void;
  alOtraOpcion: ((t: Datos) => void) | null;
  alReintentarTarjetas: (id: string, ids: string[]) => void;
  /** Unidades de cada producto en la cotización, por id. */
  cantidades: Record<string, number>;
  alAgregar: ((t: Datos) => void) | null;
  /** La última respuesta, con productos en la cotización: lleva «Contactar asesor» (ADR-050). */
  ofrecerAsesor: boolean;
  /** La sesión se perdió al calificar o al pedir un asesor: vuelve al inicio. */
  alSinSesion: () => void;
};

/** Pide confirmar sin un diálogo del navegador; el foco va a la acción y Escape cancela. */
function Confirmacion({
  texto,
  accion,
  alConfirmar,
  alCancelar,
}: {
  texto: string;
  accion: string;
  alConfirmar: (evento: { detail: number }) => void;
  alCancelar: () => void;
}) {
  const boton = useRef<HTMLButtonElement>(null);
  const idTexto = useId();
  useEffect(() => boton.current?.focus(), []);
  // El texto nombra el grupo y describe la acción: el foco llega directo al botón y sin esto el
  // lector no diría qué se borra (WCAG 1.3.1).
  return (
    <div
      role="group"
      aria-labelledby={idTexto}
      onKeyDown={(e) => {
        if (e.key === 'Escape') alCancelar();
      }}
      className="flex flex-wrap items-center gap-3 rounded-boton border border-aviso-borde bg-aviso-fondo px-3 py-2 text-aviso-texto"
    >
      <p id={idTexto} className="text-sm">
        {texto}
      </p>
      <div className="flex gap-2">
        <Boton ref={boton} variante="principal" aria-describedby={idTexto} onClick={alConfirmar}>
          {accion}
        </Boton>
        <Boton variante="secundario" onClick={alCancelar}>
          Cancelar
        </Boton>
      </div>
    </div>
  );
}

/**
 * Un mensaje de Offi: su avatar y su nombre a la izquierda, como en el diseño aprobado. El
 * nombre es visual: el saludo ya dice «Soy Offi» y cada respuesta tiene su título oculto.
 */
function MensajeOffi({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <AvatarOffi className="mt-0.5 size-9 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span aria-hidden="true" className="text-sm font-semibold text-suave">
          Offi
        </span>
        {children}
      </div>
    </div>
  );
}

const RespuestaAsesor = memo(function RespuestaAsesor({
  numero,
  ultima,
  alReintentar,
  mensaje,
  tarjetas,
  comparar,
  alComparar,
  alOtraOpcion,
  alReintentarTarjetas,
  cantidades,
  alAgregar,
  ofrecerAsesor,
  alSinSesion,
}: PropsRespuesta) {
  const { contacto } = useAjustes();
  const { respuesta } = mensaje;
  const partes = textos(respuesta.partes);
  const ahora = actividad(respuesta);
  const lista = mensaje.ids.flatMap((id) => tarjetas[id] ?? []);
  return (
    <article aria-busy={respuesta.fin === 'abierta' || undefined}>
      <h2 className="sr-only">Respuesta {numero} de Offi</h2>
      <MensajeOffi>
        {/* El id de una parte de texto se repite entre pasos: la clave es la posición. */}
        {partes.map((p, i) =>
          p.guardian ? (
            <Aviso key={i} tono="info">
              <TextoAsesor texto={p.texto} />
            </Aviso>
          ) : (
            <div key={i} className="max-w-prose">
              <TextoAsesor texto={p.texto} />
            </div>
          ),
        )}
        {ahora ? (
          <p className="flex items-center gap-2 text-sm text-suave">
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-verde motion-safe:animate-pulse"
            />
            {ahora}
          </p>
        ) : null}
        {respuesta.fin === 'detenida' ? (
          <p className="text-sm text-suave">Respuesta detenida.</p>
        ) : null}
        {respuesta.fin === 'error' ? (
          <Aviso tono="error">
            {respuesta.error ? <TextoConAsesores texto={respuesta.error} /> : null}
            {/* El mensaje de la API ya trae el contacto; los de la web no. */}
            {respuesta.error?.includes(contacto.correo) ? null : <Contacto className="mt-1" />}
          </Aviso>
        ) : null}
        {alReintentar && (respuesta.fin === 'error' || respuesta.fin === 'detenida') ? (
          <div>
            <Boton variante="enlace" onClick={alReintentar}>
              Enviar de nuevo su último mensaje
            </Boton>
          </div>
        ) : null}
        {mensaje.tarjetas === 'cargando' ? (
          <p className="text-sm text-suave">Cargando los productos…</p>
        ) : null}
        {mensaje.tarjetas === 'error' ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>No pudimos mostrar los productos.</span>
            <Boton variante="enlace" onClick={() => alReintentarTarjetas(mensaje.id, mensaje.ids)}>
              Intentar de nuevo
            </Boton>
          </div>
        ) : null}
        {lista.length > 0 ? (
          // role="list": Safari quita la semántica de lista a un <ul> sin viñetas.
          <ul
            role="list"
            aria-label="Productos recomendados"
            className="mt-1 grid gap-5 sm:grid-cols-2"
          >
            {lista.map((t) => (
              <li key={t.id} className="flex">
                <TarjetaProducto
                  tarjeta={t}
                  comparando={comparar.includes(t.id)}
                  compararLleno={comparar.length >= MAX_COMPARAR}
                  alComparar={alComparar}
                  alOtraOpcion={alOtraOpcion}
                  enCotizacion={cantidades[t.id] ?? 0}
                  alAgregar={alAgregar}
                />
              </li>
            ))}
          </ul>
        ) : null}
        {ofrecerAsesor && respuesta.fin === 'terminada' ? (
          <ContactarAsesor alSinSesion={alSinSesion} />
        ) : null}
        {/* Una respuesta sin texto queda guardada vacía y no se puede calificar. */}
        {respuesta.fin === 'terminada' &&
        respuesta.conversacionId &&
        respuesta.mensajeId &&
        partes.some((p) => p.texto.trim()) ? (
          <Calificacion
            numero={numero}
            conNota={ultima}
            conversacionId={respuesta.conversacionId}
            mensajeId={respuesta.mensajeId}
            votoInicial={mensaje.voto ?? null}
            alSinSesion={alSinSesion}
          />
        ) : null}
      </MensajeOffi>
    </article>
  );
}, mismasProps);

/**
 * Cómo se compara cada prop de una respuesta. `satisfies` obliga a decidirlo para cada prop
 * nueva: una que no se compare dejaría la respuesta sin actualizar.
 */
const COMO_COMPARAR = {
  numero: 'referencia',
  ultima: 'referencia',
  alReintentar: 'referencia',
  mensaje: 'referencia',
  alComparar: 'referencia',
  alOtraOpcion: 'referencia',
  alReintentarTarjetas: 'referencia',
  alAgregar: 'referencia',
  ofrecerAsesor: 'referencia',
  alSinSesion: 'referencia',
  // Solo lo de los productos de la respuesta (y si la comparación está llena).
  tarjetas: 'por producto',
  comparar: 'por producto',
  cantidades: 'por producto',
} as const satisfies Record<keyof PropsRespuesta, 'referencia' | 'por producto'>;

const PROPS_POR_REFERENCIA = (Object.keys(COMO_COMPARAR) as (keyof PropsRespuesta)[]).filter(
  (k) => COMO_COMPARAR[k] === 'referencia',
);

/**
 * Una respuesta solo se vuelve a pintar si cambia lo suyo: elegir para comparar o agregar a la
 * cotización un producto de otra respuesta no repinta toda la conversación (INP, tarea 6.5).
 */
function mismasProps(a: PropsRespuesta, b: PropsRespuesta): boolean {
  if (PROPS_POR_REFERENCIA.some((k) => a[k] !== b[k])) return false;
  if (a.comparar.length >= MAX_COMPARAR !== b.comparar.length >= MAX_COMPARAR) return false;
  return b.mensaje.ids.every(
    (id) =>
      a.tarjetas[id] === b.tarjetas[id] &&
      a.comparar.includes(id) === b.comparar.includes(id) &&
      (a.cantidades[id] ?? 0) === (b.cantidades[id] ?? 0),
  );
}

const ERROR_COMENTARIO_VACIO = 'Escriba qué esperaba para enviar el comentario.';

/**
 * 👍/👎 de una respuesta terminada (6.4, ADR-024). Votar otra vez reemplaza el voto; tras 👎
 * se puede dejar un comentario. El voto queda en la pantalla solo si la API lo guardó.
 */
function Calificacion({
  numero,
  conNota,
  conversacionId,
  mensajeId,
  votoInicial,
  alSinSesion,
}: {
  numero: number;
  conNota: boolean;
  conversacionId: string;
  mensajeId: string;
  /** El voto guardado, al abrir una conversación de antes (ADR-037). */
  votoInicial: ValorRetroalimentacion | null;
  alSinSesion: () => void;
}) {
  const largoComentario = useAjustes().limites.largoComentario;
  const [voto, setVoto] = useState<ValorRetroalimentacion | null>(votoInicial);
  const [enviando, setEnviando] = useState<ValorRetroalimentacion | 'comentario' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gracias, setGracias] = useState('');
  const [comentario, setComentario] = useState('');
  const [comentado, setComentado] = useState(false);
  const idComentario = useId();
  const agradecimiento = useRef<HTMLParagraphElement>(null);
  const campoComentario = useRef<HTMLTextAreaElement>(null);

  const mandar = async (valor: ValorRetroalimentacion, texto?: string): Promise<boolean> => {
    setError(null);
    try {
      await calificar({
        conversacionId,
        mensajeId,
        valor,
        ...(texto ? { comentario: texto } : {}),
      });
      return true;
    } catch (e) {
      // El agradecimiento anterior contradiría el error: se quita.
      setGracias('');
      if (esSinSesion(e)) alSinSesion();
      else setError(mensajeDe(e));
      return false;
    }
  };

  const votar = async (valor: ValorRetroalimentacion) => {
    if (enviando) return;
    if (valor === voto) {
      setError(null);
      setGracias('Ya calificó esta respuesta. Puede cambiar su voto con el otro botón.');
      return;
    }
    setEnviando(valor);
    const guardado = await mandar(valor);
    setEnviando(null);
    if (!guardado) return;
    setVoto(valor);
    setComentado(false);
    setComentario('');
    setGracias(
      valor === 'UP'
        ? 'Gracias por su opinión.'
        : 'Gracias por decírnoslo. Si quiere, cuéntenos qué esperaba.',
    );
  };

  const comentar = async (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    if (enviando) return;
    const texto = comentario.trim();
    if (!texto) {
      setGracias('');
      setError(ERROR_COMENTARIO_VACIO);
      campoComentario.current?.focus();
      return;
    }
    setEnviando('comentario');
    const guardado = await mandar('DOWN', texto);
    setEnviando(null);
    if (!guardado) return;
    // El formulario desaparece con el botón enfocado: el foco pasa al agradecimiento, que se
    // queda, y no cae al <body> (WCAG 2.4.3).
    agradecimiento.current?.focus();
    setComentado(true);
    setGracias('Gracias, recibimos su comentario.');
  };

  // El error del comentario vacío queda atado al campo (WCAG 3.3.1).
  const vacioInvalido = error === ERROR_COMENTARIO_VACIO;
  // Tras 👎 ya se pide el comentario: la nota diría lo mismo dos veces.
  const verNota = conNota && voto !== 'DOWN';

  return (
    <div className="mt-2 flex flex-col text-sm">
      <div
        role="group"
        aria-label={`¿Le fue útil la respuesta ${numero}?`}
        aria-describedby={verNota ? `${idComentario}-nota` : undefined}
        className="flex flex-col gap-1.5"
      >
        <span aria-hidden="true" className="font-medium text-tinta">
          ¿Le fue útil esta respuesta?
        </span>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['UP', '👍', 'Sí, me ayudó'],
              ['DOWN', '👎', 'No del todo'],
            ] as const
          ).map(([valor, icono, etiqueta]) => (
            <Boton
              key={valor}
              variante="secundario"
              aria-pressed={voto === valor}
              ocupado={enviando === valor}
              textoOcupado="Enviando…"
              onClick={() => void votar(valor)}
            >
              <span aria-hidden="true">{icono}</span>
              {etiqueta}
              {/* El voto elegido se ve también sin el color (WCAG 1.4.1). */}
              {voto === valor ? <span aria-hidden="true">✓</span> : null}
            </Boton>
          ))}
        </div>
        {verNota ? (
          <p id={`${idComentario}-nota`} className="text-xs text-suave">
            Si no era lo que buscaba, escríbale a Offi qué necesita o qué esperaba que le
            respondiera.
          </p>
        ) : null}
      </div>
      {/* Una región para el agradecimiento y otra para el error; vacías no ocupan lugar. */}
      <p
        ref={agradecimiento}
        tabIndex={-1}
        role="status"
        aria-atomic="true"
        className={`w-fit rounded-sm text-suave [&:not(:empty)]:mt-2 ${FOCO}`}
      >
        {gracias}
      </p>
      <div role="alert" aria-atomic="true" className="[&:not(:empty)]:mt-2">
        {error ? (
          <Aviso tono="error">
            <span id={`${idComentario}-error`}>{error}</span>
          </Aviso>
        ) : null}
      </div>
      {voto === 'DOWN' && !comentado ? (
        <form onSubmit={(e) => void comentar(e)} className="mt-2 flex scroll-mb-44 flex-col gap-2">
          <label htmlFor={idComentario} className="font-medium">
            ¿Qué esperaba que le respondiera?
          </label>
          <p id={`${idComentario}-ayuda`} className="text-suave">
            Opcional: su voto ya quedó guardado.
          </p>
          <textarea
            ref={campoComentario}
            id={idComentario}
            value={comentario}
            maxLength={largoComentario}
            rows={3}
            onChange={(e) => {
              setComentario(e.target.value);
              if (vacioInvalido) setError(null);
            }}
            aria-invalid={vacioInvalido || undefined}
            aria-describedby={`${vacioInvalido ? `${idComentario}-error ` : ''}${idComentario}-ayuda ${idComentario}-largo`}
            className={`w-full rounded-boton border bg-white px-3 py-2 text-base ${vacioInvalido ? 'border-error' : 'border-borde-campo'} ${FOCO}`}
          />
          <p id={`${idComentario}-largo`} className="text-suave tabular-nums">
            {comentario.length} de {largoComentario} caracteres
          </p>
          <div>
            <Boton
              type="submit"
              variante="secundario"
              ocupado={enviando === 'comentario'}
              textoOcupado="Enviando…"
            >
              Enviar comentario
            </Boton>
          </div>
        </form>
      ) : null}
    </div>
  );
}
