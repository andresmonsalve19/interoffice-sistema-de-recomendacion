'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorPanel, mensajeDe, rutaApi, sesionPerdida } from './api';
import { esperaReconexion, LectorSse, type ResumenGasto } from './gasto';
import { useSesion } from './sesion';

/**
 * - `conectando`: primera carga.
 * - `en_vivo`: el flujo está abierto.
 * - `reconectando`: se cortó y se reintenta con espera creciente.
 * - `pausado`: la pestaña no se ve; el flujo se cierra para no gastar el cupo.
 * - `ocupado`: la API ya tiene abiertos todos los flujos que permite (otras pestañas).
 */
export const TEXTO_OCUPADO = 'Pausado: el tablero está abierto en otras pestañas';

export type EstadoFlujo =
  | 'conectando'
  | 'en_vivo'
  | 'reconectando'
  | 'pausado'
  | 'ocupado'
  /** La API rechazó el periodo (400): reintentar no lo arregla. */
  | 'detenido';

/** Si en este tiempo no llega nada (el latido es cada 20 s), la conexión se da por muerta. */
const SILENCIO_MAXIMO_MS = 60_000;

type FinFlujo = 'renovar' | 'sesion' | 'error' | null;

function esperar(ms: number, senal: AbortSignal): Promise<void> {
  return new Promise((resolver) => {
    const temporizador = setTimeout(resolver, ms);
    senal.addEventListener(
      'abort',
      () => {
        clearTimeout(temporizador);
        resolver();
      },
      { once: true },
    );
  });
}

/**
 * Lee el flujo hasta su `event: fin` o hasta que se corte (`null`). Cada `event: resumen` va a
 * `alResumen`. Corta solo la conexión si pasa `SILENCIO_MAXIMO_MS` sin recibir nada.
 */
async function leerFlujo(
  consulta: string,
  senal: AbortSignal,
  alResumen: (resumen: ResumenGasto) => void,
): Promise<FinFlujo | 429 | 401> {
  const silencio = new AbortController();
  let temporizador = setTimeout(() => silencio.abort(), SILENCIO_MAXIMO_MS);
  const vigilar = () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => silencio.abort(), SILENCIO_MAXIMO_MS);
  };
  const ambas = AbortSignal.any([senal, silencio.signal]);
  try {
    // Con `fetch` y no con `EventSource`: así se ven el 401 y el 429 y se cancela con la señal.
    // Es un GET del mismo origen: la API exige la cookie de sesión, no el token CSRF.
    const respuesta = await fetch(rutaApi(`ia/gasto/flujo${consulta}`), {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'text/event-stream' },
      signal: ambas,
    });
    if (respuesta.status === 429 || respuesta.status === 401) return respuesta.status;
    if (!respuesta.ok || !respuesta.body) return null;
    const lector = respuesta.body.pipeThrough(new TextDecoderStream()).getReader();
    const sse = new LectorSse();
    try {
      for (;;) {
        const { value, done } = await lector.read();
        if (done) return null;
        vigilar();
        for (const evento of sse.agregar(value)) {
          if (evento.evento === 'resumen') {
            alResumen(JSON.parse(evento.datos) as ResumenGasto);
          } else if (evento.evento === 'fin') {
            const motivo = (JSON.parse(evento.datos) as { motivo?: unknown }).motivo;
            return motivo === 'renovar' || motivo === 'sesion' ? motivo : 'error';
          }
        }
      }
    } finally {
      lector.cancel().catch(() => undefined);
    }
  } catch {
    // Corte de red, silencio o un evento que no se pudo leer: se reconecta.
    return null;
  } finally {
    clearTimeout(temporizador);
  }
}

/**
 * Gasto de la IA en vivo: carga el resumen con `GET ia/gasto` y lo mantiene al día con el flujo
 * SSE (`ia/gasto/flujo`). El flujo no renueva la inactividad de la sesión (la API la revisa sin
 * tocarla): un tablero abierto no mantiene viva una sesión olvidada, y el aviso de vigencia del
 * panel sigue contando. Cuando el flujo termina por la sesión, se vuelve a pedir el resumen con
 * la sesión del panel: si la sesión se perdió, eso lleva al login; si solo rotó (una
 * reautenticación), el flujo se abre de nuevo con la cookie nueva.
 */
