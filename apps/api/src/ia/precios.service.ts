import { Inject, Injectable } from '@nestjs/common';
import { MODELO_EMBEDDINGS } from '@interoffice/ai';
import { type AgenteIA, type ClientePrisma, Prisma, type ProveedorIA } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA } from '../configuracion.js';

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
): Promise<ModeloEnUso[]> {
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

  // Un modelo cuyo único precio quedó fuera del listado (más de 500 filas) se buscaría aquí
  // como sin precio: se confirma en la BD antes de avisar.
  const sinPrecio: ModeloEnUso[] = [];
  for (const [llave, modelo] of usos) {
    if (conVigente.has(llave)) continue;
    const existe = await bd.modelPricing.findFirst({
      where: { proveedor: modelo.proveedor, modelo: modelo.modelo, vigenteDesde: { lte: ahora } },
      select: { id: true },
    });
    if (!existe) sinPrecio.push(modelo);
  }
  return sinPrecio;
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

    return { precios, sinPrecio: await modelosSinPrecio(this.bd, ahora, conVigente) };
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
