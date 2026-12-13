import { Module } from '@nestjs/common';
import { AsesorModule } from '../asesor/asesor.module.js';
import { EvaluacionService } from './evaluacion.service.js';

/**
 * El set dorado (tarea 5.3, ADR-018): corre los casos por el chat del asesor y guarda el
 * `EvalRun`. Sin rutas por ahora; el panel lo usará en la fase 7 (propuestas de mejora).
 */
@Module({
  imports: [AsesorModule],
  providers: [EvaluacionService],
  exports: [EvaluacionService],
})
export class EvaluacionModule {}
