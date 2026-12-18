import { Inject, Injectable } from '@nestjs/common';
import { MODELO_EMBEDDINGS } from '@interoffice/ai';
import { type AgenteIA, type ClientePrisma, Prisma, type ProveedorIA } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA } from '../configuracion.js';
import { DIAS_VIGENCIA_REFERENCIA } from '@interoffice/shared';

/** Margen para el reloj de quien escribe: una vigencia de hace menos de esto vale como «ahora». */
export const MARGEN_VIGENCIA_MS = 60_000;
/** Hasta dónde se puede programar un precio. */
export const MAX_VIGENCIA_FUTURA_MS = 366 * 24 * 60 * 60 * 1000;
/** Filas que devuelve el listado: las más recientes. Los precios cambian pocas veces al año. */
export const MAX_PRECIOS_LISTADOS = 500;

export interface DatosPrecio {
  proveedor: ProveedorIA;
  modelo: string;
  /** Dólares por millón de tokens, con hasta 6 decimales. */
  usdPorMTokIn: number;
  usdPorMTokOut: number;
  /** Sin ellos, los tokens de la caché se cobran al precio de entrada. */
  usdPorMTokCacheLectura: number | null;
  usdPorMTokCacheEscritura: number | null;
  /** Desde cuándo rige; sin ella, desde ya. Nunca en el pasado: el gasto ya medido no cambia. */
  vigenteDesde?: Date | undefined;
}

/** Dónde se usa un modelo: lo que necesita un precio para que su gasto se mida. */
export type UsoDeModelo =
  | { tipo: 'AGENTE' | 'RESPALDO'; agente: AgenteIA }
  | { tipo: 'ECONOMICO' }
  | { tipo: 'EMBEDDINGS' };

const CAMPOS = {
  id: true,
  proveedor: true,
  modelo: true,
  usdPorMTokIn: true,
  usdPorMTokOut: true,
  usdPorMTokCacheLectura: true,
  usdPorMTokCacheEscritura: true,
  vigenteDesde: true,
} as const;

type FilaPrecio = Prisma.ModelPricingGetPayload<{ select: typeof CAMPOS }>;

const usd = (valor: Prisma.Decimal | null) => (valor === null ? null : valor.toString());
const decimal = (valor: number) => new Prisma.Decimal(valor).toDecimalPlaces(6);
const clave = (proveedor: ProveedorIA, modelo: string) => `${proveedor}:${modelo}`;

/** La fila tal como sale al panel y a la auditoría: los dólares como texto, sin redondeos. */
const foto = (fila: FilaPrecio) => ({
  id: fila.id,
  proveedor: fila.proveedor,
  modelo: fila.modelo,
  usdPorMTokIn: fila.usdPorMTokIn.toString(),
  usdPorMTokOut: fila.usdPorMTokOut.toString(),
  usdPorMTokCacheLectura: usd(fila.usdPorMTokCacheLectura),
  usdPorMTokCacheEscritura: usd(fila.usdPorMTokCacheEscritura),
  vigenteDesde: fila.vigenteDesde.toISOString(),
});

/** Modelos de un proveedor que devuelve la lista de referencia: los mismos que acepta el worker. */
export const MAX_REFERENCIAS = 2_000;

/**
 * Desde cuándo vale una referencia: lo que la lista dejó de traer hace más de
 * `DIAS_VIGENCIA_REFERENCIA` días no se sugiere ni sale en el buscador (ADR-048).
 */
const vigenteDesde = (ahora: Date) =>
  new Date(ahora.getTime() - DIAS_VIGENCIA_REFERENCIA * 24 * 60 * 60_000);

/** Los cuatro precios de un modelo, como texto, tal como salen al panel. */
export interface ValoresPrecio {
  usdPorMTokIn: string;
  usdPorMTokOut: string;
  usdPorMTokCacheLectura: string | null;
  usdPorMTokCacheEscritura: string | null;
}

/** Un precio sugerido por la lista pública (ADR-048), frente al que rige hoy. */
export interface PrecioSugerido {
  proveedor: ProveedorIA;
  modelo: string;
  /** El que rige hoy, o `null` si el modelo no tiene precio. */
  actual: ValoresPrecio | null;
  sugerido: ValoresPrecio;
  /** Los valores sugeridos en una línea: con ella se descarta justo lo que se vio. */
  huella: string;
  leidoAt: string;
}

