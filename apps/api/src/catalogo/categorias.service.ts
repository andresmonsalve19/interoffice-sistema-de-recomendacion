import { Inject, Injectable } from '@nestjs/common';
import { type ClientePrisma, slug } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { definidos, type Edicion } from '../comun/esquemas.js';
import { PRISMA } from '../configuracion.js';

const CAMPOS = { id: true, slug: true, nombre: true, orden: true } as const;
const NO_EXISTE = 'La categoría no existe.';

export interface DatosCategoria {
  nombre: string;
  orden: number;
}

/**
 * Categorías del catálogo: las secciones de la lista de precios (p. ej. "SILLAS GERENTES").
 * El `slug` se arma del nombre al crearla y no cambia: es la clave con que la importación de la
 * lista (3.5) encuentra la sección. Renombrar solo cambia el nombre que se muestra.
 */
@Injectable()
export class CategoriasService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  async listar() {
    const filas = await this.bd.category.findMany({
      orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
      select: { ...CAMPOS, _count: { select: { productos: true } } },
    });
    return filas.map(({ _count, ...fila }) => ({ ...fila, productos: _count.productos }));
  }

  async crear(datos: DatosCategoria, actor: Actor) {
    const clave = slug(datos.nombre);
    if (!clave) {
      throw new ErrorApi(400, 'entrada_invalida', 'El nombre necesita letras o números.');
    }
    try {
      return await this.bd.$transaction(async (tx) => {
        const creada = await tx.category.create({
          data: { ...datos, slug: clave },
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'categoria.creada',
            entidad: 'Category',
            entidadId: creada.id,
            antes: null,
            despues: creada,
          },
          tx,
        );
        return creada;
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: 'Ya existe una categoría con ese nombre.' });
    }
  }

  async editar(id: string, datos: Edicion<DatosCategoria>, actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        const antes = await tx.category.findUnique({ where: { id }, select: CAMPOS });
        if (!antes) throw noEncontrado(NO_EXISTE);
        const despues = await tx.category.update({
          where: { id },
          data: definidos(datos),
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'categoria.editada',
            entidad: 'Category',
            entidadId: id,
            antes,
            despues,
          },
          tx,
        );
        return despues;
      });
    } catch (error) {
      traducirErrorBd(error, {
        duplicado: 'Ya existe una categoría con ese nombre.',
        noEncontrado: NO_EXISTE,
      });
    }
  }

  /** Solo una categoría vacía: los productos se mueven antes a otra. */
  async borrar(id: string, actor: Actor) {
    await this.bd.$transaction(async (tx) => {
      const antes = await tx.category.findUnique({
        where: { id },
        select: { ...CAMPOS, _count: { select: { productos: true } } },
      });
      if (!antes) throw noEncontrado(NO_EXISTE);
      if (antes._count.productos > 0) {
        throw new ErrorApi(
          409,
          'en_uso',
          'La categoría tiene productos: muévalos a otra antes de borrarla.',
        );
      }
      try {
        await tx.category.delete({ where: { id } });
      } catch (error) {
        // Un producto creado en esta categoría mientras tanto (Restrict en la BD).
        traducirErrorBd(error, { enUso: 'La categoría tiene productos.' });
      }
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'categoria.borrada',
          entidad: 'Category',
          entidadId: id,
          antes,
          despues: null,
        },
        tx,
      );
    });
  }
}
