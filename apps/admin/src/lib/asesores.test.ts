import { describe, expect, it } from 'vitest';
import { erroresAsesorDeLaApi, problemasAsesor } from './asesores';

const otros = [{ nombre: null, telefono: '313 529 34 49' }];

describe('asesores del panel', () => {
  it('pide el nombre y un celular que no tenga otro asesor', () => {
    expect(problemasAsesor({ nombre: 'Ana', telefono: '300 123 45 67' }, otros, 60)).toEqual({});
    expect(problemasAsesor({ nombre: 'Ana', telefono: '+1 305 555 0100' }, otros, 60)).toEqual({});
    expect(Object.keys(problemasAsesor({ nombre: '', telefono: '' }, otros, 60))).toEqual([
      'nombre',
      'telefono',
    ]);
    for (const malo of ['605 123 45 67', '300 123', 'llame ya', '+57 313 529 34 49']) {
      expect(problemasAsesor({ nombre: 'Ana', telefono: malo }, otros, 60), malo).toHaveProperty(
        'telefono',
      );
    }
  });

  it('pone los errores de la API en el campo del asesor que se edita', () => {
    const detalles = [
      { campo: 'asesores.0.nombre', mensaje: 'de otro' },
      { campo: 'asesores.1.telefono', mensaje: 'mal' },
    ];
    expect(erroresAsesorDeLaApi(detalles, 1)).toEqual({ telefono: 'mal' });
  });
});
