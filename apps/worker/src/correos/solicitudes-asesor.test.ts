import { textoOriginal } from '@interoffice/shared';
import { describe, expect, it } from 'vitest';
import {
  type DatosSolicitud,
  enviadorSolicitudesSmtp,
  redactarSolicitud,
} from './solicitudes-asesor.js';

const DATOS: DatosSolicitud = {
  cliente: 'Muebles del Caribe S.A.S.',
  documento: 'NIT 900123456-7',
  correo: 'compras@prueba.test',
  comentario: null,
  cotizacion: null,
  productos: [],
};
const redactar = (cambios: Partial<DatosSolicitud> = {}) =>
  redactarSolicitud(textoOriginal('solicitud_asesor'), { ...DATOS, ...cambios });

describe('el correo de «Contactar asesor» (ADR-050)', () => {
  it('dice quién necesita el contacto y no deja huecos si no hay nada más', () => {
    const { asunto, texto } = redactar();
    expect(asunto).toBe('Muebles del Caribe S.A.S. necesita hablar con un asesor');
    expect(texto).toBe(
      [
        'Muebles del Caribe S.A.S. necesita que un asesor lo contacte. Lo pidió en el asesor virtual de Interoffice.',
        '',
        'Documento: NIT 900123456-7',
        'Correo: compras@prueba.test',
        '',
        'El cliente no dejó un comentario.',
        '',
        'Si responde este correo, la respuesta le llega al cliente.',
      ].join('\n'),
    );
  });

  it('cita el comentario renglón por renglón y no llena las palabras que escriba el cliente', () => {
    const { texto } = redactar({ comentario: 'Llámenme al 300 111 22 33.\n{documento}\u200b' });
    expect(texto).toContain(
      'Comentario del cliente:\n> Llámenme al 300 111 22 33.\n> {documento}\n',
    );
  });

  it('nombra la cotización adjunta y los productos sin cotizar', () => {
    const { texto } = redactar({
      cotizacion: 123,
      productos: [
        { referencia: 'TREK', codigo: '000-1', cantidad: 4 },
        { referencia: 'KIT ESPALDAR', codigo: null, cantidad: 1 },
      ],
    });
    expect(texto).toContain('Va adjunta la cotización N.º 000123');
    expect(texto).toContain(
      'cambió su selección. Ahora tiene:\n- 4 × TREK (código 000-1)\n- 1 × KIT ESPALDAR\n',
    );
    expect(
      redactar({ productos: [{ referencia: 'TREK', codigo: null, cantidad: 4 }] }).texto,
    ).toContain('Productos que eligió y no ha enviado en una cotización:\n- 4 × TREK\n');
  });

  it('la respuesta va al cliente y el PDF solo si hay cotización', async () => {
    const enviados: Record<string, unknown>[] = [];
    const contados: [string, number][] = [];
    const enviador = enviadorSolicitudesSmtp(
      { sendMail: (m) => Promise.resolve(void enviados.push(m as Record<string, unknown>)) },
      'no-responder@interoffice.test',
      (tipo, n) => Promise.resolve(void contados.push([tipo, n])),
    );
    const base = {
      destinos: { para: ['asesor@prueba.test'], cc: ['jefe@prueba.test'], cco: [] },
      responderA: 'compras@prueba.test',
      asunto: 'A',
      texto: 'T',
    };
    await enviador.enviar({ ...base, adjunto: null });
    await enviador.enviar({ ...base, adjunto: { nombre: 'c.pdf', datos: Buffer.from('%PDF-') } });
    expect(enviados[0]).toEqual({
      from: 'no-responder@interoffice.test',
      to: ['asesor@prueba.test'],
      cc: ['jefe@prueba.test'],
      replyTo: 'compras@prueba.test',
      subject: 'A',
      text: 'T',
    });
    expect(enviados[1]?.['attachments']).toHaveLength(1);
    expect(contados).toEqual([
      ['SOLICITUD_ASESOR', 2],
      ['SOLICITUD_ASESOR', 2],
    ]);
  });
});
