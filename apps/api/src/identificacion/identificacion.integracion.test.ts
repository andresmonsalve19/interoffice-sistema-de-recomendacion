import { createHash, randomBytes, randomInt } from 'node:crypto';
import { calcularDvNit, VERSION_HABEAS_DATA, VERSION_SEGUIMIENTO } from '@interoffice/shared';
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
 * Identificación del cliente (tarea 3.6; contraseña desde la 0.12, ADR-036): documento y
 * contraseña para la lista 1 y la 2, la contraseña que crea la primera vez el cliente que ya
 * está en la base, el registro y lo que hace el admin. Pruebas de enumeración y de fuerza bruta
 * (docs/01, docs/03 §15 y §42).
 */

/** La huella de la sesión (ADR-022): 16 hexadecimales, sin datos del cliente. */
const HUELLA: unknown = expect.stringMatching(/^[0-9a-f]{16}$/);
/** La etiqueta del cliente (docs/03 §32): 16 hexadecimales, sin su id. */
const ETIQUETA: unknown = expect.stringMatching(/^[0-9a-f]{16}$/);
describe.skipIf(!conBd)('Identificación del cliente contra la BD', { timeout: TOPE_E2E }, () => {
  const prisma = clientePruebas();
  afterAll(() => prisma.$disconnect());

  const TURNSTILE = 'token-de-prueba';
  /** Un documento que no está en la semilla. */
  const documentoNuevo = () => `7${String(randomInt(0, 1e9)).padStart(9, '0')}`;

  async function lista(bd: ContextoE2e['bd'], numero: 1 | 2) {
    return bd.priceList.findFirstOrThrow({ where: { numero }, select: { id: true } });
  }

  async function clienteEn(
    bd: ContextoE2e['bd'],
    numero: 1 | 2,
    extra: { activo?: boolean; email?: string } = {},
  ) {
    const { id: priceListId } = await lista(bd, numero);
    return bd.client.create({
      data: {
        tipo: 'PERSONA_NATURAL',
        tipoDoc: 'CC',
        documento: documentoNuevo(),
        nombre: 'Cliente de prueba',
        email: extra.email ?? 'cliente.prueba@ejemplo.co',
        priceListId,
        origen: 'ADMIN',
        activo: extra.activo ?? true,
        esPrueba: true,
      },
      select: { id: true, documento: true, priceListId: true },
    });
  }

  const identificar = (
    web: ContextoE2e['web'],
    documento: string,
    opciones: Parameters<ContextoE2e['web']>[3] = {},
  ) =>
    web(
      'POST',
      '/api/cliente/identificar',
      { tipoDoc: 'CC', documento, turnstile: TURNSTILE },
      opciones,
    );

  const crear = (
    web: ContextoE2e['web'],
    documento: string,
    contrasena = CONTRASENA_PRUEBA,
    opciones: Parameters<ContextoE2e['web']>[3] = {},
  ) =>
    web(
      'POST',
      '/api/cliente/contrasena',
      { tipoDoc: 'CC', documento, contrasena, turnstile: TURNSTILE },
      opciones,
    );

  const ingresar = (
    web: ContextoE2e['web'],
    documento: string,
    contrasena = CONTRASENA_PRUEBA,
    opciones: Parameters<ContextoE2e['web']>[3] = {},
  ) =>
    web(
      'POST',
      '/api/cliente/ingresar',
      { tipoDoc: 'CC', documento, contrasena, turnstile: TURNSTILE },
      opciones,
    );

  /** Un cliente de la lista con su contraseña ya creada (sin sesión abierta). */
  async function conContrasena(contexto: ContextoE2e, numero: 1 | 2 = 1) {
    const cliente = await clienteEn(contexto.bd, numero);
    expect((await crear(contexto.web, cliente.documento)).statusCode).toBe(200);
    await contexto.bd.clientSession.updateMany({
      where: { clientId: cliente.id },
      data: { revokedAt: new Date() },
    });
    return cliente;
  }

  /** La sesión viva del token, o null. */
  const sesionDe = (bd: ContextoE2e['bd'], galleta: string) =>
    bd.clientSession.findFirst({
      where: { revokedAt: null, tokenHash: createHash('sha256').update(galleta).digest('hex') },
    });

  const hashDe = async (bd: ContextoE2e['bd'], id: string) =>
    (
      await bd.client.findUniqueOrThrow({
        where: { id },
        select: { contrasenaHash: true, contrasenaAt: true },
      })
    ).contrasenaHash;

  /** Los intentos anotados de una regla (las claves empiezan por su nombre y `:`). */
  const anotados = (bd: ContextoE2e['bd'], regla: { nombre: string }) =>
    bd.rateLimitHit.count({ where: { clave: { startsWith: `${regla.nombre}:` } } });

  describe('documento → paso siguiente', () => {
    it('sin contraseña: pide crearla con el correo enmascarado y no abre sesión', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 2, { email: 'ana.perez@ejemplo.co' });
        const respuesta = await identificar(web, cliente.documento);
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({
          estado: 'CREAR_CONTRASENA',
          correo: 'a***@ejemplo.co',
        });
        expect(JSON.stringify(cuerpo(respuesta))).not.toContain('ana.perez');
        expect(String(respuesta.headers['set-cookie'])).toContain('Max-Age=0');
        expect(await bd.clientSession.count({ where: { clientId: cliente.id } })).toBe(0);
      }));

    it('con contraseña: la pide, sin decir nada más del cliente', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto, 2);
        const respuesta = await identificar(contexto.web, cliente.documento);
        expect(cuerpo(respuesta)).toEqual({ estado: 'CONTRASENA' });
      }));

    it('no registrado: lo dice y borra la cookie', () =>
      conApp(prisma, async ({ web }) => {
        const respuesta = await identificar(web, documentoNuevo());
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({ estado: 'NO_REGISTRADO' });
        expect(String(respuesta.headers['set-cookie'])).toContain('Max-Age=0');
      }));

    it('identificarse cierra la sesión que traía la cookie', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        const galleta = galletaCliente(await ingresar(contexto.web, cliente.documento))!;
        await identificar(contexto.web, cliente.documento, { galleta });
        expect(await sesionDe(contexto.bd, galleta)).toBeNull();
      }));
  });

  describe('crear la contraseña la primera vez', () => {
    it('lista 2: entra con su lista, guarda solo el hash, audita y avisa al correo', () =>
      conApp(prisma, async ({ web, bd, correos }) => {
        const cliente = await clienteEn(bd, 2, { email: 'ana.perez@ejemplo.co' });
        const respuesta = await crear(web, cliente.documento);
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({ estado: 'ACCESO' });
        const galleta = galletaCliente(respuesta)!;
        const cabecera = String(respuesta.headers['set-cookie']);
        expect(cabecera).toContain('HttpOnly');
        expect(cabecera).toContain('Secure');
        expect(cabecera).toContain('SameSite=Strict');
        const sesion = await sesionDe(bd, galleta);
        expect(sesion).toMatchObject({ clientId: cliente.id, priceListId: cliente.priceListId });
        expect(sesion?.otpVerificadoAt).toBeInstanceOf(Date);
        expect(sesion?.ipHash).toMatch(/^[0-9a-f]{64}$/);

        const hash = await hashDe(bd, cliente.id);
        expect(hash).toMatch(/^\$argon2id\$/);
        expect(hash).not.toContain(CONTRASENA_PRUEBA);
        // El hash no sale en las consultas normales (COLUMNAS_SECRETAS).
        const fila = await bd.client.findUniqueOrThrow({ where: { id: cliente.id } });
        expect(fila).not.toHaveProperty('contrasenaHash');
        expect(fila.contrasenaAt).toBeInstanceOf(Date);

        const auditado = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'cliente.contrasena_creada', entidadId: cliente.id },
        });
        expect(auditado.antes).toEqual({ tieneContrasena: false });
        expect(auditado.despues).toEqual({ tieneContrasena: true });
        expect(auditado.ip).toBeNull();
        expect(JSON.stringify(auditado)).not.toContain('argon2');

        expect(correos).toEqual([{ destino: 'ana.perez@ejemplo.co' }]);

        // Offi lo saluda por el nombre; nada más del cliente.
        const estado = await web('GET', '/api/cliente/sesion', undefined, { galleta });
        expect(cuerpo(estado)).toEqual({
          estado: 'ACCESO',
          nombre: 'Cliente de prueba',
          huella: HUELLA,
          etiqueta: ETIQUETA,
          // Lo cargó el admin: nunca aceptó la autorización; el asesor se la pide.
          autorizacionPendiente: true,
        });
      }));

    it('la etiqueta es la misma en todas las sesiones del cliente y otra en las de otro', () =>
      conApp(prisma, async (contexto) => {
        const { web } = contexto;
        const cliente = await clienteEn(contexto.bd, 1);
        const primera = galletaCliente(await crear(web, cliente.documento))!;
        const segunda = galletaCliente(await ingresar(web, cliente.documento))!;
        const etiqueta = (c: string) =>
          web('GET', '/api/cliente/sesion', undefined, { galleta: c }).then(
            (r) => cuerpo<{ etiqueta: string }>(r).etiqueta,
          );
        expect(await etiqueta(segunda)).toBe(await etiqueta(primera));
        const ajeno = await clienteEn(contexto.bd, 1);
        const deAjeno = galletaCliente(await crear(web, ajeno.documento))!;
        expect(await etiqueta(deAjeno)).not.toBe(await etiqueta(primera));
      }));

    it('si ya tiene contraseña: 409 sin cambiarla', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        const antes = await hashDe(contexto.bd, cliente.id);
        const otra = await crear(contexto.web, cliente.documento, 'otra-clave-distinta-9');
        expect(otra.statusCode).toBe(409);
        expect(cuerpo(otra)).toMatchObject({ error: 'ya_tiene_contrasena' });
        expect(galletaCliente(otra)).toBeNull();
        expect(await hashDe(contexto.bd, cliente.id)).toBe(antes);
      }));

    it('no registrado: 404; desactivado: 403 sin guardar nada', () =>
      conApp(prisma, async ({ web, bd, correos }) => {
        const sinRegistro = await crear(web, documentoNuevo());
        expect(sinRegistro.statusCode).toBe(404);
        expect(cuerpo(sinRegistro)).toMatchObject({ error: 'no_registrado' });
        const inactivo = await clienteEn(bd, 2, { activo: false });
        const respuesta = await crear(web, inactivo.documento);
        expect(respuesta.statusCode).toBe(403);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'cuenta_inactiva' });
        expect(await hashDe(bd, inactivo.id)).toBeNull();
        expect(correos).toHaveLength(0);
      }));

    it('corta, adivinable o filtrada: 400 sin guardarla', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 1);
        for (const [contrasena, error] of [
          ['corta1', 'validacion'],
          ['x'.repeat(257), 'validacion'],
          [`${cliente.documento}a`, 'contrasena_adivinable'],
          ['Interoffice2026', 'contrasena_adivinable'],
          ['cliente.prueba', 'contrasena_adivinable'],
          [CONTRASENA_FILTRADA, 'contrasena_filtrada'],
        ] as const) {
          const respuesta = await crear(web, cliente.documento, contrasena);
          expect(respuesta.statusCode, contrasena).toBe(400);
          if (error !== 'validacion') {
            expect(cuerpo(respuesta), contrasena).toMatchObject({ error });
          }
        }
        expect(await hashDe(bd, cliente.id)).toBeNull();
      }));

    it('una contraseña rechazada no gasta los intentos del documento', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 1);
        for (let i = 0; i <= REGLAS.identificarDocumento.max; i++) {
          const rechazada = await crear(web, cliente.documento, 'Interoffice2026');
          expect(cuerpo(rechazada)).toMatchObject({ error: 'contrasena_adivinable' });
        }
        expect((await crear(web, cliente.documento)).statusCode).toBe(200);
      }));

    it('si el aviso por correo falla, el cliente entra igual', () =>
      conApp(prisma, async ({ web, bd, correoCaido }) => {
        correoCaido.valor = true;
        const cliente = await clienteEn(bd, 1);
        const respuesta = await crear(web, cliente.documento);
        expect(respuesta.statusCode).toBe(200);
        expect(await sesionDe(bd, galletaCliente(respuesta)!)).not.toBeNull();
      }));

    it('si la importación tiene tomada la fila del cliente: 503 sin guardar nada', () =>
      conApp(prisma, async ({ web, bd }) => {
        // Uno de la semilla: la otra conexión no ve lo creado dentro de la prueba.
        const cliente = await bd.client.findFirstOrThrow({
          where: { activo: true, contrasenaAt: null },
          select: { id: true, tipoDoc: true, documento: true, dv: true },
        });
        const crearla = () =>
          web('POST', '/api/cliente/contrasena', {
            tipoDoc: cliente.tipoDoc,
            documento: cliente.documento,
            dv: cliente.dv,
            contrasena: CONTRASENA_PRUEBA,
            turnstile: TURNSTILE,
          });
        // Otra conexión, como el worker al aplicar clientes (FOR UPDATE).
        const worker = clientePruebas();
        await worker
          .$transaction(
            async (otra) => {
              await otra.$queryRaw`SELECT id FROM "Client" WHERE id = ${cliente.id}::uuid FOR UPDATE`;
              const ocupado = await crearla();
              expect(ocupado.statusCode).toBe(503);
            },
            { timeout: 20_000 },
          )
          .finally(() => worker.$disconnect());
        expect(await hashDe(bd, cliente.id)).toBeNull();
        expect((await crearla()).statusCode).toBe(200);
      }));
  });

  describe('entrar con la contraseña', () => {
    it('la correcta: sesión con la lista del cliente; entrar de nuevo cierra la anterior', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd } = contexto;
        const cliente = await conContrasena(contexto, 2);
        const primera = await ingresar(web, cliente.documento);
        expect(primera.statusCode).toBe(200);
        expect(cuerpo(primera)).toEqual({ estado: 'ACCESO' });
        const galleta = galletaCliente(primera)!;
        expect(await sesionDe(bd, galleta)).toMatchObject({
          clientId: cliente.id,
          priceListId: cliente.priceListId,
        });
        const segunda = galletaCliente(
          await ingresar(web, cliente.documento, CONTRASENA_PRUEBA, { galleta }),
        )!;
        expect(segunda).not.toBe(galleta);
        expect(await sesionDe(bd, galleta)).toBeNull();
        expect(await sesionDe(bd, segunda)).not.toBeNull();
      }));

    it('equivocada o documento desconocido: el mismo 401, sin sesión', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        const mala = await ingresar(contexto.web, cliente.documento, 'no-es-la-clave-1');
        const ajeno = await ingresar(contexto.web, documentoNuevo());
        for (const respuesta of [mala, ajeno]) {
          expect(respuesta.statusCode).toBe(401);
          expect(cuerpo(respuesta)).toMatchObject({
            error: 'contrasena_incorrecta',
            mensaje: 'El documento o la contraseña no son correctos.',
          });
          expect(galletaCliente(respuesta)).toBeNull();
        }
      }));

    it('con documentos sin contraseña o desconocidos gasta los intentos del documento', () =>
      conApp(prisma, async ({ web, bd }) => {
        const documento = documentoNuevo();
        for (let i = 0; i < REGLAS.identificarDocumento.max; i++) {
          expect((await ingresar(web, documento)).statusCode).toBe(401);
        }
        expect((await ingresar(web, documento)).statusCode).toBe(429);
        const sinContrasena = await clienteEn(bd, 1);
        for (let i = 0; i < REGLAS.identificarDocumento.max; i++) {
          expect((await ingresar(web, sinContrasena.documento)).statusCode).toBe(409);
        }
        expect((await ingresar(web, sinContrasena.documento)).statusCode).toBe(429);
      }));

    it('sin contraseña aún: 409 para que la cree', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 1);
        const respuesta = await ingresar(web, cliente.documento);
        expect(respuesta.statusCode).toBe(409);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'sin_contrasena' });
      }));

    it('desactivado: 403 solo con la contraseña correcta; con otra, 401', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        await contexto.bd.client.update({ where: { id: cliente.id }, data: { activo: false } });
        expect((await ingresar(contexto.web, cliente.documento)).statusCode).toBe(403);
        expect(
          (await ingresar(contexto.web, cliente.documento, 'otra-clave-mala')).statusCode,
        ).toBe(401);
      }));

    it('un cliente desactivado directo en la BD pierde la sesión al usarla', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        const galleta = galletaCliente(await ingresar(contexto.web, cliente.documento))!;
        await contexto.bd.client.update({ where: { id: cliente.id }, data: { activo: false } });
        const estado = await contexto.web('GET', '/api/cliente/sesion', undefined, { galleta });
        expect(cuerpo(estado)).toEqual({ estado: 'SIN_SESION' });
        expect(await sesionDe(contexto.bd, galleta)).toBeNull();
      }));

    it('una sesión sin contraseña (de antes de la 0.12) ya no sirve', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 1);
        const token = 'token-de-una-sesion-vieja';
        await bd.clientSession.create({
          data: {
            clientId: cliente.id,
            priceListId: cliente.priceListId,
            tokenHash: createHash('sha256').update(token).digest('hex'),
            expiresAt: new Date(Date.now() + 60 * 60_000),
            ipHash: 'ip-de-prueba',
          },
        });
        const estado = await web('GET', '/api/cliente/sesion', undefined, { galleta: token });
        expect(cuerpo(estado)).toEqual({ estado: 'SIN_SESION' });
      }));

    it('sin uso por 30 minutos la sesión ya no sirve; usarla antes la mantiene (B91)', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        const galleta = galletaCliente(await ingresar(contexto.web, cliente.documento))!;
        const hace = (minutos: number) => new Date(Date.now() - minutos * 60_000);
        const fila = (await sesionDe(contexto.bd, galleta))!;

        // Usada hace 29 minutos: sigue, y el uso de ahora queda anotado.
        await contexto.bd.clientSession.update({
          where: { id: fila.id },
          data: { ultimoUsoAt: hace(29) },
        });
        const viva = await contexto.web('GET', '/api/cliente/sesion', undefined, { galleta });
        expect(cuerpo(viva)).toMatchObject({ estado: 'ACCESO' });
        const anotada = (await sesionDe(contexto.bd, galleta))!.ultimoUsoAt.getTime();
        expect(Date.now() - anotada).toBeLessThan(60_000);

        // Un segundo pedido en el mismo minuto no vuelve a escribir.
        await contexto.web('GET', '/api/cliente/sesion', undefined, { galleta });
        expect((await sesionDe(contexto.bd, galleta))!.ultimoUsoAt.getTime()).toBe(anotada);

        // Sin uso por 31 minutos: ya no sirve, ni para el chat ni para la lista de precios.
        await contexto.bd.clientSession.update({
          where: { id: fila.id },
          data: { ultimoUsoAt: hace(31) },
        });
        const vencida = await contexto.web('GET', '/api/cliente/sesion', undefined, { galleta });
        expect(cuerpo(vencida)).toEqual({ estado: 'SIN_SESION' });
        const conversaciones = await contexto.web('GET', '/api/cliente/conversaciones', undefined, {
          galleta,
        });
        expect(conversaciones.statusCode).toBe(401);
        // Y pedirla no la revive.
        expect(
          Date.now() - (await sesionDe(contexto.bd, galleta))!.ultimoUsoAt.getTime(),
        ).toBeGreaterThan(30 * 60_000);
      }));

    it('salir cierra la sesión', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        const galleta = galletaCliente(await ingresar(contexto.web, cliente.documento))!;
        const salida = await contexto.web('POST', '/api/cliente/salir', undefined, { galleta });
        expect(salida.statusCode).toBe(200);
        expect(await sesionDe(contexto.bd, galleta)).toBeNull();
        const estado = await contexto.web('GET', '/api/cliente/sesion', undefined, { galleta });
        expect(cuerpo(estado)).toEqual({ estado: 'SIN_SESION' });
      }));
  });

  describe('fuerza bruta de la contraseña', () => {
    it(`${REGLAS.contrasenaFallida.max} equivocadas desde una conexión: ni la correcta sirve ahí`, () =>
      conApp(prisma, async (contexto) => {
        const { web } = contexto;
        const cliente = await conContrasena(contexto);
        for (let i = 0; i < REGLAS.contrasenaFallida.max; i++) {
          expect((await ingresar(web, cliente.documento, `mala-${i}-clave`)).statusCode).toBe(401);
        }
        const bloqueada = await ingresar(web, cliente.documento);
        expect(bloqueada.statusCode).toBe(429);
        expect(cuerpo(bloqueada)).toMatchObject({ mensaje: REGLAS.contrasenaFallida.mensaje });
        // El dueño, desde otra conexión, sigue entrando.
        const otra = await ingresar(web, cliente.documento, CONTRASENA_PRUEBA, {
          ip: '203.0.113.9',
        });
        expect(otra.statusCode).toBe(200);
      }));

    it(`tope de ${REGLAS.contrasenaFallidaTotal.max} equivocadas al día por cliente; el admin lo libera`, () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, enviar } = contexto;
        const cliente = await conContrasena(contexto);
        const porConexion = REGLAS.contrasenaFallida.max;
        for (let i = 0; i < REGLAS.contrasenaFallidaTotal.max; i++) {
          const ip = `203.0.113.${Math.floor(i / porConexion) + 1}`;
          const respuesta = await ingresar(web, cliente.documento, `mala-${i}-clave`, { ip });
          expect(respuesta.statusCode).toBe(401);
        }
        const bloqueado = await ingresar(web, cliente.documento, CONTRASENA_PRUEBA, {
          ip: '203.0.113.99',
        });
        expect(bloqueado.statusCode).toBe(429);
        expect(cuerpo(bloqueado)).toMatchObject({
          mensaje: REGLAS.contrasenaFallidaTotal.mensaje,
        });

        const ruta = `/admin-api/clientes/${cliente.id}/contrasena`;
        const estado = await enviar('GET', ruta);
        expect(estado.statusCode).toBe(200);
        expect(cuerpo(estado)).toMatchObject({
          tiene: true,
          fallidos: REGLAS.contrasenaFallidaTotal.max,
          maximo: REGLAS.contrasenaFallidaTotal.max,
          bloqueado: true,
        });
        expect(Date.parse(String(cuerpo(estado)['creadaAt']))).toBeLessThanOrEqual(Date.now());
        expect(Date.parse(String(cuerpo(estado)['hasta']))).toBeGreaterThan(Date.now());

        const liberado = await enviar('POST', `${ruta}/liberar`);
        expect(liberado.statusCode).toBe(200);
        expect(cuerpo(liberado)).toMatchObject({
          tiene: true,
          fallidos: 0,
          bloqueado: false,
          hasta: null,
        });
        const auditado = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'cliente.intentos_liberados', entidadId: cliente.id },
        });
        expect(auditado.antes).toEqual({ intentosFallidos: REGLAS.contrasenaFallidaTotal.max });
        expect(auditado.despues).toEqual({ intentosFallidos: 0 });
        const entra = await ingresar(web, cliente.documento, CONTRASENA_PRUEBA, {
          ip: '203.0.113.98',
        });
        expect(entra.statusCode).toBe(200);
      }));

    it('un acierto no cuenta como contraseña equivocada', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        const antes = await anotados(contexto.bd, REGLAS.contrasenaFallidaTotal);
        expect((await ingresar(contexto.web, cliente.documento)).statusCode).toBe(200);
        expect(await anotados(contexto.bd, REGLAS.contrasenaFallidaTotal)).toBe(antes);
      }));

    it('un documento desconocido no anota fallos de ningún cliente', () =>
      conApp(prisma, async ({ web, bd }) => {
        const antes = await anotados(bd, REGLAS.contrasenaFallidaTotal);
        expect((await ingresar(web, documentoNuevo())).statusCode).toBe(401);
        expect(await anotados(bd, REGLAS.contrasenaFallidaTotal)).toBe(antes);
      }));

    it(`límite por IP de los intentos de entrar: ${REGLAS.contrasenaIp.max} en 10 minutos`, () =>
      conApp(prisma, async ({ web }) => {
        for (let i = 0; i < REGLAS.contrasenaIp.max; i++) {
          expect((await ingresar(web, documentoNuevo())).statusCode).toBe(401);
        }
        expect((await ingresar(web, documentoNuevo())).statusCode).toBe(429);
        expect((await ingresar(web, documentoNuevo(), 'x', { ip: '203.0.113.9' })).statusCode).toBe(
          401,
        );
      }));
  });

  describe('el admin y la contraseña', () => {
    it('borrarla pide reautenticación, cierra las sesiones y deja crear otra', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, enviar, reautenticar, correos } = contexto;
        const cliente = await conContrasena(contexto, 2);
        const galleta = galletaCliente(await ingresar(web, cliente.documento))!;
        await ingresar(web, cliente.documento, 'una-mala-clave', { ip: '203.0.113.5' });
        // Un enlace pendiente para cambiarla (ADR-038): al borrarla tampoco sirve.
        await bd.clientPasswordReset.create({
          data: {
            clientId: cliente.id,
            tokenHash: randomBytes(32).toString('hex'),
            expiresAt: new Date(Date.now() + 30 * 60_000),
          },
        });
        const ruta = `/admin-api/clientes/${cliente.id}/contrasena`;

        const sinReauth = await enviar('POST', `${ruta}/borrar`);
        expect(sinReauth.statusCode).toBe(403);
        expect(cuerpo(sinReauth)).toMatchObject({ error: 'reautenticacion_requerida' });
        expect(await hashDe(bd, cliente.id)).not.toBeNull();

        await reautenticar();
        const borrada = await enviar('POST', `${ruta}/borrar`);
        expect(borrada.statusCode).toBe(200);
        expect(cuerpo(borrada)).toEqual({
          tiene: false,
          creadaAt: null,
          fallidos: 0,
          maximo: REGLAS.contrasenaFallidaTotal.max,
          bloqueado: false,
          hasta: null,
        });
        expect(await hashDe(bd, cliente.id)).toBeNull();
        expect(await sesionDe(bd, galleta)).toBeNull();
        expect(await bd.clientPasswordReset.count({ where: { clientId: cliente.id } })).toBe(0);
        const auditado = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'cliente.contrasena_borrada', entidadId: cliente.id },
        });
        expect(auditado.antes).toEqual({
          tieneContrasena: true,
          intentosFallidos: 1,
          sesionesCerradas: null,
        });
        expect(auditado.despues).toEqual({
          tieneContrasena: false,
          intentosFallidos: 0,
          sesionesCerradas: 1,
        });

        // La próxima vez crea una nueva, y le llega otro aviso.
        expect(cuerpo(await identificar(web, cliente.documento))).toMatchObject({
          estado: 'CREAR_CONTRASENA',
        });
        const enviados = correos.length;
        expect((await crear(web, cliente.documento, 'nueva-clave-segura-8')).statusCode).toBe(200);
        expect(correos).toHaveLength(enviados + 1);
      }));

    it('de un cliente que no existe: 404', () =>
      conApp(prisma, async ({ enviar, reautenticar }) => {
        await reautenticar();
        const ruta = '/admin-api/clientes/00000000-0000-4000-8000-000000000000/contrasena';
        expect((await enviar('GET', ruta)).statusCode).toBe(404);
        expect((await enviar('POST', `${ruta}/liberar`)).statusCode).toBe(404);
        expect((await enviar('POST', `${ruta}/borrar`)).statusCode).toBe(404);
      }));

    it('cambiar el correo o desactivarlo desde el panel cierra sus sesiones', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, enviar } = contexto;
        const cliente = await conContrasena(contexto, 2);
        const galleta = galletaCliente(await ingresar(web, cliente.documento))!;
        const cambio = await enviar('PATCH', `/admin-api/clientes/${cliente.id}`, {
          correo: 'nuevo.correo@ejemplo.co',
        });
        expect(cambio.statusCode).toBe(200);
        expect(await sesionDe(bd, galleta)).toBeNull();
        // La contraseña sigue: el cambio de correo no la toca.
        const otra = galletaCliente(await ingresar(web, cliente.documento))!;
        const baja = await enviar('PATCH', `/admin-api/clientes/${cliente.id}`, { activo: false });
        expect(baja.statusCode).toBe(200);
        expect(await sesionDe(bd, otra)).toBeNull();
      }));
  });

  describe('validación, origen y Turnstile', () => {
    it('NIT con DV equivocado, campos de más o documento inválido: 400', () =>
      conApp(prisma, async ({ web }) => {
        const nit = '900123456';
        const malo = (calcularDvNit(nit) + 1) % 10;
        for (const datos of [
          { tipoDoc: 'NIT', documento: nit, dv: malo, turnstile: TURNSTILE },
          { tipoDoc: 'NIT', documento: nit, turnstile: TURNSTILE },
          { tipoDoc: 'CC', documento: '123', dv: 1, turnstile: TURNSTILE },
          { tipoDoc: 'CC', documento: 'abc', turnstile: TURNSTILE },
          { tipoDoc: 'CC', documento: '1234567', turnstile: TURNSTILE, listaId: 'x' },
          { tipoDoc: 'CC', documento: '1234567' },
        ]) {
          const respuesta = await web('POST', '/api/cliente/identificar', datos);
          expect(respuesta.statusCode, JSON.stringify(datos)).toBe(400);
        }
        for (const ruta of ['/api/cliente/ingresar', '/api/cliente/contrasena']) {
          for (const contrasena of [undefined, '', 'x'.repeat(257)]) {
            const respuesta = await web('POST', ruta, {
              tipoDoc: 'CC',
              documento: '1234567',
              contrasena,
              turnstile: TURNSTILE,
            });
            expect(respuesta.statusCode, `${ruta} ${String(contrasena?.length)}`).toBe(400);
          }
        }
      }));

    it('sin el origen de la web o desde otro sitio: 403', () =>
      conApp(prisma, async ({ web }) => {
        const datos = {
          tipoDoc: 'CC',
          documento: documentoNuevo(),
          contrasena: CONTRASENA_PRUEBA,
          turnstile: TURNSTILE,
        };
        for (const ruta of ['identificar', 'ingresar', 'contrasena']) {
          for (const cabeceras of [
            { origin: 'https://otro.co' },
            { origin: 'http://localhost:3001' },
            { 'sec-fetch-site': 'cross-site' },
          ]) {
            const cuerpoRuta =
              ruta === 'identificar'
                ? { tipoDoc: datos.tipoDoc, documento: datos.documento, turnstile: TURNSTILE }
                : datos;
            const respuesta = await web('POST', `/api/cliente/${ruta}`, cuerpoRuta, { cabeceras });
            expect(respuesta.statusCode, `${ruta} ${JSON.stringify(cabeceras)}`).toBe(403);
          }
        }
      }));

    it('Turnstile inválido: 403 sin consultar el documento ni anotar fallos', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, turnstileValido } = contexto;
        const conClave = await conContrasena(contexto);
        const sinClave = await clienteEn(bd, 1);
        const antes = await anotados(bd, REGLAS.contrasenaFallidaTotal);
        turnstileValido.valor = false;
        for (const respuesta of [
          await identificar(web, sinClave.documento),
          await crear(web, sinClave.documento),
          await ingresar(web, conClave.documento, 'una-mala-clave'),
        ]) {
          expect(respuesta.statusCode).toBe(403);
          expect(cuerpo(respuesta)).toMatchObject({ error: 'turnstile_invalido' });
        }
        expect(await hashDe(bd, sinClave.id)).toBeNull();
        expect(await anotados(bd, REGLAS.contrasenaFallidaTotal)).toBe(antes);
      }));
  });

  describe('enumeración', () => {
    it('límite por IP: la 11.ª identificación en 10 minutos da 429', () =>
      conApp(prisma, async ({ web }) => {
        for (let i = 0; i < REGLAS.identificarIp.max; i++) {
          expect((await identificar(web, documentoNuevo())).statusCode).toBe(200);
        }
        const bloqueada = await identificar(web, documentoNuevo());
        expect(bloqueada.statusCode).toBe(429);
        expect(cuerpo(bloqueada)).toMatchObject({ error: 'demasiados_intentos' });
        // Otra IP no está bloqueada.
        expect((await identificar(web, documentoNuevo(), { ip: '203.0.113.9' })).statusCode).toBe(
          200,
        );
      }));

    it('límite por documento y conexión: la otra conexión del dueño sigue entrando', () =>
      conApp(prisma, async ({ web }) => {
        const documento = documentoNuevo();
        for (let i = 0; i < REGLAS.identificarDocumento.max; i++) {
          expect((await identificar(web, documento)).statusCode).toBe(200);
        }
        expect((await identificar(web, documento)).statusCode).toBe(429);
        expect((await identificar(web, documento, { ip: '203.0.113.9' })).statusCode).toBe(200);
      }));

    it('límite total por documento: desde muchas IP, el intento de más da 429', () =>
      conApp(prisma, async ({ web }) => {
        const documento = documentoNuevo();
        for (let i = 0; i < REGLAS.identificarDocumentoTotal.max; i++) {
          const respuesta = await identificar(web, documento, { ip: `203.0.113.${i + 1}` });
          expect(respuesta.statusCode).toBe(200);
        }
        const bloqueada = await identificar(web, documento, { ip: '203.0.113.200' });
        expect(bloqueada.statusCode).toBe(429);
      }));

    it('IPv6: toda la red /64 cuenta como una conexión', () =>
      conApp(prisma, async ({ web }) => {
        for (let i = 0; i < REGLAS.identificarIp.max; i++) {
          const ip = `2001:db8:1:2::${(i + 1).toString(16)}`;
          expect((await identificar(web, documentoNuevo(), { ip })).statusCode).toBe(200);
        }
        const misma = await identificar(web, documentoNuevo(), { ip: '2001:db8:1:2:ffff::1' });
        expect(misma.statusCode).toBe(429);
        const otra = await identificar(web, documentoNuevo(), { ip: '2001:db8:1:3::1' });
        expect(otra.statusCode).toBe(200);
      }));

    it('un Turnstile fallido no gasta los intentos del documento', () =>
      conApp(prisma, async ({ web, turnstileValido }) => {
        const documento = documentoNuevo();
        turnstileValido.valor = false;
        for (let i = 0; i < REGLAS.identificarDocumento.max + 2; i++) {
          await identificar(web, documento, { ip: `203.0.113.${i + 1}` });
        }
        turnstileValido.valor = true;
        expect((await identificar(web, documento, { ip: '203.0.113.99' })).statusCode).toBe(200);
      }));

    it('en la BD de límites no quedan la IP, el documento ni el id del cliente en claro', () =>
      conApp(prisma, async (contexto) => {
        const cliente = await conContrasena(contexto);
        await ingresar(contexto.web, cliente.documento, 'una-mala-clave');
        const claves = await contexto.bd.rateLimitHit.findMany({ select: { clave: true } });
        expect(claves.length).toBeGreaterThan(0);
        const texto = JSON.stringify(claves);
        expect(texto).not.toContain(cliente.documento);
        expect(texto).not.toContain(cliente.id);
        expect(texto).not.toContain('198.51.100.7');
      }));
  });

  describe('registro', () => {
    const registro = (documento: string, extra: Record<string, unknown> = {}) => ({
      tipo: 'PERSONA_NATURAL',
      tipoDoc: 'CC',
      documento,
      nombre: '  Ana   Pérez ',
      correo: 'Ana.Perez@Ejemplo.co',
      contrasena: CONTRASENA_PRUEBA,
      autorizaDatos: true,
      versionAutorizacion: VERSION_HABEAS_DATA,
      turnstile: TURNSTILE,
      ...extra,
    });

    it('crea el cliente en la lista por defecto, con Habeas Data y contraseña, y da acceso', () =>
      conApp(prisma, async ({ web, bd }) => {
        const documento = documentoNuevo();
        const respuesta = await web('POST', '/api/cliente/registro', registro(documento));
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({ estado: 'ACCESO' });
        const cliente = await bd.client.findUniqueOrThrow({
          where: { tipoDoc_documento: { tipoDoc: 'CC', documento } },
        });
        expect(cliente).toMatchObject({
          nombre: 'Ana Pérez',
          email: 'ana.perez@ejemplo.co',
          origen: 'REGISTRO',
          priceListId: (await lista(bd, 1)).id,
          habeasDataVersion: VERSION_HABEAS_DATA,
        });
        expect(cliente.habeasDataAt).toBeInstanceOf(Date);
        expect(cliente.contrasenaAt).toBeInstanceOf(Date);
        expect(await hashDe(bd, cliente.id)).toMatch(/^\$argon2id\$/);
        const sesion = await sesionDe(bd, galletaCliente(respuesta)!);
        expect(sesion?.clientId).toBe(cliente.id);
        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { entidadId: cliente.id, accion: 'cliente.registrado' },
        });
        expect(auditoria.actorId).toBeNull();
        expect(auditoria.despues).toMatchObject({ tieneContrasena: true });
        const texto = JSON.stringify(auditoria);
        expect(texto).not.toContain('Ana');
        expect(texto).not.toContain(documento);
        expect(texto).not.toContain('argon2');

        // Después entra con su documento y la contraseña del registro.
        expect((await identificar(web, documento)).json()).toEqual({ estado: 'CONTRASENA' });
        expect((await ingresar(web, documento)).statusCode).toBe(200);
      }));

    it('el seguimiento comercial es aparte: sin marcar no queda; marcado, con su versión', () =>
      conApp(prisma, async ({ web, bd }) => {
        const sin = documentoNuevo();
        expect((await web('POST', '/api/cliente/registro', registro(sin))).statusCode).toBe(200);
        const con = documentoNuevo();
        const marcado = registro(con, {
          aceptaSeguimiento: true,
          versionSeguimiento: VERSION_SEGUIMIENTO,
        });
        expect((await web('POST', '/api/cliente/registro', marcado)).statusCode).toBe(200);
        const otra = registro(documentoNuevo(), {
          aceptaSeguimiento: true,
          versionSeguimiento: 'vieja',
        });
        expect((await web('POST', '/api/cliente/registro', otra)).statusCode).toBe(409);
        const filas = await bd.client.findMany({
          where: { documento: { in: [sin, con] } },
          select: { documento: true, seguimientoVersion: true, seguimientoAt: true },
        });
        expect(filas.find((f) => f.documento === sin)).toMatchObject({
          seguimientoVersion: null,
          seguimientoAt: null,
        });
        expect(filas.find((f) => f.documento === con)?.seguimientoVersion).toBe(
          VERSION_SEGUIMIENTO,
        );
      }));

    it('un texto nuevo lo aceptan los clientes nuevos; quien aceptó uno antes sigue igual', () =>
      conApp(prisma, async ({ web, bd, entrarCliente }) => {
        const antiguo = documentoNuevo();
        await web('POST', '/api/cliente/registro', registro(antiguo));
        await bd.textoLegal.createMany({
          data: [
            { tipo: 'AUTORIZACION', version: '2099-01-01', texto: 'Texto nuevo.' },
            { tipo: 'SEGUIMIENTO', version: '2099-01-02', texto: 'Casilla nueva.' },
          ],
        });
        // El de antes entra y usa el asesor sin aceptar nada.
        const galleta = await entrarCliente(antiguo, 'CC', { sinAutorizacion: true });
        const carrito = await web('GET', '/api/cliente/carrito', undefined, { galleta });
        expect(carrito.statusCode).toBe(200);
        // Quien se registra acepta el que rige, y no uno que ya cambió.
        const nuevo = documentoNuevo();
        const vieja = await web('POST', '/api/cliente/registro', registro(nuevo));
        expect(vieja.statusCode).toBe(409);
        expect(cuerpo(vieja)).toMatchObject({ error: 'autorizacion_desactualizada' });
        const conNuevo = {
          ...registro(nuevo),
          versionAutorizacion: '2099-01-01',
          aceptaSeguimiento: true,
        };
        expect(
          (
            await web('POST', '/api/cliente/registro', {
              ...conNuevo,
              versionSeguimiento: VERSION_SEGUIMIENTO,
            })
          ).statusCode,
        ).toBe(409);
        const aceptado = await web('POST', '/api/cliente/registro', {
          ...conNuevo,
          versionSeguimiento: '2099-01-02',
        });
        expect(aceptado.statusCode).toBe(200);
        const filas = await bd.client.findMany({
          where: { documento: { in: [antiguo, nuevo] } },
          select: { documento: true, habeasDataVersion: true, seguimientoVersion: true },
        });
        expect(filas.find((f) => f.documento === antiguo)?.habeasDataVersion).toBe(
          VERSION_HABEAS_DATA,
        );
        expect(filas.find((f) => f.documento === nuevo)).toMatchObject({
          habeasDataVersion: '2099-01-01',
          seguimientoVersion: '2099-01-02',
        });
      }));

    it('quien no ha aceptado una versión publicada no usa el asesor hasta aceptar la vigente', () =>
      conApp(prisma, async ({ web, bd, entrarCliente }) => {
        const documento = documentoNuevo();
        expect((await web('POST', '/api/cliente/registro', registro(documento))).statusCode).toBe(
          200,
        );
        await bd.client.updateMany({
          where: { documento },
          data: { habeasDataVersion: 'borrador-2026-12' },
        });
        const galleta = await entrarCliente(documento, 'CC', { sinAutorizacion: true });
        expect(
          cuerpo(await web('GET', '/api/cliente/sesion', undefined, { galleta })),
        ).toMatchObject({
          estado: 'ACCESO',
          autorizacionPendiente: true,
        });
        const carrito = await web('GET', '/api/cliente/carrito', undefined, { galleta });
        expect(carrito.statusCode).toBe(403);
        expect(cuerpo(carrito)).toMatchObject({ error: 'autorizacion_pendiente' });

        const ruta = '/api/cliente/autorizacion';
        // Sin sesión, 401; con otra versión del texto, 409; sin aceptar, 400.
        const base = { autorizaDatos: true, versionAutorizacion: VERSION_HABEAS_DATA };
        const sinSesion = await web('POST', ruta, { ...base, aceptaSeguimiento: false });
        expect(sinSesion.statusCode).toBe(401);
        const vieja = {
          ...base,
          versionAutorizacion: 'borrador-2026-12',
          aceptaSeguimiento: false,
        };
        expect((await web('POST', ruta, vieja, { galleta })).statusCode).toBe(409);
        const sinAceptar = { ...base, autorizaDatos: false, aceptaSeguimiento: false };
        expect((await web('POST', ruta, sinAceptar, { galleta })).statusCode).toBe(400);

        const acepta = {
          ...base,
          aceptaSeguimiento: true,
          versionSeguimiento: VERSION_SEGUIMIENTO,
        };
        const aceptada = await web('POST', ruta, acepta, { galleta });
        expect(aceptada.statusCode).toBe(200);
        expect(cuerpo(aceptada)).toMatchObject({ estado: 'ACCESO', autorizacionPendiente: false });
        expect((await web('GET', '/api/cliente/carrito', undefined, { galleta })).statusCode).toBe(
          200,
        );
        const cliente = await bd.client.findFirstOrThrow({ where: { documento } });
        expect(cliente).toMatchObject({
          habeasDataVersion: VERSION_HABEAS_DATA,
          seguimientoVersion: VERSION_SEGUIMIENTO,
        });
        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { entidadId: cliente.id, accion: 'cliente.autorizacion_aceptada' },
          select: { antes: true, despues: true, actorId: true },
        });
        expect(auditoria).toEqual({
          actorId: null,
          antes: { habeasDataVersion: 'borrador-2026-12', seguimientoVersion: null },
          despues: {
            habeasDataVersion: VERSION_HABEAS_DATA,
            seguimientoVersion: VERSION_SEGUIMIENTO,
          },
        });

        // Otra pestaña que acepta después sin la casilla no retira el seguimiento ni audita
        // otra vez: retirarlo es una acción del panel.
        const otra = await web('POST', ruta, { ...base, aceptaSeguimiento: false }, { galleta });
        expect(otra.statusCode).toBe(200);
        const despues = await bd.client.findFirstOrThrow({ where: { documento } });
        expect(despues.seguimientoVersion).toBe(VERSION_SEGUIMIENTO);
        expect(despues.habeasDataAt).toEqual(cliente.habeasDataAt);
        expect(
          await bd.auditLog.count({
            where: { entidadId: cliente.id, accion: 'cliente.autorizacion_aceptada' },
          }),
        ).toBe(1);

        // Desde otro sitio, 403.
        const ajena = await web(
          'POST',
          ruta,
          { ...base, aceptaSeguimiento: false },
          {
            galleta,
            cabeceras: { origin: 'https://otro.example' },
          },
        );
        expect(ajena.statusCode).toBe(403);
      }));

    it('aceptar sin el seguimiento deja sin nombre lo que el cliente hizo antes', () =>
      conApp(prisma, async ({ web, bd, entrarCliente }) => {
        const documento = documentoNuevo();
        await web('POST', '/api/cliente/registro', registro(documento));
        await bd.client.updateMany({
          where: { documento },
          data: { habeasDataVersion: 'borrador-2026-12' },
        });
        const cliente = await bd.client.findFirstOrThrow({ where: { documento } });
        const galleta = await entrarCliente(documento, 'CC', { sinAutorizacion: true });
        await bd.contactClick.create({
          data: { clientId: cliente.id, valorCarrito: 0n, lineasCarrito: 0 },
        });
        const r = await web(
          'POST',
          '/api/cliente/autorizacion',
          {
            autorizaDatos: true,
            versionAutorizacion: VERSION_HABEAS_DATA,
            aceptaSeguimiento: false,
          },
          { galleta },
        );
        expect(r.statusCode).toBe(200);
        expect(await bd.contactClick.count({ where: { clientId: cliente.id } })).toBe(0);
      }));

    it('sin autorizar los datos, sin contraseña, con lista elegida o empresa sin NIT: 400', () =>
      conApp(prisma, async ({ web }) => {
        for (const extra of [
          { autorizaDatos: false },
          { autorizaDatos: undefined },
          { contrasena: undefined },
          { contrasena: 'corta' },
          { listaId: '0190d1f0-0000-7000-8000-000000000000' },
          { tipo: 'EMPRESA' },
        ]) {
          const respuesta = await web(
            'POST',
            '/api/cliente/registro',
            registro(documentoNuevo(), extra),
          );
          expect(respuesta.statusCode, JSON.stringify(extra)).toBe(400);
        }
      }));

    it('con una contraseña adivinable o filtrada: 400 sin registrar', () =>
      conApp(prisma, async ({ web, bd }) => {
        const documento = documentoNuevo();
        for (const [contrasena, error] of [
          ['anaperez2026', 'contrasena_adivinable'],
          [`${documento}x`, 'contrasena_adivinable'],
          [CONTRASENA_FILTRADA, 'contrasena_filtrada'],
        ] as const) {
          const respuesta = await web(
            'POST',
            '/api/cliente/registro',
            registro(documento, { contrasena }),
          );
          expect(respuesta.statusCode, contrasena).toBe(400);
          expect(cuerpo(respuesta), contrasena).toMatchObject({ error });
        }
        expect(
          await bd.client.findUnique({
            where: { tipoDoc_documento: { tipoDoc: 'CC', documento } },
          }),
        ).toBeNull();
      }));

    it('con otra versión del texto de autorización: 409 sin registrar ni gastar intentos', () =>
      conApp(prisma, async ({ web, bd }) => {
        const documento = documentoNuevo();
        for (const versionAutorizacion of ['borrador-2020-01', 'otra']) {
          const respuesta = await web(
            'POST',
            '/api/cliente/registro',
            registro(documento, { versionAutorizacion }),
          );
          expect(respuesta.statusCode).toBe(409);
          expect(cuerpo(respuesta)).toMatchObject({ error: 'autorizacion_desactualizada' });
        }
        const sinVersion = await web(
          'POST',
          '/api/cliente/registro',
          registro(documento, { versionAutorizacion: undefined }),
        );
        expect(sinVersion.statusCode).toBe(400);
        expect(
          await bd.client.findUnique({
            where: { tipoDoc_documento: { tipoDoc: 'CC', documento } },
          }),
        ).toBeNull();
      }));

    it('documento ya registrado: 409 sin cambiar al cliente', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 2);
        const respuesta = await web('POST', '/api/cliente/registro', registro(cliente.documento));
        expect(respuesta.statusCode).toBe(409);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'ya_registrado' });
        const despues = await bd.client.findUniqueOrThrow({ where: { id: cliente.id } });
        expect(despues.priceListId).toBe(cliente.priceListId);
        expect(despues.email).toBe('cliente.prueba@ejemplo.co');
        expect(await hashDe(bd, cliente.id)).toBeNull();
      }));

    it('límite por IP del registro', () =>
      conApp(prisma, async ({ web }) => {
        for (let i = 0; i < REGLAS.registroIp.max; i++) {
          const respuesta = await web('POST', '/api/cliente/registro', registro(documentoNuevo()));
          expect(respuesta.statusCode).toBe(200);
        }
        const bloqueado = await web('POST', '/api/cliente/registro', registro(documentoNuevo()));
        expect(bloqueado.statusCode).toBe(429);
      }));

    it('una contraseña rechazada no gasta el registro de la conexión', () =>
      conApp(prisma, async ({ web }) => {
        const documento = documentoNuevo();
        for (let i = 0; i <= REGLAS.registroIp.max; i++) {
          const rechazado = await web(
            'POST',
            '/api/cliente/registro',
            registro(documento, { contrasena: CONTRASENA_FILTRADA }),
          );
          expect(cuerpo(rechazado)).toMatchObject({ error: 'contrasena_filtrada' });
        }
        expect((await web('POST', '/api/cliente/registro', registro(documento))).statusCode).toBe(
          200,
        );
      }));
  });
});
