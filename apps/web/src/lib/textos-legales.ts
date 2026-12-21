import type { TextoLegalVigente } from '@interoffice/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { mensajeDe, pedirApi } from './api';

/** Los textos legales que rigen (`GET /api/cliente/textos-legales`, ADR-051). */
export interface TextosLegales {
  autorizacion: TextoLegalVigente;
  seguimiento: TextoLegalVigente;
  politica: TextoLegalVigente;
}

export type EstadoTextos =
  | { estado: 'cargando' }
  | { estado: 'listo'; textos: TextosLegales }
  | { estado: 'error'; mensaje: string };

/**
 * Los textos legales, pedidos cada vez que se van a mostrar: quien acepta debe ver el que rige en
 * ese momento, así que no hay copia de respaldo. `activo` en `false` no los pide todavía.
 */
export function useTextosLegales(activo = true): { textos: EstadoTextos; recargar: () => void } {
  const [textos, setTextos] = useState<EstadoTextos>({ estado: 'cargando' });
  const vez = useRef(0);
  const pedir = useCallback(() => {
    const esta = ++vez.current;
    pedirApi<TextosLegales>('textos-legales').then(
      (datos) => {
        if (vez.current === esta) setTextos({ estado: 'listo', textos: datos });
      },
      (error: unknown) => {
        if (vez.current === esta) setTextos({ estado: 'error', mensaje: mensajeDe(error) });
      },
    );
  }, []);
  useEffect(() => {
    if (!activo) return;
    pedir();
    return () => {
      vez.current += 1;
    };
  }, [activo, pedir]);
  const recargar = useCallback(() => {
    setTextos({ estado: 'cargando' });
    pedir();
  }, [pedir]);
  return { textos, recargar };
}
