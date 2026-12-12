'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorPanel, mensajeDe } from './api';
import { useSesion } from './sesion';

interface Resultado<T> {
  clave: string;
  ruta: string;
  datos: T | null;
  error: string | null;
  estado: number | null;
}

export interface Consulta<T> {
  /**
   * Lo último que llegó; mientras carga otra ruta, se sigue mostrando lo anterior. Si falla, se
   * conservan solo los datos de la misma ruta (al recargar), y `error` lo dice.
   */
  datos: T | null;
  error: string | null;
  /** Estado HTTP del error (404 = no existe); `null` sin error o si no hubo respuesta. */
  estadoError: number | null;
  cargando: boolean;
  recargar: () => void;
  /** Cambia los datos en pantalla tras una edición, sin volver a pedirlos. */
  actualizar: (cambio: (datos: T) => T) => void;
}

/**
 * Pide `ruta` a la API con la sesión del panel y la vuelve a pedir cuando cambia. Una respuesta
 * que llega tarde (la persona ya cambió de página o de filtro) se descarta. Con `null` no pide.
 */
export function useConsulta<T>(ruta: string | null): Consulta<T> {
  const { pedir } = useSesion();
  const [version, setVersion] = useState(0);
  const [resultado, setResultado] = useState<Resultado<T> | null>(null);
  const clave = ruta === null ? null : `${version}|${ruta}`;

  useEffect(() => {
    if (ruta === null) return;
    const control = new AbortController();
    const estaClave = `${version}|${ruta}`;
    pedir<T>(ruta, { senal: control.signal }).then(
      (datos) => {
        if (!control.signal.aborted)
          setResultado({ clave: estaClave, ruta, datos, error: null, estado: null });
      },
      (error: unknown) => {
        if (control.signal.aborted) return;
        // Los datos de otra ruta (otro filtro, otra página) no se muestran como si fueran estos.
        setResultado((anterior) => ({
          clave: estaClave,
          ruta,
          datos: anterior?.ruta === ruta ? anterior.datos : null,
          error: mensajeDe(error),
          estado: error instanceof ErrorPanel && error.estado > 0 ? error.estado : null,
        }));
      },
    );
    return () => control.abort();
  }, [ruta, version, pedir]);

  const recargar = useCallback(() => setVersion((anterior) => anterior + 1), []);
  const actualizar = useCallback((cambio: (datos: T) => T) => {
    setResultado((anterior) =>
      anterior === null || anterior.datos === null
        ? anterior
        : { ...anterior, datos: cambio(anterior.datos) },
    );
  }, []);

  const vigente = resultado !== null && resultado.clave === clave;
  return {
    datos: resultado?.datos ?? null,
    error: vigente ? resultado.error : null,
    estadoError: vigente ? resultado.estado : null,
    cargando: clave !== null && !vigente,
    recargar,
    actualizar,
  };
}

/**
 * Un envío a la vez: mientras `ocupado`, otro clic no hace nada (el botón no se deshabilita, ver
 * `Boton`). La referencia protege del doble clic antes de que React vuelva a pintar.
 */
export function useEnvio() {
  const enCurso = useRef(false);
  const [ocupado, setOcupado] = useState(false);
  const ejecutar = useCallback(async (accion: () => Promise<void>): Promise<void> => {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    try {
      await accion();
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  }, []);
  return { ocupado, ejecutar };
}
