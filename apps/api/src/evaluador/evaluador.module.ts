import { type DynamicModule, Module } from '@nestjs/common';
import {
  EvaluadorService,
  OPCIONES_EVALUADOR,
  OPCIONES_EVALUADOR_DEFECTO,
  type OpcionesEvaluador,
} from './evaluador.service.js';

/**
 * El evaluador asíncrono (tarea 7.1, ADR-025): califica las conversaciones terminadas con el
 * agente EVALUADOR. Sin rutas: el panel lee la calificación desde las conversaciones.
 */
@Module({})
export class EvaluadorModule {
  static con(opciones: Partial<OpcionesEvaluador> = {}): DynamicModule {
    return {
      module: EvaluadorModule,
      providers: [
        { provide: OPCIONES_EVALUADOR, useValue: { ...OPCIONES_EVALUADOR_DEFECTO, ...opciones } },
        EvaluadorService,
      ],
      exports: [EvaluadorService],
    };
  }
}
