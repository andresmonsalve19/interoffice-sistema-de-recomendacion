import { Inject, Injectable, Logger } from '@nestjs/common';
import { type EntradaAgregarACotizacion, ErrorDeHerramienta } from '@interoffice/ai';
import { cargarCotizacion, generarPdf, nombreArchivo } from '@interoffice/cotizacion';
import type { ClientePrisma } from '@interoffice/db';
import {
  type CarritoCliente,
  COLA_ENVIAR_COTIZACION,
  type CotizacionCreada,
  enmascararCorreo,
  type LineaCarritoCliente,
  TASA_IVA,
  totalesDe,
  type TrabajoEnvioCotizacion,
} from '@interoffice/shared';
import { CarritoService } from '../asesor/herramientas/carrito.service.js';
import { ENCOLADOR, type Encolador } from '../cola/cola.js';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import { PreciosClienteService } from '../precios/precios-cliente.service.js';
import type { SesionValidada } from '../sesion-cliente/sesion-cliente.service.js';

interface PdfCotizacion {
  nombre: string;
  datos: Buffer;
}

/** Igual que la guardia: la web pide identificarse de nuevo. */
function sesionVencida(): ErrorApi {
  return new ErrorApi(401, 'sin_sesion', 'Identifíquese para continuar.');
}

/** El carrito no se puede enviar todavía: la web ya lo muestra marcado. */
function noCotizable(): ErrorApi {
  return new ErrorApi(
    409,
    'carrito_no_cotizable',
    'Revise el carrito: hay productos sin precio, agotados o próximamente.',
  );
}

/** PDFs recientes en memoria: la cotización no cambia, así que su PDF tampoco. */
const PDFS_EN_MEMORIA = 50;
/**
 * Cuánto se guarda un PDF: lleva datos personales (nombre, documento y correo), que no se
 * retienen en memoria más de lo necesario (docs/03 §30).
 */
const VIDA_PDF_MS = 15 * 60_000;
/** El PDF ocupa el hilo de la API mientras se arma: pocos a la vez, para no frenar el chat. */
const PDFS_A_LA_VEZ = 2;
/** Cuántos PDF pueden esperar turno; los demás reciben 503 en lugar de colgarse. */
const PDFS_EN_ESPERA = 20;

/** La API está ocupada armando PDF: la web pide intentar en un momento. */
function pdfOcupado(): ErrorApi {
  return new ErrorApi(
    503,
    'ocupado',
    'Estamos generando muchos PDF a la vez. Intente en unos segundos.',
  );
}

/**
 * Deja pasar `maximo` tareas a la vez; las demás esperan en orden, hasta `enEspera`. Con la
 * cola llena lanza lo que dé `lleno`.
 */
export class Semaforo {
  private libres: number;
  private readonly espera: (() => void)[] = [];

  constructor(
    maximo: number,
    private readonly enEspera = Number.POSITIVE_INFINITY,
    private readonly lleno: () => Error = () => new Error('Semáforo lleno'),
  ) {
    this.libres = maximo;
  }

  async con<T>(tarea: () => Promise<T>): Promise<T> {
    if (this.libres > 0) this.libres -= 1;
    else if (this.espera.length >= this.enEspera) throw this.lleno();
    else await new Promise<void>((seguir) => this.espera.push(seguir));
    try {
      return await tarea();
    } finally {
      const siguiente = this.espera.shift();
      if (siguiente) siguiente();
      else this.libres += 1;
    }
  }
}

/** El correo registrado del cliente de la sesión, al que va la cotización. */
export interface DestinoParaCotizar {
  correo: string;
  /** La sesión verificó el código del correo (ADR-010). */
  verificado: boolean;
}

