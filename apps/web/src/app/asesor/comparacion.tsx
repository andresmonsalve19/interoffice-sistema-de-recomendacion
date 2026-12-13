import type { TarjetaProducto } from '@interoffice/shared';
import { type ReactNode, memo, useEffect, useId, useRef } from 'react';
import { Boton, FOCO } from '../../componentes/ui';
import { Foto } from './tarjeta-producto';
import { Estado, Precio } from './precio';

interface Props {
  tarjetas: TarjetaProducto[];
  abierta: boolean;
  alCerrar: () => void;
  alQuitar: (id: string) => void;
}

/** Sin dato: la raya se ve, el lector de pantalla dice «No aplica». */
const SIN_DATO = (
  <>
    <span aria-hidden="true">—</span>
    <span className="sr-only">No aplica</span>
  </>
);

/**
 * Comparación de hasta 3 productos en una tabla (filas: atributos; columnas: productos), en un
 * `dialog` modal nativo: atrapa el foco, cierra con Escape y devuelve el foco al botón. Al quitar
 * una columna, el foco pasa al «Quitar» de la que queda en su lugar, o a «Cerrar».
 *
 * Con `memo`: escribir en el campo del asesor no la vuelve a pintar (INP, tarea 6.5).
 */
export const Comparacion = memo(TablaComparacion);

function TablaComparacion({ tarjetas, abierta, alCerrar, alQuitar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const cerrar = useRef<HTMLButtonElement>(null);
  const quitar = useRef<Map<string, HTMLButtonElement>>(new Map());
  // La posición de la columna quitada, para enfocar la que queda en su lugar.
  const quitada = useRef<number | null>(null);
  const id = useId();

  useEffect(() => {
    const d = dialogo.current;
    if (!d) return;
    if (abierta && !d.open) d.showModal();
    if (!abierta && d.open) d.close();
  }, [abierta]);

  useEffect(() => {
    // Con menos de 2 no hay qué comparar («Elija al menos 2»).
    if (abierta && tarjetas.length < 2) alCerrar();
  }, [abierta, tarjetas.length, alCerrar]);

  useEffect(() => {
    const posicion = quitada.current;
    if (posicion === null || tarjetas.length < 2) return;
    quitada.current = null;
    const siguiente = tarjetas[Math.min(posicion, tarjetas.length - 1)];
    const boton = siguiente ? quitar.current.get(siguiente.id) : undefined;
    if (boton) boton.focus();
    else cerrar.current?.focus();
  }, [tarjetas]);

  const fila = (titulo: string, celda: (t: TarjetaProducto) => ReactNode) => (
    <tr className="border-t border-neutral-200 align-top">
      {/* Fijo al desplazar de lado: en el celular cada fila sigue diciendo qué compara. */}
      <th
        scope="row"
        className="sticky left-0 bg-white py-2 pr-3 text-left text-sm font-medium whitespace-nowrap"
      >
        {titulo}
      </th>
      {tarjetas.map((t) => (
        <td key={t.id} className="px-2 py-2 text-sm">
          {celda(t)}
        </td>
      ))}
    </tr>
  );

  return (
    <dialog
      ref={dialogo}
      aria-labelledby={`${id}-titulo`}
      onClose={alCerrar}
      className="m-auto w-[calc(100%-2rem)] max-w-4xl rounded-lg bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-neutral-900/50"
    >
      <div className="flex items-center justify-between gap-4 border-b border-neutral-200 px-4 py-3">
        <h2 id={`${id}-titulo`} className="text-lg font-semibold">
          Comparar productos
        </h2>
        <Boton ref={cerrar} variante="secundario" onClick={alCerrar}>
          Cerrar
        </Boton>
      </div>
      {/* Enfocable: en pantallas angostas la tabla se desplaza de lado con el teclado. */}
      <div
        role="region"
        aria-label="Tabla de comparación"
        tabIndex={0}
        className={`max-h-[75dvh] overflow-auto px-4 py-3 ${FOCO}`}
      >
        <table className="w-full min-w-[32rem] border-collapse">
          <caption className="sr-only">
            Comparación de {tarjetas.length} productos con el precio de su lista
          </caption>
          <thead>
            <tr>
              <td aria-hidden="true" className="sticky left-0 bg-white" />
              {tarjetas.map((t) => (
                <th key={t.id} scope="col" className="px-2 pb-2 text-left align-top">
                  <div className="flex flex-col gap-2">
                    <Foto tarjeta={t} tamano={80} decorativa />
                    <span className="font-semibold text-balance">{t.nombre}</span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fila('Referencia', (t) => t.referencia)}
            {fila('Categoría', (t) => t.categoria)}
            {fila('Estado', (t) => (t.estado === 'NO_APLICA' ? SIN_DATO : <Estado tarjeta={t} />))}
            {fila('Precio', (t) => (
              <Precio tarjeta={t} compacto />
            ))}
            {fila('Mecanismo', (t) => t.mecanismo ?? SIN_DATO)}
            {fila('Brazo', (t) => t.brazo ?? SIN_DATO)}
            {fila('Características', (t) =>
              t.caracteristicas.length > 0 ? (
                <ul className="list-disc pl-4">
                  {t.caracteristicas.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              ) : t.items.length > 0 ? (
                t.items.map((i) => i.nombre).join(' + ')
              ) : (
                SIN_DATO
              ),
            )}
            <tr className="border-t border-neutral-200">
              <td aria-hidden="true" className="sticky left-0 bg-white" />
              {tarjetas.map((t, i) => (
                <td key={t.id} className="px-2 py-2">
                  <Boton
                    ref={(boton: HTMLButtonElement | null) => {
                      if (boton) quitar.current.set(t.id, boton);
                      else quitar.current.delete(t.id);
                    }}
                    variante="enlace"
                    onClick={() => {
                      quitada.current = i;
                      alQuitar(t.id);
                    }}
                  >
                    Quitar<span className="sr-only"> {t.nombre} de la comparación</span>
                  </Boton>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </dialog>
  );
}
