import { afterAll, describe, expect, it } from 'vitest';
import type { ClientePrisma } from '@interoffice/db';
import { CONTACTO_COMERCIAL } from '@interoffice/ai';
import {
  COLA_AVISO_COPIA_COMERCIAL,
  textoOriginal,
  valoresOriginales,
  type ValoresAjustes,
} from '@interoffice/shared';
import { GatewayIaService } from '../ia/gateway.service.js';
import { clientePruebas, conApp, cuerpo, TOPE_E2E } from '../pruebas/app-bd.prueba.js';

/** «Configuración» de punta a punta (docs/11 etapa 7, ADR-042). */

interface Todo {
  grupos: Record<string, Record<string, unknown>>;
  correos: Record<string, { texto: { asuntos: string[]; cuerpo: string }; editado: boolean }>;
  textosLegales: Record<string, { texto: string; version: string }>;
  definiciones: {
    grupos: Record<string, Record<string, unknown>>;
    correos: Record<string, { requerida: string }>;
  };
}

/** Lo que manda el formulario de la empresa: sin los asesores, que se guardan aparte (ADR-051). */
function formularioEmpresa(): Omit<ValoresAjustes<'empresa'>, 'asesores'> {
  const resto: Partial<ValoresAjustes<'empresa'>> = { ...valoresOriginales('empresa') };
  delete resto.asesores;
  return resto as Omit<ValoresAjustes<'empresa'>, 'asesores'>;
}
const ASESORES = valoresOriginales('empresa').asesores;

