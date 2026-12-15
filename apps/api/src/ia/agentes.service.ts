import { Inject, Injectable } from '@nestjs/common';
import { AgenteIA, type ClientePrisma, Prisma, type ProveedorIA } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { traducirErrorBd } from '../comun/bd.js';
import { PRISMA } from '../configuracion.js';
import { ClavesService } from './claves.service.js';
import { bloquearAgente } from './candado.js';

/** Los agentes, en el orden de docs/04 §1. */
export const AGENTES = Object.values(AgenteIA);

export interface DatosAgente {
  proveedor: ProveedorIA;
  modelo: string;
  /** De 0 a 2, con dos decimales. */
  temperatura: number;
  maxTokens: number;
  /** Modelo de respaldo del gateway (tarea 5.1), o `null`. */
  respaldo: { proveedor: ProveedorIA; modelo: string } | null;
}

const CAMPOS = {
  id: true,
  agente: true,
  proveedor: true,
  modelo: true,
  temperatura: true,
  maxTokens: true,
  proveedorRespaldo: true,
  modeloRespaldo: true,
  promptVersionId: true,
  updatedAt: true,
} as const;

/** La temperatura como número (en la BD es `Decimal(3,2)`). */
function conTemperatura<T extends { temperatura: Prisma.Decimal }>(fila: T) {
  return { ...fila, temperatura: fila.temperatura.toNumber() };
}

/**
 * Modelo y parámetros de cada agente (tarea 4.4, docs/04 §2). El modelo no se fija en el
 * código: lo elige el admin con el nombre que da el proveedor. La versión del prompt que usa
 * es siempre la ACTIVA del agente: se toma al guardar y la mueve `PromptsService.activar`.
 */
@Injectable()
export class AgentesService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(ClavesService) private readonly claves: ClavesService,
  ) {}

  /** Los seis agentes, configurados o no, con su prompt activo y si su proveedor tiene clave. */
  async listar() {
    const [configs, activas, conClave] = await Promise.all([
      this.bd.agentConfig.findMany({ select: CAMPOS }),
      this.bd.promptVersion.findMany({
        where: { estado: 'ACTIVA' },
        select: { id: true, agente: true, version: true, createdAt: true },
      }),
      this.claves.proveedoresConClave(),
    ]);
    return {
      filas: AGENTES.map((agente) => {
        const config = configs.find((fila) => fila.agente === agente);
        const activa = activas.find((fila) => fila.agente === agente);
        return {
          agente,
          config: config ? conTemperatura(config) : null,
          promptActivo: activa
            ? { id: activa.id, version: activa.version, createdAt: activa.createdAt }
            : null,
          proveedorConClave: config ? conClave.has(config.proveedor) : false,
        };
      }),
    };
  }

  /** Crea o cambia la configuración del agente y la ata a su prompt activo. */
  async configurar(
    agente: AgenteIA,
    datos: DatosAgente,
    actor: Actor,
    exigirReautenticacion: () => void,
  ) {
    const temperatura = new Prisma.Decimal(datos.temperatura).toDecimalPlaces(2);
    try {
      return await this.bd.$transaction(async (tx) => {
        // El mismo candado que `PromptsService.activar`: el prompt que se ata aquí no puede
        // quedar archivado por una activación que se cruce.
        await bloquearAgente(tx, agente);
        const antes = await tx.agentConfig.findUnique({ where: { agente }, select: CAMPOS });
        if (
          !antes ||
          antes.proveedor !== datos.proveedor ||
          antes.modelo !== datos.modelo ||
          datos.maxTokens > antes.maxTokens ||
          (datos.respaldo !== null &&
            (antes.proveedorRespaldo !== datos.respaldo.proveedor ||
              antes.modeloRespaldo !== datos.respaldo.modelo))
        ) {
          exigirReautenticacion();
        }
        const activa = await tx.promptVersion.findFirst({
          where: { agente, estado: 'ACTIVA' },
          select: { id: true },
        });
        const valores = {
          proveedor: datos.proveedor,
          modelo: datos.modelo,
          temperatura,
          maxTokens: datos.maxTokens,
          proveedorRespaldo: datos.respaldo?.proveedor ?? null,
          modeloRespaldo: datos.respaldo?.modelo ?? null,
          promptVersionId: activa?.id ?? null,
        };
        const despues = await tx.agentConfig.upsert({
          where: { agente },
          create: { agente, ...valores },
          update: valores,
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: antes ? 'agente_ia.editado' : 'agente_ia.configurado',
            entidad: 'AgentConfig',
            entidadId: despues.id,
            antes,
            despues,
          },
          tx,
        );
        return conTemperatura(despues);
      });
    } catch (error) {
      // Dos configuraciones a la vez de un agente nuevo: el `agente` único deja pasar una.
      traducirErrorBd(error, {
        duplicado: 'Otro cambio de este agente se guardó al mismo tiempo. Revise y repita.',
      });
    }
  }
}
