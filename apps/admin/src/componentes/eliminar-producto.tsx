'use client';

import { type ReactNode, useRef, useState } from 'react';
import { esError, segmento } from '../lib/api';
import { numero } from '../lib/catalogo';
import { resultadoDeError } from '../lib/errores';
import { useSesion } from '../lib/sesion';
import { Dialogo } from './dialogo';
import { Boton, RegionMensaje } from './ui';

export interface ProductoAEliminar {
  id: string;
  referencia: string;
  activo: boolean;
}

interface Usos {
  cotizaciones: number;
  paquetes: number;
}

type Estado =
  | { fase: 'cerrado' }
  | { fase: 'libre'; producto: ProductoAEliminar }
  | { fase: 'en-uso'; producto: ProductoAEliminar; usos: Usos };

/** «Está en 18 cotizaciones y borrarlo las dañaría.» (o paquetes, o las dos). */
export function textoEnUso({ cotizaciones, paquetes }: Usos): string {
  const partes = [
    cotizaciones > 0
      ? `${numero(cotizaciones)} ${cotizaciones === 1 ? 'cotización' : 'cotizaciones'}`
      : null,
    paquetes > 0 ? `${numero(paquetes)} ${paquetes === 1 ? 'paquete' : 'paquetes'}` : null,
  ].filter(Boolean);
  const una = cotizaciones + paquetes === 1;
  // Solo cotizaciones: «las»; si hay algún paquete: «los» (masculino, como pide el plural mixto).
  const pronombre = paquetes > 0 ? (una ? 'lo' : 'los') : una ? 'la' : 'las';
  return `Está en ${partes.join(' y ')} y borrarlo ${pronombre} dañaría.`;
}

/**
 * «Eliminar» un producto, desde la tabla o la ficha (diseño de PanelProductos y PanelProducto).
 * Primero pregunta a la API en cuántas cotizaciones y paquetes está: si está en alguna, no se
 * puede borrar y ofrece «Ocultarlo» (`activo: false`); si no, pide confirmar y borra (con
 * reautenticación). Devuelve `pedir` para abrirlo y el diálogo para ponerlo en la página.
 */
export function useEliminarProducto({
  alEliminar,
  alOcultar,
}: {
  alEliminar: (producto: ProductoAEliminar) => void;
  alOcultar: (producto: ProductoAEliminar) => void;
}): { pedir: (producto: ProductoAEliminar) => Promise<void>; dialogo: ReactNode } {
  const { pedir: pedirApi } = useSesion();
  const [estado, setEstado] = useState<Estado>({ fase: 'cerrado' });
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ocupadoRef = useRef(false);

  async function usosDe(id: string): Promise<Usos> {
    return pedirApi<Usos>(`productos/${segmento(id)}/usos`);
  }

  const pidiendo = useRef(false);

  /** Pregunta los usos y abre el diálogo que toca. Un doble clic no pregunta dos veces. */
  async function pedir(producto: ProductoAEliminar) {
    if (pidiendo.current) return;
    pidiendo.current = true;
    setError(null);
    try {
      const usos = await usosDe(producto.id);
      setEstado(
        usos.cotizaciones + usos.paquetes > 0
          ? { fase: 'en-uso', producto, usos }
          : { fase: 'libre', producto },
      );
    } finally {
      pidiendo.current = false;
    }
  }

  async function ejecutar(accion: () => Promise<void>) {
    if (ocupadoRef.current) return;
    ocupadoRef.current = true;
    setOcupado(true);
    setError(null);
    try {
      await accion();
    } finally {
      ocupadoRef.current = false;
      setOcupado(false);
    }
  }

  function cerrar() {
    if (!ocupadoRef.current) setEstado({ fase: 'cerrado' });
  }

  const borrar = (producto: ProductoAEliminar) =>
    ejecutar(async () => {
      try {
        await pedirApi(`productos/${segmento(producto.id)}`, { metodo: 'DELETE' });
        setEstado({ fase: 'cerrado' });
        alEliminar(producto);
      } catch (fallo) {
        // Alguien lo cotizó mientras tanto: ahora toca ocultarlo.
        if (esError(fallo, 'en_uso')) {
          try {
            setEstado({ fase: 'en-uso', producto, usos: await usosDe(producto.id) });
          } catch (otro) {
            setError(resultadoDeError(otro).texto);
          }
          return;
        }
        setError(resultadoDeError(fallo).texto);
      }
    });

  const ocultar = (producto: ProductoAEliminar) =>
    ejecutar(async () => {
      try {
        await pedirApi(`productos/${segmento(producto.id)}`, {
          metodo: 'PATCH',
          cuerpo: { activo: false },
        });
        setEstado({ fase: 'cerrado' });
        alOcultar(producto);
      } catch (fallo) {
        setError(resultadoDeError(fallo).texto);
      }
    });

  const producto = estado.fase === 'cerrado' ? null : estado.producto;
  const dialogo = (
    <>
      <Dialogo
        abierto={estado.fase === 'libre'}
        alCerrar={cerrar}
        tamano="chico"
        peligro
        icono="alerta"
        titulo={`¿Eliminar ${producto?.referencia ?? ''}?`}
        descripcion="Deja de estar en el catálogo y en el asesor. No se puede deshacer; queda en la auditoría."
        ocupado={ocupado}
        pie={
          <>
            <Boton variante="secundario" onClick={cerrar} aria-disabled={ocupado || undefined}>
              Cancelar
            </Boton>
            <Boton
              variante="peligro"
              ocupado={ocupado}
              textoOcupado="Eliminando…"
              onClick={() => {
                if (producto) void borrar(producto);
              }}
            >
              Eliminar
            </Boton>
          </>
        }
      >
        <RegionMensaje mensaje={error} />
      </Dialogo>
      <Dialogo
        abierto={estado.fase === 'en-uso'}
        alCerrar={cerrar}
        tamano="chico"
        peligro
        icono="alerta"
        titulo={`${producto?.referencia ?? ''} no se puede eliminar`}
        descripcion={
          estado.fase === 'en-uso'
            ? `${textoEnUso(estado.usos)} ${
                estado.producto.activo
                  ? 'Puede ocultarlo: deja de verse en el asesor y el historial queda intacto.'
                  : 'Ya está oculto: no se ve en el asesor y el historial queda intacto.'
              }`
            : undefined
        }
        ocupado={ocupado}
        pie={
          producto?.activo ? (
            <>
              <Boton variante="secundario" onClick={cerrar} aria-disabled={ocupado || undefined}>
                Cancelar
              </Boton>
              <Boton
                ocupado={ocupado}
                textoOcupado="Ocultando…"
                onClick={() => {
                  if (producto) void ocultar(producto);
                }}
              >
                Ocultarlo
              </Boton>
            </>
          ) : (
            <Boton variante="secundario" onClick={cerrar}>
              Cerrar
            </Boton>
          )
        }
      >
        <RegionMensaje mensaje={error} />
      </Dialogo>
    </>
  );
  return { pedir, dialogo };
}
