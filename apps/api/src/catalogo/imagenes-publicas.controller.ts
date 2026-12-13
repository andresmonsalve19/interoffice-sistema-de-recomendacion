import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { noEncontrado } from '../comun/bd.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';

/** Las fotos del catálogo cambian poco: un día en la caché del navegador y de Cloudflare. */
export const CACHE_IMAGENES = 'public, max-age=86400';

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
 * Fotos de los productos para las tarjetas de la web del cliente (tarea 6.2, ADR-008). Son
 * del catálogo, no de un cliente: se sirven sin sesión, como lo haría Caddy con una carpeta.
 * Solo dos formas de ruta, cada segmento con su patrón: nada de `..`, `%2F` ni otra carpeta
 * de `IMAGENES_DIR`. Un enlace simbólico no se sigue (docs/03 §29).
 */
@Controller('api/cliente/imagenes')
export class ImagenesPublicasController {
  constructor(@Inject(ENTORNO) private readonly entorno: Entorno) {}

  @Get('productos/:archivo')
  async propia(@Param('archivo') archivo: string, @Res() respuesta: FastifyReply) {
    if (!ARCHIVO_PROPIO.test(archivo)) throw noEncontrado(SIN_IMAGEN);
    await this.enviar(join('productos', archivo), 'webp', respuesta);
  }

  @Get('catalogo/imagenes/:categoria/:archivo')
  async delCatalogo(
    @Param('categoria') categoria: string,
    @Param('archivo') archivo: string,
    @Res() respuesta: FastifyReply,
  ) {
    const extension = ARCHIVO_CATALOGO.exec(archivo)?.[1] as Extension | undefined;
    if (!CATEGORIA.test(categoria) || !extension) throw noEncontrado(SIN_IMAGEN);
    await this.enviar(join('catalogo', 'imagenes', categoria, archivo), extension, respuesta);
  }

  private async enviar(ruta: string, extension: Extension, respuesta: FastifyReply) {
    const completa = join(this.entorno.IMAGENES_DIR, ruta);
    const info = await lstat(completa).catch(() => null);
    if (!info?.isFile()) throw noEncontrado(SIN_IMAGEN);
    await respuesta
      .header('content-type', TIPOS[extension])
      .header('content-length', info.size)
      .header('content-disposition', 'inline')
      .header('cache-control', CACHE_IMAGENES)
      .header('cross-origin-resource-policy', 'same-origin')
      .send(createReadStream(completa));
  }
}
