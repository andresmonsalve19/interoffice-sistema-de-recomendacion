import { beforeAll, describe, expect, it } from 'vitest';
import {
  aBorrador,
  aBorradorDestinos,
  cuerpoGrupo,
  type DefinicionCorreo,
  type Definiciones,
  definicionesDeFormulario,
  errorCampo,
  erroresGrupo,
  hayCambios,
  insertar,
  leerDestinos,
  mismosDestinos,
  problemasDestinos,
  problemasEditor,
  rellenar,
  textoOriginalDe,
  vistaPrevia,
} from './ajustes';

/**
 * Lo que manda la API sale de `@interoffice/shared`. El panel no depende de ese paquete: la ruta
 * va en una variable para que `next build` no intente resolverla; solo la prueba la carga.
 */
async function compartido() {
  const ruta = new URL('../../../../packages/shared/src/ajustes.ts', import.meta.url).href;
  return (await import(/* @vite-ignore */ ruta)) as {
    GRUPOS_AJUSTES: Record<string, Definiciones>;
    CORREOS_EDITABLES: Record<string, DefinicionCorreo>;
    rellenarCorreo: (texto: string, valores: Record<string, string>) => string;
    problemasCorreo: (id: string, texto: { asuntos: string[]; cuerpo: string }) => string[];
  };
}

function originales(defs: Definiciones) {
  return Object.fromEntries(Object.entries(defs).map(([c, d]) => [c, d.original]));
}

// La primera carga transforma el paquete entero: con todas las pruebas a la vez tarda más que el
// tope de una prueba. Se hace una vez aquí, con su propio tope; las demás la toman de la caché.
beforeAll(() => compartido(), 60_000);

describe('formularios de Configuración', () => {
  it('pasa los valores a texto y de vuelta, con el opcional vacío como null', async () => {
    const { GRUPOS_AJUSTES } = await compartido();
    for (const defs of Object.values(GRUPOS_AJUSTES)) {
      const valores = { ...originales(defs) };
      delete valores['asesores'];
      expect(cuerpoGrupo(definicionesDeFormulario(defs), aBorrador(valores))).toEqual(valores);
    }
    const empresa = GRUPOS_AJUSTES['empresa']!;
    expect(aBorrador(originales(empresa))['correoRespuestas']).toBe('');
    const ia = GRUPOS_AJUSTES['ia']!;
    expect(cuerpoGrupo(ia, { ...aBorrador(originales(ia)), evaluador: true })['evaluador']).toBe(
      true,
    );
  });

  it('marca lo que la API rechazaría por rango, vacío o largo', async () => {
    const { GRUPOS_AJUSTES } = await compartido();
    const seguridad = GRUPOS_AJUSTES['seguridad']!;
    const minutos = seguridad['minutosSinUso']!;
    expect(errorCampo(minutos, '31')).toBe('Escriba un número entero entre 5 y 30.');
    for (const malo of ['4.5', '', '1e1', '-5', 'diez']) {
      expect(errorCampo(minutos, malo), malo).not.toBeNull();
    }
    expect(errorCampo(minutos, ' 15 ')).toBeNull();
    const empresa = GRUPOS_AJUSTES['empresa']!;
    expect(errorCampo(empresa['correoRespuestas']!, '')).toBeNull();
    expect(errorCampo(empresa['razonSocial']!, '  ')).toMatch(/vacío/);
    expect(errorCampo(empresa['razonSocial']!, 'x'.repeat(121))).toMatch(/hasta 120/);
    const whatsapp = empresa['textoWhatsapp']!;
    expect(errorCampo(whatsapp, 'Hola, soy {nombre}.')).toBeNull();
    expect(errorCampo(whatsapp, 'Hola, soy {documento}.')).toMatch(/\{nombre\}, \{cotizacion\}/);
    const importaciones = GRUPOS_AJUSTES['importaciones']!;
    const errores = erroresGrupo(importaciones, {
      ...aBorrador(originales(importaciones)),
      megasArchivo: '50',
    });
    expect(Object.keys(errores)).toEqual(['megasArchivo']);
  });

  it('sabe si hay cambios sin contar espacios de más', async () => {
    const defs = (await compartido()).GRUPOS_AJUSTES['cotizacion']!;
    const guardado = aBorrador(originales(defs));
    expect(hayCambios(defs, guardado, { ...guardado })).toBe(false);
    const conEspacio = { ...guardado, textoAgotado: ` ${String(guardado['textoAgotado'])} ` };
    expect(hayCambios(defs, guardado, conEspacio)).toBe(false);
    expect(hayCambios(defs, guardado, { ...guardado, maxUnidadesLinea: '10' })).toBe(true);
  });
});

