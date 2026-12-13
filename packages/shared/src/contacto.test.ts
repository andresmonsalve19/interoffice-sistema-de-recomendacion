import { describe, expect, it } from 'vitest';
import { CORREO_COMERCIAL, enlaceTelefono, TELEFONOS_COMERCIAL } from './contacto.js';

describe('contacto de comercial', () => {
  it('trae los dos celulares y el correo de context/01', () => {
    expect(TELEFONOS_COMERCIAL).toEqual(['313 529 34 49', '314 594 89 23']);
    expect(CORREO_COMERCIAL).toBe('comercial@interoffice.com.co');
  });

  it('arma el enlace tel: con el indicativo y sin espacios', () => {
    expect(enlaceTelefono('313 529 34 49')).toBe('tel:+573135293449');
  });
});
