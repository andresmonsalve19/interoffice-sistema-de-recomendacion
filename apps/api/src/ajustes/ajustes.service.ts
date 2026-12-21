import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma, type ClientePrisma } from '@interoffice/db';
import {
  type AsesorComercial,
  CAMPOS_AVISO_CONTACTO,
  type CampoAvisoContacto,
  COLA_AVISO_COPIA_COMERCIAL,
  type DestinosCorreo,
  destinosVigentes,
  enmascararCorreo,
  GRUPOS_AJUSTES,
  type GrupoAjustes,
  type IdCorreo,
  IDS_CORREOS,
  NOMBRES_GRUPOS,
  type TextoCorreo,
  textoOriginal,
  textoVigente,
  valoresOriginales,
  valoresVigentes,
  type TrabajoAvisoAjustes,
  type ValoresAjustes,
} from '@interoffice/shared';
import type { Actor } from '../auth-admin/guardia.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { ENCOLADOR, type Encolador } from '../cola/cola.js';
import { ErrorApi } from '../comun/error-api.js';
import { ENTORNO, PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { Entorno } from '../entorno.js';

/** Cuánto vale lo leído antes de volver a la BD: un cambio rige en todos lados en ese tiempo. */
export const VIGENCIA_CACHE_AJUSTES_MS = 15_000;

/** Llave del bloqueo de Postgres que ordena dos guardados del mismo ajuste a la vez. */
const BLOQUEO_AJUSTES = 4_005_007;

/** Los interruptores de la IA y la variable del `.env` que dice si arrancan encendidos. */
const INTERRUPTORES = {
  evaluador: 'EVALUADOR_ACTIVO',
  comentariosOptimizador: 'OPTIMIZADOR_COMENTARIOS',
  memoriaDesdeConversacion: 'MEMORIA_DESDE_CONVERSACION',
} as const;
export type InterruptorIa = keyof typeof INTERRUPTORES;

const claveCorreo = (id: IdCorreo) => `correo.${id}`;
const claveDestinos = (id: IdCorreo) => `destinos.${id}`;

/** Últimos 4 dígitos de un teléfono: la auditoría no guarda teléfonos completos. */
function enmascararTelefono(telefono: string): string {
  const digitos = telefono.replace(/\D/g, '');
  return `…${digitos.slice(-4)}`;
}

/**
 * Los ajustes de «Configuración» (etapa 7, ADR-042): los lee todo el sistema y los guarda el
 * panel con reautenticación, con el antes y el después en la auditoría. Lo leído se guarda en
 * memoria `VIGENCIA_CACHE_AJUSTES_MS`; el proceso que guarda lo olvida en el acto.
 */
@Injectable()
export class AjustesService {
  private readonly cache = new Map<string, { crudo: unknown; hasta: number }>();
  private readonly registro = new Logger(AjustesService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(ENTORNO)
    private readonly entorno: Pick<
      Entorno,
      'EVALUADOR_ACTIVO' | 'OPTIMIZADOR_COMENTARIOS' | 'MEMORIA_DESDE_CONVERSACION'
    >,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    // Sin cola (las consolas), no hay aviso: ahí no se guarda Configuración.
    @Optional() @Inject(ENCOLADOR) private readonly cola?: Encolador,
  ) {}

  /** Lo guardado, leído dentro de la transacción que ya tiene el candado (sin la caché). */
  private async crudoEn(tx: Prisma.TransactionClient, clave: string): Promise<unknown> {
    const fila = await tx.ajuste.findUnique({ where: { clave }, select: { valor: true } });
    return fila?.valor ?? null;
  }

  /**
   * Avisa a todos los admins por correo (la cola de la copia, docs/03 §30). El cambio ya quedó
   * guardado y auditado: si la cola no responde, va al log y no se deshace.
   */
  private async avisar(aviso: TrabajoAvisoAjustes) {
    await this.cola?.enviar(COLA_AVISO_COPIA_COMERCIAL, aviso).catch((error: unknown) => {
      const tipo = error instanceof Error ? error.name : typeof error;
      this.registro.error(`No se pudo encolar el aviso del cambio de Configuración (${tipo}).`);
    });
  }

  private async crudo(clave: string): Promise<unknown> {
    const ahora = this.reloj();
    const guardado = this.cache.get(clave);
    if (guardado && guardado.hasta > ahora) return guardado.crudo;
    const fila = await this.bd.ajuste.findUnique({ where: { clave }, select: { valor: true } });
    const crudo = fila?.valor ?? null;
    this.cache.set(clave, { crudo, hasta: ahora + VIGENCIA_CACHE_AJUSTES_MS });
    return crudo;
  }

  /**
   * Los originales de un grupo: en la IA, el `.env` con `si` enciende de partida. Lo que se guarda
   * en el panel manda siempre (ADR-051; hasta la 0.26, `no` en el `.env` lo impedía).
   */
  originales<G extends GrupoAjustes>(grupo: G): ValoresAjustes<G> {
    const originales = valoresOriginales(grupo);
    if (grupo !== 'ia') return originales;
    const ia = originales as ValoresAjustes<'ia'>;
    for (const [interruptor, variable] of Object.entries(INTERRUPTORES)) {
      ia[interruptor as InterruptorIa] = this.entorno[variable] === 'si';
    }
    return originales;
  }

  /** Los valores que rigen ahora. */
  async leer<G extends GrupoAjustes>(grupo: G): Promise<ValoresAjustes<G>> {
    return this.componer(grupo, await this.crudo(grupo));
  }

  private componer<G extends GrupoAjustes>(grupo: G, crudo: unknown): ValoresAjustes<G> {
    const originales = this.originales(grupo) as Record<string, unknown>;
    // Lo que no se guardó toma el original de esta instancia (el de la IA depende del `.env`).
    const base = {
      ...originales,
      ...(crudo !== null && typeof crudo === 'object' ? crudo : {}),
    };
    return valoresVigentes(grupo, base);
  }

  /** ¿Está encendida esta función de la IA? (lo que leen el evaluador, el optimizador y la memoria). */
  async encendida(interruptor: InterruptorIa): Promise<boolean> {
    return (await this.leer('ia'))[interruptor];
  }

  async leerCorreo(id: IdCorreo): Promise<{ texto: TextoCorreo; editado: boolean }> {
    const crudo = await this.crudo(claveCorreo(id));
    const texto = textoVigente(id, crudo);
    return { texto, editado: esEditado(id, texto) };
  }

  /** A quién más llega un correo, además de quien lo recibe siempre (ADR-050). */
  async leerDestinos(id: IdCorreo): Promise<DestinosCorreo> {
    return destinosVigentes(id, await this.crudo(claveDestinos(id)));
  }

  /** Lo que ve el panel de un correo: el texto, si está editado y sus destinatarios. */
  private async correoCompleto(id: IdCorreo) {
    const [correo, destinos] = await Promise.all([this.leerCorreo(id), this.leerDestinos(id)]);
    return { ...correo, destinos };
  }

  /** Todo lo que muestra «Configuración». */
  async todo() {
    const grupos = Object.fromEntries(
      await Promise.all(NOMBRES_GRUPOS.map(async (g) => [g, await this.leer(g)] as const)),
    ) as { [G in GrupoAjustes]: ValoresAjustes<G> };
    const correos = Object.fromEntries(
      await Promise.all(
        IDS_CORREOS.map(async (id) => [id, await this.correoCompleto(id)] as const),
      ),
    ) as Record<IdCorreo, { texto: TextoCorreo; editado: boolean; destinos: DestinosCorreo }>;
    return { grupos, correos };
  }

  /**
   * Guarda un grupo entero (ya validado) y devuelve los valores que rigen. Los asesores no vienen
   * en el formulario de la empresa: se guardan aparte (`guardarAsesores`) y aquí se conservan.
   */
  async guardar<G extends GrupoAjustes>(
    grupo: G,
    formulario: Partial<ValoresAjustes<G>>,
    actor: Actor,
  ): Promise<ValoresAjustes<G>> {
    const { antes, valores } = await this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_AJUSTES})`;
      // El «antes» de la auditoría, leído con el candado: el de verdad aunque guarden dos a la vez.
      const antes = this.componer(grupo, await this.crudoEn(tx, grupo));
      const valores: ValoresAjustes<G> = { ...antes, ...formulario };
      await tx.ajuste.upsert({
        where: { clave: grupo },
        create: {
          clave: grupo,
          valor: valores as unknown as Prisma.InputJsonObject,
          updatedPorId: actor.actorId,
        },
        update: {
          valor: valores as unknown as Prisma.InputJsonObject,
          updatedPorId: actor.actorId,
        },
      });
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: 'ajustes.cambiados',
          entidad: 'Ajuste',
          entidadId: grupo,
          antes: paraAuditoria(grupo, antes),
          despues: paraAuditoria(grupo, valores),
          ip: actor.ip,
        },
        tx,
      );
      return { antes, valores };
    });
    this.cache.delete(grupo);
    if (grupo === 'empresa') {
      const previo = antes as ValoresAjustes<'empresa'>;
      const nuevo = valores as ValoresAjustes<'empresa'>;
      const campos = (Object.keys(CAMPOS_AVISO_CONTACTO) as CampoAvisoContacto[]).filter(
        (campo) => campo !== 'asesores' && (previo[campo] ?? null) !== (nuevo[campo] ?? null),
      );
      if (campos.length > 0) await this.avisar({ cambio: 'contacto', campos });
    }
    return this.leer(grupo);
  }

  /**
   * Guarda la lista de asesores comerciales (ya validada, ADR-051). Con una sesión robada alguien
   * podría desviar a los clientes a su teléfono: se audita y se avisa a todos los admins.
   * `vista` es la lista que se editó: si otra persona la cambió en el medio, 409.
   */
  async guardarAsesores(
    vista: readonly AsesorComercial[],
    asesores: readonly AsesorComercial[],
    actor: Actor,
  ): Promise<AsesorComercial[]> {
    const cambio = await this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_AJUSTES})`;
      const antes = this.componer('empresa', await this.crudoEn(tx, 'empresa'));
      if (!mismosAsesores(antes.asesores, vista)) {
        throw new ErrorApi(
          409,
          'asesores_desactualizados',
          'Otra persona cambió la lista de asesores. Recargue la página para verla antes de cambiarla.',
        );
      }
      if (mismosAsesores(antes.asesores, asesores)) return false;
      const valor = {
        ...antes,
        asesores: asesores.map(({ nombre, telefono }) => ({ nombre, telefono })),
      } as unknown as Prisma.InputJsonObject;
      await tx.ajuste.upsert({
        where: { clave: 'empresa' },
        create: { clave: 'empresa', valor, updatedPorId: actor.actorId },
        update: { valor, updatedPorId: actor.actorId },
      });
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: 'ajustes.asesores_cambiados',
          entidad: 'Ajuste',
          entidadId: 'empresa',
          antes: { asesores: asesoresParaAuditoria(antes.asesores) },
          despues: { asesores: asesoresParaAuditoria(asesores) },
          ip: actor.ip,
        },
        tx,
      );
      return true;
    });
    this.cache.delete('empresa');
    if (cambio) await this.avisar({ cambio: 'contacto', campos: ['asesores'] });
    return (await this.leer('empresa')).asesores;
  }

  /** Guarda el texto de un correo (ya revisado con `problemasCorreo`). */
  async guardarCorreo(id: IdCorreo, texto: TextoCorreo, actor: Actor) {
    const clave = claveCorreo(id);
    await this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_AJUSTES})`;
      const antes = textoVigente(id, await this.crudoEn(tx, clave));
      const valor = { asuntos: texto.asuntos, cuerpo: texto.cuerpo };
      await tx.ajuste.upsert({
        where: { clave },
        create: { clave, valor, updatedPorId: actor.actorId },
        update: { valor, updatedPorId: actor.actorId },
      });
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: 'ajustes.correo_cambiado',
          entidad: 'Ajuste',
          entidadId: clave,
          antes: correoParaAuditoria(antes),
          despues: correoParaAuditoria(texto),
          ip: actor.ip,
        },
        tx,
      );
    });
    this.cache.delete(clave);
    await this.avisar({ cambio: 'correo', correo: id, restaurado: false });
    return this.leerCorreo(id);
  }

  /**
   * Guarda a quién más llega un correo (ya validado). Van aparte del texto: volver al texto
   * original no los borra. Con una sesión robada alguien podría ponerse de copia, así que el
   * cambio se audita y se avisa a todos los admins, con los correos enmascarados.
   */
  async guardarDestinos(id: IdCorreo, destinos: DestinosCorreo, actor: Actor) {
    const clave = claveDestinos(id);
    const antes = await this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_AJUSTES})`;
      const antes = destinosVigentes(id, await this.crudoEn(tx, clave));
      // Lo mismo otra vez no se escribe, ni se audita, ni se avisa.
      if (mismosDestinos(antes, destinos)) return null;
      const valor = { para: destinos.para, cc: destinos.cc, cco: destinos.cco };
      await tx.ajuste.upsert({
        where: { clave },
        create: { clave, valor, updatedPorId: actor.actorId },
        update: { valor, updatedPorId: actor.actorId },
      });
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: 'ajustes.destinatarios_cambiados',
          entidad: 'Ajuste',
          entidadId: clave,
          antes: destinosParaAuditoria(antes),
          despues: destinosParaAuditoria(destinos),
          ip: actor.ip,
        },
        tx,
      );
      return antes;
    });
    this.cache.delete(clave);
    if (antes) {
      await this.avisar({
        cambio: 'destinos',
        correo: id,
        antes: enmascararDestinos(antes),
        despues: enmascararDestinos(destinos),
      });
    }
    return this.leerDestinos(id);
  }

  /** Vuelve al texto original: borra lo guardado (así sigue al original si el sistema lo cambia). */
  async restaurarCorreo(id: IdCorreo, actor: Actor) {
    const clave = claveCorreo(id);
    const restaurado = await this.bd.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_AJUSTES})`;
      const antes = textoVigente(id, await this.crudoEn(tx, clave));
      const { count } = await tx.ajuste.deleteMany({ where: { clave } });
      if (count === 0) return false;
      await this.auditoria.registrarCambio(
        {
          actorId: actor.actorId,
          accion: 'ajustes.correo_restaurado',
          entidad: 'Ajuste',
          entidadId: clave,
          antes: correoParaAuditoria(antes),
          despues: correoParaAuditoria(textoOriginal(id)),
          ip: actor.ip,
        },
        tx,
      );
      return true;
    });
    this.cache.delete(clave);
    if (restaurado) await this.avisar({ cambio: 'correo', correo: id, restaurado: true });
    return this.leerCorreo(id);
  }
}

function mismosAsesores(a: readonly AsesorComercial[], b: readonly AsesorComercial[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => x.nombre === b[i]!.nombre && x.telefono === b[i]!.telefono)
  );
}

/**
 * «A. …3449, sin nombre …8923». Los clientes ven el nombre completo, pero la auditoría no se
 * puede suprimir (Ley 1581): va solo la inicial.
 */
function asesoresParaAuditoria(asesores: readonly AsesorComercial[]): string {
  const uno = ({ nombre, telefono }: AsesorComercial) =>
    `${nombre === null ? 'sin nombre' : `${[...nombre][0]!.toUpperCase()}.`} ${enmascararTelefono(telefono)}`;
  return asesores.map(uno).join(', ');
}

function esEditado(id: IdCorreo, texto: TextoCorreo): boolean {
  const original = textoOriginal(id);
  return (
    texto.cuerpo !== original.cuerpo || texto.asuntos.some((a, i) => a !== original.asuntos[i])
  );
}

/** Los correos y teléfonos de la empresa van enmascarados a la auditoría. */
function paraAuditoria(grupo: GrupoAjustes, valores: object): Record<string, unknown> {
  const foto: Record<string, unknown> = { ...valores };
  if (grupo !== 'empresa') return foto;
  foto['asesores'] = asesoresParaAuditoria((valores as ValoresAjustes<'empresa'>).asesores);
  const definiciones = GRUPOS_AJUSTES.empresa as Record<string, { correo?: true }>;
  for (const [campo, valor] of Object.entries(foto)) {
    if (typeof valor !== 'string') continue;
    if (definiciones[campo]?.correo) foto[campo] = enmascararCorreo(valor);
  }
  return foto;
}

function mismosDestinos(a: DestinosCorreo, b: DestinosCorreo): boolean {
  return (['para', 'cc', 'cco'] as const).every((campo) => a[campo].join() === b[campo].join());
}

function enmascararDestinos({ para, cc, cco }: DestinosCorreo): DestinosCorreo {
  return {
    para: para.map(enmascararCorreo),
    cc: cc.map(enmascararCorreo),
    cco: cco.map(enmascararCorreo),
  };
}

function destinosParaAuditoria(destinos: DestinosCorreo): Record<string, unknown> {
  const { para, cc, cco } = enmascararDestinos(destinos);
  return { para: para.join(', '), copia: cc.join(', '), copiaOculta: cco.join(', ') };
}

function correoParaAuditoria(texto: TextoCorreo): Record<string, unknown> {
  const [asunto, asunto2, asunto3] = texto.asuntos;
  return { asunto, asunto2: asunto2 ?? null, asunto3: asunto3 ?? null, cuerpo: texto.cuerpo };
}
