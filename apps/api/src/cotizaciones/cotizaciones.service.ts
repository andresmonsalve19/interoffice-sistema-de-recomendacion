import { Inject, Injectable, Logger } from '@nestjs/common';
import { type EntradaAgregarACotizacion, ErrorDeHerramienta } from '@interoffice/ai';
import { cargarCotizacion, generarPdf, nombreArchivo } from '@interoffice/cotizacion';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import {
  type CarritoCliente,
  COLA_ENVIAR_COTIZACION,
  type CotizacionCreada,
  destinosVigentes,
  enmascararCorreo,
  type LineaCarritoCliente,
  quitarInvisibles,
  repartirDestinos,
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
  /** El cliente se registró solo: su correo nadie lo verificó (ADR-036). */
  registradoSolo: boolean;
}

export interface PedidoCotizacion {
  conversacionId?: string | undefined;
  /**
   * `false` si un tope del correo se llenó (docs/03 §30): la cotización se guarda igual
   * (`NO_ENVIADA`) y se descarga, pero el correo no se encola.
   */
  enviarCorreo?: boolean;
  /**
   * El correo con que el controlador contó los topes. Si en la transacción es otro (el admin lo
   * cambió entre las dos lecturas), no se envía: ese correo no se contó.
   */
  correoContado?: string | null | undefined;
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
      ultimaCotizacion:
        (
          await this.bd.quote.findFirst({
            where: { sessionId: sesion.id },
            orderBy: { numero: 'desc' },
            select: { numero: true },
          })
        )?.numero ?? null,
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
      resultado = await this.carritos.fijar(sesion, entrada, 'CLIENTE', modo);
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
          AND s."clientId" = ${sesion.clienteVerificadoId}::uuid
        FOR UPDATE OF s`;
      const lista = viva[0];
      if (!lista) throw sesionVencida();

      // Siempre al correo registrado del cliente de la sesión: nunca a uno que escriba el cliente.
      const correo = await correoRegistrado(tx, lista.clientId);
      const otroCorreo = pedido.correoContado !== undefined && correo !== pedido.correoContado;
      const enviarCorreo = correo !== null && (pedido.enviarCorreo ?? true) && !otroCorreo;
      // Los destinatarios del panel se copian al cotizar (ADR-050): si el admin los cambia
      // después, esta cotización sale a quien estaba fijado (y así lo ve el panel).
      const { para, cc, cco } = repartirDestinos(
        correo ? [correo] : [],
        destinosVigentes(
          'cotizacion',
          correo
            ? (
                await tx.ajuste.findUnique({
                  where: { clave: 'destinos.cotizacion' },
                  select: { valor: true },
                })
              )?.valor
            : null,
        ),
      );

      // La cotización se enlaza a la conversación solo si es de esta sesión. Si el cliente la
      // abrió en otro equipo (ADR-037), el carrito sigue siendo de esta sesión: la cotización
      // sale igual, sin enlace a una conversación que ya no es suya.
      const conversacionId =
        pedido.conversacionId === undefined
          ? null
          : ((
              await tx.conversation.findFirst({
                where: { id: pedido.conversacionId, clientSessionId: sesion.id },
                select: { id: true },
              })
            )?.id ?? null);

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
          conversationId: conversacionId,
          priceListNumero: lista.numero,
          ivaPorcentaje: TASA_IVA,
          subtotal: BigInt(totales.subtotal),
          iva: BigInt(totales.iva),
          total: BigInt(totales.total),
          enviadaA: correo ? [correo] : [],
          otrosPara: para.slice(1),
          cc,
          cco,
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
      correo: creada.correo ? enmascararCorreo(creada.correo) : null,
      totales: creada.totales,
    };
    if (creada.correo === null) {
      this.registro.warn(`Cotización ${creada.id} guardada sin correo: el cliente no está activo`);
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
    const [productos, paquetes] = await Promise.all([
      bd.product.findMany({
        where: { id: { in: lineas.filter((l) => l.tipo === 'producto').map((l) => l.id) } },
        select: { id: true, codigo: true, imagenes: PRIMERA_IMAGEN },
      }),
      bd.productBundle.findMany({
        where: { id: { in: lineas.filter((l) => l.tipo === 'paquete').map((l) => l.id) } },
        select: {
          id: true,
          items: {
            select: { producto: { select: { imagenes: PRIMERA_IMAGEN } } },
            orderBy: [{ orden: 'asc' }, { productId: 'asc' }],
            take: 1,
          },
        },
      }),
    ]);
    const precioDe = new Map(precios.map((p) => [p.id, p.precioSinIva]));
    const codigoDe = new Map(productos.map((c) => [c.id, c.codigo]));
    const imagenDe = new Map([
      ...productos.map((p) => [p.id, aImagen(p.imagenes[0])] as const),
      ...paquetes.map((p) => [p.id, aImagen(p.items[0]?.producto.imagenes[0])] as const),
    ]);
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
      imagen: imagenDe.get(l.id) ?? null,
    }));
  }

  /**
   * El correo registrado del cliente de la sesión y si se registró solo, o `null` si ya no está
   * activo. El controlador lo usa para los topes del correo; al cotizar se vuelve a leer en la
   * transacción.
   */
  async destinoParaCotizar(sesion: SesionValidada): Promise<DestinoParaCotizar | null> {
    const cliente = await this.bd.client.findFirst({
      where: { id: sesion.clienteVerificadoId, activo: true },
      select: { email: true, origen: true },
    });
    return cliente
      ? { correo: cliente.email, registradoSolo: cliente.origen === 'REGISTRO' }
      : null;
  }

  private async destino(sesion: SesionValidada): Promise<CarritoCliente['destino']> {
    const correo = await correoRegistrado(this.bd, sesion.clienteVerificadoId);
    return correo ? { tipo: 'registrado', correo: enmascararCorreo(correo) } : { tipo: 'ninguno' };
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

/** La primera foto de un producto, como en las tarjetas del chat. */
const PRIMERA_IMAGEN = {
  select: { path: true, alt: true },
  orderBy: [{ orden: 'asc' }, { id: 'asc' }],
  take: 1,
} satisfies Prisma.ProductImageFindManyArgs;

const limpio = (valor: string) => quitarInvisibles(valor).trim();

function aImagen(fila: { path: string; alt: string } | undefined): LineaCarritoCliente['imagen'] {
  return fila ? { ruta: limpio(fila.path), alt: limpio(fila.alt) } : null;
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
