import type { ClientePrisma } from '@interoffice/db';
import {
  type DestinosCorreo,
  destinosVigentes,
  type GrupoAjustes,
  type IdCorreo,
  type TextoCorreo,
  textoVigente,
  valoresVigentes,
  type ValoresAjustes,
} from '@interoffice/shared';

/**
 * Los ajustes de «Configuración» que rigen ahora (ADR-042), leídos de la tabla `Ajuste` en cada
 * trabajo: el worker no guarda copia. Sin fila, o con un valor fuera de sus topes, el original.
 */
export async function leerAjustes<G extends GrupoAjustes>(
  bd: Pick<ClientePrisma, 'ajuste'>,
  grupo: G,
): Promise<ValoresAjustes<G>> {
  const fila = await bd.ajuste.findUnique({ where: { clave: grupo }, select: { valor: true } });
  return valoresVigentes(grupo, fila?.valor ?? null);
}

/** A quién más llega un correo, además de quien lo recibe siempre (ADR-050). */
export async function leerDestinos(
  bd: Pick<ClientePrisma, 'ajuste'>,
  id: IdCorreo,
): Promise<DestinosCorreo> {
  const fila = await bd.ajuste.findUnique({
    where: { clave: `destinos.${id}` },
    select: { valor: true },
  });
  return destinosVigentes(id, fila?.valor ?? null);
}

/** El texto vigente de un correo editable. */
export async function leerCorreo(
  bd: Pick<ClientePrisma, 'ajuste'>,
  id: IdCorreo,
): Promise<TextoCorreo> {
  const fila = await bd.ajuste.findUnique({
    where: { clave: `correo.${id}` },
    select: { valor: true },
  });
  return textoVigente(id, fila?.valor ?? null);
}