export interface PedidoCotizacion {
  conversacionId?: string | undefined;
  /**
   * `false` si el destino o el total del día llegaron a su tope: la cotización se guarda igual
   * (`NO_ENVIADA`) y se descarga, pero el correo no se encola.
   */
  enviarCorreo?: boolean;
  /**
   * El tope que se llenó es el del buzón. Sin el código, la respuesta no lo dice: diría de quién
   * es un correo (docs/03 §30).
   */
  topeOculto?: boolean;
  /**
   * El correo con que el controlador contó los topes. Si en la transacción es otro (el admin lo
   * cambió o reactivó al cliente entre las dos lecturas), no se envía.
   */
  correoContado?: string | null;
}

/**
 * El carrito y la cotización del cliente (tarea 6.3, ADR-023). Los precios salen de la lista de
 * la sesión (CLAUDE.md regla 4) al mostrar el carrito, y al cotizar se copian a la cotización:
 * el PDF y el correo se arman solo con lo guardado, así coinciden con la BD.
 */
@Injectable()
export class CotizacionesService {
  private readonly registro = new Logger(CotizacionesService.name);
  /** Por id: el PDF listo (con su hora) o el que se está armando, que se comparte. */
  private readonly pdfs = new Map<string, { pdf: Promise<PdfCotizacion>; hora: number }>();
  private readonly armado = new Semaforo(PDFS_A_LA_VEZ, PDFS_EN_ESPERA, pdfOcupado);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(CarritoService) private readonly carritos: CarritoService,
    @Inject(PreciosClienteService) private readonly precios: PreciosClienteService,
    @Inject(ENCOLADOR) private readonly cola: Encolador,
  ) {}

  /** El carrito de la sesión con los precios de su lista y los totales. */
  async carrito(sesion: SesionValidada): Promise<CarritoCliente> {
    const lineas = await this.lineasConPrecio(sesion);
    return {
      lineas,
      totales: totalesDe(
        lineas.flatMap(({ precioSinIva, cantidad }) =>
          precioSinIva === null ? [] : [{ precioSinIva, cantidad }],
        ),
      ),
      cotizable: esCotizable(lineas),
      destino: await this.destino(sesion),
    };
  }

  /**
   * Fija las unidades de un producto o paquete (0 lo quita) con las reglas del carrito del
   * asesor (ADR-017): lo que no se puede cotizar no entra. Un rechazo es 409 con su motivo.
   */
  async fijar(
    sesion: SesionValidada,
    entrada: EntradaAgregarACotizacion,
    modo: 'fijar' | 'sumar' = 'fijar',
  ): Promise<CarritoCliente> {
    let resultado;
    try {
      resultado = await this.carritos.fijar(sesion, entrada, modo);
    } catch (error) {
      if (error instanceof ErrorDeHerramienta && error.codigo === 'SESION_VENCIDA') {
        throw sesionVencida();
      }
      throw error;
    }
    if (!resultado.ok) {
      throw new ErrorApi(409, 'carrito_rechazado', MENSAJES_RECHAZO[resultado.motivo], [
        { campo: 'motivo', mensaje: resultado.motivo },
      ]);
    }
    return this.carrito(sesion);
  }

  /**
   * Guarda la cotización con los precios de la lista de la sesión y encola el correo. El
   * carrito se queda como está: el cliente puede ajustarlo y pedir otra.
   */
  async crear(sesion: SesionValidada, pedido: PedidoCotizacion): Promise<CotizacionCreada> {
    const creada = await this.bd.$transaction(async (tx) => {
      // Como en el carrito (ADR-017): en fila con sus cambios, y solo si la sesión sigue viva y
      // con la misma lista (el admin pudo cerrarla o cambiarle la lista, ADR-011).
      const viva = await tx.$queryRaw<{ numero: number; clientId: string | null }[]>`
        SELECT l."numero", s."clientId" FROM "ClientSession" s
        JOIN "PriceList" l ON l."id" = s."priceListId"
        WHERE s."id" = ${sesion.id}::uuid AND s."revokedAt" IS NULL
          AND s."expiresAt" > ${new Date(this.reloj())} AND s."priceListId" = ${sesion.priceListId}::uuid
          AND (${sesion.clienteVerificadoId}::uuid IS NULL OR s."clientId" = ${sesion.clienteVerificadoId}::uuid)
        FOR UPDATE OF s`;
      const lista = viva[0];
      if (!lista) throw sesionVencida();

      // Siempre al correo registrado del cliente de la sesión, con código o sin él: sin el
      // código basta el documento, pero el correo solo llega a quien lo registró.
      const correo = await correoRegistrado(tx, lista.clientId);
      const verificado = sesion.clienteVerificadoId !== null;
      const otroCorreo =
        !verificado && pedido.correoContado !== undefined && correo !== pedido.correoContado;
      const enviarCorreo = correo !== null && (pedido.enviarCorreo ?? true) && !otroCorreo;
      const oculto = !verificado && (pedido.topeOculto === true || otroCorreo);
      // La copia a comercial se copia al cotizar: si el admin la cambia después, esta
      // cotización sale a quien estaba fijado (y así lo ve el panel).
      const copiaA = correo
        ? ((await tx.salesConfig.findUnique({ where: { id: 1 } }))?.correoCopiaCotiza ?? null)
        : null;

      if (pedido.conversacionId !== undefined) {
        const propia = await tx.conversation.findFirst({
          where: { id: pedido.conversacionId, clientSessionId: sesion.id },
          select: { id: true },
        });
        if (!propia) throw new ErrorApi(404, 'no_encontrada', 'No encontramos esa conversación.');
      }

      // Con la sesión bloqueada y en la misma conexión: el carrito y los precios que se copian
      // son los de este momento, y la transacción no pide otras conexiones al pool.
      const lineas = await this.lineasConPrecio(sesion, tx);
      if (!esCotizable(lineas)) throw noCotizable();
      const conPrecio = lineas.map((l) => ({ ...l, precioSinIva: l.precioSinIva ?? 0 }));
      const totales = totalesDe(conPrecio);

      const cotizacion = await tx.quote.create({
        data: {
          sessionId: sesion.id,
          clientId: sesion.clienteVerificadoId,
          conversationId: pedido.conversacionId ?? null,
          priceListNumero: lista.numero,
          ivaPorcentaje: TASA_IVA,
          subtotal: BigInt(totales.subtotal),
          iva: BigInt(totales.iva),
          total: BigInt(totales.total),
          enviadaA: correo ? [correo] : [],
          copiaA,
          ...(enviarCorreo ? {} : { envioEstado: 'NO_ENVIADA' as const }),
          items: {
            create: conPrecio.map((l, orden) => ({
              productId: l.tipo === 'producto' ? l.id : null,
              bundleId: l.tipo === 'paquete' ? l.id : null,
              codigo: l.codigo,
              referencia: l.referencia,
              descripcion: l.nombre,
              cantidad: l.cantidad,
              precioUnit: l.precioSinIva,
              motivoConfirmacion: l.motivo,
              orden,
            })),
          },
        },
        select: { id: true, numero: true },
      });
      return {
        ...cotizacion,
        correo,
        enviarCorreo,
        oculto,
        conCliente: lista.clientId !== null,
        totales,
        lineas: lineas.length,
      };
    });

    // Sin datos del cliente: el id interno de la sesión y de la cotización.
    this.registro.log(
      `Cotización ${creada.id} (sesión ${sesion.id}, ${creada.lineas} líneas) creada`,
    );
    const respuesta = {
      id: creada.id,
      numero: creada.numero,
      correo:
        creada.correo && sesion.clienteVerificadoId !== null
          ? enmascararCorreo(creada.correo)
          : null,
      totales: creada.totales,
    };
    // Sin el código basta el documento: si la respuesta dijera «tope del buzón» o «sin correo
    // registrado», un tercero confirmaría de quién es un correo o si el cliente sigue activo.
    // Se guarda sin correo y se responde como un envío (docs/03 §30, ADR-023).
    if (
      sesion.clienteVerificadoId === null &&
      creada.conCliente &&
      (creada.correo === null || (!creada.enviarCorreo && creada.oculto))
    ) {
      this.registro.warn(`Cotización ${creada.id} guardada sin correo (sin el código, no se dice)`);
      return { ...respuesta, correoEnCamino: true, sinCorreo: null };
    }
    if (creada.correo === null) {
      this.registro.warn(`Cotización ${creada.id} guardada sin correo: la sesión no tiene cliente`);
      return { ...respuesta, correoEnCamino: false, sinCorreo: 'sin_destino' };
    }
    if (!creada.enviarCorreo) {
      this.registro.warn(`Cotización ${creada.id} guardada sin correo: tope del día`);
      return { ...respuesta, correoEnCamino: false, sinCorreo: 'tope' };
    }
    const trabajo: TrabajoEnvioCotizacion = { cotizacionId: creada.id };
    try {
      await this.cola.enviar(COLA_ENVIAR_COTIZACION, trabajo);
    } catch (error) {
      // Solo el tipo: el mensaje de la conexión podría traer el host o la URL.
      this.registro.error(
        `No se pudo encolar el correo de la cotización ${creada.id} (${tipoDeError(error)}).`,
      );
      // Si la cola respondió tarde pero sí tomó el trabajo, el worker pudo enviarla ya: solo se
      // marca si sigue pendiente (el worker también envía las FALLIDA y las deja ENVIADA).
      await this.bd.quote.updateMany({
        where: { id: creada.id, envioEstado: 'PENDIENTE' },
        data: { envioEstado: 'FALLIDA' },
      });
      return { ...respuesta, correoEnCamino: false, sinCorreo: 'cola' };
    }
    return { ...respuesta, correoEnCamino: true, sinCorreo: null };
  }

  /** El PDF de una cotización de esta sesión; la de otra sesión no existe para ella (404). */
  async pdf(sesion: SesionValidada, id: string): Promise<PdfCotizacion> {
    const propia = await this.bd.quote.findFirst({
      where: { id, sessionId: sesion.id },
      select: { id: true },
    });
    if (!propia) throw new ErrorApi(404, 'no_encontrada', 'No encontramos esa cotización.');
    this.registro.log(`PDF de la cotización ${id} (sesión ${sesion.id})`);
    const ahora = this.reloj();
    const guardado = this.pdfs.get(id);
    this.pdfs.delete(id);
    if (guardado && ahora - guardado.hora < VIDA_PDF_MS) {
      // El más reciente queda al final: sale el que hace más tiempo no se pide. La hora no se
      // renueva: a los 15 minutos de armado se vuelve a armar.
      this.pdfs.set(id, guardado);
      return guardado.pdf;
    }
    // Dos descargas a la vez de la misma cotización comparten el mismo armado.
    const pdf = this.armado.con(async () => {
      const datos = await cargarCotizacion(this.bd, id);
      if (!datos) throw new ErrorApi(404, 'no_encontrada', 'No encontramos esa cotización.');
      return { nombre: nombreArchivo(datos.numero), datos: await generarPdf(datos) };
    });
    this.pdfs.set(id, { pdf, hora: ahora });
    if (this.pdfs.size > PDFS_EN_MEMORIA) {
      const viejo = this.pdfs.keys().next().value;
      if (viejo !== undefined) this.pdfs.delete(viejo);
    }
    try {
      return await pdf;
    } catch (error) {
      // Un armado que falló no se guarda: la próxima descarga lo intenta de nuevo.
      if (this.pdfs.get(id)?.pdf === pdf) this.pdfs.delete(id);
      throw error;
    }
  }

  /** Las líneas del carrito con el precio de la lista de la sesión y el código del producto. */
  private async lineasConPrecio(
    sesion: SesionValidada,
    bd: Pick<ClientePrisma, 'cartItem' | 'product' | 'productBundle'> = this.bd,
  ): Promise<LineaCarritoCliente[]> {
    const lineas = await this.carritos.lineas(sesion.id, bd);
    if (lineas.length === 0) return [];
    const ids = lineas.map((l) => l.id);
    const precios = await this.precios.paraSesion(sesion, ids, bd);
    const codigos = await bd.product.findMany({
      where: { id: { in: lineas.filter((l) => l.tipo === 'producto').map((l) => l.id) } },
      select: { id: true, codigo: true },
    });
    const precioDe = new Map(precios.map((p) => [p.id, p.precioSinIva]));
    const codigoDe = new Map(codigos.map((c) => [c.id, c.codigo]));
    return lineas.map((l) => ({
      id: l.id,
      tipo: l.tipo,
      referencia: l.referencia,
      nombre: l.nombre,
      codigo: codigoDe.get(l.id) ?? null,
      cantidad: l.cantidad,
      precioSinIva: precioDe.get(l.id) ?? null,
      sujetaAConfirmacion: l.sujetaAConfirmacion,
      motivo: l.motivo,
    }));
  }

  /**
   * El correo registrado del cliente de la sesión, o `null` si la sesión no tiene cliente. El
   * controlador lo usa para los topes por destino; al cotizar se vuelve a leer en la transacción.
   */
  async destinoParaCotizar(sesion: SesionValidada): Promise<DestinoParaCotizar | null> {
    const { correo } = await this.leerDestino(sesion);
    return correo ? { correo, verificado: sesion.clienteVerificadoId !== null } : null;
  }

  private async destino(sesion: SesionValidada): Promise<CarritoCliente['destino']> {
    const { clientId, correo } = await this.leerDestino(sesion);
    const verificado = sesion.clienteVerificadoId !== null;
    if (correo) return { tipo: 'registrado', correo: verificado ? enmascararCorreo(correo) : null };
    // Sin el código no se dice si el cliente sigue activo: solo una sesión sin cliente no tiene
    // a dónde enviarla.
    if (!verificado && clientId !== null) return { tipo: 'registrado', correo: null };
    return { tipo: 'ninguno' };
  }

  private async leerDestino(
    sesion: SesionValidada,
  ): Promise<{ clientId: string | null; correo: string | null }> {
    const fila = await this.bd.clientSession.findUnique({
      where: { id: sesion.id },
      select: { clientId: true },
    });
    const clientId = fila?.clientId ?? null;
    return { clientId, correo: await correoRegistrado(this.bd, clientId) };
  }
}

