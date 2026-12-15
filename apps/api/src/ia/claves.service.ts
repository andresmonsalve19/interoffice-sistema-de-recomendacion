import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma, ProveedorIA } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { cifrar, descifrar } from '../comun/cifrado.js';
import { ENTORNO, PRISMA } from '../configuracion.js';
import type { Entorno } from '../entorno.js';

/** Datos asociados del cifrado (AAD): la clave de una fila no se descifra en otra. */
export const contextoClave = (id: string) => `AIProviderConfig:apiKeyEnc:${id}`;

/** Lo que se muestra de una clave: nunca la clave, ni cifrada ni en claro. */
const CAMPOS = {
  id: true,
  proveedor: true,
  last4: true,
  keyVersion: true,
  activo: true,
  createdAt: true,
  creadaPor: { select: { nombre: true } },
} as const;

/** Lo que guarda la fila de una clave quitada o reemplazada: nada que se pueda descifrar. */
const SIN_CLAVE = new Uint8Array(0);

const NO_EXISTE = 'La clave no existe o ya se quitó.';

/**
 * Claves de los proveedores de IA (tarea 4.4, docs/03 §2 y §20). Se cifran con la MASTER_KEY
 * (AES-256-GCM, contexto `AIProviderConfig:apiKeyEnc:<id>`) y del panel solo se ven sus
 * últimos 4 caracteres. Una clave reemplazada o quitada se borra de la fila (queda vacía): el
 * historial dice quién la registró y cuándo, pero no guarda claves viejas que se puedan
 * descifrar si un día se filtra la base. Una sola activa por proveedor (índice único parcial).
 */
@Injectable()
export class ClavesService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  /** Las claves activas y las 20 últimas quitadas o reemplazadas, sin el dato cifrado. */
  async listar() {
    const [activas, anteriores] = await Promise.all([
      this.bd.aIProviderConfig.findMany({
        where: { activo: true },
        orderBy: { proveedor: 'asc' },
        select: CAMPOS,
      }),
      this.bd.aIProviderConfig.findMany({
        where: { activo: false },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: { ...CAMPOS, updatedAt: true },
      }),
    ]);
    const fila = ({ creadaPor, keyVersion, ...resto }: (typeof activas)[number]) => ({
      ...resto,
      creadaPor: creadaPor.nombre,
      // Cifrada con otra versión de la llave maestra: el gateway no la puede usar.
      requiereVolverAGuardar: keyVersion !== this.entorno.MASTER_KEY_VERSION,
    });
    return {
      activas: activas.map(fila),
      anteriores: anteriores.map(({ updatedAt, ...resto }) => ({
        ...fila(resto),
        quitadaEn: updatedAt,
      })),
    };
  }

  /**
   * Registra la clave de un proveedor; si ya tenía una, la reemplaza en la misma transacción.
   * El id se genera antes para atar el cifrado a la fila (AAD).
   */
  async registrar(proveedor: ProveedorIA, clave: string, actor: Actor) {
    const id = randomUUID();
    const enClaro = Buffer.from(clave, 'utf8');
    const cifrada = cifrar(this.entorno.MASTER_KEY, enClaro, contextoClave(id));
    enClaro.fill(0);
    const last4 = clave.slice(-4);
    try {
      return await this.bd.$transaction(async (tx) => {
        const anterior = await tx.aIProviderConfig.findFirst({
          where: { proveedor, activo: true },
          select: { id: true, proveedor: true, last4: true, keyVersion: true, activo: true },
        });
        // Solo si sigue activa: un `quitar` que se cruce ya la auditó.
        const { count } = anterior
          ? await tx.aIProviderConfig.updateMany({
              where: { id: anterior.id, activo: true },
              data: { activo: false, apiKeyEnc: SIN_CLAVE },
            })
          : { count: 0 };
        if (anterior && count > 0) {
          await this.auditoria.registrarCambio(
            {
              ...actor,
              accion: 'clave_ia.reemplazada',
              entidad: 'AIProviderConfig',
              entidadId: anterior.id,
              antes: anterior,
              despues: { activo: false },
            },
            tx,
          );
        }
        const nueva = await tx.aIProviderConfig.create({
          data: {
            id,
            proveedor,
            apiKeyEnc: new Uint8Array(cifrada),
            keyVersion: this.entorno.MASTER_KEY_VERSION,
            last4,
            createdById: actor.actorId,
          },
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'clave_ia.registrada',
            entidad: 'AIProviderConfig',
            entidadId: nueva.id,
            antes: null,
            despues: nueva,
          },
          tx,
        );
        const { creadaPor, keyVersion, ...resto } = nueva;
        return {
          ...resto,
          creadaPor: creadaPor.nombre,
          requiereVolverAGuardar: keyVersion !== this.entorno.MASTER_KEY_VERSION,
        };
      });
    } catch (error) {
      // Dos registros a la vez para el mismo proveedor: el índice único deja pasar uno.
      traducirErrorBd(error, {
        duplicado: 'Otra clave de este proveedor se registró al mismo tiempo. Intente de nuevo.',
      });
    }
  }

  /** Quita la clave activa de un proveedor: la IA deja de usarlo hasta que se registre otra. */
  async quitar(id: string, actor: Actor): Promise<void> {
    await this.bd.$transaction(async (tx) => {
      const actual = await tx.aIProviderConfig.findFirst({
        where: { id, activo: true },
        select: { id: true, proveedor: true, last4: true, keyVersion: true, activo: true },
      });
      if (!actual) throw noEncontrado(NO_EXISTE);
      const { count } = await tx.aIProviderConfig.updateMany({
        where: { id, activo: true },
        data: { activo: false, apiKeyEnc: SIN_CLAVE },
      });
      if (count === 0) throw noEncontrado(NO_EXISTE);
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'clave_ia.quitada',
          entidad: 'AIProviderConfig',
          entidadId: id,
          antes: actual,
          despues: { activo: false },
        },
        tx,
      );
    });
  }

  /**
   * Los proveedores con una clave activa que el gateway puede usar (cifrada con la versión
   * vigente de la llave maestra), para avisar en el panel qué agente no tiene.
   */
  async proveedoresConClave(): Promise<Set<ProveedorIA>> {
    const filas = await this.bd.aIProviderConfig.findMany({
      where: { activo: true, keyVersion: this.entorno.MASTER_KEY_VERSION },
      select: { proveedor: true },
    });
    return new Set(filas.map((fila) => fila.proveedor));
  }

  /**
   * La clave en claro del proveedor, o `null` si no tiene una activa. Solo la usa el gateway
   * de IA del servidor (fase 5): nunca va a una respuesta HTTP ni a un log. Si la clave se
   * cifró con otra versión de la MASTER_KEY, falla: hay que registrarla de nuevo (rotación,
   * docs/03 §20).
   */
  async claveActiva(proveedor: ProveedorIA): Promise<string | null> {
    const fila = await this.bd.aIProviderConfig.findFirst({
      where: { proveedor, activo: true },
      select: { id: true, apiKeyEnc: true, keyVersion: true },
    });
    if (!fila) return null;
    if (fila.keyVersion !== this.entorno.MASTER_KEY_VERSION) {
      throw new Error(
        `La clave de ${proveedor} se cifró con otra versión de la llave maestra; regístrela de nuevo.`,
      );
    }
    const enClaro = descifrar(this.entorno.MASTER_KEY, fila.apiKeyEnc, contextoClave(fila.id));
    try {
      return enClaro.toString('utf8');
    } finally {
      // El texto queda donde lo necesita el SDK; la copia en el buffer no se queda en memoria.
      enClaro.fill(0);
    }
  }
}
