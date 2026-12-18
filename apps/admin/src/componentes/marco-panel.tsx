'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { mensajeDe } from '../lib/api';
import { numero } from '../lib/catalogo';
import { useConsulta } from '../lib/datos';
import { useSesion } from '../lib/sesion';
import { RegionMensaje } from './ui';

/** Lo que devuelve `GET /admin-api/panel/conteos`: los totales junto a cada sección. */
interface ConteosMenu {
  productos: number;
  listas: number;
  clientes: number;
  importaciones: number;
  propuestasPendientes: number;
  conversaciones: number;
  cotizaciones: number;
  retroalimentacion: number;
}

/** Trazos de los íconos del diseño (PanelMenu), en una caja de 24 × 24. */
const ICONOS = {
  inicio: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6',
  productos: 'M7 3h10v9H7zM5 12h14M12 12v5M7 21l5-4 5 4',
  listas: 'M3 12V4h8l10 10-8 8zM7.5 7.5h.01',
  clientes:
    'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M16 3.5a4 4 0 0 1 0 7.5M18 15c2.4.6 4 2.6 4 6',
  importaciones: 'M12 3v12M7 10l5 5 5-5M4 17v4h16v-4',
  ia: 'M14.5 4a5.5 5.5 0 1 1-4.6 8.5L4 18.4V21h3v-2h2v-2h2l.9-.9A5.5 5.5 0 0 1 14.5 4zM16 8h.01',
  gasto: 'M4 20V10M10 20V4M16 20v-7M2 20h20',
  propuestas: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z',
  conversaciones: 'M4 5h16v11H9l-5 4z',
  cotizaciones: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5',
  retro: 'M7 10v11H3V10zM7 10l4-7c1.7 0 3 1.3 3 3v3h5.5a2 2 0 0 1 2 2.4l-1.6 8a2 2 0 0 1-2 1.6H7',
  auditoria: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  configuracion: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4',
  cuenta: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6 8-6s8 2 8 6',
  salir: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  grupoIa:
    'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z',
} as const;

type Icono = keyof typeof ICONOS;

interface Seccion {
  ruta: string;
  nombre: string;
  icono: Icono;
  conteo?: keyof ConteosMenu;
  /** Rutas que también la marcan como actual (p. ej. las páginas de la IA que no son grupo). */
  tambien?: (ruta: string) => boolean;
}

/** Secciones del panel, en el orden del menú del diseño. */
const ANTES: readonly Seccion[] = [
  { ruta: '/', nombre: 'Inicio', icono: 'inicio' },
  { ruta: '/productos', nombre: 'Productos', icono: 'productos', conteo: 'productos' },
  { ruta: '/listas', nombre: 'Listas de precios', icono: 'listas', conteo: 'listas' },
  { ruta: '/clientes', nombre: 'Clientes', icono: 'clientes', conteo: 'clientes' },
  {
    ruta: '/importaciones',
    nombre: 'Importaciones',
    icono: 'importaciones',
    conteo: 'importaciones',
  },
];

const RUTAS_PROPIAS_IA = ['/ia/gasto', '/ia/propuestas'];

/** El grupo «Inteligencia artificial». Precios de los modelos, casos y cada agente son de «Agentes y claves». */
export const IA: readonly Seccion[] = [
  {
    ruta: '/ia',
    nombre: 'Agentes y claves',
    icono: 'ia',
    tambien: (ruta) =>
      esSeccionActual(ruta, '/ia') && !RUTAS_PROPIAS_IA.some((r) => esSeccionActual(ruta, r)),
  },
  { ruta: '/ia/gasto', nombre: 'Gasto de la IA', icono: 'gasto' },
  {
    ruta: '/ia/propuestas',
    nombre: 'Propuestas',
    icono: 'propuestas',
    conteo: 'propuestasPendientes',
  },
];

const DESPUES: readonly Seccion[] = [
  {
    ruta: '/conversaciones',
    nombre: 'Conversaciones',
    icono: 'conversaciones',
    conteo: 'conversaciones',
  },
  { ruta: '/cotizaciones', nombre: 'Cotizaciones', icono: 'cotizaciones', conteo: 'cotizaciones' },
  {
    ruta: '/retroalimentacion',
    nombre: 'Retroalimentación',
    icono: 'retro',
    conteo: 'retroalimentacion',
  },
  { ruta: '/auditoria', nombre: 'Auditoría', icono: 'auditoria' },
  { ruta: '/configuracion', nombre: 'Configuración', icono: 'configuracion' },
];