/**
 * El correo del cliente, si está activo. Uno desactivado ya no tiene a dónde enviarle: la
 * cotización se guarda y se descarga, sin correo.
 */
async function correoRegistrado(
  bd: Pick<ClientePrisma, 'client'>,
  clientId: string | null,
): Promise<string | null> {
  if (clientId === null) return null;
  const cliente = await bd.client.findFirst({
    where: { id: clientId, activo: true },
    select: { email: true },
  });
  return cliente?.email ?? null;
}

/** Solo el tipo y el código del error, como en la cola: el mensaje puede traer datos. */
function tipoDeError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}

/** Hay líneas, todas con precio y ninguna agotada o próximamente (context/12 B62). */
function esCotizable(lineas: readonly LineaCarritoCliente[]): boolean {
  return (
    lineas.length > 0 &&
    lineas.every(
      (l) => l.precioSinIva !== null && l.motivo !== 'AGOTADO' && l.motivo !== 'PROXIMAMENTE',
    )
  );
}

const MENSAJES_RECHAZO = {
  NO_EXISTE: 'Ese producto ya no está en el catálogo.',
  AGOTADO: 'Ese producto está agotado: comercial le ofrece una alternativa.',
  PROXIMAMENTE: 'Ese producto llega próximamente: aún no se puede cotizar.',
  SIN_PRECIO: 'Ese producto no tiene precio en su lista: escríbale a comercial.',
  CARRITO_LLENO: 'La cotización llegó al máximo de líneas. Envíe esta y arme otra.',
} as const;
