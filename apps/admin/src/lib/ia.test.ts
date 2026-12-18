import { describe, expect, it } from 'vitest';
import {
  AGENTE,
  AGENTES,
  SUGERIDO_AGENTE,
  textoEntero,
  filtrarModelos,
  vistaCampoModelo,
  errorDeClave,
  erroresDeLargo,
  LARGOS_CASO,
  resumenCaso,
  errorDePrompt,
  esAgente,
  esModeloValido,
  huellaDe,
  limpiarClave,
  lineasDelDiff,
  textoDelta,
  MAX_PROMPT,
  textoTemperatura,
  describirPrueba,
  vistaPrueba,
  validarAgente,
} from './ia';

const VALIDO = {
  proveedor: 'OPENAI',
  modelo: 'gpt-5-mini',
  temperatura: '0,3',
  maxTokens: '800',
  proveedorRespaldo: '',
  modeloRespaldo: '',
};

describe('configuración de IA en el panel', () => {
  it('tiene nombre y tarea para cada agente de docs/04', () => {
    expect(AGENTES).toHaveLength(6);
    for (const agente of AGENTES) expect(AGENTE[agente].nombre).toBeTruthy();
    expect(esAgente('ASESOR')).toBe(true);
    expect(esAgente('asesor')).toBe(false);
  });

  it('acepta una clave pegada con espacios en los extremos y rechaza las que no sirven', () => {
    const clave = `sk-proj-${'a'.repeat(40)}`;
    expect(errorDeClave(`  ${clave}\n`)).toBeNull();
    expect(limpiarClave(`  ${clave}\n`)).toBe(clave);
    expect(errorDeClave('')).toMatch(/Pegue/);
    expect(errorDeClave(`sk proj ${'a'.repeat(30)}`)).toMatch(/espacios/);
    expect(errorDeClave('corta')).toMatch(/20 a 300/);
    expect(errorDeClave(`ñ${'a'.repeat(30)}`)).toMatch(/tildes/);
  });

  it('valida el agente con coma decimal y separador de miles', () => {
    expect(validarAgente(VALIDO).datos).toEqual({
      proveedor: 'OPENAI',
      modelo: 'gpt-5-mini',
      temperatura: 0.3,
      maxTokens: 800,
      respaldo: null,
    });
    expect(
      validarAgente({ ...VALIDO, temperatura: '0.45', maxTokens: '4.096' }).datos,
    ).toMatchObject({
      temperatura: 0.45,
      maxTokens: 4096,
    });
    expect(validarAgente({ ...VALIDO, maxTokens: '128.000' }).datos).toMatchObject({
      maxTokens: 128_000,
    });
    expect(validarAgente({ ...VALIDO, temperatura: '2' }).datos).toMatchObject({ temperatura: 2 });
  });

  it('no lee «1.5» como 15 tokens ni redondea una temperatura con más decimales', () => {
    for (const malo of ['1.5', '1.50', '12.34.567', '4,096', '1 000', '-5', '1e3']) {
      expect(validarAgente({ ...VALIDO, maxTokens: malo }).errores, malo).toHaveProperty(
        'maxTokens',
      );
    }
    for (const mala of ['0,456', '-0,1', '2,01', '1e0', '.5', ',5', '10']) {
      expect(validarAgente({ ...VALIDO, temperatura: mala }).errores, mala).toHaveProperty(
        'temperatura',
      );
    }
  });

  it('valida el nombre del modelo según el proveedor, sin barras que cambien la URL', () => {
    expect(esModeloValido('GOOGLE', 'models/gemini-3-pro')).toBe(true);
    expect(esModeloValido('GOOGLE', 'gemini-3-pro')).toBe(true);
    expect(esModeloValido('GOOGLE', 'models/x/../files')).toBe(false);
    expect(esModeloValido('OPENAI', 'models/gpt')).toBe(false);
    expect(esModeloValido('ANTHROPIC', 'claude..x')).toBe(false);
    expect(
      validarAgente({ ...VALIDO, proveedor: 'GOOGLE', modelo: 'models/gemini-3-pro' }).datos,
    ).toMatchObject({ modelo: 'models/gemini-3-pro' });
    expect(validarAgente({ ...VALIDO, modelo: 'org/modelo' }).errores?.['modelo']).toMatch(
      /barras/,
    );
  });

  it('marca cada campo malo del agente', () => {
    const { errores } = validarAgente({
      proveedor: 'MISTRAL',
      modelo: 'gpt 5',
      temperatura: '3',
      maxTokens: '1,5',
      proveedorRespaldo: 'MISTRAL',
      modeloRespaldo: 'x',
    });
    expect(Object.keys(errores ?? {}).sort()).toEqual(
      ['maxTokens', 'modelo', 'proveedor', 'proveedorRespaldo', 'temperatura'].sort(),
    );
    expect(validarAgente({ ...VALIDO, temperatura: '' }).errores).toHaveProperty('temperatura');
    expect(validarAgente({ ...VALIDO, maxTokens: '0' }).errores).toHaveProperty('maxTokens');
    expect(validarAgente({ ...VALIDO, maxTokens: '128001' }).errores).toHaveProperty('maxTokens');
    expect(validarAgente({ ...VALIDO, modelo: ' ' }).errores).toHaveProperty('modelo');
  });

  it('valida el respaldo: los dos o ninguno, y otro modelo distinto del principal', () => {
    expect(
      validarAgente({ ...VALIDO, proveedorRespaldo: 'ANTHROPIC', modeloRespaldo: ' claude-x ' })
        .datos,
    ).toMatchObject({ respaldo: { proveedor: 'ANTHROPIC', modelo: 'claude-x' } });
    expect(validarAgente({ ...VALIDO, modeloRespaldo: 'claude-x' }).errores).toHaveProperty(
      'proveedorRespaldo',
    );
    expect(validarAgente({ ...VALIDO, proveedorRespaldo: 'GOOGLE' }).errores).toHaveProperty(
      'modeloRespaldo',
    );
    expect(
      validarAgente({ ...VALIDO, proveedorRespaldo: 'GOOGLE', modeloRespaldo: 'models/x/../y' })
        .errores,
    ).toHaveProperty('modeloRespaldo');
    expect(
      validarAgente({ ...VALIDO, proveedorRespaldo: 'OPENAI', modeloRespaldo: 'gpt-5-mini' })
        .errores?.['modeloRespaldo'],
    ).toMatch(/otro modelo/);
  });

  it('muestra la prueba como el diseño: quién respondió, el tiempo y los tokens', () => {
    const ok = {
      ok: true as const,
      respondio: { proveedor: 'OPENAI' as const, modelo: 'gpt-5.4-mini', respaldo: false },
      tokensEntrada: 1800,
      tokensSalida: 6,
      duracionMs: 1234,
      sinPrecio: false,
    };
    expect(vistaPrueba(ok)).toEqual({
      tono: 'exito',
      titulo: 'Respondió gpt-5.4-mini',
      detalle: '1,2 s · 1.800 tokens de entrada · 6 de salida',
      notas: [],
    });
    expect(vistaPrueba(ok, { economico: true }).titulo).toBe(
      'Respondió gpt-5.4-mini (modelo económico)',
    );
    const respaldo = vistaPrueba({
      ...ok,
      respondio: { ...ok.respondio, respaldo: true },
      sinPrecio: true,
    });
    expect(respaldo.tono).toBe('advertencia');
    expect(respaldo.notas).toHaveLength(2);
    expect(
      vistaPrueba({ ok: false, codigo: 'SIN_PROMPT', mensaje: 'x', duracionMs: 1, intentos: [] }),
    ).toEqual({
      tono: 'error',
      titulo: 'El agente no tiene un prompt activo',
      detalle: null,
      notas: [],
    });
  });

  it('describe la prueba del modelo económico', () => {
    const economico = { economico: true };
    expect(
      describirPrueba(
        {
          ok: true,
          respondio: { proveedor: 'OPENAI', modelo: 'gpt-mini', respaldo: false },
          tokensEntrada: 10,
          tokensSalida: 2,
          duracionMs: 500,
          sinPrecio: false,
        },
        economico,
      ).titulo,
    ).toBe('El modelo económico responde');
    expect(
      describirPrueba(
        { ok: false, codigo: 'SIN_CONFIGURACION', mensaje: 'x', duracionMs: 1, intentos: [] },
        economico,
      ),
    ).toEqual({
      tono: 'error',
      titulo: 'No hay un modelo económico guardado',
      lineas: ['Elíjalo en el presupuesto, en Gasto de la IA.'],
    });
    expect(
      describirPrueba(
        { ok: false, codigo: 'PROVEEDOR', mensaje: 'x', duracionMs: 1, intentos: [] },
        economico,
      ).titulo,
    ).toBe('El modelo económico no respondió');
  });

  it('describe el resultado de probar un agente sin mostrar el error del proveedor', () => {
    expect(
      describirPrueba({
        ok: true,
        respondio: { proveedor: 'OPENAI', modelo: 'gpt-x', respaldo: false },
        tokensEntrada: 10,
        tokensSalida: 2,
        duracionMs: 1234,
        sinPrecio: false,
      }),
    ).toEqual({
      tono: 'exito',
      titulo: 'El agente responde',
      lineas: ['Respondió OpenAI · gpt-x en 1,2 s.'],
    });
    expect(
      describirPrueba({
        ok: true,
        respondio: { proveedor: 'GOOGLE', modelo: 'gemini-x', respaldo: true },
        tokensEntrada: 10,
        tokensSalida: 2,
        duracionMs: 800,
        sinPrecio: false,
      }).tono,
    ).toBe('advertencia');
    const fallo = describirPrueba({
      ok: false,
      codigo: 'PROVEEDOR',
      mensaje: 'x',
      duracionMs: 10,
      intentos: [
        { proveedor: 'OPENAI', modelo: 'gpt-x', motivo: 'http', estadoHttp: 503, llamadas: 3 },
        {
          proveedor: 'ANTHROPIC',
          modelo: 'claude-x',
          motivo: 'http',
          estadoHttp: 401,
          llamadas: 1,
        },
        { proveedor: 'GOOGLE', modelo: 'gemini-x', motivo: 'sin_clave', llamadas: 0 },
      ],
    });
    expect(fallo.titulo).toBe('Ningún modelo respondió');
    expect(fallo.lineas).toEqual([
      'OpenAI · gpt-x: el proveedor tuvo una falla (HTTP 503), tras 3 intentos.',
      'Anthropic · claude-x: el proveedor rechazó la clave (HTTP 401).',
      expect.stringMatching(/^Google · gemini-x: no hay una clave guardada/),
    ]);
  });

  it('advierte si el modelo no tiene precio y explica plazos, claves ilegibles y modelos inválidos', () => {
    const sinPrecio = describirPrueba({
      ok: true,
      respondio: { proveedor: 'OPENAI', modelo: 'gpt-x', respaldo: false },
      tokensEntrada: 10,
      tokensSalida: 2,
      duracionMs: 500,
      sinPrecio: true,
    });
    expect(sinPrecio.tono).toBe('advertencia');
    expect(sinPrecio.lineas[1]).toMatch(/no tiene precio/);
    const tiempo = describirPrueba({
      ok: false,
      codigo: 'TIEMPO',
      mensaje: 'x',
      duracionMs: 50_000,
      intentos: [
        { proveedor: 'OPENAI', modelo: 'gpt-x', motivo: 'tiempo', llamadas: 1 },
        { proveedor: 'GOOGLE', modelo: 'models/x', motivo: 'modelo_invalido', llamadas: 0 },
        { proveedor: 'ANTHROPIC', modelo: 'claude-x', motivo: 'clave_ilegible', llamadas: 0 },
      ],
    });
    expect(tiempo.titulo).toBe('Ningún modelo contestó a tiempo');
    expect(tiempo.lineas).toEqual([
      'OpenAI · gpt-x: el proveedor no contestó a tiempo.',
      'Google · models/x: el nombre del modelo no es válido: corríjalo y guarde.',
      'Anthropic · claude-x: la clave guardada no se puede leer: regístrela de nuevo.',
    ]);
  });

  it('valida el texto del prompt y muestra la temperatura con coma', () => {
    expect(errorDePrompt('  ')).toMatch(/Escriba/);
    expect(errorDePrompt('x'.repeat(MAX_PROMPT))).toBeNull();
    expect(errorDePrompt('x'.repeat(MAX_PROMPT + 1))).toMatch(/pasa de/);
    expect(textoTemperatura(0.3)).toBe('0,3');
  });

  it('rechaza antes de enviar un prompt que la API no aceptaría', () => {
    // 21 000 caracteres de 3 bytes: menos de 30 000 caracteres, pero más de 60 000 bytes.
    expect(errorDePrompt('€'.repeat(21_000))).toMatch(/demasiado largo/);
    // Saltos de línea: dos bytes cada uno en el cuerpo JSON.
    expect(errorDePrompt('a\n'.repeat(14_999) + 'a')).toBeNull();
    // 60 000 bytes justos, pero cada comilla ocupa dos en el JSON: el cuerpo pasaría de 64 KiB.
    expect(errorDePrompt('€'.repeat(15_000) + '"'.repeat(15_000))).toMatch(/demasiado largo/);
    expect(errorDePrompt(`Use sk-proj-${'a'.repeat(30)} siempre`)).toMatch(/clave de API/);
    expect(errorDePrompt(`Use AIza${'b'.repeat(35)}`)).toMatch(/clave de API/);
  });

  it('calcula la huella del texto igual que la API (SHA-256 en hex)', async () => {
    expect(await huellaDe('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(await huellaDe('ñ')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('propuestas del optimizador en el panel', () => {
  it('clasifica las líneas del diff y resalta solo las agregadas que marcó la API', () => {
    const diff = '@@ -1,2 +1,2 @@\n contexto\n-quitada\n+agregada de la garantía\n+otra';
    const lineas = lineasDelDiff(diff, [2, 3]);
    expect(lineas.map((l) => l.tipo)).toEqual([
      'encabezado',
      'contexto',
      'quitada',
      'agregada',
      'agregada',
    ]);
    // La 2 es quitada: aunque venga marcada, no se resalta.
    expect(lineas.filter((l) => l.politica).map((l) => l.numero)).toEqual([3]);
    expect(lineasDelDiff('', [0])).toEqual([]);
  });

  it('escribe el cambio de puntaje con su signo', () => {
    expect(textoDelta(6.5)).toBe('+6,5 puntos');
    expect(textoDelta(-1)).toBe('−1 punto');
    expect(textoDelta(0)).toBe('0 puntos');
    expect(textoDelta(null)).toBe('Sin dato');
  });
});

describe('erroresDeLargo', () => {
  it('pide los mínimos y avisa del máximo, con el texto sin espacios de los bordes', () => {
    expect(erroresDeLargo({ consulta: '  Silla   ', respuesta: 'Corta.' })).toEqual({
      consulta: 'Escriba al menos 10 caracteres.',
      respuesta: 'Escriba al menos 20 caracteres.',
    });
    expect(
      erroresDeLargo({
        consulta: 'x'.repeat(601),
        respuesta: 'y'.repeat(LARGOS_CASO.respuesta.maximo),
      }),
    ).toEqual({ consulta: 'Tiene 601 caracteres; el máximo es 600.' });
    expect(erroresDeLargo({ consulta: 'x'.repeat(10), respuesta: 'y'.repeat(20) })).toEqual({});
  });
});

describe('resumenCaso', () => {
  it('deja un texto corto igual y corta uno largo sin partir la última palabra', () => {
    expect(resumenCaso('  Silla   para\nla oficina ')).toBe('Silla para la oficina');
    const largo = `${'palabra '.repeat(30)}fin`;
    const resumen = resumenCaso(largo, 50);
    expect(resumen.endsWith('palabra…')).toBe(true);
    expect(resumen.length).toBeLessThanOrEqual(51);
  });
});

describe('vistaCampoModelo', () => {
  const base = { datos: null, falloCarga: false };
  const lista = { estado: 'ok' as const, modelos: ['gpt-b', 'gpt-a'] };
  const ref = (modelos: string[]) => ({
    datos: {
      modelos: modelos.map((modelo) => ({
        modelo,
        tipo: 'CHAT' as const,
        usdPorMTokIn: '1',
        usdPorMTokOut: '2',
        usdPorMTokCacheLectura: null,
        usdPorMTokCacheEscritura: null,
        leidoAt: '2026-12-18T10:00:00.000Z',
      })),
    },
    fallo: false,
  });

  it('sin proveedor o mientras carga alguna lista, en espera (nada que escribir y perder)', () => {
    expect(vistaCampoModelo({ ...base, proveedor: '' })).toEqual({
      tipo: 'espera',
      texto: 'Elija primero el proveedor',
    });
    expect(vistaCampoModelo({ ...base, proveedor: 'OPENAI' })).toEqual({
      tipo: 'espera',
      texto: 'Cargando los modelos…',
    });
    expect(
      vistaCampoModelo({
        ...base,
        proveedor: 'OPENAI',
        datos: lista,
        referencia: { datos: null, fallo: false },
      }),
    ).toMatchObject({ tipo: 'espera' });
  });

  it('con la lista de la clave, sus modelos en orden y sin aviso', () => {
    expect(vistaCampoModelo({ ...base, proveedor: 'OPENAI', datos: lista })).toEqual({
      tipo: 'lista',
      opciones: [
        { modelo: 'gpt-a', origen: 'clave' },
        { modelo: 'gpt-b', origen: 'clave' },
      ],
      aviso: null,
    });
  });

  it('con la referencia, une las dos listas y marca de dónde sale cada modelo', () => {
    expect(
      vistaCampoModelo({
        ...base,
        proveedor: 'OPENAI',
        datos: lista,
        referencia: ref(['gpt-b', 'gpt-c']),
      }),
    ).toEqual({
      tipo: 'lista',
      opciones: [
        { modelo: 'gpt-a', origen: 'clave' },
        { modelo: 'gpt-b', origen: 'ambas' },
        { modelo: 'gpt-c', origen: 'referencia' },
      ],
      aviso: null,
    });
  });

  it('sin clave, con la clave rechazada o si falla, avisa; sin opciones, pide escribir', () => {
    const vista = (entrada: Partial<Parameters<typeof vistaCampoModelo>[0]>) =>
      vistaCampoModelo({ ...base, proveedor: 'ANTHROPIC', ...entrada });
    expect(vista({ datos: { estado: 'sin_clave', modelos: [] } })).toEqual({
      tipo: 'lista',
      opciones: [],
      aviso: 'Guarde la clave de Anthropic para ver la lista de sus modelos. Escriba el nombre.',
    });
    expect(
      vista({ datos: { estado: 'sin_clave', modelos: [] }, referencia: ref(['claude-a']) }),
    ).toEqual({
      tipo: 'lista',
      opciones: [{ modelo: 'claude-a', origen: 'referencia' }],
      aviso: 'Sin la clave de Anthropic guardada, la lista no sabe cuáles puede usar su cuenta.',
    });
    expect(vista({ datos: { estado: 'clave_rechazada', modelos: [] } })).toMatchObject({
      aviso: expect.stringContaining('rechazó la clave') as string,
    });
    expect(vista({ datos: { estado: 'no_disponible', modelos: [] } })).toMatchObject({
      opciones: [],
      aviso: 'No se pudo leer la lista de modelos de Anthropic. Escriba el nombre.',
    });
    expect(vista({ datos: { estado: 'ok', modelos: [] } })).toMatchObject({
      opciones: [],
      aviso: 'No se pudo leer la lista de modelos de Anthropic. Escriba el nombre.',
    });
    expect(vista({ falloCarga: true })).toMatchObject({
      opciones: [],
      aviso: 'No se pudo leer la lista de modelos de Anthropic. Escriba el nombre.',
    });
  });
});

describe('filtrarModelos', () => {
  const opciones = ['gpt-5.4', 'gpt-5.4-mini', 'GPT-4o', 'text-embedding-3-small'].map(
    (modelo) => ({ modelo, origen: 'clave' as const }),
  );

  it('sin texto, todas; con texto, las que lo contienen sin importar mayúsculas', () => {
    expect(filtrarModelos(opciones, '')).toHaveLength(4);
    expect(filtrarModelos(opciones, '  MINI ').map((o) => o.modelo)).toEqual(['gpt-5.4-mini']);
    expect(filtrarModelos(opciones, 'gpt').map((o) => o.modelo)).toEqual([
      'gpt-5.4',
      'gpt-5.4-mini',
      'GPT-4o',
    ]);
    expect(filtrarModelos(opciones, 'nada')).toEqual([]);
  });

  it('muestra como máximo las primeras', () => {
    expect(filtrarModelos(opciones, '', 2)).toHaveLength(2);
  });
});

describe('SUGERIDO_AGENTE', () => {
  it('los valores sugeridos pasan la validación del formulario', () => {
    for (const agente of AGENTES) {
      const sugerido = SUGERIDO_AGENTE[agente];
      const resultado = validarAgente({
        proveedor: 'OPENAI',
        modelo: 'gpt-prueba',
        temperatura: textoTemperatura(sugerido.temperatura),
        maxTokens: textoEntero(sugerido.maxTokens),
        proveedorRespaldo: '',
        modeloRespaldo: '',
      });
      expect(resultado.datos).toMatchObject(sugerido);
    }
  });
});
