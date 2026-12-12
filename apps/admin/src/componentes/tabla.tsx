'use client';

import Link from 'next/link';
import { type ReactNode, useId } from 'react';
import { numero } from '../lib/catalogo';
import { totalPaginas } from '../lib/filtros';
import { Aviso, Boton, FOCO } from './ui';

/** Clases de las celdas: encabezados con `scope` y filas legibles en pantallas angostas. */
export const TH = 'px-3 py-2 text-left text-sm font-semibold whitespace-nowrap text-neutral-900';
export const TD = 'px-3 py-2 align-top text-sm text-neutral-900';
export const ENLACE = `text-sky-800 underline underline-offset-2 hover:text-sky-950 ${FOCO}`;

/**
 * Tabla con título (`caption`) y desplazamiento horizontal. El contenedor que se desplaza se
 * puede enfocar y tiene nombre, para moverlo con el teclado (WCAG 2.1.1). Mientras carga otra
 * página o filtro, se marca ocupada y se atenúa, sin quitar lo anterior.
 */
export function Tabla({
  titulo,
  tituloVisible = false,
  ocupada = false,
  children,
}: {
  titulo: string;
  tituloVisible?: boolean;
  ocupada?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div
      role="region"
      aria-labelledby={id}
      tabIndex={0}
      className={`overflow-x-auto rounded-lg border border-neutral-300 bg-white ${FOCO}`}
    >
      <table
        aria-busy={ocupada || undefined}
        className={`w-full border-collapse ${ocupada ? 'opacity-60' : ''}`}
      >
        <caption
          id={id}
          className={
            tituloVisible
              ? 'px-3 pt-3 text-left text-base font-semibold text-neutral-900'
              : 'sr-only'
          }
        >
          {titulo}
        </caption>
        {children}
      </table>
    </div>
  );
}

export function Encabezado({ children }: { children: ReactNode }) {
  return (
    <thead className="border-b border-neutral-300 bg-neutral-50">
      <tr>{children}</tr>
    </thead>
  );
}

/** Fila del cuerpo con línea divisoria. */
export const FILA = 'border-b border-neutral-200 last:border-b-0';

/**
 * Páginas de un listado, con enlaces reales: se abren en otra pestaña y el «Atrás» funciona.
 * El resumen («51–100 de 230») se anuncia al cambiar de página.
 */
export function Paginacion({
  nombre,
  pagina,
  porPagina,
  total,
  hrefDe,
}: {
  /** Qué se pagina, para el nombre de la navegación («Páginas de productos»). */
  nombre: string;
  pagina: number;
  porPagina: number;
  total: number;
  hrefDe: (pagina: number) => string;
}) {
  const paginas = totalPaginas(total, porPagina);
  const desde = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
  const hasta = Math.min(total, pagina * porPagina);
  const claseEnlace = `inline-flex min-h-11 items-center rounded-md border border-neutral-500 bg-white px-4 font-medium text-neutral-900 hover:bg-neutral-100 ${FOCO}`;
  const claseInactivo =
    'inline-flex min-h-11 items-center rounded-md border border-neutral-300 px-4 text-neutral-600';
  return (
    <nav
      aria-label={`Páginas de ${nombre}`}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <p className="text-sm text-neutral-700">
        {total === 0
          ? 'Sin resultados.'
          : `${numero(desde)}–${numero(hasta)} de ${numero(total)} · página ${numero(pagina)} de ${numero(paginas)}`}
      </p>
      <ul className="flex gap-2">
        <li>
          {pagina > 1 ? (
            <Link href={hrefDe(pagina - 1)} className={claseEnlace} rel="prev">
              Anterior
            </Link>
          ) : (
            <span className={claseInactivo} aria-disabled="true">
              Anterior
            </span>
          )}
        </li>
        <li>
          {pagina < paginas ? (
            <Link href={hrefDe(pagina + 1)} className={claseEnlace} rel="next">
              Siguiente
            </Link>
          ) : (
            <span className={claseInactivo} aria-disabled="true">
              Siguiente
            </span>
          )}
        </li>
      </ul>
    </nav>
  );
}

/** Error al cargar un listado o una ficha, con la opción de volver a intentar. */
export function ErrorCarga({
  mensaje,
  alReintentar,
}: {
  mensaje: string;
  alReintentar: () => void;
}) {
  return (
    <Aviso tono="error" titulo="No se pudo cargar">
      <p>{mensaje}</p>
      <div className="mt-3">
        <Boton variante="secundario" onClick={alReintentar}>
          Reintentar
        </Boton>
      </div>
    </Aviso>
  );
}

/** «Activo», «Inactivo», «Prueba»…: texto, no solo color (WCAG 1.4.1). */
export function Etiqueta({
  tono = 'neutro',
  children,
}: {
  tono?: 'neutro' | 'bien' | 'alerta' | 'apagado';
  children: ReactNode;
}) {
  const tonos = {
    neutro: 'border-neutral-400 bg-neutral-50 text-neutral-900',
    bien: 'border-emerald-700 bg-emerald-50 text-emerald-900',
    alerta: 'border-amber-700 bg-amber-50 text-amber-950',
    apagado: 'border-neutral-400 bg-neutral-100 text-neutral-700',
  } as const;
  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${tonos[tono]}`}
    >
      {children}
    </span>
  );
}

/**
 * Filtros de un listado: se aplican al enviar (no al elegir, WCAG 3.2.2) y quedan en la
 * dirección. `alFiltrar` recibe los valores del formulario.
 */
export function BarraFiltros({
  nombre,
  alFiltrar,
  hrefLimpiar,
  hayFiltros,
  children,
}: {
  nombre: string;
  alFiltrar: (valores: FormData) => void;
  hrefLimpiar: string;
  hayFiltros: boolean;
  children: ReactNode;
}) {
  return (
    <form
      role="search"
      aria-label={`Filtrar ${nombre}`}
      onSubmit={(evento) => {
        evento.preventDefault();
        alFiltrar(new FormData(evento.currentTarget));
      }}
      className="flex flex-col gap-4 rounded-lg border border-neutral-300 bg-white p-4"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
      <div className="flex flex-wrap items-center gap-3">
        <Boton type="submit">Filtrar</Boton>
        {hayFiltros ? (
          <Link href={hrefLimpiar} className={`min-h-11 content-center px-1 ${ENLACE}`}>
            Quitar filtros
          </Link>
        ) : null}
      </div>
    </form>
  );
}

/** Texto de un campo del formulario de filtros (vacío si no está). */
export function valorDe(valores: FormData, clave: string): string {
  const valor = valores.get(clave);
  return typeof valor === 'string' ? valor.trim() : '';
}

/** Un dato que no hay, con texto para el lector de pantalla en vez de solo un guion. */
export function SinDato({ texto }: { texto: string }) {
  return (
    <>
      <span aria-hidden="true" className="text-neutral-600">
        —
      </span>
      <span className="sr-only">{texto}</span>
    </>
  );
}
