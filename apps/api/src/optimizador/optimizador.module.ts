import { Module } from '@nestjs/common';
import { EvaluacionModule } from '../evaluacion/evaluacion.module.js';
import { OptimizadorService } from './optimizador.service.js';

/**
 * El optimizador (tarea 7.3, ADR-027): propone cambios de prompt con evidencia y los prueba con
 * el set dorado. Por ahora corre desde la consola; el panel los aprueba en la 7.4.
 */
@Module({
  imports: [EvaluacionModule],
  providers: [OptimizadorService],
  exports: [OptimizadorService],
})
export class OptimizadorModule {}
