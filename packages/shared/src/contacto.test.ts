import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  CORREO_COMERCIAL,
  DIRECCION_BODEGA,
  enlaceTelefono,
  RAZON_SOCIAL,
  SITIO_WEB,
  TELEFONOS_COMERCIAL,
} from './contacto.js';

describe('contacto de comercial', () => {
  it('trae los dos celulares y el correo de context/01', () => {
    expect(TELEFONOS_COMERCIAL).toEqual(['313 529 34 49', '314 594 89 23']);
    expect(CORREO_COMERCIAL).toBe('comercial@interoffice.com.co');
  });

  it('arma el enlace tel: con el indicativo y sin espacios', () => {
    expect(enlaceTelefono('313 529 34 49')).toBe('tel:+573135293449');
  });

  it('razón social, bodega y sitio web están en la ficha de context/01', () => {
    const ficha = readFileSync(
      new URL('../../../context/01-empresa-interoffice.md', import.meta.url),
      'utf8',
    );
    for (const dato of [RAZON_SOCIAL, DIRECCION_BODEGA, SITIO_WEB]) expect(ficha).toContain(dato);
  });
});
