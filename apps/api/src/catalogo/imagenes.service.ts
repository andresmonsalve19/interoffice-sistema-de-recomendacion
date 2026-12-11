import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { definidos, type Edicion } from '../comun/esquemas.js';
import { ENTORNO, PRISMA } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { recodificarImagen } from './imagen.js';

/** Carpeta de las imágenes que sube el admin, dentro de `IMAGENES_DIR`. */
const CARPETA = 'productos';
/** Solo los archivos que crea esta API se borran: nunca una ruta del seed ni otra cosa. */
const RUTA_PROPIA =
  /^productos\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/;
/** Tope de imágenes por producto. */
export const MAX_IMAGENES = 12;

const CAMPOS = { id: true, productId: true, path: true, alt: true, orden: true } as const;
const SIN_PRODUCTO = 'El producto no existe.';
const SIN_IMAGEN = 'La imagen no existe.';

export interface DatosImagen {
  alt: string;
  orden: number;
}

/**
 * Imágenes de los productos (tarea 3.4). Se guardan recodificadas a WebP con un nombre
 * aleatorio en `IMAGENES_DIR/productos/` (volumen del VPS, docs/02). Servirlas a la web y al
 * panel es de las fases 4 y 6 (con `nosniff` y `Content-Disposition`, docs/03 §2).
 */
@Injectable()
export class ImagenesService {
  private readonly registro = new Logger(ImagenesService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  /** El texto alternativo empieza con el nombre del producto; se cambia después. */
  async subir(productoId: string, datos: Buffer, actor: Actor) {
    const producto = await this.bd.product.findUnique({
      where: { id: productoId },
      select: { nombre: true, _count: { select: { imagenes: true } } },
    });
    if (!producto) throw noEncontrado(SIN_PRODUCTO);
    if (producto._count.imagenes >= MAX_IMAGENES) {
      throw new ErrorApi(
        409,
        'demasiadas_imagenes',
        `Un producto tiene como máximo ${MAX_IMAGENES} imágenes.`,
      );
    }
    const webp = await recodificarImagen(datos);
    const ruta = `${CARPETA}/${randomUUID()}.webp`;
    await mkdir(join(this.entorno.IMAGENES_DIR, CARPETA), { recursive: true });
    await writeFile(join(this.entorno.IMAGENES_DIR, ruta), webp, { flag: 'wx', mode: 0o640 });
    try {
      return await this.bd.$transaction(async (tx) => {
        // Bloquea el producto: dos subidas a la vez no pasan juntas del tope ni del orden.
        const bloqueado = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Product" WHERE id = ${productoId}::uuid FOR UPDATE`;
        if (bloqueado.length === 0) throw noEncontrado(SIN_PRODUCTO);
        const { _count, _max } = await tx.productImage.aggregate({
          where: { productId: productoId },
          _count: true,
          _max: { orden: true },
        });
        if (_count >= MAX_IMAGENES) {
          throw new ErrorApi(
            409,
            'demasiadas_imagenes',
            `Un producto tiene como máximo ${MAX_IMAGENES} imágenes.`,
          );
        }
        const creada = await tx.productImage.create({
          data: {
            productId: productoId,
            path: ruta,
            alt: producto.nombre.slice(0, 200),
            orden: (_max.orden ?? -1) + 1,
          },
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'imagen.agregada',
            entidad: 'ProductImage',
            entidadId: creada.id,
            antes: null,
            despues: creada,
          },
          tx,
        );
        return creada;
      });
    } catch (error) {
      await this.borrarArchivos([ruta]);
      throw error;
    }
  }

  async editar(productoId: string, imagenId: string, datos: Edicion<DatosImagen>, actor: Actor) {
    return this.bd.$transaction(async (tx) => {
      const antes = await tx.productImage.findFirst({
        where: { id: imagenId, productId: productoId },
        select: CAMPOS,
      });
      if (!antes) throw noEncontrado(SIN_IMAGEN);
      const despues = await tx.productImage.update({
        where: { id: imagenId },
        data: definidos(datos),
        select: CAMPOS,
      });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'imagen.editada',
          entidad: 'ProductImage',
          entidadId: imagenId,
          antes,
          despues,
        },
        tx,
      );
      return despues;
    });
  }

  async borrar(productoId: string, imagenId: string, actor: Actor) {
    const antes = await this.bd.$transaction(async (tx) => {
      const fila = await tx.productImage.findFirst({
        where: { id: imagenId, productId: productoId },
        select: CAMPOS,
      });
      if (!fila) throw noEncontrado(SIN_IMAGEN);
      await tx.productImage.delete({ where: { id: imagenId } });
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'imagen.borrada',
          entidad: 'ProductImage',
          entidadId: imagenId,
          antes: fila,
          despues: null,
        },
        tx,
      );
      return fila;
    });
    await this.borrarArchivos([antes.path]);
  }

  /**
   * Borra del disco los archivos que creó esta API y que ya ninguna fila usa. Se llama después
   * de confirmar en la BD; si falla, queda un archivo huérfano (en el log), nunca una fila rota.
   */
  async borrarArchivos(rutas: readonly string[]): Promise<void> {
    const propias = rutas.filter((ruta) => RUTA_PROPIA.test(ruta));
    if (propias.length === 0) return;
    const enUso = await this.bd.productImage.findMany({
      where: { path: { in: propias } },
      select: { path: true },
    });
    const usadas = new Set(enUso.map((fila) => fila.path));
    for (const ruta of propias) {
      if (usadas.has(ruta)) continue;
      try {
        await rm(join(this.entorno.IMAGENES_DIR, ruta), { force: true });
      } catch {
        this.registro.warn(`No se pudo borrar la imagen ${ruta} del disco`);
      }
    }
  }
}
