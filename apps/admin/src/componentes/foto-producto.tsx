/* eslint-disable @next/next/no-img-element -- Las fotos vienen de la API (/admin-api) con su sesión; next/image no las puede pedir. */
import { numero } from '../lib/catalogo';

/** Dirección de una foto del catálogo para el panel (`GET /admin-api/imagenes/…`). */
export function urlImagen(ruta: string): string {
  return `/admin-api/imagenes/${ruta.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Miniatura de 44 px de la tabla de Productos (diseño `.mini`): la silla sobre un piso de arena;
 * sin foto, un recuadro punteado que lo dice. Es decorativa: la referencia está al lado.
 */
export function MiniFoto({ ruta }: { ruta: string | null }) {
  if (!ruta) {
    return (
      <span className="flex size-11 items-center justify-center rounded-lg border border-dashed border-filete bg-sol text-xs leading-none text-suave">
        sin foto
      </span>
    );
  }
  return (
    <span className="flex size-11 items-end justify-center overflow-hidden rounded-lg border border-filete bg-[linear-gradient(180deg,#fff_0_60%,var(--color-arena)_60%)]">
      <img
        src={urlImagen(ruta)}
        alt=""
        loading="lazy"
        decoding="async"
        className="h-[42px] w-auto mix-blend-multiply"
      />
    </span>
  );
}

/**
 * Foto grande de la ficha (diseño `.foto-g`): 220 px de alto, el piso de arena y la sombra
 * inclinada bajo la silla.
 */
export function FotoGrande({ ruta, alt }: { ruta: string; alt: string }) {
  return (
    <div className="relative flex h-[220px] items-end justify-center rounded-xl border border-filete bg-[linear-gradient(180deg,#fff_0_62%,var(--color-arena)_62%)] after:absolute after:bottom-3 after:left-[46%] after:h-3 after:w-[36%] after:-skew-x-[40deg] after:rounded-[50%] after:bg-marino/16 after:content-['']">
      <img
        src={urlImagen(ruta)}
        alt={alt}
        decoding="async"
        className="relative z-[1] mb-2 h-[200px] w-auto max-w-full object-contain mix-blend-multiply"
      />
    </div>
  );
}

/** Tope de la barra de stock: con 50 unidades o más se ve llena (diseño `.barra-s`). */
const STOCK_LLENO = 50;
/** Con menos de 10 unidades la barra va en rojo. */
export const STOCK_BAJO = 10;

/**
 * Stock con su barra de 64 px (diseño `.barra-s`): verde, o roja con menos de 10 unidades. La
 * barra es decorativa; la cifra es el dato.
 */
export function Stock({ stock }: { stock: number }) {
  const ancho = Math.min(100, Math.round((stock / STOCK_LLENO) * 100));
  return (
    <>
      <span
        aria-hidden="true"
        className="mr-2 inline-block h-1.5 w-16 overflow-hidden rounded-[3px] bg-arena align-middle"
      >
        <b
          className={`block h-full rounded-[3px] ${stock < STOCK_BAJO ? 'bg-error' : 'bg-accion'}`}
          style={{ width: `${ancho}%` }}
        />
      </span>
      {numero(stock)}
      {/* El rojo no basta (WCAG 1.4.1): el texto también lo dice. */}
      {stock < STOCK_BAJO ? <span className="ml-1 text-[13px] text-error">bajo</span> : null}
    </>
  );
}