describe.skipIf(!process.env['PRUEBAS_BD'])('Configuración (integración)', () => {
  const prisma: ClientePrisma = clientePruebas();
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it(
    'guarda un grupo con reautenticación, dentro de sus topes y con el antes y el después',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        await bd.ajuste.deleteMany();
        const inicial = cuerpo<Todo>(await enviar('GET', '/admin-api/configuracion'));
        expect(inicial.grupos['seguridad']).toEqual(valoresOriginales('seguridad'));
        expect(inicial.textosLegales['AUTORIZACION']?.version).toMatch(/\S/);
        expect(inicial.definiciones.grupos['seguridad']?.['minutosSinUso']).toEqual({
          tipo: 'numero',
          min: 5,
          max: 30,
          original: 30,
        });
        expect(inicial.definiciones.correos['cotizacion']?.requerida).toBe('numero');

        const seguridad = { ...valoresOriginales('seguridad'), minutosSinUso: 15 };
        const ruta = '/admin-api/configuracion/grupos/seguridad';
        expect((await enviar('PUT', ruta, seguridad)).statusCode).toBe(403);

        await reautenticar();
        // El valor de hoy es el máximo: no se afloja (decisión del usuario).
        for (const malo of [
          { ...seguridad, minutosSinUso: 31 },
          { ...seguridad, horasMaximas: 0 },
          { ...seguridad, intentosBloqueo: 4.5 },
          { ...seguridad, sobra: 1 },
          { minutosSinUso: 15 },
        ]) {
          expect((await enviar('PUT', ruta, malo)).statusCode).toBe(400);
        }
        expect(
          (await enviar('PUT', '/admin-api/configuracion/grupos/otro', seguridad)).statusCode,
        ).toBe(404);
        const guardado = await enviar('PUT', ruta, seguridad);
        expect(guardado.statusCode).toBe(200);
        expect(cuerpo<Record<string, unknown>>(guardado)['minutosSinUso']).toBe(15);

        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'ajustes.cambiados', entidadId: 'seguridad' },
          select: { antes: true, despues: true },
        });
        expect(auditoria).toEqual({ antes: { minutosSinUso: 30 }, despues: { minutosSinUso: 15 } });
      }),
    TOPE_E2E,
  );

  it(
    'la seguridad guardada rige: aviso de inactividad y bloqueo con menos intentos',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, bd, adminId }) => {
        await bd.ajuste.deleteMany();
        await reautenticar();
        const seguridad = {
          ...valoresOriginales('seguridad'),
          minutosSinUso: 15,
          intentosBloqueo: 3,
        };
        expect(
          (await enviar('PUT', '/admin-api/configuracion/grupos/seguridad', seguridad)).statusCode,
        ).toBe(200);
        const sesion = cuerpo<{ inactividadMs: number }>(
          await enviar('GET', '/admin-api/auth/sesion'),
        );
        expect(sesion.inactividadMs).toBe(15 * 60_000);
        // Tres códigos equivocados de la app nueva cuentan para el bloqueo (Mi cuenta).
        expect((await enviar('POST', '/admin-api/cuenta/app/nueva')).statusCode).toBe(200);
        for (let i = 0; i < 3; i++) {
          await enviar('POST', '/admin-api/cuenta/app/activar', { codigo: '000000' });
        }
        const admin = await bd.adminUser.findUniqueOrThrow({
          where: { id: adminId },
          select: { failedAttempts: true, lockedUntil: true },
        });
        expect(admin.failedAttempts).toBe(3);
        expect(admin.lockedUntil).not.toBeNull();
      }),
    TOPE_E2E,
  );

  it(
    'acortar la duración máxima cierra también las sesiones ya abiertas que pasaron de ella',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, bd, adminId }) => {
        await bd.ajuste.deleteMany();
        await reautenticar();
        const seguridad = { ...valoresOriginales('seguridad'), horasMaximas: 1 };
        expect(
          (await enviar('PUT', '/admin-api/configuracion/grupos/seguridad', seguridad)).statusCode,
        ).toBe(200);
        expect((await enviar('GET', '/admin-api/auth/sesion')).statusCode).toBe(200);
        // La sesión de la prueba entró hace dos horas (con las 8 de antes, seguiría viva).
        await bd.adminSession.updateMany({
          where: { adminId },
          data: { mfaVerificadaAt: new Date(Date.now() - 2 * 3_600_000) },
        });
        expect((await enviar('GET', '/admin-api/auth/sesion')).statusCode).toBe(401);
      }),
    TOPE_E2E,
  );

  it(
    'enmascara el contacto de la empresa en la auditoría y acepta los opcionales vacíos',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        await bd.ajuste.deleteMany();
        await reautenticar();
        const empresa = {
          ...formularioEmpresa(),
          correoComercial: 'ventas@interoffice.com.co',
          correoRespuestas: '',
        };
        const r = await enviar('PUT', '/admin-api/configuracion/grupos/empresa', empresa);
        expect(r.statusCode).toBe(200);
        expect(cuerpo<Record<string, unknown>>(r)['correoRespuestas']).toBeNull();
        // Los asesores no vienen en este formulario y se conservan.
        expect(cuerpo<Record<string, unknown>>(r)['asesores']).toEqual(ASESORES);
        const malo = await enviar('PUT', '/admin-api/configuracion/grupos/empresa', {
          ...empresa,
          asesores: [],
        });
        expect(malo.statusCode).toBe(400);
        const fila = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'ajustes.cambiados', entidadId: 'empresa' },
          select: { antes: true, despues: true },
        });
        const texto = JSON.stringify(fila);
        expect(texto).not.toContain('ventas@interoffice.com.co');
        expect(texto).not.toContain(ASESORES[0]!.telefono);
        // Los asesores no cambiaron: no salen en el antes y el después.
        expect(texto).not.toContain('asesores');
      }),
    TOPE_E2E,
  );

  it(
    'el panel enciende y apaga las funciones de la IA, diga lo que diga el .env (ADR-051)',
    () =>
      conApp(
        prisma,
        async ({ enviar, reautenticar, bd }) => {
          await bd.ajuste.deleteMany();
          await reautenticar();
          const ruta = '/admin-api/configuracion/grupos/ia';
          const base = valoresOriginales('ia');
          for (const encendidas of [true, false]) {
            const valores = {
              ...base,
              evaluador: encendidas,
              comentariosOptimizador: encendidas,
              memoriaDesdeConversacion: encendidas,
            };
            const r = await enviar('PUT', ruta, valores);
            expect(r.statusCode).toBe(200);
            const todo = cuerpo<Todo>(await enviar('GET', '/admin-api/configuracion'));
            expect(todo.grupos['ia']).toEqual(valores);
          }
        },
        { entorno: { MEMORIA_DESDE_CONVERSACION: 'no' } },
      ),
    TOPE_E2E,
  );

  it(
    'los asesores: agrega, cambia y quita, con aviso a los admins y sin datos en la auditoría',
    () =>
      conApp(prisma, async ({ app, enviar, reautenticar, web, bd, encolados }) => {
        await bd.ajuste.deleteMany();
        const ruta = '/admin-api/configuracion/asesores';
        const ana = { nombre: 'Ana Pérez', telefono: '300 123 45 67' };
        const con = [{ ...ASESORES[0]!, nombre: 'Luis Díaz' }, ASESORES[1]!, ana];
        const sinReauth = await enviar('PUT', ruta, { asesores: con, vista: ASESORES });
        expect(sinReauth.statusCode).toBe(403);
        await reautenticar();
        const r = await enviar('PUT', ruta, { asesores: con, vista: ASESORES });
        expect(r.statusCode).toBe(200);
        expect(cuerpo(r)).toEqual({ asesores: con });

        // La web del cliente y Offi los ven enseguida.
        expect(cuerpo(await web('GET', '/api/cliente/configuracion'))).toMatchObject({
          contacto: { asesores: con },
        });
        expect(await app.get(GatewayIaService).contactoVigente()).toContain(
          'Luis Díaz: 313 529 34 49, 314 594 89 23 y Ana Pérez: 300 123 45 67',
        );
        // Guardar el resto de la empresa no los toca.
        const empresa = { ...formularioEmpresa(), sitioWeb: 'www.prueba.co' };
        expect(
          cuerpo(await enviar('PUT', '/admin-api/configuracion/grupos/empresa', empresa)),
        ).toMatchObject({ asesores: con, sitioWeb: 'www.prueba.co' });

        // Quien editaba la lista de antes no pisa la de ahora.
        const vieja = await enviar('PUT', ruta, { asesores: [ana], vista: ASESORES });
        expect(vieja.statusCode).toBe(409);
        const quita = await enviar('PUT', ruta, { asesores: [ana], vista: con });
        expect(cuerpo(quita)).toEqual({ asesores: [ana] });

        for (const [asesores, campo] of [
          [[], 'asesores'],
          [[ana, { nombre: 'Otra', telefono: '+57 3001234567' }], 'asesores.1.telefono'],
          [[ana, { nombre: 'Otra', telefono: '605 123 45 67' }], 'asesores.1.telefono'],
          [[ana, { nombre: null, telefono: '301 123 45 67' }], 'asesores.1.nombre'],
          [[{ nombre: 'Ana\n{enlace}', telefono: ana.telefono }], 'asesores.0.nombre'],
        ] as const) {
          const malo = await enviar('PUT', ruta, { asesores, vista: [ana] });
          expect(malo.statusCode, campo).toBe(400);
          expect(cuerpo<{ detalles: { campo: string }[] }>(malo).detalles[0]?.campo).toBe(campo);
        }

        const auditoria = await bd.auditLog.findMany({
          where: { accion: 'ajustes.asesores_cambiados' },
          select: { antes: true, despues: true },
        });
        expect(auditoria).toHaveLength(2);
        expect(JSON.stringify(auditoria)).not.toMatch(/Ana|Luis|300 123/);
        expect(JSON.stringify(auditoria)).toContain('L. …3449, sin nombre …8923, A. …4567');
        expect(
          encolados.filter((e) => e.cola === COLA_AVISO_COPIA_COMERCIAL).map((e) => e.datos),
        ).toEqual([
          { cambio: 'contacto', campos: ['asesores'] },
          { cambio: 'contacto', campos: ['asesores'] },
        ]);
      }),
    TOPE_E2E,
  );

  it(
    'publica un texto legal como versión nueva; lo aceptan solo los clientes nuevos',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, web, bd, encolados }) => {
        const base = '/admin-api/configuracion/textos-legales';
        const leer = async () =>
          cuerpo<Record<string, { version: string; texto: string }>>(
            await web('GET', '/api/cliente/textos-legales'),
          );
        const antes = (await leer())['autorizacion']!;
        const texto = `${antes.texto}\n\nUn párrafo nuevo.`;
        const cambio = { texto: `  ${texto}\r\n`, versionVista: antes.version };
        expect((await enviar('PUT', `${base}/AUTORIZACION`, cambio)).statusCode).toBe(403);
        await reautenticar();
        const r = await enviar('PUT', `${base}/AUTORIZACION`, cambio);
        expect(r.statusCode).toBe(200);
        const nueva = cuerpo<{ version: string; texto: string }>(r);
        expect(nueva.version).toMatch(/^\d{4}-\d{2}-\d{2}(\.\d+)?$/);
        expect(nueva.version).not.toBe(antes.version);
        expect(nueva.texto).toBe(texto);
        expect((await leer())['autorizacion']).toEqual(nueva);

        // Con la versión de antes a la vista, no se pisa; sin cambios, no hay otra versión.
        expect((await enviar('PUT', `${base}/AUTORIZACION`, cambio)).statusCode).toBe(409);
        const igual = await enviar('PUT', `${base}/AUTORIZACION`, {
          texto,
          versionVista: nueva.version,
        });
        expect(cuerpo(igual)).toEqual(nueva);
        // Dos el mismo día llevan número.
        const otra = cuerpo<{ version: string }>(
          await enviar('PUT', `${base}/AUTORIZACION`, {
            texto: `${texto} Otra vez.`,
            versionVista: nueva.version,
          }),
        );
        expect(otra.version).toBe(`${nueva.version.slice(0, 10)}.2`);

        for (const [tipo, malo] of [
          ['AUTORIZACION', 'muy corto'],
          ['SEGUIMIENTO', 'x'.repeat(2001)],
        ]) {
          const mal = await enviar('PUT', `${base}/${tipo}`, { texto: malo, versionVista: 'x' });
          expect(mal.statusCode).toBe(400);
        }
        expect((await enviar('GET', `${base}/OTRO`)).statusCode).toBe(404);
        const versiones = cuerpo<{ filas: { version: string; createdAt: string | null }[] }>(
          await enviar('GET', `${base}/AUTORIZACION`),
        );
        expect(versiones.filas.slice(0, 2).map((f) => f.version)).toEqual([
          otra.version,
          nueva.version,
        ]);
        expect(versiones.filas.at(-1)?.createdAt).toBeNull();

        const auditoria = await bd.auditLog.findMany({
          where: { accion: 'texto_legal.publicado' },
          select: { entidadId: true, antes: true, despues: true },
        });
        expect(auditoria).toHaveLength(2);
        expect(auditoria).toContainEqual({
          entidadId: 'AUTORIZACION',
          antes: { version: antes.version },
          despues: { version: nueva.version },
        });
        expect(encolados.map((e) => e.datos)).toContainEqual({
          cambio: 'texto_legal',
          tipo: 'AUTORIZACION',
          version: nueva.version,
        });
      }),
    TOPE_E2E,
  );

  it(
    'edita un correo con sus palabras, rechaza el que no sirve y vuelve al original',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, bd }) => {
        await bd.ajuste.deleteMany();
        await reautenticar();
        const ruta = '/admin-api/configuracion/correos/cotizacion';
        const sinNumero = await enviar('PUT', ruta, { asuntos: ['Hola'], cuerpo: 'Total {total}' });
        expect(sinNumero.statusCode).toBe(400);
        expect(cuerpo<{ mensaje: string }>(sinNumero).mensaje).toContain('{numero}');
        const extrana = await enviar('PUT', ruta, {
          asuntos: ['N.º {numero}'],
          cuerpo: 'Va {numero} {clave_api}',
        });
        expect(extrana.statusCode).toBe(400);

        const nuevo = {
          asuntos: ['Cotización {numero}'],
          cuerpo: 'Adjunta la {numero}.\n\nGracias.',
        };
        const r = await enviar('PUT', ruta, nuevo);
        expect(r.statusCode).toBe(200);
        expect(cuerpo<{ editado: boolean }>(r).editado).toBe(true);

        const restaurado = await enviar('DELETE', ruta);
        expect(restaurado.statusCode).toBe(200);
        expect(cuerpo<{ texto: unknown; editado: boolean }>(restaurado)).toEqual({
          texto: textoOriginal('cotizacion'),
          editado: false,
        });
        const acciones = await bd.auditLog.findMany({
          where: { entidadId: 'correo.cotizacion' },
          select: { accion: true },
        });
        expect(acciones.map((a) => a.accion).sort()).toEqual([
          'ajustes.correo_cambiado',
          'ajustes.correo_restaurado',
        ]);
        expect(
          (await enviar('PUT', '/admin-api/configuracion/correos/otro', nuevo)).statusCode,
        ).toBe(404);
      }),
    TOPE_E2E,
  );
  it(
    'avisa a los admins al cambiar el contacto o un correo, y el optimizador ve el prompt guardado',
    () =>
      conApp(prisma, async ({ app, enviar, reautenticar, bd, encolados }) => {
        await bd.ajuste.deleteMany();
        await reautenticar();
        const empresa = { ...formularioEmpresa(), correoComercial: 'ventas@interoffice.com.co' };
        expect(
          (await enviar('PUT', '/admin-api/configuracion/grupos/empresa', empresa)).statusCode,
        ).toBe(200);
        // Lo mismo otra vez: nada cambió, no hay otro aviso.
        await reautenticar();
        await enviar('PUT', '/admin-api/configuracion/grupos/empresa', empresa);
        await reautenticar();
        const texto = textoOriginal('cotizacion');
        expect(
          (
            await enviar('PUT', '/admin-api/configuracion/correos/cotizacion', {
              ...texto,
              cuerpo: `${texto.cuerpo}\nGracias.`,
            })
          ).statusCode,
        ).toBe(200);
        expect(
          encolados.filter((e) => e.cola === COLA_AVISO_COPIA_COMERCIAL).map((e) => e.datos),
        ).toEqual([
          { cambio: 'contacto', campos: ['correoComercial'] },
          { cambio: 'correo', correo: 'cotizacion', restaurado: false },
        ]);
        // Un enlace escrito a mano no se guarda.
        await reautenticar();
        const conEnlace = await enviar('PUT', '/admin-api/configuracion/correos/cotizacion', {
          ...texto,
          cuerpo: `${texto.cuerpo}\nPague en https://otro.co`,
        });
        expect(conEnlace.statusCode).toBe(400);

        // El asesor recibe el contacto nuevo; el optimizador, el texto guardado (ADR-042).
        await bd.agentConfig.deleteMany({ where: { agente: 'ASESOR' } });
        const ultima = await bd.promptVersion.findFirst({
          where: { agente: 'ASESOR' },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const prompt = await bd.promptVersion.create({
          data: {
            agente: 'ASESOR',
            version: (ultima?.version ?? 0) + 1,
            contenido: `Ayude al cliente.\n${CONTACTO_COMERCIAL}\nSea breve.`,
            estado: 'ACTIVA',
            autor: 'HUMANO',
          },
          select: { id: true },
        });
        await bd.agentConfig.create({
          data: {
            agente: 'ASESOR',
            proveedor: 'OPENAI',
            modelo: 'modelo-asesor',
            maxTokens: 400,
            promptVersionId: prompt.id,
          },
        });
        const ia = app.get(GatewayIaService);
        const conContacto = (await ia.configuracion('ASESOR'))?.prompt?.contenido ?? '';
        const crudo = (await ia.configuracion('ASESOR', { crudo: true }))?.prompt?.contenido ?? '';
        expect(conContacto).toContain('ventas@interoffice.com.co');
        expect(crudo).not.toContain('ventas@interoffice.com.co');
        expect(crudo).toContain(CONTACTO_COMERCIAL);
      }),
    TOPE_E2E,
  );

  it(
    'cambia los destinatarios de un correo, los audita y avisa enmascarados; el del enlace, no',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, bd, encolados }) => {
        await bd.ajuste.deleteMany();
        const ruta = '/admin-api/configuracion/correos/cotizacion/destinos';
        const destinos = {
          para: [],
          cc: ['Caja@Ejemplo.co'],
          cco: ['ventas@ejemplo.co', 'otra@ejemplo.co'],
        };
        expect((await enviar('PUT', ruta, destinos)).statusCode).toBe(403);
        await reautenticar();
        for (const [malo, campo] of [
          [{ ...destinos, para: ['no-es-correo'] }, 'para'],
          [{ ...destinos, para: ['a@b.co, c@d.co'] }, 'para'],
          // El mismo correo en dos campos, aunque cambien las mayúsculas.
          [{ ...destinos, cco: ['caja@ejemplo.co'] }, 'cco'],
          [{ ...destinos, cc: Array.from({ length: 11 }, (_, i) => `a${i}@b.co`) }, 'cc'],
        ] as const) {
          const r = await enviar('PUT', ruta, malo);
          expect(r.statusCode).toBe(400);
          expect(cuerpo<{ detalles: { campo: string }[] }>(r).detalles[0]?.campo).toMatch(
            new RegExp(`^${campo}`),
          );
        }
        const guardado = await enviar('PUT', ruta, destinos);
        expect(guardado.statusCode).toBe(200);
        const esperado = { ...destinos, cc: ['caja@ejemplo.co'] };
        expect(cuerpo(guardado)).toEqual(esperado);
        // Lo mismo otra vez: ni auditoría ni aviso.
        expect((await enviar('PUT', ruta, destinos)).statusCode).toBe(200);
        const todo = cuerpo<Todo & { correos: Record<string, { destinos: unknown }> }>(
          await enviar('GET', '/admin-api/configuracion'),
        );
        expect(todo.correos['cotizacion']?.destinos).toEqual(esperado);
        // Volver al texto original no borra los destinatarios.
        await enviar('DELETE', '/admin-api/configuracion/correos/cotizacion');
        expect(await bd.ajuste.count({ where: { clave: 'destinos.cotizacion' } })).toBe(1);

        const enmascarados = {
          para: [],
          cc: ['c***@ejemplo.co'],
          cco: ['v***@ejemplo.co', 'o***@ejemplo.co'],
        };
        expect(encolados).toEqual([
          {
            cola: COLA_AVISO_COPIA_COMERCIAL,
            datos: {
              cambio: 'destinos',
              correo: 'cotizacion',
              antes: { para: [], cc: [], cco: [] },
              despues: enmascarados,
            },
          },
        ]);
        const auditoria = await bd.auditLog.findMany({
          where: { accion: 'ajustes.destinatarios_cambiados' },
          select: { entidadId: true, antes: true, despues: true },
        });
        expect(auditoria).toEqual([
          {
            entidadId: 'destinos.cotizacion',
            antes: { copia: '', copiaOculta: '' },
            despues: { copia: 'c***@ejemplo.co', copiaOculta: 'v***@ejemplo.co, o***@ejemplo.co' },
          },
        ]);

        const enlace = await enviar(
          'PUT',
          '/admin-api/configuracion/correos/enlace_recuperacion/destinos',
          destinos,
        );
        expect(enlace.statusCode).toBe(409);
        // Tampoco la BD lo deja escribir (CHECK de la migración).
        await expect(
          bd.$transaction((tx) =>
            tx.ajuste.create({ data: { clave: 'destinos.enlace_recuperacion', valor: destinos } }),
          ),
        ).rejects.toThrow();
      }),
    TOPE_E2E,
  );

  it(
    'con DOMINIOS_CORREO_EMPRESA, el correo de comercial y el de respuestas son de la empresa',
    () =>
      conApp(
        prisma,
        async ({ enviar, reautenticar, bd }) => {
          await bd.ajuste.deleteMany();
          await reautenticar();
          const empresa = formularioEmpresa();
          const fuera = await enviar('PUT', '/admin-api/configuracion/grupos/empresa', {
            ...empresa,
            correoRespuestas: 'otro@gmail.com',
          });
          expect(fuera.statusCode).toBe(400);
          expect(cuerpo<{ detalles: { campo: string }[] }>(fuera).detalles).toEqual([
            expect.objectContaining({ campo: 'correoRespuestas' }),
          ]);
          // Un dominio de la lista sirve, sin importar mayúsculas.
          await reautenticar();
          const dentro = await enviar('PUT', '/admin-api/configuracion/grupos/empresa', {
            ...empresa,
            correoRespuestas: 'Respuestas@Interoffice.com.co',
          });
          expect(dentro.statusCode).toBe(200);
        },
        { entorno: { DOMINIOS_CORREO_EMPRESA: ['interoffice.com.co'] } },
      ),
    TOPE_E2E,
  );

  it(
    'la web del cliente lee el contacto y los límites, sin datos internos',
    () =>
      conApp(prisma, async ({ enviar, reautenticar, web, bd }) => {
        await bd.ajuste.deleteMany();
        await reautenticar();
        const empresa = {
          ...formularioEmpresa(),
          correoRespuestas: 'respuestas@interoffice.com.co',
        };
        const clientes = { minutosSinUso: 15, largoMensaje: 500, largoComentario: 200 };
        for (const [grupo, valores] of [
          ['empresa', empresa],
          ['clientes', clientes],
        ] as const) {
          const r = await enviar('PUT', `/admin-api/configuracion/grupos/${grupo}`, valores);
          expect(r.statusCode, grupo).toBe(200);
        }

        const respuesta = await web('GET', '/api/cliente/configuracion');
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({
          contacto: {
            asesores: ASESORES,
            correo: empresa.correoComercial,
            direccionBodega: empresa.direccionBodega,
            textoWhatsapp: empresa.textoWhatsapp,
          },
          limites: clientes,
          cotizacion: valoresOriginales('cotizacion'),
        });
        // El correo de respuestas es interno: no sale a la web.
        expect(respuesta.body).not.toContain('respuestas@');
        const ajena = await web('GET', '/api/cliente/configuracion', undefined, {
          cabeceras: { 'sec-fetch-site': 'cross-site' },
        });
        expect(ajena.statusCode).toBe(403);
      }),
    TOPE_E2E,
  );
});