/** Todas las secciones, en orden (para el título de la cabecera del celular). */
export const SECCIONES = [...ANTES, ...IA, ...DESPUES];

/** Clave del equipo donde se recuerda el menú plegado (la misma del diseño). */
const CLAVE_PLEGADO = 'panel-menu-plegado';
const EVENTO_PLEGADO = 'panel-menu-plegado';

/** El plegado guardado en el equipo, como fuente externa: sin saltos al hidratar. */
function suscribirPlegado(avisar: () => void): () => void {
  window.addEventListener('storage', avisar);
  window.addEventListener(EVENTO_PLEGADO, avisar);
  return () => {
    window.removeEventListener('storage', avisar);
    window.removeEventListener(EVENTO_PLEGADO, avisar);
  };
}

function leerPlegado(): boolean {
  try {
    return window.localStorage.getItem(CLAVE_PLEGADO) === '1';
  } catch {
    // Sin almacenamiento local (modo privado estricto): queda abierto.
    return false;
  }
}

function guardarPlegado(plegado: boolean) {
  try {
    window.localStorage.setItem(CLAVE_PLEGADO, plegado ? '1' : '0');
  } catch {
    // Igual se pliega en esta página; solo no se recuerda.
  }
  window.dispatchEvent(new Event(EVENTO_PLEGADO));
}

export function esSeccionActual(rutaActual: string, ruta: string): boolean {
  return ruta === '/'
    ? rutaActual === '/'
    : rutaActual === ruta || rutaActual.startsWith(`${ruta}/`);
}

/** `page` en la página misma de la sección; `true` en sus subpáginas (una ficha, un detalle). */
export function ariaActual(rutaActual: string, ruta: string): 'page' | 'true' | undefined {
  if (rutaActual === ruta) return 'page';
  return esSeccionActual(rutaActual, ruta) ? 'true' : undefined;
}

export function actualDe(rutaActual: string, seccion: Seccion): 'page' | 'true' | undefined {
  if (seccion.tambien) {
    if (rutaActual === seccion.ruta) return 'page';
    return seccion.tambien(rutaActual) ? 'true' : undefined;
  }
  return ariaActual(rutaActual, seccion.ruta);
}

/** Las iniciales del nombre para el círculo de la cuenta (dos letras como máximo). */
export function iniciales(nombre: string): string {
  const palabras = nombre.trim().split(/\s+/).filter(Boolean);
  const letras =
    palabras.length >= 2
      ? `${palabras[0]?.[0] ?? ''}${palabras[palabras.length - 1]?.[0] ?? ''}`
      : (palabras[0] ?? '').slice(0, 2);
  return letras.toLocaleUpperCase('es-CO');
}

