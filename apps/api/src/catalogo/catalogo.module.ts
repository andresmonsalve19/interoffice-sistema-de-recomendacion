import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { CategoriasController } from './categorias.controller.js';
import { CategoriasService } from './categorias.service.js';
import { ImagenesController } from './imagenes.controller.js';
import { ImagenesService } from './imagenes.service.js';
import { ProductosController } from './productos.controller.js';
import { ProductosService } from './productos.service.js';

/** Catálogo del admin (tarea 3.4). Requiere `PRISMA` y `ENTORNO` globales. */
@Module({
  imports: [AuditoriaModule],
  controllers: [CategoriasController, ProductosController, ImagenesController],
  providers: [CategoriasService, ProductosService, ImagenesService],
})
export class CatalogoModule {}
