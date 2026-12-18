import { VERSION_HABEAS_DATA } from '@interoffice/shared';
import { createHash, randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  CONTRASENA_FILTRADA,
  CONTRASENA_PRUEBA,
  type ContextoE2e,
  cuerpo,
  galletaCliente,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';
import { REGLAS } from './limitador.js';

/**
 * Recuperar la contraseña con un enlace al correo registrado (ADR-038, docs/03 §44): la
 * respuesta no dice si el documento existe, el enlace sirve una vez y por poco tiempo, cambiarla
 * cierra las otras sesiones y pone en cero los intentos, y los límites no dejan llenar el correo
 * de nadie.
 */
describe.skipIf(!conBd)('Recuperación de la contraseña contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const TURNSTILE = 'token-de-prueba';
  const CONTRASENA_NUEVA = 'otra-clave-segura-2027';
  const documentoNuevo = () => `8${String(randomInt(0, 1e9)).padStart(9, '0')}`;
  const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex');

  type Opciones = Parameters<ContextoE2e['web']>[3];

  async function clienteEn(bd: ContextoE2e['bd'], extra: { activo?: boolean } = {}) {
    const { id: priceListId } = await bd.priceList.findFirstOrThrow({
      where: { numero: 2 },
      select: { id: true },
    });
    return bd.client.create({
      data: {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: documentoNuevo(),
        nombre: 'Cliente de prueba',
        email: 'olvido.clave@ejemplo.co',
        priceListId,
        origen: 'ADMIN',
        activo: extra.activo ?? true,
        esPrueba: true,
      },
      select: { id: true, documento: true, priceListId: true },
    });
  }

  const conDocumento = (documento: string, contrasena?: string) => ({
    tipoDoc: 'CC',
    documento,
    ...(contrasena === undefined ? {} : { contrasena }),
    turnstile: TURNSTILE,
  });

  const ingresar = (
    web: ContextoE2e['web'],
    documento: string,
    contrasena = CONTRASENA_PRUEBA,
    opciones: Opciones = {},
  ) => web('POST', '/api/cliente/ingresar', conDocumento(documento, contrasena), opciones);

  const pedir = (web: ContextoE2e['web'], documento: string, opciones: Opciones = {}) =>
    web('POST', '/api/cliente/recuperar', conDocumento(documento), opciones);

  const revisar = (web: ContextoE2e['web'], token: string) =>
    web('POST', '/api/cliente/restablecer/revisar', { token });

  const restablecer = (
    web: ContextoE2e['web'],
    token: string,
    contrasena = CONTRASENA_NUEVA,
    opciones: Opciones = {},
  ) => web('POST', '/api/cliente/restablecer', { token, contrasena }, opciones);

  /** Un cliente de la lista 2 con su contraseña ya creada y sin sesión abierta. */
  async function conContrasena({ web, bd }: ContextoE2e) {
    const cliente = await clienteEn(bd);
    const creada = await web(
      'POST',
      '/api/cliente/contrasena',
      conDocumento(cliente.documento, CONTRASENA_PRUEBA),
    );
    expect(creada.statusCode).toBe(200);
    // Con la autorización vigente: sin ella, el asesor no deja ver sus conversaciones.
    await bd.client.update({
      where: { id: cliente.id },
      data: { habeasDataAt: new Date(), habeasDataVersion: VERSION_HABEAS_DATA },
    });
    await bd.clientSession.updateMany({
      where: { clientId: cliente.id },
      data: { revokedAt: new Date() },
    });
    return cliente;
  }

  /** El token del último enlace enviado (va después de `#`). */
  function ultimoToken(enlaces: ContextoE2e['enlaces']): string {
    const enlace = enlaces.at(-1)?.enlace ?? '';
    const token = /\/restablecer#([A-Za-z0-9_-]{43})$/.exec(enlace)?.[1];
    if (!token) throw new Error(`Enlace inesperado: ${enlace}`);
    return token;
  }

  const sesionDe = (bd: ContextoE2e['bd'], galleta: string) =>
    bd.clientSession.findFirst({ where: { revokedAt: null, tokenHash: sha256(galleta) } });

  const anotados = (bd: ContextoE2e['bd'], regla: { nombre: string }) =>
    bd.rateLimitHit.count({ where: { clave: { startsWith: `${regla.nombre}:` } } });

  describe('pedir el enlace', () => {
    it('cliente activo: ENVIADO, el enlace va a su correo y solo se guarda el hash', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, enlaces } = contexto;
        const cliente = await conContrasena(contexto);
        const respuesta = await pedir(web, cliente.documento);
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({ estado: 'ENVIADO' });
        // No abre ni cierra sesiones.
        expect(respuesta.headers['set-cookie']).toBeUndefined();
        expect(enlaces).toHaveLength(1);
        expect(enlaces[0]?.destino).toBe('olvido.clave@ejemplo.co');
        const token = ultimoToken(enlaces);
        const filas = await bd.clientPasswordReset.findMany({ where: { clientId: cliente.id } });
        expect(filas).toHaveLength(1);
        // El hash no sale en las consultas normales (COLUMNAS_SECRETAS).
        expect(filas[0]).not.toHaveProperty('tokenHash');
        const conHash = await bd.$queryRaw<{ tokenHash: string; minutos: number }[]>`
          SELECT "tokenHash", EXTRACT(EPOCH FROM ("expiresAt" - "createdAt")) / 60 AS minutos
          FROM "ClientPasswordReset" WHERE "clientId" = ${cliente.id}::uuid`;
        expect(conHash[0]?.tokenHash).toBe(sha256(token));
        expect(Number(conHash[0]?.minutos)).toBe(30);
      }));

    it('no registrado o desactivado: la misma respuesta y ningún correo', () =>
      conApp(prisma, async ({ web, bd, enlaces }) => {
        const inactivo = await clienteEn(bd, { activo: false });
        for (const documento of [documentoNuevo(), inactivo.documento]) {
          const respuesta = await pedir(web, documento);
          expect(respuesta.statusCode).toBe(200);
          expect(cuerpo(respuesta)).toEqual({ estado: 'ENVIADO' });
        }
        expect(enlaces).toHaveLength(0);
        expect(await bd.clientPasswordReset.count({ where: { clientId: inactivo.id } })).toBe(0);
      }));

    it('el cliente que aún no tiene contraseña también la puede poner con el enlace', () =>
      conApp(prisma, async ({ web, bd, enlaces }) => {
        const cliente = await clienteEn(bd);
        expect((await pedir(web, cliente.documento)).statusCode).toBe(200);
        const respuesta = await restablecer(web, ultimoToken(enlaces));
        expect(cuerpo(respuesta)).toEqual({ estado: 'ACCESO' });
        expect((await ingresar(web, cliente.documento, CONTRASENA_NUEVA)).statusCode).toBe(200);
      }));

    it('un correo caído no cambia la respuesta', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        contexto.correoCaido.valor = true;
        const respuesta = await pedir(contexto.web, cliente.documento);
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({ estado: 'ENVIADO' });
      }));
  });

  describe('usar el enlace', () => {
    it('cambia la contraseña, entra, cierra las otras sesiones, libera los intentos y avisa', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, enlaces, cambios } = contexto;
        const cliente = await conContrasena(contexto);
        const vieja = galletaCliente(await ingresar(web, cliente.documento))!;
        for (let i = 0; i < 3; i++) {
          expect((await ingresar(web, cliente.documento, 'una-mala-clave')).statusCode).toBe(401);
        }
        expect(await anotados(bd, REGLAS.contrasenaFallidaTotal)).toBe(3);

        await pedir(web, cliente.documento);
        const token = ultimoToken(enlaces);
        const vigente = await revisar(web, token);
        expect(vigente.statusCode).toBe(200);
        // Dice de qué cuenta es, enmascarado (un enlace ajeno se reconoce).
        expect(cuerpo(vigente)).toEqual({
          estado: 'VIGENTE',
          tipoDoc: 'CC',
          documento: `***${cliente.documento.slice(-3)}`,
        });

        const respuesta = await restablecer(web, token);
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({ estado: 'ACCESO' });
        const nueva = galletaCliente(respuesta)!;
        expect(await sesionDe(bd, nueva)).toMatchObject({
          clientId: cliente.id,
          priceListId: cliente.priceListId,
        });
        expect(await sesionDe(bd, vieja)).toBeNull();
        expect(await anotados(bd, REGLAS.contrasenaFallidaTotal)).toBe(0);
        expect(await bd.clientPasswordReset.count({ where: { clientId: cliente.id } })).toBe(0);

        expect((await ingresar(web, cliente.documento)).statusCode).toBe(401);
        expect((await ingresar(web, cliente.documento, CONTRASENA_NUEVA)).statusCode).toBe(200);

        const auditado = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'cliente.contrasena_restablecida', entidadId: cliente.id },
        });
        expect(auditado.actorId).toBeNull();
        expect(auditado.ip).toBeNull();
        // La auditoría guarda solo lo que cambió (tenía contraseña antes y después).
        expect(auditado.antes).toEqual({ intentosFallidos: 3, sesionesCerradas: null });
        expect(auditado.despues).toEqual({ intentosFallidos: 0, sesionesCerradas: 1 });
        expect(JSON.stringify(auditado)).not.toContain(token);
        expect(cambios).toEqual([{ destino: 'olvido.clave@ejemplo.co' }]);
      }));

    it('sirve una vez, y pedir otro anula el anterior', () =>
      conApp(prisma, async (contexto) => {
        const { web, enlaces } = contexto;
        const cliente = await conContrasena(contexto);
        await pedir(web, cliente.documento);
        const primero = ultimoToken(enlaces);
        await pedir(web, cliente.documento);
        const segundo = ultimoToken(enlaces);
        expect(segundo).not.toBe(primero);
        for (const respuesta of [await revisar(web, primero), await restablecer(web, primero)]) {
          expect(respuesta.statusCode).toBe(410);
          expect(cuerpo(respuesta)).toMatchObject({ error: 'enlace_vencido' });
        }
        expect((await restablecer(web, segundo)).statusCode).toBe(200);
        expect((await restablecer(web, segundo, 'y-otra-clave-mas-2028')).statusCode).toBe(410);
        expect((await revisar(web, segundo)).statusCode).toBe(410);
      }));

    it('vencido: 410 sin cambiar la contraseña', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, enlaces } = contexto;
        const cliente = await conContrasena(contexto);
        await pedir(web, cliente.documento);
        const token = ultimoToken(enlaces);
        const hace = (minutos: number) => new Date(Date.now() - minutos * 60_000);
        await bd.clientPasswordReset.updateMany({
          where: { clientId: cliente.id },
          data: { createdAt: hace(31), expiresAt: hace(1) },
        });
        expect((await revisar(web, token)).statusCode).toBe(410);
        expect((await restablecer(web, token)).statusCode).toBe(410);
        expect((await ingresar(web, cliente.documento)).statusCode).toBe(200);
      }));

    it('cambiar el correo o desactivar al cliente desde el panel anula el enlace', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, enviar, enlaces } = contexto;
        const cliente = await conContrasena(contexto);
        await pedir(web, cliente.documento);
        const alCorreoViejo = ultimoToken(enlaces);
        const cambio = await enviar('PATCH', `/admin-api/clientes/${cliente.id}`, {
          correo: 'correo.nuevo@ejemplo.co',
        });
        expect(cambio.statusCode).toBe(200);
        expect((await restablecer(web, alCorreoViejo)).statusCode).toBe(410);

        await pedir(web, cliente.documento);
        expect(enlaces.at(-1)?.destino).toBe('correo.nuevo@ejemplo.co');
        const antesDeLaBaja = ultimoToken(enlaces);
        await enviar('PATCH', `/admin-api/clientes/${cliente.id}`, { activo: false });
        expect((await restablecer(web, antesDeLaBaja)).statusCode).toBe(410);
        expect(await bd.clientPasswordReset.count({ where: { clientId: cliente.id } })).toBe(0);
      }));

    it('contraseña corta, adivinable o filtrada: 400 y el enlace sigue sirviendo', () =>
      conApp(prisma, async (contexto) => {
        const { web, enlaces } = contexto;
        const cliente = await conContrasena(contexto);
        await pedir(web, cliente.documento);
        const token = ultimoToken(enlaces);
        for (const [contrasena, error] of [
          ['corta1', 'entrada_invalida'],
          [`${cliente.documento}a`, 'contrasena_adivinable'],
          [CONTRASENA_FILTRADA, 'contrasena_filtrada'],
        ] as const) {
          const respuesta = await restablecer(web, token, contrasena);
          expect(respuesta.statusCode, contrasena).toBe(400);
          expect(cuerpo(respuesta)).toMatchObject({ error });
        }
        expect((await restablecer(web, token)).statusCode).toBe(200);
      }));

    it('token mal formado: 400; desconocido: 410', () =>
      conApp(prisma, async ({ web }) => {
        for (const token of ['', 'corto', 'a'.repeat(44), `${'a'.repeat(42)}=`]) {
          expect((await revisar(web, token)).statusCode, token).toBe(400);
          expect((await restablecer(web, token)).statusCode, token).toBe(400);
        }
        const desconocido = 'b'.repeat(43);
        expect((await revisar(web, desconocido)).statusCode).toBe(410);
        expect((await restablecer(web, desconocido)).statusCode).toBe(410);
      }));
  });

  describe('las conversaciones de antes (context/12 B92)', () => {
    it('cambiarla con el enlace conserva las conversaciones de antes', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, enlaces } = contexto;
        const cliente = await conContrasena(contexto);
        const vieja = galletaCliente(await ingresar(web, cliente.documento))!;
        const sesion = await sesionDe(bd, vieja);
        const { id: conversacionId } = await bd.conversation.create({
          data: { clientSessionId: sesion!.id, priceListNumero: 2 },
          select: { id: true },
        });
        await bd.message.create({
          data: { conversationId: conversacionId, rol: 'USUARIO', contenido: 'Busco una silla' },
        });
        const antes = await bd.client.findUniqueOrThrow({
          where: { id: cliente.id },
          select: { contrasenaAt: true },
        });

        await pedir(web, cliente.documento);
        const nueva = galletaCliente(await restablecer(web, ultimoToken(enlaces)))!;
        const despues = await bd.client.findUniqueOrThrow({
          where: { id: cliente.id },
          select: { contrasenaAt: true },
        });
        expect(despues.contrasenaAt).toEqual(antes.contrasenaAt);
        const lista = await web('GET', '/api/cliente/conversaciones', undefined, {
          galleta: nueva,
        });
        expect(lista.statusCode).toBe(200);
        expect(cuerpo<{ conversaciones: { id: string }[] }>(lista).conversaciones).toEqual([
          expect.objectContaining({ id: conversacionId }),
        ]);
      }));

    it('sin contraseña (el admin la borró), el enlace la crea y el historial empieza ahí', () =>
      conApp(prisma, async ({ web, bd, enlaces }) => {
        const cliente = await clienteEn(bd);
        await pedir(web, cliente.documento);
        expect((await restablecer(web, ultimoToken(enlaces))).statusCode).toBe(200);
        const fila = await bd.client.findUniqueOrThrow({
          where: { id: cliente.id },
          select: { contrasenaAt: true },
        });
        expect(fila.contrasenaAt).not.toBeNull();
      }));
  });

  describe('límites, origen y Turnstile', () => {
    it('por documento: el 4.º en una hora da 429, exista o no, desde cualquier conexión', () =>
      conApp(prisma, async (contexto) => {
        const { web, enlaces } = contexto;
        const cliente = await conContrasena(contexto);
        for (const documento of [cliente.documento, documentoNuevo()]) {
          for (let i = 0; i < REGLAS.recuperarDocumento.max; i++) {
            const ip = `203.0.113.${i + 1}`;
            expect((await pedir(web, documento, { ip })).statusCode).toBe(200);
          }
          const bloqueado = await pedir(web, documento, { ip: '203.0.113.200' });
          expect(bloqueado.statusCode).toBe(429);
          expect(cuerpo(bloqueado)).toMatchObject({ error: 'demasiados_intentos' });
        }
        expect(enlaces).toHaveLength(REGLAS.recuperarDocumento.max);
      }));

    it('por conexión: el 6.º en una hora da 429', () =>
      conApp(prisma, async ({ web }) => {
        for (let i = 0; i < REGLAS.recuperarIp.max; i++) {
          expect((await pedir(web, documentoNuevo())).statusCode).toBe(200);
        }
        expect((await pedir(web, documentoNuevo())).statusCode).toBe(429);
        expect((await pedir(web, documentoNuevo(), { ip: '203.0.113.9' })).statusCode).toBe(200);
      }));

    it('usar enlaces desde una conexión tiene tope', () =>
      conApp(prisma, async ({ web }) => {
        for (let i = 0; i < REGLAS.restablecerIp.max; i++) {
          expect((await revisar(web, 'c'.repeat(43))).statusCode).toBe(410);
        }
        expect((await revisar(web, 'c'.repeat(43))).statusCode).toBe(429);
        expect((await restablecer(web, 'c'.repeat(43))).statusCode).toBe(429);
      }));

    it('Turnstile inválido: 403 sin gastar los del documento ni enviar nada', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, enlaces, turnstileValido } = contexto;
        const cliente = await conContrasena(contexto);
        turnstileValido.valor = false;
        const respuesta = await pedir(web, cliente.documento);
        expect(respuesta.statusCode).toBe(403);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'turnstile_invalido' });
        expect(await anotados(bd, REGLAS.recuperarDocumento)).toBe(0);
        expect(enlaces).toHaveLength(0);
      }));

    it('sin el origen de la web o desde otro sitio: 403', () =>
      conApp(prisma, async ({ web }) => {
        for (const cabeceras of [
          { origin: 'https://otro.co' },
          { 'sec-fetch-site': 'cross-site' },
        ]) {
          expect((await pedir(web, documentoNuevo(), { cabeceras })).statusCode).toBe(403);
          const cambio = await restablecer(web, 'd'.repeat(43), CONTRASENA_NUEVA, { cabeceras });
          expect(cambio.statusCode).toBe(403);
          const revision = await web(
            'POST',
            '/api/cliente/restablecer/revisar',
            { token: 'd'.repeat(43) },
            { cabeceras },
          );
          expect(revision.statusCode).toBe(403);
        }
      }));

    it('en la BD de límites no quedan la IP ni el documento en claro', () =>
      conApp(prisma, async ({ web, bd }) => {
        const documento = documentoNuevo();
        await pedir(web, documento);
        const claves = JSON.stringify(await bd.rateLimitHit.findMany({ select: { clave: true } }));
        expect(claves).not.toContain(documento);
        expect(claves).not.toContain('198.51.100.7');
      }));
  });
});