export function useGastoEnVivo(
  /** El periodo, como `?desde=…&hasta=…&compDesde=…&compHasta=…` (vacío: este mes). */
  consulta = '',
) {
  const { pedir } = useSesion();
  const [resumen, setResumen] = useState<ResumenGasto | null>(null);
  const [estado, setEstado] = useState<EstadoFlujo>('conectando');
  const [error, setError] = useState<string | null>(null);
  const [visible, setVisible] = useState(true);
  const [ciclo, setCiclo] = useState(0);
  /**
   * Lo que se lee en voz alta: solo un corte, la vuelta después de un corte y `ocupado`. El
   * paso normal por «Conectando…» (al volver a la pestaña o tras una reautenticación) no.
   */
  const [anuncio, setAnuncio] = useState('');

  useEffect(() => {
    const alCambiar = () => {
      const ahora = document.visibilityState !== 'hidden';
      setVisible(ahora);
      // Al volver, el flujo se abre otra vez (también tras `ocupado`: quizá ya se cerró otra
      // pestaña): hasta el primer resumen, «Conectando…».
      if (ahora) setEstado('conectando');
    };
    alCambiar();
    document.addEventListener('visibilitychange', alCambiar);
    return () => document.removeEventListener('visibilitychange', alCambiar);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const control = new AbortController();
    const senal = control.signal;

    async function escuchar() {
      let intento = 0;
      let cargar = true;
      let cortado = false;
      const cortar = () => {
        setEstado('reconectando');
        if (!cortado) setAnuncio('Sin conexión con el tablero: se reintenta solo.');
        cortado = true;
      };
      while (!senal.aborted) {
        if (cargar) {
          try {
            setResumen(await pedir<ResumenGasto>(`ia/gasto${consulta}`, { senal }));
            setError(null);
            cargar = false;
          } catch (falla) {
            if (senal.aborted || sesionPerdida(falla)) return;
            setError(mensajeDe(falla));
            // Un periodo rechazado no es un corte: repetir la misma consulta daría lo mismo.
            if (falla instanceof ErrorPanel && falla.estado === 400) {
              setEstado('detenido');
              return;
            }
            cortar();
            await esperar(esperaReconexion(intento++), senal);
            continue;
          }
        }
        const fin = await leerFlujo(consulta, senal, (nuevo) => {
          setResumen(nuevo);
          setError(null);
          setEstado('en_vivo');
          intento = 0;
          if (cortado) setAnuncio('Conexión restablecida: el tablero está en vivo.');
          cortado = false;
        });
        if (senal.aborted) return;
        if (fin === 429) {
          setEstado('ocupado');
          setAnuncio(TEXTO_OCUPADO);
          return;
        }
        if (fin === 'renovar') continue;
        // La sesión venció, se cerró o rotó: `pedir` lo aclara (y lleva al login si se perdió).
        if (fin === 'sesion' || fin === 401) {
          cargar = true;
          // Lo normal es una rotación (reautenticación): se vuelve a abrir de una vez. Si se
          // repite sin que llegue un resumen, espera creciente, para no entrar en un bucle.
          if (intento === 0) {
            intento = 1;
            setEstado('conectando');
            continue;
          }
        }
        cortar();
        await esperar(esperaReconexion(intento++), senal);
      }
    }

    void escuchar();
    return () => control.abort();
  }, [visible, ciclo, pedir, consulta]);

  /** La consulta vigente: una respuesta de otro periodo ya no se pinta. */
  const consultaActual = useRef(consulta);
  useEffect(() => {
    consultaActual.current = consulta;
  }, [consulta]);

  /** Tras guardar algo, el resumen al instante (el flujo lo traería en unos segundos). */
  const refrescar = useCallback(async () => {
    const pedida = consulta;
    const nuevo = await pedir<ResumenGasto>(`ia/gasto${pedida}`);
    if (consultaActual.current === pedida) setResumen(nuevo);
  }, [pedir, consulta]);

  /** Vuelve a intentar ya: después de `ocupado` o sin esperar el próximo reintento. */
  const reintentar = useCallback(() => {
    setEstado('conectando');
    setCiclo((anterior) => anterior + 1);
  }, []);

  return {
    resumen,
    estado: visible ? estado : 'pausado',
    anuncio,
    error,
    refrescar,
    reintentar,
  };
}
