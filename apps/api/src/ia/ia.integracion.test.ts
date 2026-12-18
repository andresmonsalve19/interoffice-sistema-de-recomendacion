import { afterAll, describe, expect, it } from 'vitest';
import { clientePruebas, conApp, conBd, cuerpo, TOPE_E2E } from '../pruebas/app-bd.prueba.js';
import { ClavesService, contextoClave } from './claves.service.js';
import { huellaPrompt } from './prompts.service.js';

/** Configuración de la IA de punta a punta (tarea 4.4). Claves de mentira, nunca reales. */
describe.skipIf(!conBd)('IA: claves, agentes y prompts contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  interface Fila {
    id: string;
    [campo: string]: unknown;
  }

  const CLAVE_1 = `sk-prueba-${'a'.repeat(30)}W1x9`;
  const CLAVE_2 = `sk-prueba-${'b'.repeat(30)}Z7k2`;
  const NO_EXISTE = '0190f5b8-0000-7000-8000-000000000000';

  describe('claves', () => {
    it('registra con reautenticación, guarda la clave cifrada y solo muestra los últimos 4', async () => {
      await conApp(prisma, async ({ app, enviar, reautenticar, bd }) => {
        const sinReauth = await enviar('POST', '/admin-api/ia/claves', {
          proveedor: 'ANTHROPIC',
          clave: CLAVE_1,
        });
        expect(sinReauth.statusCode).toBe(403);
        await reautenticar();

        const creada = await enviar('POST', '/admin-api/ia/claves', {
          proveedor: 'ANTHROPIC',
          clave: CLAVE_1,
        });
        expect(creada.statusCode).toBe(201);
        expect(creada.body).not.toContain(CLAVE_1);
        const fila = cuerpo<Fila>(creada);
        expect(fila).toMatchObject({ proveedor: 'ANTHROPIC', last4: 'W1x9', activo: true });
        expect(Object.keys(fila).sort()).toEqual(
          [
            'activo',
            'createdAt',
            'creadaPor',
            'id',
            'last4',
            'proveedor',
            'requiereVolverAGuardar',
          ].sort(),
        );

        // En la BD va cifrada, atada a su fila; el servicio la descifra para el gateway.
        const guardada = await bd.aIProviderConfig.findUniqueOrThrow({
          where: { id: fila.id },
          omit: { apiKeyEnc: false },
        });
        expect(Buffer.from(guardada.apiKeyEnc).toString('utf8')).not.toContain(CLAVE_1);
        expect(contextoClave(fila.id)).toBe(`AIProviderConfig:apiKeyEnc:${fila.id}`);
        const claves = app.get(ClavesService);
        expect(await claves.claveActiva('ANTHROPIC')).toBe(CLAVE_1);

        // Reemplazo: la anterior queda inactiva y sin dato cifrado.
        const otra = await enviar('POST', '/admin-api/ia/claves', {
          proveedor: 'ANTHROPIC',
          clave: CLAVE_2,
        });
        expect(otra.statusCode).toBe(201);
        expect(await claves.claveActiva('ANTHROPIC')).toBe(CLAVE_2);
        const vieja = await bd.aIProviderConfig.findUniqueOrThrow({
          where: { id: fila.id },
          omit: { apiKeyEnc: false },
        });
        expect(vieja.activo).toBe(false);
        expect(vieja.apiKeyEnc.length).toBe(0);

        const listado = await enviar('GET', '/admin-api/ia/claves');
        expect(listado.body).not.toContain(CLAVE_1);
        expect(listado.body).not.toContain(CLAVE_2);
        expect(listado.body).not.toContain('apiKeyEnc');
        const { activas, anteriores } = cuerpo<{ activas: Fila[]; anteriores: Fila[] }>(listado);
        expect(activas.find((a) => a.proveedor === 'ANTHROPIC')).toMatchObject({ last4: 'Z7k2' });
        expect(anteriores.find((a) => a.id === fila.id)).toMatchObject({ last4: 'W1x9' });

        // La auditoría tiene los últimos 4, nunca la clave.
        const auditoria = await bd.auditLog.findMany({
          where: { entidad: 'AIProviderConfig', entidadId: fila.id },
        });
        // En la prueba todo va en una transacción: las fechas son iguales, el orden no cuenta.
        expect(auditoria.map((a) => a.accion).sort()).toEqual([
          'clave_ia.reemplazada',
          'clave_ia.registrada',
        ]);
        expect(JSON.stringify(auditoria)).not.toContain(CLAVE_1);
        expect(auditoria.find((a) => a.accion === 'clave_ia.registrada')?.despues).toMatchObject({
          last4: 'W1x9',
          keyVersion: 1,
        });
      });
    });

    it('rechaza claves con espacios o muy cortas sin repetirlas en la respuesta', async () => {
      await conApp(prisma, async ({ enviar, reautenticar }) => {
        await reautenticar();
        for (const clave of ['corta', `sk prueba ${'c'.repeat(30)}`, `${'d'.repeat(30)}\n`]) {
          const respuesta = await enviar('POST', '/admin-api/ia/claves', {
            proveedor: 'OPENAI',
            clave,
          });
          expect(respuesta.statusCode).toBe(400);
          expect(respuesta.body).not.toContain(clave.trim());
        }
        const proveedorMalo = await enviar('POST', '/admin-api/ia/claves', {
          proveedor: 'MISTRAL',
          clave: CLAVE_1,
        });
        expect(proveedorMalo.statusCode).toBe(400);
      });
    });

    it('quita la clave activa con reautenticación y deja el proveedor sin clave', async () => {
      await conApp(prisma, async ({ app, enviar, reautenticar, bd }) => {
        await reautenticar();
        const fila = cuerpo<Fila>(
          await enviar('POST', '/admin-api/ia/claves', { proveedor: 'GOOGLE', clave: CLAVE_1 }),
        );
        await bd.adminSession.updateMany({ data: { reauthAt: null } });
        expect((await enviar('DELETE', `/admin-api/ia/claves/${fila.id}`)).statusCode).toBe(403);
        await reautenticar();
        expect((await enviar('DELETE', `/admin-api/ia/claves/${fila.id}`)).statusCode).toBe(204);
        expect(await app.get(ClavesService).claveActiva('GOOGLE')).toBeNull();
        expect((await enviar('DELETE', `/admin-api/ia/claves/${fila.id}`)).statusCode).toBe(404);
        expect((await enviar('DELETE', `/admin-api/ia/claves/${NO_EXISTE}`)).statusCode).toBe(404);
      });
    });

    it('no descifra una clave de otra versión de la llave maestra ni la de otra fila', async () => {
      await conApp(prisma, async ({ app, enviar, reautenticar, bd }) => {
        await reautenticar();
        const una = cuerpo<Fila>(
          await enviar('POST', '/admin-api/ia/claves', { proveedor: 'OPENAI', clave: CLAVE_1 }),
        );
        const otra = cuerpo<Fila>(
          await enviar('POST', '/admin-api/ia/claves', { proveedor: 'GOOGLE', clave: CLAVE_2 }),
        );
        const claves = app.get(ClavesService);
        // El dato de una fila copiado en otra no se descifra (AAD con el id).
        const deUna = await bd.aIProviderConfig.findUniqueOrThrow({
          where: { id: una.id },
          omit: { apiKeyEnc: false },
        });
        await bd.aIProviderConfig.update({
          where: { id: otra.id },
          data: { apiKeyEnc: deUna.apiKeyEnc },
        });
        await expect(claves.claveActiva('GOOGLE')).rejects.toThrow();
        await bd.aIProviderConfig.update({ where: { id: una.id }, data: { keyVersion: 2 } });
        await expect(claves.claveActiva('OPENAI')).rejects.toThrow(/otra versión/);
        // El panel lo ve: la clave pide volver a guardarse y no cuenta como clave del proveedor.
        const { activas } = cuerpo<{ activas: Fila[] }>(
          await enviar('GET', '/admin-api/ia/claves'),
        );
        expect(activas.find((a) => a.id === una.id)).toMatchObject({
          requiereVolverAGuardar: true,
        });
        expect(activas.find((a) => a.id === otra.id)).toMatchObject({
          requiereVolverAGuardar: false,
        });
        expect((await claves.proveedoresConClave()).has('OPENAI')).toBe(false);
      });
    });
  });

  describe('agentes', () => {
    it('lista los seis agentes, configura uno, lo ata al prompt activo y avisa si falta la clave', async () => {
      await conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        await bd.agentConfig.deleteMany({ where: { agente: 'REPUESTOS' } });
        await bd.aIProviderConfig.updateMany({
          where: { proveedor: 'OPENAI' },
          data: { activo: false },
        });
        const inicial = cuerpo<{ filas: Fila[] }>(await enviar('GET', '/admin-api/ia/agentes'));
        expect(inicial.filas.map((f) => f.agente)).toEqual([
          'ASESOR',
          'REPUESTOS',
          'COTIZADOR',
          'GUARDIAN',
          'EVALUADOR',
          'OPTIMIZADOR',
        ]);
        expect(inicial.filas[1]).toMatchObject({ config: null, proveedorConClave: false });

        const borrador = cuerpo<Fila>(
          await enviar('POST', '/admin-api/ia/prompts', {
            agente: 'REPUESTOS',
            contenido: 'Prompt de prueba E2E',
          }),
        );
        const configSinReauth = await enviar('PUT', '/admin-api/ia/agentes/REPUESTOS', {
          proveedor: 'OPENAI',
          modelo: 'gpt-prueba-mini',
          temperatura: 0.5,
          maxTokens: 800,
          respaldo: null,
        });
        expect(configSinReauth.statusCode).toBe(403);
        await reautenticar();
        await enviar('POST', `/admin-api/ia/prompts/${borrador.id}/activar`, {
          huella: huellaPrompt('Prompt de prueba E2E'),
        });

        const guardada = await enviar('PUT', '/admin-api/ia/agentes/REPUESTOS', {
          proveedor: 'OPENAI',
          modelo: 'gpt-prueba-mini',
          temperatura: 0.456,
          maxTokens: 800,
          respaldo: { proveedor: 'ANTHROPIC', modelo: 'claude-prueba' },
        });
        expect(guardada.statusCode).toBe(200);
        expect(cuerpo(guardada)).toMatchObject({
          agente: 'REPUESTOS',
          modelo: 'gpt-prueba-mini',
          temperatura: 0.46,
          maxTokens: 800,
          proveedorRespaldo: 'ANTHROPIC',
          modeloRespaldo: 'claude-prueba',
          promptVersionId: borrador.id,
        });

        const sinClave = cuerpo<{ filas: Fila[] }>(await enviar('GET', '/admin-api/ia/agentes'));
        expect(sinClave.filas[1]).toMatchObject({
          proveedorConClave: false,
          promptActivo: { id: borrador.id },
        });
        await enviar('POST', '/admin-api/ia/claves', { proveedor: 'OPENAI', clave: CLAVE_1 });
        const conClave = cuerpo<{ filas: Fila[] }>(await enviar('GET', '/admin-api/ia/agentes'));
        expect(conClave.filas[1]).toMatchObject({ proveedorConClave: true });

        // Activar otra versión mueve el prompt atado a la configuración.
        const otro = cuerpo<Fila>(
          await enviar('POST', '/admin-api/ia/prompts', {
            agente: 'REPUESTOS',
            contenido: 'Segundo prompt E2E',
          }),
        );
        await enviar('POST', `/admin-api/ia/prompts/${otro.id}/activar`, {
          huella: huellaPrompt('Segundo prompt E2E'),
        });
        expect(
          await bd.agentConfig.findUniqueOrThrow({
            where: { agente: 'REPUESTOS' },
            select: { promptVersionId: true },
          }),
        ).toEqual({ promptVersionId: otro.id });
        expect(
          await bd.auditLog.count({
            where: { entidad: 'AgentConfig', accion: 'agente_ia.prompt_cambiado' },
          }),
        ).toBeGreaterThan(0);

        // Solo las de esta prueba: la BD de desarrollo puede traer otras de antes.
        const auditoria = await bd.auditLog.findMany({
          where: {
            entidad: 'AgentConfig',
            accion: 'agente_ia.configurado',
            despues: { path: ['agente'], equals: 'REPUESTOS' },
          },
          orderBy: { createdAt: 'desc' },
        });
        expect(auditoria[0]?.despues).toMatchObject({
          agente: 'REPUESTOS',
          modelo: 'gpt-prueba-mini',
          temperatura: '0.46',
          proveedorRespaldo: 'ANTHROPIC',
          modeloRespaldo: 'claude-prueba',
        });
      });
    });

    it('poner o cambiar el respaldo exige reautenticación; quitarlo, no', async () => {
      await conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        const base = { proveedor: 'OPENAI', modelo: 'gpt-x', temperatura: 0.3, maxTokens: 10 };
        await reautenticar();
        const respaldo = { proveedor: 'GOOGLE', modelo: 'gemini-x' };
        expect(
          (await enviar('PUT', '/admin-api/ia/agentes/GUARDIAN', { ...base, respaldo })).statusCode,
        ).toBe(200);
        await bd.adminSession.updateMany({ data: { reauthAt: null } });

        for (const otro of [
          { proveedor: 'ANTHROPIC', modelo: 'gemini-x' },
          { proveedor: 'GOOGLE', modelo: 'gemini-y' },
        ]) {
          const respuesta = await enviar('PUT', '/admin-api/ia/agentes/GUARDIAN', {
            ...base,
            respaldo: otro,
          });
          expect(respuesta.statusCode, JSON.stringify(otro)).toBe(403);
        }
        // Repetir el mismo respaldo o quitarlo no cambia quién recibe las conversaciones.
        expect(
          (await enviar('PUT', '/admin-api/ia/agentes/GUARDIAN', { ...base, respaldo })).statusCode,
        ).toBe(200);
        expect(
          (await enviar('PUT', '/admin-api/ia/agentes/GUARDIAN', { ...base, respaldo: null }))
            .statusCode,
        ).toBe(200);
        expect(
          await bd.agentConfig.findUniqueOrThrow({
            where: { agente: 'GUARDIAN' },
            select: { proveedorRespaldo: true, modeloRespaldo: true },
          }),
        ).toEqual({ proveedorRespaldo: null, modeloRespaldo: null });
        expect(
          (await enviar('PUT', '/admin-api/ia/agentes/GUARDIAN', { ...base, respaldo })).statusCode,
        ).toBe(403);
      });
    });

    it('rechaza un agente, modelo o parámetros fuera de rango', async () => {
      await conApp(prisma, async ({ enviar }) => {
        const valido = {
          proveedor: 'OPENAI',
          modelo: 'gpt-x',
          temperatura: 0.3,
          maxTokens: 10,
          respaldo: null,
        };
        expect((await enviar('PUT', '/admin-api/ia/agentes/VENDEDOR', valido)).statusCode).toBe(
          400,
        );
        for (const cambio of [
          { modelo: 'gpt x' },
          { modelo: '' },
          { modelo: '-gpt' },
          { modelo: 'models/gpt' },
          { proveedor: 'GOOGLE', modelo: 'models/x/../../v1beta/files/abc' },
          { temperatura: 2.1 },
          { temperatura: -0.1 },
          { maxTokens: 0 },
          { maxTokens: 1.5 },
          { maxTokens: 128_001 },
          { proveedor: 'MISTRAL' },
          { extra: true },
          { respaldo: undefined },
          { respaldo: { proveedor: 'OPENAI', modelo: 'gpt-x' } },
          { respaldo: { proveedor: 'GOOGLE', modelo: 'models/x/../files' } },
          { respaldo: { proveedor: 'ANTHROPIC' } },
          { respaldo: { proveedor: 'ANTHROPIC', modelo: 'claude-x', extra: 1 } },
        ]) {
          const respuesta = await enviar('PUT', '/admin-api/ia/agentes/ASESOR', {
            ...valido,
            ...cambio,
          });
          expect(respuesta.statusCode, JSON.stringify(cambio)).toBe(400);
        }
      });
    });
  });

  describe('prompts', () => {
    it('crea borradores numerados, edita y borra solo borradores, y activa con reautenticación', async () => {
      await conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        const previa = await bd.promptVersion.findFirst({
          where: { agente: 'COTIZADOR' },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const base = previa?.version ?? 0;

        const v1 = cuerpo<Fila>(
          await enviar('POST', '/admin-api/ia/prompts', {
            agente: 'COTIZADOR',
            contenido: '  Primera versión\r\nCon dos líneas  ',
          }),
        );
        expect(v1).toMatchObject({
          version: base + 1,
          estado: 'BORRADOR',
          autor: 'HUMANO',
          contenido: 'Primera versión\nCon dos líneas',
        });
        const v2 = cuerpo<Fila>(
          await enviar('POST', '/admin-api/ia/prompts', {
            agente: 'COTIZADOR',
            contenido: 'Segunda versión',
          }),
        );
        expect(v2).toMatchObject({ version: base + 2 });

        const editada = await enviar('PATCH', `/admin-api/ia/prompts/${v1.id}`, {
          contenido: 'Primera versión, corregida',
        });
        expect(cuerpo(editada)).toMatchObject({ contenido: 'Primera versión, corregida' });

        const listado = cuerpo<{ filas: Fila[] }>(
          await enviar('GET', '/admin-api/ia/prompts?agente=COTIZADOR'),
        );
        expect(listado.filas[0]).toMatchObject({ id: v2.id });
        expect(listado.filas[0]).not.toHaveProperty('contenido');

        const h1 = { huella: huellaPrompt('Primera versión, corregida') };
        const h2 = { huella: huellaPrompt('Segunda versión') };
        const sinReauth = await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`, h1);
        expect(sinReauth.statusCode).toBe(403);
        await reautenticar();
        // La huella de un texto que ya no es el del borrador: no se activa lo que nadie vio.
        const vieja = await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`, {
          huella: huellaPrompt('Primera versión\nCon dos líneas'),
        });
        expect(vieja.statusCode).toBe(409);
        expect(cuerpo(vieja)).toMatchObject({ error: 'contenido_cambio' });
        expect((await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`)).statusCode).toBe(
          400,
        );
        const activada = await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`, h1);
        expect(activada.statusCode).toBe(200);
        expect(cuerpo(activada)).toMatchObject({ estado: 'ACTIVA' });
        expect(
          (await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`, h1)).statusCode,
        ).toBe(409);
        const conActiva = cuerpo<{ activa: Fila | null }>(
          await enviar('GET', '/admin-api/ia/prompts?agente=COTIZADOR'),
        );
        expect(conActiva.activa).toMatchObject({ id: v1.id, estado: 'ACTIVA' });
        // La auditoría de la activación dice qué texto exacto quedó activo.
        const activacion = await bd.auditLog.findFirstOrThrow({
          where: { entidad: 'PromptVersion', entidadId: v1.id, accion: 'prompt.activado' },
        });
        expect(activacion.antes).toMatchObject({ estado: 'BORRADOR' });
        expect(activacion.despues).toMatchObject({ estado: 'ACTIVA', huella: h1.huella });

        // Una activa ya no se edita ni se borra.
        for (const [metodo, datos] of [
          ['PATCH', { contenido: 'Otra' }],
          ['DELETE', undefined],
        ] as const) {
          const respuesta = await enviar(metodo, `/admin-api/ia/prompts/${v1.id}`, datos);
          expect(respuesta.statusCode).toBe(409);
          expect(cuerpo(respuesta)).toMatchObject({ error: 'no_es_borrador' });
        }

        // Activar la v2 archiva la v1; volver a la v1 archiva la v2.
        await enviar('POST', `/admin-api/ia/prompts/${v2.id}/activar`, h2);
        expect(cuerpo(await enviar('GET', `/admin-api/ia/prompts/${v1.id}`))).toMatchObject({
          estado: 'ARCHIVADA',
        });
        await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`, h1);
        expect(cuerpo(await enviar('GET', `/admin-api/ia/prompts/${v2.id}`))).toMatchObject({
          estado: 'ARCHIVADA',
        });
        expect(
          await bd.promptVersion.count({ where: { agente: 'COTIZADOR', estado: 'ACTIVA' } }),
        ).toBe(1);

        // La auditoría lleva la huella del texto, no el texto.
        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { entidad: 'PromptVersion', entidadId: v1.id, accion: 'prompt.editado' },
        });
        expect(auditoria.despues).toMatchObject({
          huella: huellaPrompt('Primera versión, corregida'),
        });
        expect(JSON.stringify(auditoria)).not.toContain('corregida');

        const v3 = cuerpo<Fila>(
          await enviar('POST', '/admin-api/ia/prompts', {
            agente: 'COTIZADOR',
            contenido: 'Borrador para borrar',
          }),
        );
        expect((await enviar('DELETE', `/admin-api/ia/prompts/${v3.id}`)).statusCode).toBe(204);
        expect((await enviar('GET', `/admin-api/ia/prompts/${v3.id}`)).statusCode).toBe(404);
      });
    });

    it('no activa una propuesta del optimizador y valida el texto', async () => {
      await conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        await reautenticar();
        const ultima = await bd.promptVersion.findFirst({
          where: { agente: 'GUARDIAN' },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const propuesta = await bd.promptVersion.create({
          data: {
            agente: 'GUARDIAN',
            version: (ultima?.version ?? 0) + 1,
            contenido: 'Propuesta',
            estado: 'PROPUESTA',
            autor: 'OPTIMIZADOR',
          },
          select: { id: true },
        });
        const respuesta = await enviar('POST', `/admin-api/ia/prompts/${propuesta.id}/activar`, {
          huella: huellaPrompt('Propuesta'),
        });
        expect(respuesta.statusCode).toBe(409);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'es_propuesta' });
        // Una descartada (no mejoró el set dorado) tampoco.
        await bd.promptVersion.update({
          where: { id: propuesta.id },
          data: { estado: 'DESCARTADA' },
        });
        const descartada = await enviar('POST', `/admin-api/ia/prompts/${propuesta.id}/activar`, {
          huella: huellaPrompt('Propuesta'),
        });
        expect(descartada.statusCode).toBe(409);
        expect(cuerpo(descartada)).toMatchObject({ error: 'descartada' });
        expect(
          (
            await enviar('POST', `/admin-api/ia/prompts/${NO_EXISTE}/activar`, {
              huella: huellaPrompt('x'),
            })
          ).statusCode,
        ).toBe(404);
        // Una propuesta tampoco se edita ni se borra.
        for (const [metodo, datos] of [
          ['PATCH', { contenido: 'Otra' }],
          ['DELETE', undefined],
        ] as const) {
          const cambio = await enviar(metodo, `/admin-api/ia/prompts/${propuesta.id}`, datos);
          expect(cambio.statusCode).toBe(409);
        }

        for (const datos of [
          { agente: 'GUARDIAN', contenido: '   ' },
          { agente: 'GUARDIAN', contenido: 'Oculto​' },
          { agente: 'GUARDIAN', contenido: 'x'.repeat(30_001) },
          // 30 000 caracteres de 3 bytes: más de lo que cabe en el cuerpo de una solicitud.
          { agente: 'GUARDIAN', contenido: '€'.repeat(21_000) },
          { agente: 'GUARDIAN', contenido: `Use la clave sk-${'z'.repeat(24)} al responder` },
          { agente: 'NADIE', contenido: 'Hola' },
        ]) {
          expect((await enviar('POST', '/admin-api/ia/prompts', datos)).statusCode).toBe(400);
        }
        expect((await enviar('GET', '/admin-api/ia/prompts')).statusCode).toBe(400);
      });
    });

    it('no crea más borradores que el tope por agente', async () => {
      await conApp(prisma, async ({ enviar, bd }) => {
        const ultima = await bd.promptVersion.findFirst({
          where: { agente: 'EVALUADOR' },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const base = ultima?.version ?? 0;
        const existentes = await bd.promptVersion.count({
          where: { agente: 'EVALUADOR', estado: 'BORRADOR' },
        });
        await bd.promptVersion.createMany({
          data: Array.from({ length: Math.max(0, 50 - existentes) }, (_, i) => ({
            agente: 'EVALUADOR' as const,
            version: base + i + 1,
            contenido: `Borrador ${i}`,
            autor: 'HUMANO' as const,
          })),
        });
        const respuesta = await enviar('POST', '/admin-api/ia/prompts', {
          agente: 'EVALUADOR',
          contenido: 'Uno más',
        });
        expect(respuesta.statusCode).toBe(409);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'demasiados_borradores' });
      });
    });
  });

  describe('precios', () => {
    interface Precio extends Fila {
      modelo: string;
      estado: string;
      usdPorMTokIn: string;
      usdPorMTokCacheLectura: string | null;
      vigenteDesde: string;
    }
    interface Listado {
      precios: Precio[];
      sinPrecio: { proveedor: string; modelo: string; usos: { tipo: string; agente?: string }[] }[];
    }

    it('registra precios con reautenticación, solo hacia adelante, y avisa los modelos sin precio', async () => {
      await conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        await bd.modelPricing.deleteMany();
        await bd.agentConfig.deleteMany();
        await bd.agentConfig.create({
          data: {
            agente: 'ASESOR',
            proveedor: 'OPENAI',
            modelo: 'gpt-prueba-precio',
            temperatura: 0.2,
            maxTokens: 500,
            proveedorRespaldo: 'ANTHROPIC',
            modeloRespaldo: 'claude-prueba-precio',
          },
        });
        const ruta = '/admin-api/ia/precios';
        const datos = {
          proveedor: 'OPENAI',
          modelo: 'gpt-prueba-precio',
          usdPorMTokIn: 0.4,
          usdPorMTokOut: 1.6,
          usdPorMTokCacheLectura: 0.1,
          usdPorMTokCacheEscritura: null,
        };
        const sinReauth = await enviar('POST', ruta, datos);
        expect(sinReauth.statusCode).toBe(403);
        await reautenticar();

        const ahora = Date.now();
        for (const invalido of [
          { ...datos, usdPorMTokIn: -1 },
          { ...datos, usdPorMTokOut: 10_001 },
          { ...datos, usdPorMTokIn: 0.0000001 },
          { ...datos, usdPorMTokCacheLectura: undefined },
          { ...datos, modelo: 'con espacio' },
          { ...datos, proveedor: 'OTRO' },
          { ...datos, vigenteDesde: '2031-01-01' },
          { ...datos, extra: 1 },
        ]) {
          const r = await enviar('POST', ruta, invalido);
          expect(r.statusCode, JSON.stringify(invalido)).toBe(400);
        }
        const pasada = await enviar('POST', ruta, {
          ...datos,
          vigenteDesde: new Date(ahora - 10 * 60_000).toISOString(),
        });
        expect(pasada.statusCode).toBe(400);
        expect(cuerpo(pasada)).toMatchObject({
          error: 'vigencia_pasada',
          detalles: [{ campo: 'vigenteDesde' }],
        });
        const lejana = await enviar('POST', ruta, {
          ...datos,
          vigenteDesde: new Date(ahora + 400 * 24 * 3600_000).toISOString(),
        });
        expect(cuerpo(lejana)).toMatchObject({
          error: 'vigencia_lejana',
          detalles: [{ campo: 'vigenteDesde' }],
        });

        const antes = cuerpo<Listado>(await enviar('GET', ruta));
        expect(antes.precios).toEqual([]);
        expect(antes.sinPrecio).toEqual(
          expect.arrayContaining([
            {
              proveedor: 'OPENAI',
              modelo: 'gpt-prueba-precio',
              usos: [{ tipo: 'AGENTE', agente: 'ASESOR' }],
            },
            {
              proveedor: 'ANTHROPIC',
              modelo: 'claude-prueba-precio',
              usos: [{ tipo: 'RESPALDO', agente: 'ASESOR' }],
            },
            {
              proveedor: 'OPENAI',
              modelo: 'text-embedding-3-small',
              usos: [{ tipo: 'EMBEDDINGS' }],
            },
          ]),
        );

        const creado = await enviar('POST', ruta, datos);
        expect(creado.statusCode).toBe(201);
        const fila = cuerpo<Precio>(creado);
        expect(fila).toMatchObject({
          usdPorMTokIn: '0.4',
          usdPorMTokOut: '1.6',
          usdPorMTokCacheLectura: '0.1',
          usdPorMTokCacheEscritura: null,
        });
        const programada = new Date(ahora + 7 * 24 * 3600_000).toISOString();
        const futuro = await enviar('POST', ruta, {
          ...datos,
          usdPorMTokIn: 0.3,
          vigenteDesde: programada,
        });
        expect(futuro.statusCode).toBe(201);
        const repetido = await enviar('POST', ruta, { ...datos, vigenteDesde: programada });
        expect(repetido.statusCode).toBe(409);
        expect(cuerpo(repetido)).toMatchObject({
          error: 'duplicado',
          detalles: [{ campo: 'vigenteDesde' }],
        });

        const despues = cuerpo<Listado>(await enviar('GET', ruta));
        expect(despues.precios.map((p) => [p.usdPorMTokIn, p.estado])).toEqual([
          ['0.3', 'PROGRAMADO'],
          ['0.4', 'VIGENTE'],
        ]);
        expect(despues.sinPrecio.map((m) => m.modelo)).not.toContain('gpt-prueba-precio');
        expect(despues.sinPrecio.map((m) => m.modelo)).toContain('claude-prueba-precio');

        // El gateway cobra con el precio vigente, no con el programado.
        const vigente = await bd.modelPricing.findFirst({
          where: { modelo: 'gpt-prueba-precio', vigenteDesde: { lte: new Date() } },
          orderBy: { vigenteDesde: 'desc' },
        });
        expect(vigente?.usdPorMTokIn.toString()).toBe('0.4');

        const auditoria = await bd.auditLog.findMany({
          where: { entidad: 'ModelPricing', entidadId: fila.id },
        });
        expect(auditoria).toHaveLength(1);
        expect(auditoria[0]).toMatchObject({ accion: 'precio_modelo.creado', antes: null });
        expect(auditoria[0]?.despues).toMatchObject({
          modelo: 'gpt-prueba-precio',
          usdPorMTokIn: '0.4',
          usdPorMTokCacheLectura: '0.1',
        });
      });
    });

    it('sugiere los precios de la lista pública que faltan o cambiaron y deja descartarlos (ADR-048)', async () => {
      interface Sugerido {
        proveedor: string;
        modelo: string;
        actual: Record<string, string | null> | null;
        sugerido: Record<string, string | null>;
        huella: string;
      }
      interface ListadoConSugeridos {
        sugeridos: Sugerido[];
        referenciaLeidaAt: string | null;
      }
      await conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        await bd.modelPricing.deleteMany();
        await bd.agentConfig.deleteMany();
        await bd.precioReferencia.deleteMany();
        await bd.precioDescartado.deleteMany();
        await bd.agentConfig.create({
          data: {
            agente: 'ASESOR',
            proveedor: 'OPENAI',
            modelo: 'gpt-prueba-ref',
            temperatura: 0.2,
            maxTokens: 500,
          },
        });
        // Leída hoy: lo leído hace más de 7 días ya no se sugiere.
        const leidoAt = new Date(Math.floor(Date.now() / 1000) * 1000);
        const referencia = (modelo: string, entrada: string) => ({
          proveedor: 'OPENAI' as const,
          modelo,
          tipo: 'CHAT' as const,
          usdPorMTokIn: entrada,
          usdPorMTokOut: '4.5',
          usdPorMTokCacheLectura: '0.075',
          usdPorMTokCacheEscritura: null,
          leidoAt,
        });
        await bd.precioReferencia.createMany({
          data: [referencia('gpt-prueba-ref', '0.75'), referencia('gpt-sin-uso', '1')],
        });
        const ruta = '/admin-api/ia/precios';
        const listar = async () => cuerpo<ListadoConSugeridos>(await enviar('GET', ruta));

        // Sin precio: se sugiere el de la lista; el modelo que nadie usa, no.
        const antes = await listar();
        expect(antes.referenciaLeidaAt).toBe(leidoAt.toISOString());
        expect(antes.sugeridos).toEqual([
          {
            proveedor: 'OPENAI',
            modelo: 'gpt-prueba-ref',
            actual: null,
            sugerido: {
              usdPorMTokIn: '0.75',
              usdPorMTokOut: '4.5',
              usdPorMTokCacheLectura: '0.075',
              usdPorMTokCacheEscritura: null,
            },
            huella: '0.75|4.5|0.075|',
            leidoAt: leidoAt.toISOString(),
          },
        ]);

        // La lista de un proveedor, en orden, para el formulario.
        const lista = cuerpo<{ modelos: { modelo: string; usdPorMTokIn: string }[] }>(
          await enviar('GET', `${ruta}/referencia?proveedor=OPENAI`),
        );
        expect(lista.modelos.map((m) => [m.modelo, m.usdPorMTokIn])).toEqual([
          ['gpt-prueba-ref', '0.75'],
          ['gpt-sin-uso', '1'],
        ]);
        expect((await enviar('GET', `${ruta}/referencia?proveedor=OTRO`)).statusCode).toBe(400);

        // Registrado igual que la lista: ya no se sugiere.
        await reautenticar();
        const registrado = await enviar('POST', ruta, {
          proveedor: 'OPENAI',
          modelo: 'gpt-prueba-ref',
          usdPorMTokIn: 0.75,
          usdPorMTokOut: 4.5,
          usdPorMTokCacheLectura: 0.075,
          usdPorMTokCacheEscritura: null,
        });
        expect(registrado.statusCode).toBe(201);
        expect((await listar()).sugeridos).toEqual([]);

        // La lista cambia: se sugiere con el precio que rige al lado.
        await bd.precioReferencia.update({
          where: { proveedor_modelo: { proveedor: 'OPENAI', modelo: 'gpt-prueba-ref' } },
          data: { usdPorMTokIn: '0.8' },
        });
        const cambio = await listar();
        expect(cambio.sugeridos).toHaveLength(1);
        expect(cambio.sugeridos[0]).toMatchObject({
          actual: { usdPorMTokIn: '0.75' },
          sugerido: { usdPorMTokIn: '0.8' },
          huella: '0.8|4.5|0.075|',
        });

        // Descartar: la huella vieja no sirve, la del sugerido que se vio sí.
        const descartar = `${ruta}/sugeridos/descartar`;
        const base = { proveedor: 'OPENAI', modelo: 'gpt-prueba-ref' };
        expect(
          (await enviar('POST', descartar, { ...base, huella: 'no es una huella' })).statusCode,
        ).toBe(400);
        const vieja = await enviar('POST', descartar, { ...base, huella: '0.75|4.5|0.075|' });
        expect(vieja.statusCode).toBe(409);
        expect(cuerpo(vieja)).toMatchObject({ error: 'sugerido_cambio' });
        const bien = await enviar('POST', descartar, { ...base, huella: '0.8|4.5|0.075|' });
        expect(bien.statusCode).toBe(204);
        expect((await listar()).sugeridos).toEqual([]);
        const auditoria = await bd.auditLog.findMany({
          where: { accion: 'precio_sugerido.descartado' },
        });
        expect(auditoria).toHaveLength(1);
        expect(auditoria[0]?.despues).toMatchObject({
          modelo: 'gpt-prueba-ref',
          usdPorMTokIn: '0.8',
        });

        // Si la lista vuelve a cambiar, se sugiere otra vez.
        await bd.precioReferencia.update({
          where: { proveedor_modelo: { proveedor: 'OPENAI', modelo: 'gpt-prueba-ref' } },
          data: { usdPorMTokIn: '0.9' },
        });
        expect((await listar()).sugeridos.map((x) => x.huella)).toEqual(['0.9|4.5|0.075|']);

        // Google: el agente usa `models/…` y la referencia guarda el nombre sin el prefijo.
        await bd.agentConfig.update({
          where: { agente: 'ASESOR' },
          data: { proveedorRespaldo: 'GOOGLE', modeloRespaldo: 'models/gemini-prueba' },
        });
        await bd.precioReferencia.create({
          data: {
            ...referencia('gemini-prueba', '0.3'),
            proveedor: 'GOOGLE',
            usdPorMTokCacheLectura: null,
          },
        });
        const google = (await listar()).sugeridos.find((x) => x.proveedor === 'GOOGLE');
        expect(google).toMatchObject({ modelo: 'models/gemini-prueba', huella: '0.3|4.5||' });
        const descarteGoogle = await enviar('POST', descartar, {
          proveedor: 'GOOGLE',
          modelo: 'models/gemini-prueba',
          huella: '0.3|4.5||',
        });
        expect(descarteGoogle.statusCode).toBe(204);
        expect((await listar()).sugeridos.map((x) => x.proveedor)).toEqual(['OPENAI']);

        // Una referencia que la lista dejó de traer hace más de 7 días no se sugiere ni se lista.
        await bd.precioReferencia.update({
          where: { proveedor_modelo: { proveedor: 'OPENAI', modelo: 'gpt-prueba-ref' } },
          data: { leidoAt: new Date(Date.now() - 8 * 24 * 3600_000) },
        });
        expect((await listar()).sugeridos).toEqual([]);
        const vigentes = cuerpo<{ modelos: { modelo: string }[] }>(
          await enviar('GET', `${ruta}/referencia?proveedor=OPENAI`),
        );
        expect(vigentes.modelos.map((m) => m.modelo)).toEqual(['gpt-sin-uso']);
      });
    });
  });
});
