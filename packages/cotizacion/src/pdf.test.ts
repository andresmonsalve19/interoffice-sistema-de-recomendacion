import { POLITICAS, pesos, totalesDe } from '@interoffice/shared';
import { describe, expect, it } from 'vitest';
import { presentacionOriginal, type DatosCotizacion } from './datos.js';
import { generarPdf } from './pdf.js';
import { textoDelPdf } from './texto-pdf.prueba.js';
import { correoCotizacion, nombreArchivo, NOTA_CONFIRMACION } from './textos.js';

const LINEAS = [
  {
    codigo: '7701',
    referencia: 'SL-100',
    descripcion: 'Silla ejecutiva de prueba',
    cantidad: 2,
    precioUnit: 410_000,
    motivo: null,
  },
  {
    codigo: null,
    referencia: 'PAQ-1',
    descripcion: 'Paquete de prueba',
    cantidad: 3,
    precioUnit: 12_345,
    motivo: 'SOBRE_STOCK' as const,
  },
];

function datos(cambios: Partial<DatosCotizacion> = {}): DatosCotizacion {
  return {
    id: '00000000-0000-7000-8000-000000000001',
    numero: 42,
    // 03:00 UTC del 14 es el 13 en Colombia.
    fecha: new Date('2026-12-14T03:00:00Z'),
    ivaPorcentaje: 19,
    cliente: null,
    lineas: LINEAS,
    totales: totalesDe(LINEAS.map((l) => ({ precioSinIva: l.precioUnit, cantidad: l.cantidad }))),
    ...cambios,
  };
}

/** Un asesor con nombre y otro que todavía no lo tiene (ADR-051). */
function conAsesores(): DatosCotizacion {
  const presentacion = presentacionOriginal();
  presentacion.empresa = {
    ...presentacion.empresa,
    asesores: [
      { nombre: 'Ana Pérez', telefono: '313 529 34 49' },
      { nombre: null, telefono: '314 594 89 23' },
    ],
  };
  return datos({ presentacion });
}

/** Sin espacios: pdf.js separa las piezas de texto a su manera. */
const junto = (texto: string) => texto.replace(/\s+/g, '');

describe('generarPdf', () => {
  it('trae el número, la fecha de Colombia, cada línea y los totales', async () => {
    const d = datos();
    const { texto, pies, paginas } = await textoDelPdf(await generarPdf(d));
    const t = junto(texto);
    expect(t).toContain(junto('Cotización N.º 000042'));
    expect(t).toContain(junto('13 de diciembre de 2026'));
    for (const l of d.lineas) {
      expect(t).toContain(junto(l.referencia));
      expect(t).toContain(junto(l.descripcion));
      expect(t).toContain(junto(pesos(l.precioUnit)));
      expect(t).toContain(junto(pesos(l.precioUnit * l.cantidad)));
    }
    expect(t).toContain(junto(`Subtotal${pesos(d.totales.subtotal)}`));
    expect(t).toContain(junto(`IVA 19 %${pesos(d.totales.iva)}`));
    expect(t).toContain(junto(`Total${pesos(d.totales.total)}`));
    expect(t).toContain(junto(NOTA_CONFIRMACION));
    expect(junto(pies)).toContain(junto(`Página 1 de ${paginas}`));
    expect(junto(pies)).toContain(junto('Cotización N.º 000042'));
  });

  it('cita las condiciones comerciales tal cual (context/04) y no habla de vigencia', async () => {
    const { texto } = await textoDelPdf(await generarPdf(datos()));
    const t = junto(texto);
    for (const f of POLITICAS.CONDICIONES.fragmentos) expect(t).toContain(junto(f.texto));
    // context/12 B3: la vigencia de la cotización no está definida.
    expect(texto).not.toMatch(/vigencia|v[aá]lida hasta|validez/i);
  });

  it('sin cliente verificado no hay bloque de cliente; con él, sí', async () => {
    const sin = await textoDelPdf(await generarPdf(datos()));
    expect(sin.texto).not.toContain('Cliente:');
    const con = await textoDelPdf(
      await generarPdf(
        datos({
          cliente: { nombre: 'Cliente de prueba', documento: 'NIT 900123456-7', correo: 'c@x.co' },
        }),
      ),
    );
    expect(junto(con.texto)).toContain(junto('Cliente: Cliente de prueba'));
    expect(junto(con.texto)).toContain(junto('NIT 900123456-7'));
  });

  it('sin líneas por confirmar no lleva la nota', async () => {
    const lineas = [{ ...LINEAS[0]!, motivo: null }];
    const { texto } = await textoDelPdf(await generarPdf(datos({ lineas })));
    expect(junto(texto)).not.toContain(junto(NOTA_CONFIRMACION));
  });

  it('muchas líneas pasan a otra página con su número', async () => {
    const lineas = Array.from({ length: 40 }, (_, i) => ({ ...LINEAS[0]!, referencia: `R-${i}` }));
    const { texto, pies, paginas } = await textoDelPdf(await generarPdf(datos({ lineas })));
    expect(paginas).toBeGreaterThan(1);
    expect(junto(pies)).toContain(junto(`Página ${paginas} de ${paginas}`));
    expect(junto(texto)).toContain('R-39');
  });
});

describe('los asesores en el PDF y el correo', () => {
  it('el PDF trae «NOMBRE: número» y el número solo si no tiene nombre', async () => {
    const t = junto((await textoDelPdf(await generarPdf(conAsesores()))).texto);
    expect(t).toContain(junto('Ana Pérez: 313 529 34 49'));
    expect(t).toContain(junto('314 594 89 23'));
  });

  it('el correo trae «NOMBRE: número» en la frase de comercial', () => {
    expect(correoCotizacion(conAsesores()).texto).toContain(
      'comuníquese con comercial (Ana Pérez: 313 529 34 49 o 314 594 89 23) o escriba a',
    );
  });
});

describe('correoCotizacion', () => {
  it('asunto con el número y los totales de la BD, sin nombre del cliente', () => {
    const d = datos({ cliente: { nombre: 'Ana', documento: 'C.C. 1', correo: 'a@x.co' } });
    const { asunto, texto } = correoCotizacion(d);
    expect(asunto).toBe('Su cotización N.º 000042 de Interoffice');
    expect(texto).toContain(`Total: ${pesos(d.totales.total)}`);
    expect(texto).toContain('sujetas a confirmación');
    expect(texto).not.toContain('Ana');
    expect(texto).not.toMatch(/https?:/);
  });

  it('nombre del adjunto', () => {
    expect(nombreArchivo(42)).toBe('cotizacion-000042.pdf');
  });
});
