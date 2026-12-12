import { describe, expect, it } from 'vitest';
import { CLAVE_API, NOMBRE_MODELO } from './ia.controller.js';
import { huellaPrompt } from './prompts.service.js';

describe('formatos de la configuración de IA', () => {
  it('acepta claves de API en ASCII visible, sin espacios, de 20 a 300 caracteres', () => {
    expect(CLAVE_API.test(`sk-proj-${'a'.repeat(40)}`)).toBe(true);
    expect(CLAVE_API.test('x'.repeat(300))).toBe(true);
    for (const mala of [
      'x'.repeat(19),
      'x'.repeat(301),
      `sk ${'a'.repeat(30)}`,
      `${'a'.repeat(30)}\n`,
      `ñ${'a'.repeat(30)}`,
    ]) {
      expect(CLAVE_API.test(mala)).toBe(false);
    }
  });

  it('acepta nombres de modelo de los tres proveedores y rechaza espacios o un guion inicial', () => {
    for (const bueno of [
      'gpt-5-mini',
      'claude-sonnet-5-5',
      'models/gemini-3-pro',
      'ft:gpt-4o:org@x',
    ]) {
      expect(NOMBRE_MODELO.test(bueno)).toBe(true);
    }
    for (const malo of ['', '-gpt', 'gpt 5', 'a'.repeat(101), 'gpt\n']) {
      expect(NOMBRE_MODELO.test(malo)).toBe(false);
    }
  });

  it('la huella de un prompt es el SHA-256 de su texto', () => {
    expect(huellaPrompt('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(huellaPrompt('a')).not.toBe(huellaPrompt('b'));
  });
});