function Trazo({ icono, className = 'size-5' }: { icono: Icono; className?: string }) {
  return (
    <svg
      className={`flex-none ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONOS[icono]} />
    </svg>
  );
}

/** Etiqueta flotante del menú plegado: fija en la pantalla, así no la recorta el menú. */
interface Etiqueta {
  texto: string;
  top: number;
  left: number;
}

/** Marco del panel: menú lateral (o cajón en el celular), salto al contenido y contenido. */
export function MarcoPanel({ children }: { children: ReactNode }) {
  const rutaActual = usePathname();
  const { salir } = useSesion();
  const plegado = useSyncExternalStore(suscribirPlegado, leerPlegado, () => false);
  const [cajonAbierto, setCajonAbierto] = useState(false);
  const [errorSalida, setErrorSalida] = useState<string | null>(null);
  const cajon = useRef<HTMLDialogElement>(null);
  const botonCajon = useRef<HTMLButtonElement>(null);
  const saliendo = useRef(false);
  /** El cajón se cerró al navegar: el foco va al contenido nuevo, no al botón «Menú». */
  const cerroAlNavegar = useRef(false);
  const conteos = useConsulta<ConteosMenu>('panel/conteos');
  const recargarConteos = conteos.recargar;

  // Al cambiar de página: los totales se ponen al día y el cajón del celular se cierra.
  const primeraRuta = useRef(true);
  useEffect(() => {
    if (primeraRuta.current) {
      primeraRuta.current = false;
      return;
    }
    recargarConteos();
    if (cajon.current?.open) {
      cerroAlNavegar.current = true;
      cajon.current.close();
    }
  }, [rutaActual, recargarConteos]);

  // Si la pantalla pasa a 1024 px o más (p. ej. al girar la tableta), el cajón oculto no puede
  // quedar abierto: bloquearía el resto de la página.
  useEffect(() => {
    const ancha = window.matchMedia('(min-width: 1024px)');
    const alCambiar = () => {
      if (ancha.matches && cajon.current?.open) cajon.current.close();
    };
    ancha.addEventListener('change', alCambiar);
    return () => ancha.removeEventListener('change', alCambiar);
  }, []);

  const alternarPlegado = useCallback(() => guardarPlegado(!leerPlegado()), []);

  const alSalir = useCallback(async () => {
    if (saliendo.current) return;
    saliendo.current = true;
    setErrorSalida(null);
    // El error, si lo hay, se muestra en el contenido: el cajón no puede taparlo.
    if (cajon.current?.open) {
      cerroAlNavegar.current = true;
      cajon.current.close();
    }
    try {
      await salir();
    } catch (error) {
      // Sigue adentro: lo dice y deja volver a intentar.
      setErrorSalida(mensajeDe(error));
      saliendo.current = false;
    }
  }, [salir]);

  const seccionActual =
    [...SECCIONES].reverse().find((s) => actualDe(rutaActual, s) !== undefined)?.nombre ??
    (esSeccionActual(rutaActual, '/cuenta') ? 'Mi cuenta' : 'Panel');

  return (
    <div className="flex min-h-dvh flex-col bg-sol lg:flex-row">
      <a
        href="#contenido"
        className="sr-only rounded-boton bg-white px-4 py-2 font-semibold text-indigo shadow-boton focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-[70] focus:outline-3 focus:outline-accion-osc"
      >
        Saltar al contenido
      </a>

      {/* Computador y tableta horizontal: el menú lateral del diseño, fijo al desplazar. */}
      <div className="sticky top-0 z-30 hidden h-dvh flex-none bg-indigo lg:block">
        <Navegacion
          rutaActual={rutaActual}
          plegado={plegado}
          alAlternar={alternarPlegado}
          conteos={conteos.datos}
          alSalir={() => void alSalir()}
        />
      </div>

      {/* Celular y tableta vertical: cabecera índigo y el mismo menú en un cajón. */}
      <header className="sticky top-0 z-40 flex items-center gap-3 bg-indigo px-3 py-2 text-white lg:hidden">
        <Logo />
        <p className="min-w-0 flex-1 truncate font-titulo text-base font-semibold">
          {seccionActual}
        </p>
        <button
          ref={botonCajon}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={cajonAbierto}
          onClick={() => {
            cajon.current?.showModal();
            setCajonAbierto(true);
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-boton px-3 font-semibold text-lila-texto hover:bg-indigo-osc hover:text-white focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-white"
        >
          <svg
            className="size-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
          Menú
        </button>
      </header>
      <dialog
        ref={cajon}
        aria-label="Menú del panel"
        onClose={() => {
          setCajonAbierto(false);
          if (cerroAlNavegar.current) {
            cerroAlNavegar.current = false;
            document.getElementById('contenido')?.focus();
          } else {
            botonCajon.current?.focus();
          }
        }}
        onClick={(evento) => {
          // Tocar fuera del cajón (el fondo) lo cierra.
          if (evento.target === evento.currentTarget) evento.currentTarget.close();
        }}
        className="m-0 h-dvh max-h-none w-[min(300px,88vw)] max-w-none bg-indigo p-0 backdrop:bg-tinta/50 backdrop:backdrop-blur-[3px] open:animate-[cajon_.2s_ease-out] lg:hidden"
      >
        {/* Siempre montado: al abrir, el foco va al primer control del cajón. */}
        <Navegacion
          rutaActual={rutaActual}
          plegado={false}
          conteos={conteos.datos}
          alSalir={() => void alSalir()}
          alCerrar={() => cajon.current?.close()}
        />
      </dialog>

      <main
        id="contenido"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-[1320px] min-w-0 flex-1 flex-col gap-[18px] px-4 py-6 outline-none sm:px-6 lg:px-9 lg:py-7"
      >
        {/* Sin mensaje no ocupa lugar: si no, el `gap` del main sumaría 18 px arriba de cada página. */}
        <div className={errorSalida ? undefined : 'absolute'}>
          <RegionMensaje mensaje={errorSalida} />
        </div>
        {children}
      </main>
    </div>
  );
}

function Logo() {
  return (
    <span className="flex size-11 flex-none items-center overflow-hidden rounded-boton bg-white">
      {/* El diseño muestra solo el símbolo: el logo completo, recortado a la izquierda. */}
      <Image
        src="/marca/logo-interoffice.webp"
        alt="Interoffice"
        width={117}
        height={34}
        unoptimized
        className="h-[34px] w-auto max-w-none"
      />
    </span>
  );
}

function Navegacion({
  rutaActual,
  plegado,
  alAlternar,
  alCerrar,
  conteos,
  alSalir,
}: {
  rutaActual: string;
  plegado: boolean;
  /** Solo en el computador: plegar o abrir el menú. */
  alAlternar?: () => void;
  /** Solo en el cajón del celular: cerrarlo. */
  alCerrar?: () => void;
  conteos: ConteosMenu | null;
  alSalir: () => void;
}) {
  const dentroIa = IA.some((s) => actualDe(rutaActual, s) !== undefined);
  const [iaAbierta, setIaAbierta] = useState<boolean | null>(null);
  const grupoAbierto = iaAbierta ?? dentroIa;
  const [etiqueta, setEtiqueta] = useState<Etiqueta | null>(null);
  const espera = useRef<number | null>(null);

  // La etiqueta se cierra con Escape sin mover el foco (WCAG 1.4.13).
  useEffect(() => {
    if (!etiqueta) return;
    const alTecla = (evento: globalThis.KeyboardEvent) => {
      if (evento.key === 'Escape') setEtiqueta(null);
    };
    document.addEventListener('keydown', alTecla);
    return () => document.removeEventListener('keydown', alTecla);
  }, [etiqueta]);

  const cancelarEspera = () => {
    if (espera.current !== null) window.clearTimeout(espera.current);
    espera.current = null;
  };
  /** Se oculta un instante después: así el puntero alcanza a pasar a la etiqueta. */
  const ocultarLuego = () => {
    cancelarEspera();
    espera.current = window.setTimeout(() => setEtiqueta(null), 150);
  };

  const mostrarEtiqueta = (evento: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    if (!plegado) return;
    const texto = evento.currentTarget.dataset['nombre'];
    if (!texto) return;
    cancelarEspera();
    const caja = evento.currentTarget.getBoundingClientRect();
    setEtiqueta({ texto, top: caja.top + caja.height / 2, left: caja.right + 10 });
  };
  const eventosEtiqueta = {
    onMouseEnter: mostrarEtiqueta,
    onFocus: mostrarEtiqueta,
    onMouseLeave: ocultarLuego,
    onBlur: () => {
      cancelarEspera();
      setEtiqueta(null);
    },
  };

  const item = (seccion: Seccion, sub = false) => {
    const actual = actualDe(rutaActual, seccion);
    const cuenta = seccion.conteo && conteos ? conteos[seccion.conteo] : undefined;
    const textoCuenta = cuenta === undefined ? '' : numero(cuenta);
    // En Propuestas, el número son las pendientes: se dice solo al lector de pantalla.
    const pendientes =
      seccion.conteo === 'propuestasPendientes' && cuenta !== undefined
        ? cuenta === 1
          ? 'pendiente'
          : 'pendientes'
        : null;
    return (
      <li key={seccion.ruta}>
        <Link
          href={seccion.ruta}
          aria-current={actual}
          data-nombre={cuenta === undefined ? seccion.nombre : `${seccion.nombre} · ${textoCuenta}`}
          {...eventosEtiqueta}
          className={`relative flex items-center gap-3 rounded-lg font-medium no-underline focus-visible:outline-3 focus-visible:-outline-offset-3 ${
            // Sobre el blanco del actual, el anillo va en índigo; sobre el índigo, en blanco.
            actual ? 'focus-visible:outline-indigo' : 'focus-visible:outline-white'
          } ${
            sub ? 'min-h-10 text-sm' : 'min-h-11 text-[15px]'
          } ${plegado ? 'mx-auto w-14 justify-center px-0' : 'px-3'} ${
            actual
              ? `bg-white font-bold text-indigo ${plegado ? 'shadow-[3px_3px_0_rgb(0_0_0/0.2)]' : 'shadow-actual'}`
              : 'text-lila-texto hover:bg-indigo-osc hover:text-white'
          }`}
        >
          <Trazo icono={seccion.icono} className={sub ? 'size-[18px]' : 'size-5'} />
          <span className={plegado ? 'sr-only' : 'min-w-0 flex-1 truncate'}>{seccion.nombre}</span>
          {/* El nombre accesible sale del contenido («Productos 157»): así siempre coincide con lo
              que se ve (WCAG 2.5.3). Plegado, el número queda solo para el lector de pantalla. */}
          {/* Espacios escritos: el nombre no depende de cómo separa los bloques cada navegador. */}
          {textoCuenta ? ' ' : null}
          {textoCuenta ? (
            <em
              className={
                plegado
                  ? 'sr-only'
                  : `cifra text-[13px] not-italic ${actual ? 'text-indigo' : 'text-lila-suave'}`
              }
            >
              {textoCuenta}
            </em>
          ) : null}
          {pendientes ? <span className="sr-only"> {pendientes}</span> : null}
        </Link>
      </li>
    );
  };

  return (
    <nav
      aria-label="Secciones del panel"
      className={`flex h-full flex-col gap-0.5 overflow-y-auto bg-indigo py-[18px] font-sans transition-[width] duration-200 ease-out motion-reduce:transition-none ${
        plegado ? 'w-[76px] px-2.5' : alCerrar ? 'w-full px-3.5' : 'w-[248px] px-3.5'
      }`}
    >
      <div
        className={`flex items-center gap-2.5 ${plegado ? 'flex-col pb-3.5' : 'pb-[18px] pl-1.5'}`}
      >
        <Logo />
        <b className={plegado ? 'sr-only' : 'font-titulo text-lg font-bold text-white'}>Panel</b>
        {alAlternar ? (
          <button
            type="button"
            aria-expanded={!plegado}
            aria-label="Menú lateral"
            title={plegado ? 'Abrir el menú lateral' : 'Cerrar el menú lateral'}
            onClick={() => {
              setEtiqueta(null);
              alAlternar();
            }}
            className={`grid size-11 flex-none place-items-center rounded-boton text-lila-texto hover:bg-indigo-osc hover:text-white focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-white ${
              plegado ? '' : 'ml-auto'
            }`}
          >
            <svg
              className="size-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 4h16v16H4zM9 4v16" />
              <path d={plegado ? 'M13 9l3 3-3 3' : 'M16 9l-3 3 3 3'} />
            </svg>
          </button>
        ) : null}
        {alCerrar ? (
          <button
            type="button"
            aria-label="Cerrar el menú"
            onClick={alCerrar}
            className="ml-auto grid size-11 flex-none place-items-center rounded-boton text-lila-texto hover:bg-indigo-osc hover:text-white focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-white"
          >
            <svg
              className="size-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        ) : null}
      </div>

      <ul className="flex flex-col gap-0.5">{ANTES.map((s) => item(s))}</ul>

      {plegado ? null : (
        <button
          type="button"
          aria-expanded={grupoAbierto}
          onClick={() => setIaAbierta(!grupoAbierto)}
          className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] hover:bg-indigo-osc hover:text-white focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-white ${
            dentroIa ? 'font-bold text-white' : 'font-medium text-lila-texto'
          }`}
        >
          <Trazo icono="grupoIa" />
          <span className="flex-1">Inteligencia artificial</span>
          <svg
            className={`size-[18px] flex-none transition-transform duration-200 ease-out motion-reduce:transition-none ${
              grupoAbierto ? 'rotate-180' : ''
            }`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      )}
      {plegado || grupoAbierto ? (
        <ul
          aria-label="Inteligencia artificial"
          className={
            plegado
              ? 'my-1 flex flex-col gap-0.5 border-y border-white/16 py-1'
              : 'mt-0.5 mb-1.5 ml-[18px] flex animate-[sub-ab_.18s_ease-out] flex-col gap-0.5 border-l-2 border-white/20 pl-2 motion-reduce:animate-none'
          }
        >
          {IA.map((s) => item(s, true))}
        </ul>
      ) : null}

      <ul className="flex flex-col gap-0.5">{DESPUES.map((s) => item(s))}</ul>

      <Cuenta
        plegado={plegado}
        alSalir={alSalir}
        rutaActual={rutaActual}
        eventosEtiqueta={eventosEtiqueta}
      />

      {etiqueta ? (
        <span
          aria-hidden="true"
          onMouseEnter={cancelarEspera}
          onMouseLeave={ocultarLuego}
          style={{ top: etiqueta.top, left: etiqueta.left }}
          className="fixed z-[80] -translate-y-1/2 rounded-lg bg-tinta px-2.5 py-1.5 text-[13px] font-semibold whitespace-nowrap text-white shadow-[0_4px_14px_rgb(0_0_0/0.25)]"
        >
          {etiqueta.texto}
        </span>
      ) : null}
    </nav>
  );
}