const valoresDe = (fila: {
  usdPorMTokIn: Prisma.Decimal;
  usdPorMTokOut: Prisma.Decimal;
  usdPorMTokCacheLectura: Prisma.Decimal | null;
  usdPorMTokCacheEscritura: Prisma.Decimal | null;
}): ValoresPrecio => ({
  usdPorMTokIn: fila.usdPorMTokIn.toString(),
  usdPorMTokOut: fila.usdPorMTokOut.toString(),
  usdPorMTokCacheLectura: usd(fila.usdPorMTokCacheLectura),
  usdPorMTokCacheEscritura: usd(fila.usdPorMTokCacheEscritura),
});

/** `0.75|4.5|0.075|`: los Decimal de la BD se escriben sin ceros de más, así que comparan bien. */
const huellaDe = (v: ValoresPrecio) =>
  [
    v.usdPorMTokIn,
    v.usdPorMTokOut,
    v.usdPorMTokCacheLectura ?? '',
    v.usdPorMTokCacheEscritura ?? '',
  ].join('|');

/** El nombre como lo guarda la referencia: en Google, sin `models/`. */
const nombreBase = (proveedor: ProveedorIA, modelo: string) =>
  proveedor === 'GOOGLE' && modelo.startsWith('models/') ? modelo.slice('models/'.length) : modelo;

/** Un modelo que usa el sistema y dónde lo usa. */
export interface ModeloEnUso {
  proveedor: ProveedorIA;
  modelo: string;
  usos: UsoDeModelo[];
}

/**
 * Los modelos en uso (agentes, respaldos, modelo económico y embeddings) sin un precio que ya
 * rija: su gasto se mide en cero y el tope no los ve (ADR-020). Lo usan la pestaña Precios, el
 * gasto de la IA y el tablero del Inicio. `conVigente` trae los que ya se sabe que tienen precio.
 */
export async function modelosSinPrecio(
  bd: ClientePrisma,
  ahora: Date,
  conVigente: ReadonlySet<string> = new Set(),
  enUso?: ModeloEnUso[],
): Promise<ModeloEnUso[]> {
  const usos = enUso ?? (await modelosEnUso(bd));
  // Un modelo cuyo único precio quedó fuera del listado (más de 500 filas) se buscaría aquí
  // como sin precio: se confirma en la BD antes de avisar, en una sola consulta.
  const porRevisar = usos.filter((m) => !conVigente.has(clave(m.proveedor, m.modelo)));
  if (porRevisar.length === 0) return [];
  const conPrecio = await bd.modelPricing.findMany({
    where: {
      vigenteDesde: { lte: ahora },
      OR: porRevisar.map((m) => ({ proveedor: m.proveedor, modelo: m.modelo })),
    },
    distinct: ['proveedor', 'modelo'],
    select: { proveedor: true, modelo: true },
  });
  const tienen = new Set(conPrecio.map((m) => clave(m.proveedor, m.modelo)));
  return porRevisar.filter((m) => !tienen.has(clave(m.proveedor, m.modelo)));
}

/** Los modelos en uso: de los agentes y sus respaldos, el económico del tope y los embeddings. */
export async function modelosEnUso(bd: ClientePrisma): Promise<ModeloEnUso[]> {
  const [agentes, presupuesto] = await Promise.all([
    bd.agentConfig.findMany({
      select: {
        agente: true,
        proveedor: true,
        modelo: true,
        proveedorRespaldo: true,
        modeloRespaldo: true,
      },
    }),
    bd.budgetConfig.findUnique({
      where: { id: 1 },
      select: { proveedorEconomico: true, modeloEconomico: true },
    }),
  ]);

  const usos = new Map<string, ModeloEnUso>();
  const anotar = (proveedor: ProveedorIA, modelo: string, uso: UsoDeModelo) => {
    const llave = clave(proveedor, modelo);
    const actual = usos.get(llave) ?? { proveedor, modelo, usos: [] };
    actual.usos.push(uso);
    usos.set(llave, actual);
  };
  for (const config of agentes) {
    anotar(config.proveedor, config.modelo, { tipo: 'AGENTE', agente: config.agente });
    if (config.proveedorRespaldo && config.modeloRespaldo) {
      anotar(config.proveedorRespaldo, config.modeloRespaldo, {
        tipo: 'RESPALDO',
        agente: config.agente,
      });
    }
  }
  if (presupuesto?.proveedorEconomico && presupuesto.modeloEconomico) {
    anotar(presupuesto.proveedorEconomico, presupuesto.modeloEconomico, { tipo: 'ECONOMICO' });
  }
  // Los embeddings de las búsquedas del asesor (el gateway los registra como OPENAI).
  anotar('OPENAI', MODELO_EMBEDDINGS.id, { tipo: 'EMBEDDINGS' });
  return [...usos.values()];
}

