/**
 * Plan de una importación de clientes (ADR-009 §5, context/12 B29).
 *
 * - Se identifican por tipo y número de documento. Uno que no existe se crea (`IMPORTACION`);
 *   uno que existe se actualiza con lo del archivo, y si estaba desactivado se reactiva.
 * - En reemplazo, los activos que no vienen en el archivo se desactivan (no se suprimen).
 * - Cambiar la lista o el correo, o desactivar, cierra sus sesiones (como el CRUD): la lista
 *   y el correo del OTP viven en la sesión.
 * - Los cambios de la vista previa no llevan nombre, documento ni correo en claro. Un cambio de
 *   correo muestra el de antes y el de después enmascarados, y el resumen cuenta cuántos hay:
 *   el correo recibe el OTP de la lista 2 (auditoría de la 3.5).
 */
import type { FilaCliente } from '@interoffice/importacion';
import {
  enmascararCorreo,
  enmascararDocumento,
  type CambioImportacion,
  type ProblemaImportacion,
} from '@interoffice/shared';
import { resumenVacio, type Plan } from './plan.js';

export type ModoPlan = 'UPSERT' | 'REEMPLAZO';

/** Un cliente de la BD, con lo que la importación compara. */
export interface ClienteBd {
  id: string;
  tipo: FilaCliente['tipo'];
  tipoDoc: FilaCliente['tipoDoc'];
  documento: string;
  dv: number | null;
  nombre: string;
  email: string;
  priceListId: string;
  activo: boolean;
}

/** Lo que se escribe de un cliente. */
interface DatosCliente {
  tipo: FilaCliente['tipo'];
  dv: number | null;
  nombre: string;
  email: string;
  priceListId: string;
}

export type OperacionCliente =
  | ({
      op: 'crear';
      fila: number;
      tipoDoc: FilaCliente['tipoDoc'];
      documento: string;
    } & DatosCliente)
  | ({
      op: 'actualizar';
      fila: number;
      id: string;
      /** Para la auditoría: los campos permitidos de antes. */
      antes: { tipo: string; priceListId: string; activo: boolean };
      correoCambiado: boolean;
      cierraSesiones: boolean;
    } & DatosCliente)
  | { op: 'desactivar'; id: string; antes: { tipo: string; priceListId: string } };

const clave = (tipoDoc: string, documento: string) => `${tipoDoc}:${documento}`;

const etiqueta = (c: { tipoDoc: string; documento: string; email: string }) =>
  `${c.tipoDoc} ${enmascararDocumento(c.documento)} · ${enmascararCorreo(c.email)}`;

/**
 * @param existentes Los clientes de la BD con el documento de alguna fila y, en reemplazo,
 *   además todos los activos.
 * @param listas Id de cada lista por su número.
 */
export function planClientes(
  filas: readonly FilaCliente[],
  existentes: readonly ClienteBd[],
  listas: ReadonlyMap<number, string>,
  modo: ModoPlan,
): Plan<OperacionCliente> {
  const numeroDeLista = new Map([...listas].map(([numero, id]) => [id, numero]));
  const porClave = new Map(existentes.map((c) => [clave(c.tipoDoc, c.documento), c]));
  const operaciones: OperacionCliente[] = [];
  const cambios: CambioImportacion[] = [];
  const errores: ProblemaImportacion[] = [];
  const resumen = { ...resumenVacio(filas.length), correosCambiados: 0 };
  const enArchivo = new Set<string>();

  for (const f of filas) {
    enArchivo.add(clave(f.tipoDoc, f.documento));
    const priceListId = listas.get(f.lista);
    if (priceListId === undefined) {
      errores.push({ fila: f.fila, mensaje: `No existe la lista ${f.lista}.` });
      continue;
    }
    const datos: DatosCliente = {
      tipo: f.tipo,
      dv: f.dv,
      nombre: f.nombre,
      email: f.correo,
      priceListId,
    };
    const actual = porClave.get(clave(f.tipoDoc, f.documento));
    if (!actual) {
      operaciones.push({
        op: 'crear',
        fila: f.fila,
        tipoDoc: f.tipoDoc,
        documento: f.documento,
        ...datos,
      });
      cambios.push({
        fila: f.fila,
        accion: 'nuevo',
        id: null,
        etiqueta: etiqueta({ ...f, email: f.correo }),
        campos: {},
      });
      resumen.nuevos++;
      continue;
    }
    const campos: CambioImportacion['campos'] = {};
    if (actual.tipo !== f.tipo) campos.tipo = { antes: actual.tipo, despues: f.tipo };
    if (actual.dv !== f.dv) campos.dv = null;
    if (actual.nombre !== f.nombre) campos.nombre = null;
    const correoCambiado = actual.email !== f.correo;
    if (correoCambiado) {
      campos.correo = {
        antes: enmascararCorreo(actual.email),
        despues: enmascararCorreo(f.correo),
      };
      resumen.correosCambiados++;
    }
    if (actual.priceListId !== priceListId) {
      campos.lista = { antes: numeroDeLista.get(actual.priceListId) ?? null, despues: f.lista };
    }
    if (!actual.activo) campos.activo = { antes: false, despues: true };
    if (Object.keys(campos).length === 0) {
      resumen.sinCambios++;
      continue;
    }
    operaciones.push({
      op: 'actualizar',
      fila: f.fila,
      id: actual.id,
      antes: { tipo: actual.tipo, priceListId: actual.priceListId, activo: actual.activo },
      correoCambiado,
      cierraSesiones: actual.priceListId !== priceListId || correoCambiado,
      ...datos,
    });
    cambios.push({
      fila: f.fila,
      accion: 'modificado',
      id: actual.id,
      etiqueta: etiqueta({ ...f, email: f.correo }),
      campos,
    });
    resumen.modificados++;
  }

  if (modo === 'REEMPLAZO') {
    const fuera = existentes
      .filter((c) => c.activo && !enArchivo.has(clave(c.tipoDoc, c.documento)))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const c of fuera) {
      operaciones.push({
        op: 'desactivar',
        id: c.id,
        antes: { tipo: c.tipo, priceListId: c.priceListId },
      });
      cambios.push({
        fila: null,
        accion: 'quitado',
        id: c.id,
        etiqueta: etiqueta(c),
        campos: { activo: { antes: true, despues: false } },
      });
      resumen.quitados++;
    }
  }
  return { operaciones, resumen, cambios, errores, avisos: [] };
}
