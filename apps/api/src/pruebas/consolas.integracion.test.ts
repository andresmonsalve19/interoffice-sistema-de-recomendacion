import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import { EvaluacionCliModule } from '../evaluacion/cli.module.js';
import { EvaluacionService } from '../evaluacion/evaluacion.service.js';
import { EvaluadorCliModule } from '../evaluador/cli.module.js';
import { EvaluadorService } from '../evaluador/evaluador.service.js';
import { OptimizadorCliModule } from '../optimizador/cli.module.js';
import { OptimizadorService } from '../optimizador/optimizador.service.js';
import { conBd } from './app-bd.prueba.js';

/**
 * Las consolas (set dorado, evaluador y optimizador) levantan solo una parte de la app: un
 * servicio nuevo que pida algo que esa parte no trae las deja sin arrancar, y las pruebas de la
 * app completa no lo ven (revisión de la etapa 7). Aquí solo se arman, sin llamar a la IA.
 */
describe.skipIf(!conBd)('las consolas arrancan', () => {
  const entorno = { ...ENTORNO_PRUEBA, DATABASE_URL: process.env['DATABASE_URL'] ?? '' };

  it.each([
    ['evaluar', () => EvaluacionCliModule.con(entorno), EvaluacionService],
    ['calificar', () => EvaluadorCliModule.con(entorno), EvaluadorService],
    ['optimizar', () => OptimizadorCliModule.con(entorno), OptimizadorService],
  ] as const)('%s', async (_nombre, modulo, servicio) => {
    const app = await NestFactory.createApplicationContext(modulo(), {
      logger: false,
      abortOnError: false,
    });
    try {
      expect(app.get(servicio)).toBeDefined();
    } finally {
      await app.close();
    }
  });
});
