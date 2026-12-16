import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { SinActividad } from '../auth-admin/guardia.js';
import { noEncontrado } from '../comun/bd.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';

/**
 * Las fotos del catálogo cambian poco: un día en la caché del navegador y de Cloudflare. Una
 * foto retirada puede seguir saliendo de la caché ese día (riesgo aceptado, docs/03 §29): si
 * urge, se purga en Cloudflare.
 */
export const CACHE_IMAGENES = 'public, max-age=86400';

/**
 * En el panel, solo el navegador del admin: la sesión ya se revisó y no hace falta que pase por
 * Cloudflare. Un día, igual que en la web.
 */
export const CACHE_IMAGENES_PANEL = 'private, max-age=86400';

const TIPOS = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' } as const;
type Extension = keyof typeof TIPOS;

/** Las que sube el admin (3.4): `productos/<uuid v4>.webp`, el nombre que crea la API. */
const ARCHIVO_PROPIO =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/;
/** Las del seed: `catalogo/imagenes/<categoría>/<referencia>.png`, en minúsculas y con guiones. */
const CATEGORIA = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ARCHIVO_CATALOGO = /^[a-z0-9][a-z0-9-]{0,95}\.(png|webp|jpg)$/;

const SIN_IMAGEN = 'La imagen no existe.';

/**
 * Envía una foto del catálogo de `IMAGENES_DIR`, para la web del cliente y para el panel. Solo
 * dos formas de ruta, cada segmento con su patrón: nada de `..`, `%2F` ni otra carpeta de
 * `IMAGENES_DIR`. Ni el archivo ni una carpeta pueden ser un enlace que lleve afuera, y el
 * archivo se lee del mismo descriptor que se revisó (docs/03 §29).
 */
export class LectorImagenes {
  constructor(
    private readonly carpeta: string,
    private readonly cache: string,
  ) {}

  async propia(archivo: string, respuesta: FastifyReply) {
    if (!ARCHIVO_PROPIO.test(archivo)) throw noEncontrado(SIN_IMAGEN);
    await this.enviar(join('productos', archivo), 'webp', respuesta);
  }

  async delCatalogo(categoria: string, archivo: string, respuesta: FastifyReply) {
    const extension = ARCHIVO_CATALOGO.exec(archivo)?.[1] as Extension | undefined;
    if (!CATEGORIA.test(categoria) || !extension) throw noEncontrado(SIN_IMAGEN);
    await this.enviar(join('catalogo', 'imagenes', categoria, archivo), extension, respuesta);
  }

  private async enviar(ruta: string, extension: Extension, respuesta: FastifyReply) {
    const base = await realpath(this.carpeta).catch(() => null);
    const completa = join(this.carpeta, ruta);
    // El último tramo no puede ser un enlace, ni siquiera a un archivo de adentro.
    const enlace = await lstat(completa).catch(() => null);
    if (!base || !enlace?.isFile()) throw noEncontrado(SIN_IMAGEN);
    // Las carpetas del camino, ya resueltas, deben quedar dentro de la carpeta de imágenes.
    const real = await realpath(completa).catch(() => null);
    if (!real?.startsWith(base + sep)) throw noEncontrado(SIN_IMAGEN);
    // O_NOFOLLOW (no existe en Windows) cierra el cambio del archivo por un enlace entre la
    // revisión y la apertura; el tamaño y el tipo salen del descriptor que se va a leer.
    const archivo = await open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(
      () => null,
    );
    if (!archivo) throw noEncontrado(SIN_IMAGEN);
    const info = await archivo.stat().catch(() => null);
    if (!info?.isFile()) {
      await archivo.close();
      throw noEncontrado(SIN_IMAGEN);
    }
    await respuesta
      .header('content-type', TIPOS[extension])
      .header('content-length', info.size)
      .header('content-disposition', 'inline')
      .header('cache-control', this.cache)
      .header('cross-origin-resource-policy', 'same-origin')
      .send(archivo.createReadStream());
  }
}

/**
 * Fotos de los productos para las tarjetas de la web del cliente (tarea 6.2, ADR-008). Son
 * del catálogo, no de un cliente: se sirven sin sesión, como lo haría Caddy con una carpeta.
 */
@Controller('api/cliente/imagenes')
export class ImagenesPublicasController {
  private readonly lector: LectorImagenes;

  constructor(@Inject(ENTORNO) entorno: Entorno) {
    this.lector = new LectorImagenes(entorno.IMAGENES_DIR, CACHE_IMAGENES);
  }

  @Get('productos/:archivo')
  async propia(@Param('archivo') archivo: string, @Res() respuesta: FastifyReply) {
    await this.lector.propia(archivo, respuesta);
  }

  @Get('catalogo/imagenes/:categoria/:archivo')
  async delCatalogo(
    @Param('categoria') categoria: string,
    @Param('archivo') archivo: string,
    @Res() respuesta: FastifyReply,
  ) {
    await this.lector.delCatalogo(categoria, archivo, respuesta);
  }
}

/**
 * Las mismas fotos para el panel (rediseño, etapa 2: miniaturas de Productos y la ficha). Van
 * por `/admin-api`, con la guardia de siempre (sesión completa y Access): el panel no carga
 * nada de la web del cliente y su CSP solo permite imágenes propias.
 */
@Controller('admin-api/imagenes')
// Pintar una foto no es actividad del admin: no estira los 30 minutos sin uso ni escribe la sesión.
@SinActividad()
export class ImagenesPanelController {
  private readonly lector: LectorImagenes;

  constructor(@Inject(ENTORNO) entorno: Entorno) {
    this.lector = new LectorImagenes(entorno.IMAGENES_DIR, CACHE_IMAGENES_PANEL);
  }

  @Get('productos/:archivo')
  async propia(@Param('archivo') archivo: string, @Res() respuesta: FastifyReply) {
    await this.lector.propia(archivo, respuesta);
  }

  @Get('catalogo/imagenes/:categoria/:archivo')
  async delCatalogo(
    @Param('categoria') categoria: string,
    @Param('archivo') archivo: string,
    @Res() respuesta: FastifyReply,
  ) {
    await this.lector.delCatalogo(categoria, archivo, respuesta);
  }
}
