import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import {
  COLA_AVISO_COPIA_COMERCIAL,
  enmascararCorreo,
  type TrabajoAvisoCopiaComercial,
} from '@interoffice/shared';
import type { Actor } from '../auth-admin/guardia.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { ENCOLADOR, type Encolador } from '../cola/cola.js';
import { PRISMA } from '../configuracion.js';

/** Llave del bloqueo de Postgres que ordena dos cambios de los ajustes de comercial a la vez. */
const BLOQUEO_COMERCIAL = 4_005_002;

/** Lo que ve y cambia el panel. */
export interface AjustesComercial {
  /** Recibe una copia oculta de cada cotización enviada; `null`: nadie la recibe. */
  correoCopiaCotizaciones: string | null;
  updatedAt: Date | null;
}

/**
 * Ajustes de comercial que cambia el admin (context/12 B4): por ahora, el correo que recibe
 * copia de cada cotización. Una sola fila; sin ella, nadie recibe copia.
 */
@Injectable()
export class ComercialService {
  private readonly registro = new Logger(ComercialService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(ENCOLADOR) private readonly cola: Encolador,
  ) {}

  async ver(): Promise<AjustesComercial> {
    const fila = await this.bd.salesConfig.findUnique({ where: { id: 1 } });
    return {
      correoCopiaCotizaciones: fila?.correoCopiaCotiza ?? null,
      updatedAt: fila?.updatedAt ?? null,
    };
  }

  async guardar(correo: string | null, actor: Actor): Promise<AjustesComercial> {
    const { ajustes, aviso } = await this.bd.$transaction(async (tx) => {
      // Dos cambios a la vez se ordenan: cada auditoría lleva el «antes» que de verdad
      // sobrescribió, y la primera creación no choca con otra (P2002).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_COMERCIAL})`;
      const antes = await tx.salesConfig.findUnique({ where: { id: 1 } });
      // Sin cambio no se escribe ni se audita ni se avisa: guardar dos veces es lo mismo.
      if ((antes?.correoCopiaCotiza ?? null) === correo) {
        return {
          ajustes: {
            correoCopiaCotizaciones: antes?.correoCopiaCotiza ?? null,
            updatedAt: antes?.updatedAt ?? null,
          },
          aviso: null,
        };
      }
      const guardado = await tx.salesConfig.upsert({
        where: { id: 1 },
        create: { id: 1, correoCopiaCotiza: correo },
        update: { correoCopiaCotiza: correo },
      });
      const mascara = (valor: string | null) => (valor === null ? null : enmascararCorreo(valor));
      const foto = (valor: string | null) => ({ copia: mascara(valor) });
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: antes ? 'ajustes_comercial.cambiados' : 'ajustes_comercial.creados',
          entidad: 'SalesConfig',
          entidadId: '1',
          antes: antes ? foto(antes.correoCopiaCotiza) : null,
          despues: foto(guardado.correoCopiaCotiza),
          ip: actor.ip,
        },
        tx,
      );
      const previo = antes?.correoCopiaCotiza ?? null;
      const aviso: TrabajoAvisoCopiaComercial | null =
        previo === guardado.correoCopiaCotiza
          ? null
          : { antes: mascara(previo), despues: mascara(guardado.correoCopiaCotiza) };
      return {
        ajustes: {
          correoCopiaCotizaciones: guardado.correoCopiaCotiza,
          updatedAt: guardado.updatedAt,
        },
        aviso,
      };
    });
    if (aviso) {
      // Los admins se enteran aunque no miren la auditoría: con una sesión robada, alguien
      // podría ponerse de copia de cada cotización (docs/03 §30). El cambio ya quedó guardado
      // y auditado: si la cola no responde, se deja en el log y no se deshace.
      await this.cola.enviar(COLA_AVISO_COPIA_COMERCIAL, aviso).catch((error: unknown) => {
        const tipo = error instanceof Error ? error.name : typeof error;
        this.registro.error(`No se pudo encolar el aviso del cambio de la copia (${tipo}).`);
      });
    }
    return ajustes;
  }
}
