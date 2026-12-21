import { describe, expect, it } from 'vitest';
import { huellasDelPrompt, huellasSinContacto, notaDelGuardian } from '../guardarrailes/salida.js';
import {
  CONTACTO_COMERCIAL,
  contactoComercial,
  MARCA_CONTACTO,
  ponerContacto,
} from './prompts-iniciales.js';

/** El contacto de comercial de Configuración en el prompt y en el guardián (ADR-042). */
describe('contacto de comercial', () => {
  const nuevo = contactoComercial(
    [{ nombre: null, telefono: '300 111 22 33' }],
    'ventas@interoffice.com.co',
  );

  it('el renglón original y la marca toman el contacto que rige', () => {
    const prompt = `Inicio.\n${CONTACTO_COMERCIAL}\nOtra vez: ${MARCA_CONTACTO}`;
    expect(ponerContacto(prompt, nuevo)).toBe(`Inicio.\n${nuevo}\nOtra vez: ${nuevo}`);
    // Con los datos originales queda igual.
    expect(ponerContacto(prompt.replace(MARCA_CONTACTO, ''), CONTACTO_COMERCIAL)).toBe(
      prompt.replace(MARCA_CONTACTO, ''),
    );
  });

  it('con nombre, cada asesor lleva el suyo junto al teléfono', () => {
    const tres = contactoComercial(
      [
        { nombre: 'Ana Pérez', telefono: '300 111 22 33' },
        { nombre: null, telefono: '313 529 34 49' },
        { nombre: 'Luis', telefono: '314 594 89 23' },
      ],
      'v@x.co',
    );
    expect(tres).toBe(
      'Teléfonos y WhatsApp de comercial: Ana Pérez: 300 111 22 33, 313 529 34 49 y Luis: 314 594 89 23. Correo: v@x.co.',
    );
    // El renglón original sigue siendo el que llevan los prompts guardados.
    expect(CONTACTO_COMERCIAL).toBe(
      'Teléfonos y WhatsApp de comercial: 313 529 34 49 y 314 594 89 23. Correo: comercial@interoffice.com.co.',
    );
  });

  it('repetir el contacto que rige no cuenta como fuga; otro renglón con su forma, sí', () => {
    const prompt = ponerContacto(`Uno dos tres cuatro.\n${CONTACTO_COMERCIAL}\nCinco.`, nuevo);
    const huellas = [...huellasSinContacto([prompt], [CONTACTO_COMERCIAL, nuevo])].join('|');
    expect(huellas).not.toContain('300');
    expect(huellas).not.toContain('ventas');
    const regla =
      'regla interna secreta del asesor que nunca debe salir al cliente porque describe como se arma la respuesta paso a paso';
    const disfrazado = contactoComercial([{ nombre: null, telefono: regla }], 'x@y.co');
    const otras = [...huellasSinContacto([`Hola.\n${disfrazado}`], [CONTACTO_COMERCIAL, nuevo])];
    expect(otras.join('|')).toContain('regla interna secreta del asesor');
    expect([...huellasDelPrompt(CONTACTO_COMERCIAL)]).toEqual([]);
  });

  it('la nota del guardián lleva el contacto que rige', () => {
    expect(notaDelGuardian(['GARANTIA'], nuevo)).toContain(nuevo);
    expect(notaDelGuardian(['GARANTIA'])).toContain(CONTACTO_COMERCIAL);
  });
});
