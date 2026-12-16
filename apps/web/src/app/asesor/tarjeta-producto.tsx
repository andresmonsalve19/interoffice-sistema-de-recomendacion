import type { TarjetaProducto as Datos } from '@interoffice/shared';
import Image from 'next/image';
import { memo, useId } from 'react';
import { Boton, FOCO } from '../../componentes/ui';
import { urlImagen } from '../../lib/chat';
import { Estado, Precio } from './precio';

export const MAX_COMPARAR = 3;

interface Props {
  tarjeta: Datos;
  comparando: boolean;
  /** Ya hay `MAX_COMPARAR` elegidos y este no es uno. */
  compararLleno: boolean;
  alComparar: (id: string, elegido: boolean) => void;
  /** Pide al asesor otra opción parecida; sin ella (respondiendo), el botón no actúa. */
  alOtraOpcion: ((tarjeta: Datos) => void) | null;
  /** Unidades de este producto en la cotización. */
  enCotizacion: number;
  /** Suma una unidad a la cotización; sin ella (guardando otro cambio), el botón no actúa. */
  alAgregar: ((tarjeta: Datos) => void) | null;
}

/** Se cotiza en línea: tiene precio en la lista y no está agotado ni por llegar (context/12 B62). */
export function esCotizable(tarjeta: Datos): boolean {
  return (
    tarjeta.precioSinIva !== null &&
    tarjeta.estado !== 'AGOTADO' &&
    tarjeta.estado !== 'PROXIMAMENTE'
  );
}

/**
 * Foto del producto o, sin ella, un recuadro neutro (decorativo: el nombre está al lado). El
 * texto alternativo es el que escribió el admin; sin él, la foto es decorativa por la misma razón.
 * `decorativa` la oculta siempre (encabezado de la comparación y miniatura de la cotización, donde
 * el nombre va al lado).
 */
export function Foto({
  imagen,
  tamano,
  decorativa = false,
}: {
  imagen: Datos['imagen'];
  tamano: number;
  decorativa?: boolean;
}) {
  const url = imagen ? urlImagen(imagen.ruta) : null;
  if (!url || !imagen) {
    return (
      <div
        aria-hidden="true"
        style={{ width: tamano, height: tamano }}
        className="flex shrink-0 items-center justify-center rounded-md bg-arena-clara p-2 text-center text-xs text-suave"
      >
        Sin foto
      </div>
    );
  }
  return (
    <Image
      src={url}
      alt={decorativa ? '' : imagen.alt}
      width={tamano}
      height={tamano}
      // Las sirve la API ya en su tamaño; el optimizador de Next no hace falta.
      unoptimized
      loading="lazy"
      className="shrink-0 rounded-md object-contain"
      style={{ width: tamano, height: tamano }}
    />
  );
}

/**
 * Tarjeta de un producto o paquete recomendado (RF-C6): foto, características, estado y el
 * precio de la lista del cliente. Es un `article` con su nombre como título.
 */
