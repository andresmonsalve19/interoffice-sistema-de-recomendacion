import { describe, expect, it } from 'vitest';
import {
  cambios,
  nombreAccion,
  nombreCampo,
  nombreEntidad,
  PATRON_ACCION,
  rangoAuditoria,
  rutaEntidad,
  valorLegible,
} from './auditoria';
import {
  nombreErrorEvaluacion,
  agruparCalificaciones,
  conFechasEnOrden,
  fechasEnOrden,
  nombreAgente,
  PATRON_LISTA,
} from './conversaciones';
import { diaSiguiente, esDia, leerFiltros } from './filtros';

const ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

describe('filtros de fecha, entero y patrón', () => {
  it('acepta solo días que existen', () => {
    expect(esDia('2032-02-29')).toBe(true);
    expect(esDia('2031-02-29')).toBe(false);
    expect(esDia('2031-13-01')).toBe(false);
    expect(esDia('2031-1-01')).toBe(false);
  });

  it('pasa al día siguiente, también al cambiar de mes y de año', () => {
    expect(diaSiguiente('2031-01-31')).toBe('2031-02-01');
    expect(diaSiguiente('2031-12-31')).toBe('2032-01-01');
  });

  it('deja vacío lo que no cumple el tipo', () => {
    const parametros = new URLSearchParams({
      desde: '2031-02-30',
      hasta: '2031-03-01',
      lista: '0',
      numero: '12',
      accion: 'producto.<b>',
      entidad: 'Product',
    });
    expect(
      leerFiltros(parametros, {
        desde: 'fecha',
        hasta: 'fecha',
        lista: 'entero',
        numero: 'entero',
        accion: PATRON_ACCION,
        entidad: /^[A-Za-z]+$/,
      }),
    ).toEqual({
      desde: '',
      hasta: '2031-03-01',
      lista: '',
      numero: '12',
      accion: '',
      entidad: 'Product',
    });
  });
});

describe('conversaciones', () => {
  it('ordena las fechas si vienen al revés', () => {
    expect(fechasEnOrden('2031-05-10', '2031-05-01')).toEqual({
      desde: '2031-05-01',
      hasta: '2031-05-10',
    });
    expect(fechasEnOrden('', '2031-05-01')).toEqual({ desde: '', hasta: '2031-05-01' });
    expect(conFechasEnOrden({ desde: '2031-05-10', hasta: '2031-05-01', lista: '1' })).toEqual({
      filtros: { desde: '2031-05-01', hasta: '2031-05-10', lista: '1' },
      intercambiadas: true,
    });
    expect(conFechasEnOrden({ desde: '2031-05-01', hasta: '' }).intercambiadas).toBe(false);
  });

  it('acepta números de lista con el tope de la API', () => {
    expect(PATRON_LISTA.test('2')).toBe(true);
    expect(PATRON_LISTA.test('9999')).toBe(true);
    expect(PATRON_LISTA.test('40000')).toBe(false);
    expect(PATRON_LISTA.test('0')).toBe(false);
  });

  it('agrupa las calificaciones por mensaje; las generales y las de mensajes omitidos, aparte', () => {
    const base = { comentario: null, createdAt: '2031-05-01T10:00:00Z' };
    const grupos = agruparCalificaciones(
      [
        { ...base, id: '1', valor: 'UP', messageId: 'm1' },
        { ...base, id: '2', valor: 'DOWN', messageId: null },
        { ...base, id: '3', valor: 'DOWN', messageId: 'm1' },
        { ...base, id: '4', valor: 'UP', messageId: 'viejo' },
      ],
      new Set(['m1']),
    );
    expect(grupos.porMensaje.get('m1')?.map((c) => c.id)).toEqual(['1', '3']);
    expect(grupos.generales.map((c) => c.id)).toEqual(['2']);
    expect(grupos.deOmitidos.map((c) => c.id)).toEqual(['4']);
  });

  it('nombra los agentes y deja tal cual uno desconocido', () => {
    expect(nombreAgente('GUARDIAN')).toBe('Guardián de políticas');
    expect(nombreAgente('OTRO')).toBe('OTRO');
  });
});

