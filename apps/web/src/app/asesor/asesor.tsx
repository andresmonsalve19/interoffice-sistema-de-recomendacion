'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Aviso, Boton, RegionMensaje, Tarjeta } from '../../componentes/ui';
import { mensajeDe } from '../../lib/api';
import { leerSesion, salir } from '../../lib/sesion';

type Estado = { tipo: 'cargando' } | { tipo: 'listo'; nombre: string | null };

/**
 * Página del asesor. Sin sesión con su lista vuelve al inicio: la API lo exige igual en cada
 * consulta (docs/03 §16). El chat llega en la tarea 6.2.
 */
export function Asesor() {
  const router = useRouter();
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [error, setError] = useState<string | null>(null);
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
        if (!control.signal.aborted) setError(mensajeDe(e));
      });
    return () => control.abort();
  }, [router]);

  async function cerrar() {
    if (saliendoRef.current) return;
    saliendoRef.current = true;
    setSaliendo(true);
    if (await salir()) {
      router.replace('/');
      return;
    }
    saliendoRef.current = false;
    setSaliendo(false);
    setError('No pudimos cerrar la sesión. Revise su conexión e intente de nuevo.');
  }

  if (estado.tipo === 'cargando') {
    return (
      <Tarjeta>
        {error ? (
          <Aviso tono="error">{error}</Aviso>
        ) : (
          <p role="status" className="text-neutral-700">
            Cargando…
          </p>
        )}
      </Tarjeta>
    );
  }

  return (
    <Tarjeta className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold text-balance">
          {estado.nombre ? `Hola, ${estado.nombre}` : 'Hola'}
        </h1>
        <RegionMensaje className="has-[>div>*]:mt-4" mensaje={error} tono="error" />
      </div>

      <p className="text-neutral-700">
        Ya puede ver los precios de su lista. El chat con el asesor estará aquí muy pronto.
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
    </Tarjeta>
  );
}
