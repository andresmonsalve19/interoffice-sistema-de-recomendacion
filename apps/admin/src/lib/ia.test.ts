import { describe, expect, it } from 'vitest';
import {
  AGENTE,
  AGENTES,
  errorDeClave,
  errorDePrompt,
  esAgente,
  limpiarClave,
  MAX_PROMPT,
  textoTemperatura,
  validarAgente,
} from './ia';

const VALIDO = { proveedor: 'OPENAI', modelo: 'gpt-5-mini', temperatura: '0,3', maxTokens: '800' };

describe('configuración de IA en el panel', () => {
  it('tiene nombre y tarea para cada agente de docs/04', () => {
    expect(AGENTES).toHaveLength(6);
    for (const agente of AGENTES) expect(AGENTE[agente].nombre).toBeTruthy();
    expect(esAgente('ASESOR')).toBe(true);
    expect(esAgente('asesor')).toBe(false);
  });

  it('acepta una clave pegada con espacios en los extremos y rechaza las que no sirven', () => {
    const clave = `sk-proj-${'a'.repeat(40)}`;
    expect(errorDeClave(`  ${clave}\n`)).toBeNull();
    expect(limpiarClave(`  ${clave}\n`)).toBe(clave);
    expect(errorDeClave('')).toMatch(/Pegue/);
    expect(errorDeClave(`sk proj ${'a'.repeat(30)}`)).toMatch(/espacios/);
    expect(errorDeClave('corta')).toMatch(/20 a 300/);
    expect(errorDeClave(`ñ${'a'.repeat(30)}`)).toMatch(/tildes/);
  });

  it('valida el agente con coma decimal y separador de miles', () => {
    expect(validarAgente(VALIDO).datos).toEqual({
      proveedor: 'OPENAI',
      modelo: 'gpt-5-mini',
      temperatura: 0.3,
      maxTokens: 800,
    });
    expect(
      validarAgente({ ...VALIDO, temperatura: '0.456', maxTokens: '4.096' }).datos,
    ).toMatchObject({
      temperatura: 0.46,
      maxTokens: 4096,
    });
  });

  it('marca cada campo malo del agente', () => {
    const { errores } = validarAgente({
      proveedor: 'MISTRAL',
      modelo: 'gpt 5',
      temperatura: '3',
      maxTokens: '1,5',
    });
    expect(Object.keys(errores ?? {}).sort()).toEqual(
      ['maxTokens', 'modelo', 'proveedor', 'temperatura'].sort(),
    );
    expect(validarAgente({ ...VALIDO, temperatura: '' }).errores).toHaveProperty('temperatura');
    expect(validarAgente({ ...VALIDO, maxTokens: '0' }).errores).toHaveProperty('maxTokens');
    expect(validarAgente({ ...VALIDO, maxTokens: '128001' }).errores).toHaveProperty('maxTokens');
    expect(validarAgente({ ...VALIDO, modelo: ' ' }).errores).toHaveProperty('modelo');
  });

  it('valida el texto del prompt y muestra la temperatura con coma', () => {
    expect(errorDePrompt('  ')).toMatch(/Escriba/);
    expect(errorDePrompt('x'.repeat(MAX_PROMPT))).toBeNull();
    expect(errorDePrompt('x'.repeat(MAX_PROMPT + 1))).toMatch(/pasa de/);
    expect(textoTemperatura(0.3)).toBe('0,3');
  });
});
