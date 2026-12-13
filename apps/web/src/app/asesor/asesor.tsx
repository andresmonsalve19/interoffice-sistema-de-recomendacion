'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Boton, FOCO, RegionMensaje, Tarjeta } from '../../componentes/ui';
import { mensajeDe } from '../../lib/api';
import { leerSesion, salir } from '../../lib/sesion';

type Estado =
  | { tipo: 'cargando' }
  /** No se pudo leer la sesión: se ofrece intentar de nuevo o volver al inicio. */
  | { tipo: 'error'; mensaje: string }
  | { tipo: 'listo'; nombre: string | null };

/**
 * Página del asesor. Sin sesión con su lista vuelve al inicio: la API lo exige igual en cada
 * consulta (docs/03 §16). El chat llega en la tarea 6.2 (context/12 B54).
 */
export function Asesor() {
  const router = useRouter();
  const titulo = useRef<HTMLHeadingElement>(null);
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [intento, setIntento] = useState(0);
  const [errorSalir, setErrorSalir] = useState<string | null>(null);
  const [saliendo, setSaliendo] = useState(false);
  const saliendoRef = useRef(false);

  useEffect(() => {
    const control = new AbortController();
    leerSesion(control.signal)
      .then((sesion) => {
        if (sesion.estado === 'ACCESO') setEstado({ tipo: 'listo', nombre: sesion.nombre });
        else router.replace('/');
      })
      .catch((e: unknown) => {
        if (!control.signal.aborted) setEstado({ tipo: 'error', mensaje: mensajeDe(e) });
      });
    return () => control.abort();
  }, [router, intento]);

  // Al llegar, el foco va al título: el lector de pantalla anuncia la página nueva.
  useEffect(() => {
    if (estado.tipo === 'listo') titulo.current?.focus();
  }, [estado.tipo]);

  async function cerrar() {
    if (saliendoRef.current) return;
    saliendoRef.current = true;
    setSaliendo(true);
    setErrorSalir(null);
    if (await salir()) {
      router.replace('/');
      return;
    }
    saliendoRef.current = false;
    setSaliendo(false);
    setErrorSalir('No pudimos cerrar la sesión. Revise su conexión e intente de nuevo.');
  }

  const mensaje = estado.tipo === 'error' ? estado.mensaje : errorSalir;

  return (
    <Tarjeta className="flex flex-col gap-4">
      <div>
        <h1
          ref={titulo}
          tabIndex={-1}
          className={`rounded-sm text-2xl font-semibold text-balance ${FOCO}`}
        >
          {estado.tipo !== 'listo'
            ? 'Su asesor'
            : estado.nombre
              ? `Hola, ${estado.nombre}`
              : 'Hola'}
        </h1>
        {/* Siempre montada: el error de la carga también se anuncia. */}
        <RegionMensaje className="has-[>div>*]:mt-4" mensaje={mensaje} tono="error" />
      </div>

      {estado.tipo === 'cargando' ? <p className="text-neutral-700">Cargando…</p> : null}

      {estado.tipo === 'error' ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          <Boton
            onClick={() => {
              setEstado({ tipo: 'cargando' });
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

      {estado.tipo === 'listo' ? (
        <>
          <p className="text-neutral-700">
            Ya está identificado. Muy pronto podrá conversar aquí con el asesor.
          </p>
          <div>
            <Boton
              variante="secundario"
              ocupado={saliendo}
              textoOcupado="Saliendo…"
              onClick={() => void cerrar()}
            >
              Salir
            </Boton>
          </div>
        </>
      ) : null}
    </Tarjeta>
  );
}
