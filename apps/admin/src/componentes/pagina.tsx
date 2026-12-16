import type { ReactNode } from 'react';
import { numero } from '../lib/catalogo';

/**
 * Encabezado de una página del panel (diseño: `h1` de 28 px en índigo, el total en una ficha lila,
 * las acciones a la derecha y la descripción debajo). En pantallas angostas las acciones bajan.
 */
export function EncabezadoPagina({
  titulo,
  total,
  descripcion,
  acciones,
  insignias,
}: {
  titulo: string;
  /** El total del listado, junto al título. */
  total?: number | null;
  descripcion?: ReactNode;
  /** Botones o enlaces de la página («Nuevo producto», «Importar desde Excel»…). */
  acciones?: ReactNode;
  /** Fichas de estado junto al título («Activo», «Dato de prueba»…). */
  insignias?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-[28px] leading-tight font-bold text-indigo">{titulo}</h1>
        {total === undefined || total === null ? null : (
          <span className="cifra inline-flex items-center rounded-full bg-lila px-2.5 py-[3px] text-[13px] leading-snug font-semibold text-indigo">
            {numero(total)}
          </span>
        )}
        {insignias}
        {acciones ? (
          <div className="flex flex-wrap items-center gap-2.5 sm:ml-auto">{acciones}</div>
        ) : null}
      </div>
      {descripcion ? (
        <div className="max-w-3xl text-sm leading-normal text-suave">{descripcion}</div>
      ) : null}
    </div>
  );
}

/** Diseño `.sec-c`: una sección blanca con borde de filete, radio 14 y 20 × 22 de relleno. */
export function Seccion({
  titulo,
  children,
  className = '',
  acciones,
}: {
  titulo?: string;
  children: ReactNode;
  className?: string;
  acciones?: ReactNode;
}) {
  return (
    <section
      className={`flex min-w-0 flex-col gap-3.5 rounded-tarjeta border border-filete bg-white p-4 sm:px-[22px] sm:py-5 ${className}`}
    >
      {titulo || acciones ? (
        <div className="flex flex-wrap items-center gap-3">
          {titulo ? (
            <h2 className="text-[19px] leading-snug font-bold text-tinta">{titulo}</h2>
          ) : null}
          {acciones ? <div className="ml-auto flex flex-wrap gap-2">{acciones}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
