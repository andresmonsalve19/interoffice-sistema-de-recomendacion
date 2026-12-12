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
          ['activo', 'createdAt', 'creadaPor', 'id', 'last4', 'proveedor'].sort(),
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
        await reautenticar();
        await enviar('POST', `/admin-api/ia/prompts/${borrador.id}/activar`);

        const guardada = await enviar('PUT', '/admin-api/ia/agentes/REPUESTOS', {
          proveedor: 'OPENAI',
          modelo: 'gpt-prueba-mini',
          temperatura: 0.456,
          maxTokens: 800,
        });
        expect(guardada.statusCode).toBe(200);
        expect(cuerpo(guardada)).toMatchObject({
          agente: 'REPUESTOS',
          modelo: 'gpt-prueba-mini',
          temperatura: 0.46,
          maxTokens: 800,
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

        const auditoria = await bd.auditLog.findMany({
          where: { entidad: 'AgentConfig', accion: 'agente_ia.configurado' },
        });
        expect(auditoria[0]?.despues).toMatchObject({
          agente: 'REPUESTOS',
          modelo: 'gpt-prueba-mini',
          temperatura: '0.46',
        });
      });
    });

    it('rechaza un agente, modelo o parámetros fuera de rango', async () => {
      await conApp(prisma, async ({ enviar }) => {
        const valido = { proveedor: 'OPENAI', modelo: 'gpt-x', temperatura: 0.3, maxTokens: 10 };
        expect((await enviar('PUT', '/admin-api/ia/agentes/VENDEDOR', valido)).statusCode).toBe(
          400,
        );
        for (const cambio of [
          { modelo: 'gpt x' },
          { modelo: '' },
          { modelo: '-gpt' },
          { temperatura: 2.1 },
          { temperatura: -0.1 },
          { maxTokens: 0 },
          { maxTokens: 1.5 },
          { maxTokens: 128_001 },
          { proveedor: 'MISTRAL' },
          { extra: true },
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

        const sinReauth = await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`);
        expect(sinReauth.statusCode).toBe(403);
        await reautenticar();
        const activada = await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`);
        expect(activada.statusCode).toBe(200);
        expect(cuerpo(activada)).toMatchObject({ estado: 'ACTIVA' });
        expect((await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`)).statusCode).toBe(
          409,
        );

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
        await enviar('POST', `/admin-api/ia/prompts/${v2.id}/activar`);
        expect(cuerpo(await enviar('GET', `/admin-api/ia/prompts/${v1.id}`))).toMatchObject({
          estado: 'ARCHIVADA',
        });
        await enviar('POST', `/admin-api/ia/prompts/${v1.id}/activar`);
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
        const respuesta = await enviar('POST', `/admin-api/ia/prompts/${propuesta.id}/activar`);
        expect(respuesta.statusCode).toBe(409);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'es_propuesta' });
        expect(
          (await enviar('POST', `/admin-api/ia/prompts/${NO_EXISTE}/activar`)).statusCode,
        ).toBe(404);

        for (const datos of [
          { agente: 'GUARDIAN', contenido: '   ' },
          { agente: 'GUARDIAN', contenido: 'Oculto​' },
          { agente: 'GUARDIAN', contenido: 'x'.repeat(30_001) },
          { agente: 'NADIE', contenido: 'Hola' },
        ]) {
          expect((await enviar('POST', '/admin-api/ia/prompts', datos)).statusCode).toBe(400);
        }
        expect((await enviar('GET', '/admin-api/ia/prompts')).statusCode).toBe(400);
      });
    });
  });
});
