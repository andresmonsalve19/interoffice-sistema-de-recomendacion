import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import {
  COLA_AVISO_COPIA_COMERCIAL,
  DESFASE_COLOMBIA_MS,
  TEXTOS_LEGALES,
  type TextoLegalVigente,
  TIPOS_TEXTO_LEGAL,
  type TipoTextoLegal,
  versionNueva,
} from '@interoffice/shared';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { ErrorApi } from '../comun/error-api.js';
import { ENCOLADOR, type Encolador } from '../cola/cola.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';

/** Llave del bloqueo de Postgres que ordena dos publicaciones a la vez. */
const BLOQUEO_TEXTOS = 4_005_008;

/** La última publicada; dos del mismo instante, por id (uuid v7, en orden). */
const ULTIMA = [{ createdAt: 'desc' }, { id: 'desc' }] as const;

/**
 * Los textos legales (ADR-051): la autorización de datos, la casilla del seguimiento comercial y
 * la política. Cada cambio es una versión nueva que no se modifica ni se borra (trigger): es la
 * prueba de lo que aceptó cada cliente. Se leen sin caché: quien se registra acepta el texto que
 * rige en ese momento.
 */
@Injectable()
export class TextosLegalesService {
  private readonly registro = new Logger(TextosLegalesService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Optional() @Inject(ENCOLADOR) private readonly cola?: Encolador,
  ) {}

  /** El texto que rige: el último publicado o, si no hay, el original del sistema. */
  async vigente(tipo: TipoTextoLegal): Promise<TextoLegalVigente> {
    const fila = await this.bd.textoLegal.findFirst({
      where: { tipo },
      orderBy: [...ULTIMA],
      select: { version: true, texto: true },
    });
    return fila ?? TEXTOS_LEGALES[tipo].original;
  }

  async vigentes(): Promise<Record<TipoTextoLegal, TextoLegalVigente>> {
    const textos = await Promise.all(
      TIPOS_TEXTO_LEGAL.map(async (tipo) => [tipo, await this.vigente(tipo)] as const),
    );
    return Object.fromEntries(textos) as Record<TipoTextoLegal, TextoLegalVigente>;
  }

  /** Todas las versiones de un texto, de la más nueva a la original, para consultarlas. */
  async versiones(tipo: TipoTextoLegal) {
    const filas = await this.bd.textoLegal.findMany({
      where: { tipo },
      orderBy: [...ULTIMA],
      select: { version: true, texto: true, createdAt: true },
      take: 200,
    });
    return { filas: [...filas, { ...TEXTOS_LEGALES[tipo].original, createdAt: null }] };
  }

  /**
   * Publica un texto nuevo. `versionVista` es la que se editó: si otra persona publicó una en el
   * medio, no se pisa sin que se lea (409).
   */
  async publicar(
    tipo: TipoTextoLegal,
    texto: string,
    versionVista: string,
    actor: Actor,
  ): Promise<TextoLegalVigente> {
    const dia = new Date(this.reloj() - DESFASE_COLOMBIA_MS).toISOString().slice(0, 10);
    const nuevo = await this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_TEXTOS})`;
      const filas = await tx.textoLegal.findMany({
        where: { tipo },
        orderBy: [...ULTIMA],
        select: { version: true, texto: true },
      });
      const { original } = TEXTOS_LEGALES[tipo];
      const antes = filas[0] ?? original;
      if (antes.version !== versionVista) {
        throw new ErrorApi(
          409,
          'texto_desactualizado',
          'Otra persona publicó una versión de este texto. Recargue la página para verla antes de cambiarlo.',
        );
      }
      if (antes.texto === texto) return null;
      const version = versionNueva(dia, [original.version, ...filas.map((f) => f.version)]);
      const creado = await tx.textoLegal.create({
        data: {
          tipo,
          version,
          texto,
          createdAt: new Date(this.reloj()),
          creadoPorId: actor.actorId,
        },
        select: { id: true, version: true, texto: true },
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'texto_legal.publicado',
          entidad: 'TextoLegal',
          // El tipo de texto: el «antes» y el «después» solo guardan lo que cambia (la versión).
          entidadId: tipo,
          antes: { version: antes.version },
          despues: { version },
        },
        tx,
      );
      return { version: creado.version, texto: creado.texto };
    });
    if (!nuevo) return this.vigente(tipo);
    await this.cola
      ?.enviar(COLA_AVISO_COPIA_COMERCIAL, { cambio: 'texto_legal', tipo, version: nuevo.version })
      .catch((error: unknown) => {
        const clase = error instanceof Error ? error.name : typeof error;
        this.registro.error(`No se pudo encolar el aviso del texto legal (${clase}).`);
      });
    return nuevo;
  }
}
