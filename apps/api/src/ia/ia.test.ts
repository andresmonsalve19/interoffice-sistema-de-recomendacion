import { describe, expect, it } from 'vitest';
import { esModeloValido } from '@interoffice/ai';
import { CLAVE_EN_TEXTO } from './ia.controller.js';
import { CLAVE_API } from './esquemas.js';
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
    for (const [proveedor, bueno] of [
      ['OPENAI', 'gpt-5-mini'],
      ['OPENAI', 'ft:gpt-4o:org@x'],
      ['ANTHROPIC', 'claude-sonnet-5-5'],
      ['GOOGLE', 'gemini-3-pro'],
      ['GOOGLE', 'models/gemini-3-pro'],
      ['GOOGLE', 'tunedModels/mi-modelo-1'],
    ] as const) {
      expect(esModeloValido(proveedor, bueno), bueno).toBe(true);
    }
    for (const malo of ['', '-gpt', 'gpt 5', 'a'.repeat(101), 'gpt\n', 'a..b']) {
      expect(esModeloValido('OPENAI', malo), malo).toBe(false);
    }
  });

  it('no deja que el nombre del modelo cambie la ruta de la URL del proveedor', () => {
    expect(esModeloValido('OPENAI', 'models/gpt')).toBe(false);
    expect(esModeloValido('ANTHROPIC', 'v1/claude')).toBe(false);
    for (const malo of [
      'models/x/../../v1beta/files/abc',
      'models/../files',
      'files/abc',
      'models/a/b',
      'models//a',
      'models/',
    ]) {
      expect(esModeloValido('GOOGLE', malo), malo).toBe(false);
    }
  });

  it('reconoce claves de API dentro del texto de un prompt', () => {
    for (const clave of [
      `sk-${'a'.repeat(20)}`,
      `sk-proj-${'B1_'.repeat(8)}`,
      `sk-ant-api03-${'c'.repeat(20)}`,
      `AIza${'d'.repeat(35)}`,
    ]) {
      expect(CLAVE_EN_TEXTO.test(`Use la clave ${clave} para todo`), clave).toBe(true);
    }
    for (const texto of ['Pregunte el NIT del cliente', 'risk-free', 'sk-corta']) {
      expect(CLAVE_EN_TEXTO.test(texto), texto).toBe(false);
    }
  });

  it('la huella de un prompt es el SHA-256 de su texto', () => {
    expect(huellaPrompt('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(huellaPrompt('a')).not.toBe(huellaPrompt('b'));
  });
});