describe('editor de correos', () => {
  it('llena y revisa igual que la API', async () => {
    const { CORREOS_EDITABLES, rellenarCorreo, problemasCorreo } = await compartido();
    for (const [id, def] of Object.entries(CORREOS_EDITABLES)) {
      const original = textoOriginalDe(def);
      const ejemplos = Object.fromEntries(def.variables.map(([c, , e]) => [c, e]));
      expect(vistaPrevia(def, original).cuerpo).toBe(rellenarCorreo(original.cuerpo, ejemplos));
      expect(rellenar('a\n\n\n{x}', {})).toBe(rellenarCorreo('a\n\n\n{x}', {}));
      expect(problemasEditor(def, original)).toEqual([]);
      for (const malo of [
        { ...original, cuerpo: original.cuerpo.replaceAll(`{${def.requerida}}`, '') },
        { ...original, asuntos: original.asuntos.map(() => '{otra} y {mas}') },
        { ...original, cuerpo: `${original.cuerpo}\nEntre a https://otro.co o www.x.net` },
        { ...original, cuerpo: `${original.cuerpo}\nEscriba a ventas@interoffice.com.co` },
        { ...original, cuerpo: `${original.cuerpo}\n{enlace} {enlace}` },
        { ...original, asuntos: original.asuntos.map(() => 'Abra {enlace}') },
      ]) {
        expect(problemasEditor(def, malo), id).toEqual(problemasCorreo(id, malo));
      }
    }
  });

  it('no deja guardar un asunto o un texto vacío', async () => {
    const def = (await compartido()).CORREOS_EDITABLES['cotizacion']!;
    const original = textoOriginalDe(def);
    expect(problemasEditor(def, { ...original, asuntos: [' '] })).toContain('Escriba el asunto.');
    expect(problemasEditor(def, { ...original, cuerpo: '' })).toContain(
      'Escriba el texto del correo.',
    );
  });

  it('pone la palabra donde está el cursor o reemplaza lo elegido', () => {
    expect(insertar('Hola mundo', 5, 5, '{numero} ')).toEqual({
      texto: 'Hola {numero} mundo',
      cursor: 14,
    });
    expect(insertar('Hola mundo', 5, 10, '{x}')).toEqual({ texto: 'Hola {x}', cursor: 8 });
    expect(insertar('abc', 99, 99, '{x}')).toEqual({ texto: 'abc{x}', cursor: 6 });
  });
});

describe('destinatarios de un correo (ADR-050)', () => {
  const vacio = { para: '', cc: '', cco: '' };

  it('lee los correos separados por comas, punto y coma o renglones, y vuelve a lo mismo', () => {
    const destinos = leerDestinos({ ...vacio, para: ' Ana@x.co, luis@x.co;\nana2@x.co ,' });
    expect(destinos).toEqual({ para: ['ana@x.co', 'luis@x.co', 'ana2@x.co'], cc: [], cco: [] });
    expect(leerDestinos(aBorradorDestinos(destinos))).toEqual(destinos);
    expect(mismosDestinos(destinos, { ...destinos, cc: ['z@x.co'] })).toBe(false);
  });

  it('marca el campo con un correo mal escrito, repetido o de más', () => {
    expect(problemasDestinos({ para: 'a@x.co', cc: 'b@x.co', cco: '' }, 10)).toEqual({});
    expect(problemasDestinos({ ...vacio, para: 'a@x.co, sin-arroba' }, 10)).toEqual({
      para: '«sin-arroba» no es un correo válido.',
    });
    expect(problemasDestinos({ ...vacio, cc: 'a@x.co', cco: 'A@x.co' }, 10)).toEqual({
      cco: 'a@x.co está repetido: escríbalo una sola vez.',
    });
    expect(problemasDestinos({ ...vacio, cco: 'a@x.co, b@x.co' }, 1)).toEqual({
      cco: 'Escriba hasta 1 correos.',
    });
  });
});
