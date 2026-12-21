import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  CORREO_COMERCIAL,
  DIRECCION_BODEGA,
  enlaceTelefono,
  enlaceWhatsApp,
  HORARIO_COMERCIAL,
  mensajeWhatsApp,
  RAZON_SOCIAL,
  SITIO_WEB,
  TELEFONOS_COMERCIAL,
  TEXTO_WHATSAPP,
} from './contacto.js';

describe('contacto de comercial', () => {
  it('trae los dos celulares y el correo de context/01', () => {
    expect(TELEFONOS_COMERCIAL).toEqual(['313 529 34 49', '314 594 89 23']);
    expect(CORREO_COMERCIAL).toBe('comercial@interoffice.com.co');
  });

  it('arma el enlace tel: con el indicativo y sin espacios', () => {
    expect(enlaceTelefono('313 529 34 49')).toBe('tel:+573135293449');
  });

  it('arma el enlace de WhatsApp con el indicativo y sin espacios', () => {
    expect(enlaceWhatsApp('314 594 89 23')).toBe('https://wa.me/573145948923');
    expect(enlaceWhatsApp('+57 314-594 89 23')).toBe('https://wa.me/573145948923');
  });

  it('lleva el mensaje escrito, en la aplicación o en WhatsApp Web', () => {
    const texto = 'Hola & «N.º 1»';
    const codificado = encodeURIComponent(texto);
    expect(enlaceWhatsApp('314 594 89 23', { texto })).toBe(
      `https://wa.me/573145948923?text=${codificado}`,
    );
    expect(enlaceWhatsApp('314 594 89 23', { texto, web: true })).toBe(
      `https://web.whatsapp.com/send?phone=573145948923&text=${codificado}`,
    );
  });

  it('el mensaje quita la parte de la frase cuyo dato falta', () => {
    const cierre = 'Vengo del asesor virtual de Interoffice y necesito hablar con un asesor.';
    expect(mensajeWhatsApp(TEXTO_WHATSAPP, { nombre: 'Ana Pérez', cotizacion: '000123' })).toBe(
      `Hola, soy Ana Pérez. ${cierre} Mi cotización es la N.º 000123.`,
    );
    expect(mensajeWhatsApp(TEXTO_WHATSAPP, { nombre: 'Ana Pérez', cotizacion: null })).toBe(
      `Hola, soy Ana Pérez. ${cierre}`,
    );
    expect(mensajeWhatsApp(TEXTO_WHATSAPP, {})).toBe(`Hola. ${cierre}`);
    // Un nombre con puntos no se corta ni deja dos puntos seguidos.
    expect(mensajeWhatsApp(TEXTO_WHATSAPP, { nombre: 'SILLAS S.A.S.' })).toBe(
      `Hola, soy SILLAS S.A.S. ${cierre}`,
    );
    // Lo que escriba el cliente en su nombre no se vuelve a llenar.
    expect(mensajeWhatsApp('Soy {nombre}.', { nombre: '{cotizacion}', cotizacion: '1' })).toBe(
      'Soy {cotizacion}.',
    );
  });

  it('razón social, bodega y sitio web están en la ficha de context/01', () => {
    const ficha = readFileSync(
      new URL('../../../context/01-empresa-interoffice.md', import.meta.url),
      'utf8',
    );
    for (const dato of [RAZON_SOCIAL, DIRECCION_BODEGA, SITIO_WEB]) expect(ficha).toContain(dato);
    // El horario va literal, en una sola fila de la ficha.
    expect(ficha).toContain(HORARIO_COMERCIAL.join(' · '));
  });
});