describe('auditoría', () => {
  it('convierte días de Colombia al rango de la API, con el «hasta» entero', () => {
    expect(rangoAuditoria('2031-05-01', '2031-05-31')).toEqual({
      desde: '2031-05-01T00:00:00-05:00',
      hasta: '2031-06-01T00:00:00-05:00',
    });
    expect(rangoAuditoria('', '')).toEqual({ desde: '', hasta: '' });
  });

  it('muestra solo los campos que cambiaron al editar', () => {
    expect(
      cambios({ nombre: 'A', precio: 10, activo: true }, { nombre: 'B', precio: 10, activo: true }),
    ).toEqual([{ campo: 'nombre', antes: 'A', despues: 'B' }]);
  });

  it('muestra todos los campos al crear o al borrar', () => {
    expect(cambios(null, { nombre: 'A', precio: 10 })).toHaveLength(2);
    expect(cambios({ nombre: 'A' }, null)).toEqual([
      { campo: 'nombre', antes: 'A', despues: undefined },
    ]);
    expect(cambios(null, null)).toEqual([]);
  });

  it('compara listas y objetos por su contenido', () => {
    expect(cambios({ alertas: [50, 80] }, { alertas: [50, 80] })).toEqual([]);
    expect(cambios({ alertas: [50, 80] }, { alertas: [50, 90] })).toHaveLength(1);
  });

  it('muestra completo un registro que no es un objeto', () => {
    expect(cambios(null, 'texto')).toEqual([{ campo: 'valor', antes: null, despues: 'texto' }]);
  });

  it('escribe los valores cortos y legibles', () => {
    expect(valorLegible(null)).toBe('(vacío)');
    expect(valorLegible(undefined)).toBe('(no estaba)');
    expect(valorLegible(false)).toBe('no');
    expect(valorLegible([50, 80])).toBe('[50,80]');
    expect(valorLegible('x'.repeat(300))).toHaveLength(201);
    // Las fechas salen en la hora de Colombia (UTC-5): las 5:00 UTC son la medianoche.
    expect(valorLegible('2026-09-17T05:00:00.000Z')).toMatch(/^17\/09\/2026, 12:00/);
    expect(valorLegible('2026-09-17')).toBe('2026-09-17');
  });

  it('nombra las entidades y enlaza solo las que tienen ficha', () => {
    expect(nombreEntidad('PriceList')).toBe('Lista de precios');
    expect(nombreEntidad('Nueva')).toBe('Nueva');
    expect(rutaEntidad('Client', ID)).toBe(`/clientes/${ID}`);
    expect(rutaEntidad('Client', 'no-es-uuid')).toBeNull();
    expect(rutaEntidad('AdminUser', ID)).toBeNull();
    expect(rutaEntidad('Product', null)).toBeNull();
    expect(rutaEntidad('Quote', ID)).toBe(`/cotizaciones/${ID}`);
    expect(nombreEntidad('Feedback')).toBe('Retroalimentación');
  });

  it('nombra las acciones y los campos, y deja tal cual los desconocidos', () => {
    expect(nombreAccion('cotizacion.consultada')).toBe('Cotización consultada');
    expect(nombreAccion('SEED_FICTICIO')).toBe('Carga de datos de prueba');
    expect(nombreAccion('otra.cosa')).toBe('otra.cosa');
    expect(nombreCampo('topeMensualUsd')).toBe('Tope mensual (USD)');
    expect(nombreCampo('nuevoCampo')).toBe('nuevoCampo');
    expect(PATRON_ACCION.test('SEED_FICTICIO')).toBe(true);
    expect(PATRON_ACCION.test('producto.<b>')).toBe(false);
  });
});

describe('nombreErrorEvaluacion', () => {
  it('dice en palabras los códigos conocidos y muestra el código de los demás', () => {
    expect(nombreErrorEvaluacion('TIEMPO')).toBe('Se acabó el tiempo de espera');
    expect(nombreErrorEvaluacion('CANCELADA')).toBe('El servicio se apagó mientras se calificaba');
    expect(nombreErrorEvaluacion('NUEVO_CODIGO')).toBe('Error NUEVO_CODIGO');
  });
});
