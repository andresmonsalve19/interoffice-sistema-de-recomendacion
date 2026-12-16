import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { CategoriasController } from './categorias.controller.js';
import { CategoriasService } from './categorias.service.js';
import { ImagenesController } from './imagenes.controller.js';
import {
  ImagenesPanelController,
  ImagenesPublicasController,
} from './imagenes-publicas.controller.js';
import { ImagenesService } from './imagenes.service.js';
import { PaquetesController } from './paquetes.controller.js';
import { PaquetesService } from './paquetes.service.js';
import { ProductosController } from './productos.controller.js';
import { ProductosService } from './productos.service.js';

/**
 * Catálogo del admin (tarea 3.4) y las fotos para la web del cliente (6.2). Requiere `PRISMA` y
 * `ENTORNO` globales.
 */
@Module({
  imports: [AuditoriaModule],
  controllers: [
    CategoriasController,
    ProductosController,
    ImagenesController,
    PaquetesController,
    ImagenesPublicasController,
    ImagenesPanelController,
  ],
  providers: [CategoriasService, ProductosService, ImagenesService, PaquetesService],
})
export class CatalogoModule {}
