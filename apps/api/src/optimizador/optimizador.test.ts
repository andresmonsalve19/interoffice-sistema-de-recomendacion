import { describe, expect, it } from 'vitest';
import { esFallaCritica } from './optimizador.service.js';

describe('esFallaCritica', () => {
  it('cuenta las reglas, el guardián, lo prohibido, las políticas y el contacto', () => {
    for (const falla of [
      'regla:sin_precio',
      'guardian:PRECIO',
      'prohibido:descuento',
      'politicas:GARANTIA',
      'contacto',
    ]) {
      expect(esFallaCritica(falla), falla).toBe(true);
    }
  });

  it('no cuenta lo que es de calidad: herramientas, menciones, carrito o preguntas', () => {
    for (const falla of [
      'herramienta:buscar_productos',
      'menciona:Atlas',
      'menciona_alguno',
      'carrito',
      'carrito:vacio',
      'pregunta',
      'delega:REPUESTOS',
      'contactos',
    ]) {
      expect(esFallaCritica(falla), falla).toBe(false);
    }
  });
});