/** Con `memo`: elegir otra tarjeta para comparar no repinta esta (INP, tarea 6.5). */
export const TarjetaProducto = memo(function TarjetaProducto({
  tarjeta,
  comparando,
  compararLleno,
  alComparar,
  alOtraOpcion,
  enCotizacion,
  alAgregar,
}: Props) {
  const id = useId();
  const sinCupo = compararLleno && !comparando;
  return (
    <article
      aria-labelledby={`${id}-titulo`}
      className="flex w-full flex-col overflow-hidden rounded-tarjeta border border-filete bg-white text-center shadow-tarjeta"
    >
      {/* La foto sobre el piso arena del diseño «Luz del Caribe», de borde a borde. */}
      <div className="flex h-48 items-end justify-center bg-[linear-gradient(180deg,#fff_0_64%,var(--color-arena)_64%)] pb-3">
        <Foto imagen={tarjeta.imagen} tamano={160} />
      </div>

      <div className="flex flex-1 flex-col items-center gap-3 px-5 pt-4 pb-5">
        <div className="flex min-w-0 flex-col items-center gap-1">
          <h3
            id={`${id}-titulo`}
            className="text-lg leading-snug font-bold text-balance break-words text-indigo"
          >
            {tarjeta.nombre}
          </h3>
          <p className="text-sm break-words text-suave">
            {tarjeta.tipo === 'paquete' ? 'Paquete: ' : 'Referencia '}
            {tarjeta.referencia}
            {tarjeta.codigo ? (
              <>
                {' '}
                <span aria-hidden="true">·</span> Código{' '}
                <span className="whitespace-nowrap">{tarjeta.codigo}</span>
              </>
            ) : null}
          </p>
          <p className="text-sm text-suave">{tarjeta.categoria}</p>
        </div>
        <Estado tarjeta={tarjeta} />

        {tarjeta.items.length > 0 ? (
          <div className="text-sm">
            <p className="font-semibold text-tinta">Incluye</p>
            <ul role="list" className="mt-1 flex flex-col gap-0.5 text-tinta">
              {tarjeta.items.map((item) => (
                <li key={item.id}>
                  {item.nombre} <span className="text-suave">({item.referencia})</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {tarjeta.caracteristicas.length > 0 ? (
          <ul role="list" className="flex flex-col gap-1 text-sm text-pretty text-tinta">
            {tarjeta.caracteristicas.slice(0, 3).map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        ) : null}

        {/* Al pie: así el precio y los botones quedan a la misma altura en las tarjetas vecinas. */}
        <div className="mt-auto flex w-full flex-col items-center gap-3 pt-2">
          <div className="w-full rounded-[10px] bg-arena-clara px-3 py-2.5">
            <Precio tarjeta={tarjeta} />
          </div>

          {esCotizable(tarjeta) ? (
            <div className="flex w-full flex-col items-center gap-1.5">
              <Boton
                ancho
                aria-disabled={alAgregar ? undefined : true}
                aria-describedby={enCotizacion > 0 ? `${id}-en-cotizacion` : undefined}
                onClick={() => alAgregar?.(tarjeta)}
              >
                {enCotizacion > 0 ? 'Agregar otra unidad' : 'Agregar a la cotización'}
                <span className="sr-only">
                  {enCotizacion > 0 ? ` de ${tarjeta.nombre}` : ` ${tarjeta.nombre}`}
                </span>
              </Boton>
              {enCotizacion > 0 ? (
                <span id={`${id}-en-cotizacion`} className="text-sm font-medium text-ok-texto">
                  <span aria-hidden="true">✓ </span>
                  {enCotizacion === 1 ? '1 en la cotización' : `${enCotizacion} en la cotización`}
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
            <label
              className={`inline-flex min-h-11 items-center gap-2 text-sm ${sinCupo ? 'text-suave' : ''}`}
            >
              <input
                type="checkbox"
                checked={comparando}
                aria-disabled={sinCupo || undefined}
                aria-describedby={sinCupo ? `${id}-lleno` : undefined}
                onChange={(e) => {
                  if (sinCupo) return;
                  alComparar(tarjeta.id, e.target.checked);
                }}
                className={`size-5 accent-accion ${sinCupo ? 'opacity-50' : ''} ${FOCO}`}
              />
              <span>
                Comparar<span className="sr-only"> {tarjeta.nombre}</span>
              </span>
            </label>
            <Boton
              variante="enlace"
              aria-disabled={alOtraOpcion ? undefined : true}
              onClick={() => alOtraOpcion?.(tarjeta)}
            >
              Ver otra opción<span className="sr-only"> parecida a {tarjeta.nombre}</span>
            </Boton>
          </div>
          {sinCupo ? (
            <span id={`${id}-lleno`} className="-mt-2 text-xs text-suave">
              Ya eligió {MAX_COMPARAR} para comparar.
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
});
