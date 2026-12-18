import { readFileSync } from 'node:fs';
import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma, ProveedorIA } from '@interoffice/db';
import { problemaCredencial, TABLA_FACTURACION, ultimos4Credencial } from '@interoffice/shared';
import { cerrarSobre } from '@interoffice/shared/sobre-costos';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { ErrorApi } from '../comun/error-api.js';
import { ENTORNO, PRISMA } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { OPCIONES_GASTO, type OpcionesGasto } from './gasto.service.js';

/** «Leer ahora» no se repite antes de esto: cada lectura relee 35 días en la cuenta. */
export const ESPERA_LEER_AHORA_MS = 2 * 60_000;
/** Cuánto se guarda en memoria la llave pública leída del archivo. */
const VIGENCIA_LLAVE_MS = 60_000;

/**
 * La conexión del gasto real de cada proveedor desde el panel (ADR-047). La credencial se cifra
 * aquí con la llave pública de `worker-costos` y se guarda así: la API no la puede volver a leer
 * (no tiene la privada). Las respuestas y la auditoría solo llevan sus últimos 4.
 */
@Injectable()
export class ConexionCostosService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(OPCIONES_GASTO) private readonly opciones: OpcionesGasto,
  ) {}

  private llaveEnMemoria: { pem: string | null; hasta: number } | null = null;

  /** La llave pública, o `null` si el servidor todavía no la tiene. */
  llavePublica(): string | null {
    if (this.opciones.llavePublicaCostos) return this.opciones.llavePublicaCostos();
    const ahora = this.opciones.ahora().getTime();
    if (this.llaveEnMemoria && this.llaveEnMemoria.hasta > ahora) return this.llaveEnMemoria.pem;
    const pem = this.leerLlave();
    this.llaveEnMemoria = { pem, hasta: ahora + VIGENCIA_LLAVE_MS };
    return pem;
  }

  private leerLlave(): string | null {
    const ruta = this.entorno.COSTOS_LLAVE_PUBLICA_FILE;
    if (!ruta) return null;
    try {
      const pem = readFileSync(ruta, 'utf8');
      return pem.length < 10_000 && pem.includes('PUBLIC KEY') ? pem : null;
    } catch {
      return null;
    }
  }

  /**
   * Google: cambiar solo el nombre de la tabla, sin volver a pegar la cuenta de servicio (la guía
   * pide borrar el archivo). La tabla no es secreta y el lector la vuelve a validar.
   */
  private async cambiarTabla(tabla: string, actor: Actor) {
    const nueva = tabla.trim();
    if (!TABLA_FACTURACION.test(nueva)) {
      throw new ErrorApi(
        400,
        'credencial_invalida',
        'Escriba la tabla como proyecto.conjunto.gcp_billing_export_v1_…, tal como la muestra BigQuery.',
      );
    }
    const ahora = this.opciones.ahora();
    return this.bd.$transaction(async (tx) => {
      const antes = await tx.credencialCosto.findUnique({
        where: { proveedor: 'GOOGLE' },
        select: { ultimos4: true, tabla: true },
      });
      if (!antes)
        throw new ErrorApi(400, 'credencial_invalida', 'Pegue el contenido del archivo .json.');
      await tx.credencialCosto.update({
        where: { proveedor: 'GOOGLE' },
        data: { tabla: nueva, actualizadoPorId: actor.actorId },
      });
      await tx.lecturaCosto.upsert({
        where: { proveedor: 'GOOGLE' },
        create: { proveedor: 'GOOGLE', pedidoAt: ahora },
        update: { pedidoAt: ahora, error: null, errorAt: null },
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'costo_ia.tabla_cambiada',
          entidad: 'CredencialCosto',
          entidadId: 'GOOGLE',
          antes,
          despues: { ultimos4: antes.ultimos4, tabla: nueva },
        },
        tx,
      );
      return { proveedor: 'GOOGLE' as const, ultimos4: antes.ultimos4, tabla: nueva };
    });
  }

  async conectar(proveedor: ProveedorIA, texto: string, tabla: string | null, actor: Actor) {
    if (proveedor === 'GOOGLE' && texto.trim() === '' && tabla) {
      return this.cambiarTabla(tabla, actor);
    }
    const problema = problemaCredencial(proveedor, texto, tabla);
    if (problema) throw new ErrorApi(400, 'credencial_invalida', problema);
    const llave = this.llavePublica();
    if (!llave) {
      throw new ErrorApi(
        503,
        'conexion_no_lista',
        'El servidor todavía no puede guardar claves del gasto real. Hace falta desplegar la versión que lo trae.',
      );
    }
    const limpio = texto.trim();
    const sobre = cerrarSobre(llave, proveedor, limpio);
    const ultimos4 = ultimos4Credencial(proveedor, limpio);
    const tablaFinal = proveedor === 'GOOGLE' ? (tabla ?? '').trim() : null;
    const ahora = this.opciones.ahora();
    return this.bd.$transaction(async (tx) => {
      const antes = await tx.credencialCosto.findUnique({
        where: { proveedor },
        select: { ultimos4: true, tabla: true },
      });
      await tx.credencialCosto.upsert({
        where: { proveedor },
        create: { proveedor, sobre, ultimos4, tabla: tablaFinal, actualizadoPorId: actor.actorId },
        update: { sobre, ultimos4, tabla: tablaFinal, actualizadoPorId: actor.actorId },
      });
      // Que el lector la pruebe ya, y que no quede a la vista el error de la clave anterior.
      await tx.lecturaCosto.upsert({
        where: { proveedor },
        create: { proveedor, pedidoAt: ahora },
        update: { pedidoAt: ahora, error: null, errorAt: null },
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: antes ? 'costo_ia.credencial_cambiada' : 'costo_ia.conectado',
          entidad: 'CredencialCosto',
          entidadId: proveedor,
          antes,
          despues: { ultimos4, tabla: tablaFinal },
        },
        tx,
      );
      return { proveedor, ultimos4, tabla: tablaFinal };
    });
  }

  /** Quita la credencial. Lo ya leído se queda: es lo que cobró el proveedor. */
  async desconectar(proveedor: ProveedorIA, actor: Actor): Promise<void> {
    await this.bd.$transaction(async (tx) => {
      const antes = await tx.credencialCosto.findUnique({
        where: { proveedor },
        select: { ultimos4: true, tabla: true },
      });
      if (!antes) throw new ErrorApi(404, 'no_conectado', 'Ese proveedor no está conectado.');
      await tx.credencialCosto.delete({ where: { proveedor } });
      await tx.lecturaCosto.updateMany({
        where: { proveedor },
        data: { pedidoAt: null, error: null, errorAt: null },
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'costo_ia.desconectado',
          entidad: 'CredencialCosto',
          entidadId: proveedor,
          antes,
          despues: null,
        },
        tx,
      );
    });
  }

  /** Pide una lectura ya; el lector la atiende en su próxima vuelta (cada minuto). */
  async leerAhora(proveedor: ProveedorIA): Promise<{ pedidoAt: Date }> {
    const conectado = await this.bd.credencialCosto.findUnique({
      where: { proveedor },
      select: { proveedor: true },
    });
    if (!conectado) throw new ErrorApi(404, 'no_conectado', 'Ese proveedor no está conectado.');
    const ahora = this.opciones.ahora();
    const antes = new Date(ahora.getTime() - ESPERA_LEER_AHORA_MS);
    // Una sola sentencia: dos clics a la vez no piden dos lecturas.
    const pedidos = await this.bd.$executeRaw`
      INSERT INTO "LecturaCosto" ("proveedor", "pedidoAt") VALUES (${proveedor}::"ProveedorIA", ${ahora})
      ON CONFLICT ("proveedor") DO UPDATE SET "pedidoAt" = EXCLUDED."pedidoAt"
      WHERE ("LecturaCosto"."pedidoAt" IS NULL OR "LecturaCosto"."pedidoAt" < ${antes})
        AND ("LecturaCosto"."leidoAt" IS NULL OR "LecturaCosto"."leidoAt" < ${antes})`;
    if (pedidos === 0) {
      throw new ErrorApi(
        429,
        'lectura_reciente',
        'Se leyó o se pidió hace menos de 2 minutos. Espere un momento.',
      );
    }
    return { pedidoAt: ahora };
  }
}