/** Posición del menú de la cuenta: fija en la pantalla, sobre el botón o a su derecha. */
interface Posicion {
  left: number;
  bottom: number;
  width: number;
  /** La página donde se abrió: al navegar, el menú queda cerrado. */
  ruta: string;
}

/**
 * El botón de la cuenta abajo del menú (iniciales, nombre y correo) y su menú: Mi cuenta,
 * Configuración y Cerrar sesión. Patrón de botón con menú: flechas, Inicio, Fin y Escape.
 */
function Cuenta({
  plegado,
  alSalir,
  rutaActual,
  eventosEtiqueta,
}: {
  plegado: boolean;
  alSalir: () => void;
  rutaActual: string;
  /** Plegado, la etiqueta «Mi cuenta» sale al pasar o enfocar el avatar (diseño). */
  eventosEtiqueta: {
    onMouseEnter: (evento: MouseEvent<HTMLElement>) => void;
    onFocus: (evento: FocusEvent<HTMLElement>) => void;
    onMouseLeave: () => void;
    onBlur: () => void;
  };
}) {
  const { nombre, correo } = useSesion();
  const [posicion, setPosicion] = useState<Posicion | null>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const abierto = posicion !== null && posicion.ruta === rutaActual;

  // La posición se calcula al abrir: si la ventana cambia de tamaño, el menú se cierra.
  useEffect(() => {
    if (!abierto) return;
    const cerrarAlCambiar = () => setPosicion(null);
    window.addEventListener('resize', cerrarAlCambiar);
    return () => window.removeEventListener('resize', cerrarAlCambiar);
  }, [abierto]);

  const opciones = () => [
    ...(menu.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? []),
  ];

  function abrir() {
    const caja = boton.current?.getBoundingClientRect();
    if (!caja) return;
    setPosicion(
      plegado
        ? {
            left: caja.right + 14,
            bottom: window.innerHeight - caja.bottom,
            width: 260,
            ruta: rutaActual,
          }
        : {
            left: caja.left,
            bottom: window.innerHeight - caja.top + 8,
            width: caja.width,
            ruta: rutaActual,
          },
    );
  }

  function cerrar(volver: boolean) {
    setPosicion(null);
    if (volver) boton.current?.focus();
  }

  // Al abrir, el foco va a la primera opción.
  useEffect(() => {
    if (abierto) opciones()[0]?.focus();
  }, [abierto]);

  function alTecla(evento: KeyboardEvent<HTMLDivElement>) {
    const lista = opciones();
    const i = lista.indexOf(document.activeElement as HTMLElement);
    if (evento.key === 'Escape') {
      evento.preventDefault();
      cerrar(true);
    } else if (evento.key === 'Tab') {
      cerrar(false);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(evento.key)) {
      evento.preventDefault();
      const n =
        evento.key === 'Home'
          ? 0
          : evento.key === 'End'
            ? lista.length - 1
            : (i + (evento.key === 'ArrowDown' ? 1 : -1) + lista.length) % lista.length;
      lista[n]?.focus();
    }
  }

  const avatar = (chico: boolean) => (
    <span
      aria-hidden="true"
      className={`grid flex-none place-items-center rounded-full bg-accion font-titulo font-bold tracking-[0.02em] text-white ${
        chico
          ? 'size-[34px] text-[13px]'
          : 'size-[38px] text-sm shadow-[0_0_0_2px_rgb(255_255_255/0.9)]'
      }`}
    >
      {iniciales(nombre)}
    </span>
  );

  const opcion =
    'flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 text-left text-sm font-medium text-tinta no-underline outline-2 outline-transparent hover:bg-lila hover:text-indigo focus-visible:bg-lila focus-visible:text-indigo focus-visible:shadow-[inset_0_0_0_2px_var(--color-indigo)] [&:hover_svg]:text-indigo [&:focus-visible_svg]:text-indigo';

  return (
    <div className="relative mt-auto border-t border-white/16 pt-3.5">
      {abierto && posicion ? (
        <>
          <div className="fixed inset-0 z-[60]" aria-hidden="true" onClick={() => cerrar(false)} />
          <div
            ref={menu}
            id="menu-cuenta"
            role="menu"
            aria-label="Mi cuenta"
            onKeyDown={alTecla}
            style={{ left: posicion.left, bottom: posicion.bottom, width: posicion.width }}
            className="fixed z-[61] animate-[mc-ab_.16s_ease-out] rounded-tarjeta border border-filete bg-white p-1.5 shadow-menu motion-reduce:animate-none"
          >
            {/* El botón ya dice el nombre y el correo: aquí no es una opción del menú. */}
            <div
              role="none"
              aria-hidden="true"
              className="mb-1 flex items-center gap-2.5 border-b border-filete-claro px-2.5 pt-2 pb-2.5"
            >
              {avatar(true)}
              <span className="flex min-w-0 flex-col">
                <b className="truncate text-sm font-semibold text-tinta">{nombre}</b>
                <small className="truncate text-xs font-medium text-suave">{correo}</small>
              </span>
            </div>
            <Link href="/cuenta" role="menuitem" className={opcion}>
              <Trazo icono="cuenta" className="size-[18px] text-suave" />
              Mi cuenta
            </Link>
            <Link href="/configuracion" role="menuitem" className={opcion}>
              <Trazo icono="configuracion" className="size-[18px] text-suave" />
              Configuración
            </Link>
            <div role="separator" className="mx-1.5 my-1 h-px bg-filete-claro" />
            <button
              type="button"
              role="menuitem"
              className={opcion}
              onClick={() => {
                cerrar(true);
                alSalir();
              }}
            >
              <Trazo icono="salir" className="size-[18px] text-suave" />
              Cerrar sesión
            </button>
          </div>
        </>
      ) : null}
      <button
        ref={boton}
        type="button"
        aria-haspopup="menu"
        data-nombre="Mi cuenta"
        {...eventosEtiqueta}
        aria-expanded={abierto}
        aria-controls={abierto ? 'menu-cuenta' : undefined}
        aria-current={esSeccionActual(rutaActual, '/cuenta') ? 'page' : undefined}
        onClick={() => (abierto ? cerrar(false) : abrir())}
        onKeyDown={(evento) => {
          // Patrón de botón con menú: las flechas también lo abren.
          if (!abierto && (evento.key === 'ArrowDown' || evento.key === 'ArrowUp')) {
            evento.preventDefault();
            abrir();
          }
        }}
        className={`flex min-h-14 w-full items-center gap-2.5 rounded-xl text-white transition-colors motion-reduce:transition-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white ${
          plegado
            ? 'mx-auto w-14 justify-center bg-transparent p-0 hover:bg-white/16'
            : `py-2 pr-2.5 pl-2 ${abierto ? 'bg-white/16' : 'bg-white/8 hover:bg-white/16'}`
        }`}
      >
        {avatar(false)}
        <span className={plegado ? 'sr-only' : 'flex min-w-0 flex-1 flex-col gap-px text-left'}>
          <b className="truncate text-sm font-semibold">{nombre}</b>
          <small className="truncate text-xs font-medium text-lila-suave">{correo}</small>
          <span className="sr-only">, Mi cuenta</span>
        </span>
        {plegado ? null : (
          <svg
            className="size-[18px] flex-none text-lila-suave"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />
          </svg>
        )}
      </button>
    </div>
  );
}