/**
 * Precios de los modelos (tarea 5.5). El gasto de cada llamada se calcula con el precio que
 * regía en ese momento (`GatewayIaService.registrarUso`), así que los precios solo se agregan:
 * para cambiar uno se registra otro con su fecha de vigencia, y el gasto pasado no se mueve.
 * Ningún precio viene en el código: los escribe el admin desde la página del proveedor.
 */
@Injectable()
export class PreciosService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * Los precios, del más nuevo al más viejo, cada uno con su estado: el que rige hoy para su
   * modelo (`VIGENTE`), uno que regirá (`PROGRAMADO`) o uno que ya no (`ANTERIOR`). Además, los
   * modelos en uso sin precio vigente: su gasto se mide en cero y el tope no los ve.
   */
  async listar(ahora = new Date()) {
    const filas = await this.bd.modelPricing.findMany({
      select: CAMPOS,
      orderBy: [{ vigenteDesde: 'desc' }, { id: 'desc' }],
      take: MAX_PRECIOS_LISTADOS,
    });

    const conVigente = new Set<string>();
    const precios = filas.map((fila) => {
      const llave = clave(fila.proveedor, fila.modelo);
      let estado: 'VIGENTE' | 'PROGRAMADO' | 'ANTERIOR' = 'ANTERIOR';
      if (fila.vigenteDesde > ahora) estado = 'PROGRAMADO';
      else if (!conVigente.has(llave)) {
        // Las filas van de la más nueva a la más vieja: la primera que ya rige es la vigente.
        conVigente.add(llave);
        estado = 'VIGENTE';
      }
      return { ...foto(fila), estado };
    });

    const enUso = await modelosEnUso(this.bd);
    const [sinPrecio, sugeridos] = await Promise.all([
      modelosSinPrecio(this.bd, ahora, conVigente, enUso),
      this.sugeridos(filas, enUso, ahora),
    ]);
    const ultima = await this.bd.precioReferencia.aggregate({ _max: { leidoAt: true } });
    return {
      precios,
      sinPrecio,
      sugeridos,
      /** Cuándo leyó el worker la lista pública por última vez (ADR-048); `null` si nunca. */
      referenciaLeidaAt: ultima._max.leidoAt,
    };
  }

  /**
   * Precios sugeridos (ADR-048): para cada modelo en uso o con precio, el de la lista pública si
   * no tiene precio que rija o si es distinto del que rige. No se sugiere el que ya está
   * programado con esos valores, ni el que el admin descartó con esos mismos valores.
   */
  private async sugeridos(
    filas: FilaPrecio[],
    enUso: ModeloEnUso[],
    ahora: Date,
  ): Promise<PrecioSugerido[]> {
    const candidatos = new Map<string, { proveedor: ProveedorIA; modelo: string }>();
    for (const m of enUso) candidatos.set(clave(m.proveedor, m.modelo), m);
    for (const f of filas) candidatos.set(clave(f.proveedor, f.modelo), f);
    if (candidatos.size === 0) return [];

    const lista = [...candidatos.values()];
    const [referencias, descartes] = await Promise.all([
      this.bd.precioReferencia.findMany({
        where: {
          leidoAt: { gte: vigenteDesde(ahora) },
          OR: lista.map((m) => ({
            proveedor: m.proveedor,
            modelo: nombreBase(m.proveedor, m.modelo),
          })),
        },
      }),
      this.bd.precioDescartado.findMany(),
    ]);

    const sugeridos: PrecioSugerido[] = [];
    for (const m of lista) {
      const ref = referencias.find(
        (r) => r.proveedor === m.proveedor && r.modelo === nombreBase(m.proveedor, m.modelo),
      );
      if (!ref) continue;
      const sugerido = valoresDe(ref);
      const huella = huellaDe(sugerido);
      const propias = filas.filter((f) => f.proveedor === m.proveedor && f.modelo === m.modelo);
      const vigente = propias.find((f) => f.vigenteDesde <= ahora) ?? null;
      const actual = vigente ? valoresDe(vigente) : null;
      if (actual && huellaDe(actual) === huella) continue;
      if (propias.some((f) => f.vigenteDesde > ahora && huellaDe(valoresDe(f)) === huella))
        continue;
      const descarte = descartes.find((d) => d.proveedor === m.proveedor && d.modelo === m.modelo);
      if (descarte?.huella === huella) continue;
      sugeridos.push({
        proveedor: m.proveedor,
        modelo: m.modelo,
        actual,
        sugerido,
        huella,
        leidoAt: ref.leidoAt.toISOString(),
      });
    }
    return sugeridos.sort((a, b) =>
      clave(a.proveedor, a.modelo).localeCompare(clave(b.proveedor, b.modelo)),
    );
  }

  /**
   * Los modelos de la lista pública de un proveedor con su precio de referencia (ADR-048): para
   * elegir el modelo en un formulario y llenar las cifras al registrar un precio.
   */
  async referencia(proveedor: ProveedorIA, ahora = new Date()) {
    const filas = await this.bd.precioReferencia.findMany({
      where: { proveedor, leidoAt: { gte: vigenteDesde(ahora) } },
      orderBy: { modelo: 'asc' },
      take: MAX_REFERENCIAS,
    });
    return {
      modelos: filas.map((f) => ({
        modelo: f.modelo,
        tipo: f.tipo,
        ...valoresDe(f),
        leidoAt: f.leidoAt.toISOString(),
      })),
    };
  }

  /**
   * Descarta un precio sugerido (ADR-048): no se vuelve a sugerir mientras la referencia traiga
   * los mismos valores. No cambia el gasto, así que no pide reautenticación; queda en la
   * auditoría. Si la referencia cambió desde que el admin la vio, no se descarta.
   */
  async descartar(
    datos: { proveedor: ProveedorIA; modelo: string; huella: string },
    actor: Actor,
    ahora = new Date(),
  ) {
    const ref = await this.bd.precioReferencia.findUnique({
      where: {
        proveedor_modelo: {
          proveedor: datos.proveedor,
          modelo: nombreBase(datos.proveedor, datos.modelo),
        },
      },
    });
    if (!ref || huellaDe(valoresDe(ref)) !== datos.huella) {
      throw new ErrorApi(
        409,
        'sugerido_cambio',
        'El precio sugerido cambió o ya no está: recargue la página y revíselo otra vez.',
      );
    }
    const fila = {
      huella: datos.huella,
      descartadoAt: ahora,
      descartadoPorId: actor.actorId,
    };
    await this.bd.$transaction(async (tx) => {
      const antes = await tx.precioDescartado.findUnique({
        where: { proveedor_modelo: { proveedor: datos.proveedor, modelo: datos.modelo } },
      });
      await tx.precioDescartado.upsert({
        where: { proveedor_modelo: { proveedor: datos.proveedor, modelo: datos.modelo } },
        create: { proveedor: datos.proveedor, modelo: datos.modelo, ...fila },
        update: fila,
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'precio_sugerido.descartado',
          entidad: 'PrecioDescartado',
          entidadId: null,
          antes: antes ? { huella: antes.huella } : null,
          despues: { proveedor: datos.proveedor, modelo: datos.modelo, ...valoresDe(ref) },
        },
        tx,
      );
    });
  }

  /** Registra un precio (docs/03 §4: el controlador exige reautenticación) y lo audita. */
  async crear(datos: DatosPrecio, actor: Actor, ahora = new Date()) {
    const vigenteDesde = datos.vigenteDesde ?? ahora;
    if (vigenteDesde.getTime() < ahora.getTime() - MARGEN_VIGENCIA_MS) {
      const mensaje = '«Rige desde» no puede quedar en el pasado: el gasto ya medido no cambia.';
      throw new ErrorApi(400, 'vigencia_pasada', mensaje, [{ campo: 'vigenteDesde', mensaje }]);
    }
    if (vigenteDesde.getTime() > ahora.getTime() + MAX_VIGENCIA_FUTURA_MS) {
      const mensaje = '«Rige desde» puede ir, como máximo, un año adelante.';
      throw new ErrorApi(400, 'vigencia_lejana', mensaje, [{ campo: 'vigenteDesde', mensaje }]);
    }
    try {
      return await this.bd.$transaction(async (tx) => {
        const creado = await tx.modelPricing.create({
          data: {
            proveedor: datos.proveedor,
            modelo: datos.modelo,
            usdPorMTokIn: decimal(datos.usdPorMTokIn),
            usdPorMTokOut: decimal(datos.usdPorMTokOut),
            usdPorMTokCacheLectura:
              datos.usdPorMTokCacheLectura === null ? null : decimal(datos.usdPorMTokCacheLectura),
            usdPorMTokCacheEscritura:
              datos.usdPorMTokCacheEscritura === null
                ? null
                : decimal(datos.usdPorMTokCacheEscritura),
            vigenteDesde,
          },
          select: CAMPOS,
        });
        const resultado = foto(creado);
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'precio_modelo.creado',
            entidad: 'ModelPricing',
            entidadId: creado.id,
            antes: null,
            despues: resultado,
          },
          tx,
        );
        return resultado;
      });
    } catch (error) {
      traducirErrorBd(error, {
        duplicado: 'Ese modelo ya tiene un precio que rige desde esa misma fecha y hora.',
        campoDuplicado: 'vigenteDesde',
      });
    }
  }
}
