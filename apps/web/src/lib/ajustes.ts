import { useEffect, useSyncExternalStore } from 'react';
import {
  type AsesorComercial,
  ASESORES_ORIGINALES,
  CORREO_COMERCIAL,
  DIRECCION_BODEGA,
  esListaAsesores,
  TEXTO_WHATSAPP,
  valoresOriginales,
  type ValoresAjustes,
} from '@interoffice/shared';
import { pedirApi } from './api';
import { fijarMinutosSinUso } from './inactividad';

/**
 * Lo que la web muestra de «Configuración» del panel (ADR-042): el contacto de comercial, los
 * límites del chat y los textos de la cotización (`GET /api/cliente/configuracion`, público). Se
 * pide una vez por página; mientras llega, o si falla, rigen los originales. Los límites solo
 * pueden ser iguales o más bajos que los originales, y la API los revisa igual.
 */
export interface AjustesWeb {
  contacto: {
    /** Los asesores comerciales: el sitio muestra su nombre, no el número (ADR-051). */
    asesores: AsesorComercial[];
    correo: string;
    direccionBodega: string;
    /** El mensaje de WhatsApp, con sus palabras entre llaves (`mensajeWhatsApp`). */
    textoWhatsapp: string;
  };
  limites: ValoresAjustes<'clientes'>;
  cotizacion: ValoresAjustes<'cotizacion'>;
}

export const AJUSTES_ORIGINALES: AjustesWeb = {
  contacto: {
    asesores: [...ASESORES_ORIGINALES],
    correo: CORREO_COMERCIAL,
    direccionBodega: DIRECCION_BODEGA,
    textoWhatsapp: TEXTO_WHATSAPP,
  },
  limites: valoresOriginales('clientes'),
  cotizacion: valoresOriginales('cotizacion'),
};

let actuales: AjustesWeb = AJUSTES_ORIGINALES;
let pedido: Promise<void> | null = null;
/** Tras un fallo, se espera esto antes de volver a pedir: muchos componentes los piden al montar. */
const ESPERA_REINTENTO_MS = 30_000;
let falloAt = 0;
const oyentes = new Set<() => void>();

/** ¿La respuesta tiene la forma esperada? Si no, se quedan los originales. */
function valida(datos: unknown): datos is AjustesWeb {
  if (datos === null || typeof datos !== 'object') return false;
  const { contacto, limites, cotizacion } = datos as Partial<AjustesWeb>;
  return (
    contacto !== undefined &&
    esListaAsesores(contacto.asesores) &&
    typeof contacto.correo === 'string' &&
    typeof contacto.direccionBodega === 'string' &&
    typeof contacto.textoWhatsapp === 'string' &&
    typeof limites?.minutosSinUso === 'number' &&
    typeof limites.largoMensaje === 'number' &&
    typeof limites.largoComentario === 'number' &&
    typeof cotizacion?.textoSobreStock === 'string' &&
    typeof cotizacion.notaConfirmacion === 'string' &&
    typeof cotizacion.maxUnidadesLinea === 'number'
  );
}

/** Los ajustes que rigen ahora (para el código que no es de React). */
export function ajustes(): AjustesWeb {
  return actuales;
}

/** Pide los ajustes a la API una vez; las llamadas siguientes esperan la misma respuesta. */
export function cargarAjustes(): Promise<void> {
  if (!pedido && Date.now() - falloAt < ESPERA_REINTENTO_MS) return Promise.resolve();
  pedido ??= pedirApi<unknown>('configuracion')
    .then((datos) => {
      if (!valida(datos)) return;
      actuales = datos;
      fijarMinutosSinUso(datos.limites.minutosSinUso);
      for (const oyente of oyentes) oyente();
    })
    .catch(() => {
      // Sin red o con la API caída se quedan los originales; se intenta otra vez más tarde.
      pedido = null;
      falloAt = Date.now();
    });
  return pedido;
}

function suscribir(oyente: () => void) {
  oyentes.add(oyente);
  return () => oyentes.delete(oyente);
}

/** Los ajustes en un componente: se pintan con los originales y se ponen al día al llegar. */
export function useAjustes(): AjustesWeb {
  useEffect(() => {
    void cargarAjustes();
  }, []);
  return useSyncExternalStore(suscribir, ajustes, () => AJUSTES_ORIGINALES);
}

/** Solo pruebas: vuelve a los originales. */
export function reiniciarAjustes(): void {
  actuales = AJUSTES_ORIGINALES;
  fijarMinutosSinUso(AJUSTES_ORIGINALES.limites.minutosSinUso);
  falloAt = 0;
  pedido = null;
}
