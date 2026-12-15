import { Module } from '@nestjs/common';
import { EvaluacionModule } from '../evaluacion/evaluacion.module.js';
import { OptimizadorService } from './optimizador.service.js';

/**
 * El optimizador (tarea 7.3, ADR-027): propone cambios de prompt con evidencia y los prueba con
 * el set dorado. Solo lo importa la consola (`cli.ts`): la API no lo registra, para que ninguna
 * ruta pueda dispararlo. El panel aprueba las propuestas en la 7.4.
 */
@Module({
  imports: [EvaluacionModule],
  providers: [OptimizadorService],
  exports: [OptimizadorService],
})
export class OptimizadorModule {}
