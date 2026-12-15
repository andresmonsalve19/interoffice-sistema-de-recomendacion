import { createHash, randomInt } from 'node:crypto';
import { calcularDvNit, MAX_INTENTOS_CODIGO, VERSION_HABEAS_DATA } from '@interoffice/shared';
import { afterAll, describe, expect, it } from 'vitest';
import {
  clientePruebas,
  conApp,
  conBd,
  type ContextoE2e,
  cuerpo,
  galletaCliente,
  TOPE_E2E,
} from '../pruebas/app-bd.prueba.js';
import { REGLAS } from './limitador.js';

/**
 * Identificación del cliente (tarea 3.6): documento → lista, registro y código al correo.
 * Pruebas de enumeración y de fuerza bruta (docs/01, docs/03 §15).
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
    return bd.priceList.findFirstOrThrow({
      where: numero === 1 ? { esDefault: true } : { requiereOtp: true },
      select: { id: true },
    });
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

  const verificar = (web: ContextoE2e['web'], galleta: string, codigo: string) =>
    web('POST', '/api/cliente/codigo/verificar', { codigo }, { galleta });

  /** La sesión viva del token, o null. */
  const sesionDe = (bd: ContextoE2e['bd'], galleta: string) =>
    bd.clientSession.findFirst({
      where: { revokedAt: null, tokenHash: createHash('sha256').update(galleta).digest('hex') },
    });

  /** Un código distinto del enviado. */
  const otroCodigo = (codigo: string) => String((Number(codigo) + 1) % 1e6).padStart(6, '0');

  describe('documento → lista', () => {
    it('lista 1: acceso directo con la lista del cliente en la sesión', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 1);
        const respuesta = await identificar(web, cliente.documento);
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({ estado: 'ACCESO' });
        const galleta = galletaCliente(respuesta);
        expect(galleta).toBeTruthy();
        const cabecera = String(respuesta.headers['set-cookie']);
        expect(cabecera).toContain('HttpOnly');
        expect(cabecera).toContain('Secure');
        expect(cabecera).toContain('SameSite=Strict');
        const sesion = await sesionDe(bd, galleta!);
        expect(sesion).toMatchObject({ clientId: cliente.id, priceListId: cliente.priceListId });
        expect(sesion?.ipHash).toMatch(/^[0-9a-f]{64}$/);

        // Offi saluda por el nombre también sin código (context/12 B55); nada más del cliente.
        const estado = await web('GET', '/api/cliente/sesion', undefined, { galleta: galleta! });
        expect(cuerpo(estado)).toEqual({
          estado: 'ACCESO',
          nombre: 'Cliente de prueba',
          huella: HUELLA,
          etiqueta: ETIQUETA,
        });

        // Otra sesión del mismo cliente lleva la misma etiqueta; la de otro cliente, otra.
        const otra = galletaCliente(await identificar(web, cliente.documento))!;
        const etiqueta = (c: string) =>
          web('GET', '/api/cliente/sesion', undefined, { galleta: c }).then(
            (r) => cuerpo<{ etiqueta: string }>(r).etiqueta,
          );
        expect(await etiqueta(otra)).toBe(await etiqueta(galleta!));
        const ajeno = await clienteEn(bd, 1);
        const deAjeno = galletaCliente(await identificar(web, ajeno.documento))!;
        expect(await etiqueta(deAjeno)).not.toBe(await etiqueta(galleta!));
      }));

    it('lista 2: código al correo enmascarado y sesión sin la lista hasta verificarlo', () =>
      conApp(prisma, async ({ web, bd, correos }) => {
        const cliente = await clienteEn(bd, 2, { email: 'ana.perez@ejemplo.co' });
        const respuesta = await identificar(web, cliente.documento);
        expect(cuerpo(respuesta)).toEqual({ estado: 'CODIGO_ENVIADO', correo: 'a***@ejemplo.co' });
        expect(JSON.stringify(cuerpo(respuesta))).not.toContain('ana.perez');
        expect(correos).toHaveLength(1);
        expect(correos[0]?.destino).toBe('ana.perez@ejemplo.co');
        expect(correos[0]?.codigo).toMatch(/^\d{6}$/);

        const galleta = galletaCliente(respuesta)!;
        const pendiente = await sesionDe(bd, galleta);
        expect(pendiente?.clientId).toBeNull();
        expect(pendiente?.priceListId).toBe((await lista(bd, 1)).id);
        const otp = await bd.otpCode.findFirstOrThrow({
          where: { clientId: cliente.id },
          select: { codeHash: true },
        });
        // En la BD solo el HMAC, nunca el código.
        expect(otp.codeHash).not.toContain(correos[0]!.codigo);
        expect(otp.codeHash).toMatch(/^[0-9a-f]{64}$/);

        const estado = await web('GET', '/api/cliente/sesion', undefined, { galleta });
        expect(cuerpo(estado)).toEqual({ estado: 'CODIGO_PENDIENTE' });

        const bien = await verificar(web, galleta, correos[0]!.codigo);
        expect(bien.statusCode).toBe(200);
        expect(cuerpo(bien)).toEqual({ estado: 'ACCESO' });
        const nueva = galletaCliente(bien)!;
        // Rota el token: el de la sesión pendiente ya no sirve.
        expect(nueva).not.toBe(galleta);
        expect(await sesionDe(bd, galleta)).toBeNull();
        expect(await sesionDe(bd, nueva)).toMatchObject({
          clientId: cliente.id,
          priceListId: cliente.priceListId,
        });
        expect((await sesionDe(bd, nueva))?.otpVerificadoAt).toBeInstanceOf(Date);
        // Verificado el código, la web ya puede saludarlo por su nombre.
        const verificada = await web('GET', '/api/cliente/sesion', undefined, { galleta: nueva });
        expect(cuerpo(verificada)).toEqual({
          estado: 'ACCESO',
          nombre: 'Cliente de prueba',
          huella: HUELLA,
          etiqueta: ETIQUETA,
        });
      }));

    it('identificarse otra vez con el código vigente no envía otro', () =>
      conApp(prisma, async ({ web, bd, correos }) => {
        const cliente = await clienteEn(bd, 2);
        const galleta = galletaCliente(await identificar(web, cliente.documento))!;
        const otraVez = await identificar(web, cliente.documento, { galleta });
        expect(cuerpo(otraVez)).toMatchObject({ estado: 'CODIGO_ENVIADO' });
        expect(galletaCliente(otraVez)).toBeNull();
        expect(correos).toHaveLength(1);
        expect((await verificar(web, galleta, correos[0]!.codigo)).statusCode).toBe(200);
      }));

    it('no registrado: lo dice y borra la cookie', () =>
      conApp(prisma, async ({ web }) => {
        const respuesta = await identificar(web, documentoNuevo());
        expect(respuesta.statusCode).toBe(200);
        expect(cuerpo(respuesta)).toEqual({ estado: 'NO_REGISTRADO' });
        expect(String(respuesta.headers['set-cookie'])).toContain('Max-Age=0');
      }));

    it('cliente desactivado: entra como visitante con la lista por defecto, sin código', () =>
      conApp(prisma, async ({ web, bd, correos }) => {
        const cliente = await clienteEn(bd, 2, { activo: false });
        const respuesta = await identificar(web, cliente.documento);
        expect(cuerpo(respuesta)).toEqual({ estado: 'ACCESO' });
        expect(correos).toHaveLength(0);
        const sesion = await sesionDe(bd, galletaCliente(respuesta)!);
        expect(sesion).toMatchObject({ clientId: null, priceListId: (await lista(bd, 1)).id });
      }));

    it('identificarse de nuevo cierra la sesión anterior', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 1);
        const primera = galletaCliente(await identificar(web, cliente.documento))!;
        const segunda = galletaCliente(
          await identificar(web, cliente.documento, { galleta: primera }),
        )!;
        expect(segunda).not.toBe(primera);
        expect(await sesionDe(bd, primera)).toBeNull();
        expect(await sesionDe(bd, segunda)).not.toBeNull();
      }));

    it('salir cierra la sesión', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 1);
        const galleta = galletaCliente(await identificar(web, cliente.documento))!;
        const salida = await web('POST', '/api/cliente/salir', undefined, { galleta });
        expect(salida.statusCode).toBe(200);
        expect(await sesionDe(bd, galleta)).toBeNull();
        const estado = await web('GET', '/api/cliente/sesion', undefined, { galleta });
        expect(cuerpo(estado)).toEqual({ estado: 'SIN_SESION' });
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
      }));

    it('sin el origen de la web o desde otro sitio: 403', () =>
      conApp(prisma, async ({ web }) => {
        const datos = { tipoDoc: 'CC', documento: documentoNuevo(), turnstile: TURNSTILE };
        for (const cabeceras of [
          { origin: 'https://otro.co' },
          { origin: 'http://localhost:3001' },
          { 'sec-fetch-site': 'cross-site' },
        ]) {
          const respuesta = await web('POST', '/api/cliente/identificar', datos, { cabeceras });
          expect(respuesta.statusCode, JSON.stringify(cabeceras)).toBe(403);
        }
      }));

    it('Turnstile inválido: 403 sin consultar el documento', () =>
      conApp(prisma, async ({ web, bd, turnstileValido }) => {
        turnstileValido.valor = false;
        const cliente = await clienteEn(bd, 2);
        const respuesta = await identificar(web, cliente.documento);
        expect(respuesta.statusCode).toBe(403);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'turnstile_invalido' });
        expect(await bd.otpCode.count({ where: { clientId: cliente.id } })).toBe(0);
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

    it('en la BD de límites no quedan la IP ni el documento en claro', () =>
      conApp(prisma, async ({ web, bd }) => {
        const documento = documentoNuevo();
        await identificar(web, documento);
        const claves = await bd.rateLimitHit.findMany({ select: { clave: true } });
        expect(claves.length).toBeGreaterThan(0);
        const texto = JSON.stringify(claves);
        expect(texto).not.toContain(documento);
        expect(texto).not.toContain('198.51.100.7');
      }));
  });

  describe('fuerza bruta del código', () => {
    async function conCodigo(contexto: ContextoE2e) {
      const cliente = await clienteEn(contexto.bd, 2);
      const respuesta = await identificar(contexto.web, cliente.documento);
      const galleta = galletaCliente(respuesta)!;
      return { cliente, galleta, codigo: contexto.correos.at(-1)!.codigo };
    }

    it(`${MAX_INTENTOS_CODIGO} intentos: después, ni el código correcto sirve`, () =>
      conApp(prisma, async (contexto) => {
        const { web } = contexto;
        const { galleta, codigo } = await conCodigo(contexto);
        const malo = otroCodigo(codigo);
        for (let i = 1; i < MAX_INTENTOS_CODIGO; i++) {
          const respuesta = await verificar(web, galleta, malo);
          expect(respuesta.statusCode).toBe(400);
          expect(cuerpo(respuesta)).toMatchObject({ error: 'codigo_incorrecto' });
        }
        const ultimo = await verificar(web, galleta, malo);
        expect(cuerpo(ultimo)).toMatchObject({ error: 'codigo_vencido' });
        const tarde = await verificar(web, galleta, codigo);
        expect(tarde.statusCode).toBe(400);
        expect(cuerpo(tarde)).toMatchObject({ error: 'codigo_vencido' });
      }));

    it('vencido a los 10 minutos', () =>
      conApp(prisma, async (contexto) => {
        const { galleta, codigo, cliente } = await conCodigo(contexto);
        await contexto.bd.otpCode.updateMany({
          where: { clientId: cliente.id },
          data: { expiresAt: new Date(Date.now() - 1000) },
        });
        const respuesta = await verificar(contexto.web, galleta, codigo);
        expect(cuerpo(respuesta)).toMatchObject({ error: 'codigo_vencido' });
      }));

    it('un solo uso y atado a su sesión', () =>
      conApp(prisma, async (contexto) => {
        const { web } = contexto;
        const primero = await conCodigo(contexto);
        // Otra persona se identifica con otro documento: el código del primero no le sirve.
        const segundo = await conCodigo(contexto);
        const cruzado = await verificar(web, segundo.galleta, primero.codigo);
        if (primero.codigo !== segundo.codigo) {
          expect(cuerpo(cruzado)).toMatchObject({ error: 'codigo_incorrecto' });
        }
        // Sin sesión, o con una sesión ya verificada, no hay código pendiente.
        const sinSesion = await web('POST', '/api/cliente/codigo/verificar', {
          codigo: primero.codigo,
        });
        expect(sinSesion.statusCode).toBe(409);
        const bien = await verificar(web, primero.galleta, primero.codigo);
        expect(bien.statusCode).toBe(200);
        const otraVez = await verificar(web, primero.galleta, primero.codigo);
        expect(otraVez.statusCode).toBe(409);
        const verificada = galletaCliente(bien)!;
        const conVerificada = await verificar(web, verificada, primero.codigo);
        expect(conVerificada.statusCode).toBe(409);
      }));

    it('reenviar: anula el código anterior y respeta 1 por minuto', () =>
      conApp(prisma, async (contexto) => {
        const { web, correos, bd } = contexto;
        const { galleta, codigo, cliente } = await conCodigo(contexto);
        // El primer código ya gastó el cupo del minuto.
        const pronto = await web('POST', '/api/cliente/codigo/reenviar', undefined, { galleta });
        expect(pronto.statusCode).toBe(429);
        await bd.rateLimitHit.updateMany({
          data: { createdAt: new Date(Date.now() - 2 * 60_000) },
        });
        const reenvio = await web('POST', '/api/cliente/codigo/reenviar', undefined, { galleta });
        expect(reenvio.statusCode).toBe(200);
        expect(cuerpo(reenvio)).toMatchObject({ estado: 'CODIGO_ENVIADO' });
        const nuevo = correos.at(-1)!.codigo;
        expect(await bd.otpCode.count({ where: { clientId: cliente.id, usedAt: null } })).toBe(1);
        if (nuevo !== codigo) {
          const viejo = await verificar(web, galleta, codigo);
          expect(cuerpo(viejo)).toMatchObject({ error: 'codigo_incorrecto' });
        }
        expect((await verificar(web, galleta, nuevo)).statusCode).toBe(200);
      }));

    it('reenviar: 5 códigos por hora por cliente, aunque cambie la IP', () =>
      conApp(prisma, async ({ web, bd }) => {
        const cliente = await clienteEn(bd, 2);
        for (let i = 0; i < REGLAS.codigoHora.max; i++) {
          const respuesta = await identificar(web, cliente.documento, { ip: `203.0.113.${i + 1}` });
          expect(respuesta.statusCode).toBe(200);
          await bd.rateLimitHit.updateMany({
            data: { createdAt: new Date(Date.now() - 2 * 60_000) },
          });
        }
        const sexto = await identificar(web, cliente.documento, { ip: '203.0.113.50' });
        expect(sexto.statusCode).toBe(429);
      }));

    it('límite por IP de las verificaciones', () =>
      conApp(prisma, async (contexto) => {
        const { web } = contexto;
        const { galleta } = await conCodigo(contexto);
        // Cada intento fallido gasta también uno del código: tras 5, «vencido»; el límite de la
        // IP corta después, aunque el atacante pase de un código a otro.
        let ultimo = 0;
        for (let i = 0; i <= REGLAS.verificarIp.max; i++) {
          ultimo = (await verificar(web, galleta, '000000')).statusCode;
        }
        expect(ultimo).toBe(429);
      }));

    it('sin una sesión que espere el código, verificar no anota nada', () =>
      conApp(prisma, async ({ web, bd }) => {
        const antes = await bd.rateLimitHit.count();
        for (let i = 0; i < 3; i++) {
          const respuesta = await web('POST', '/api/cliente/codigo/verificar', {
            codigo: '123456',
          });
          expect(respuesta.statusCode).toBe(409);
        }
        expect(await bd.rateLimitHit.count()).toBe(antes);
      }));

    it(`tope de ${REGLAS.codigoFallido.max} códigos equivocados al día por cliente`, () =>
      conApp(prisma, async ({ web, bd, correos, enviar }) => {
        const cliente = await clienteEn(bd, 2);
        /** Corre las ventanas de los demás límites `ms` hacia atrás (no las de los fallos). */
        const atrasar = (ms: number) =>
          bd.rateLimitHit.updateMany({
            where: { clave: { not: { startsWith: 'codigo-fallido:' } } },
            data: { createdAt: new Date(Date.now() - ms) },
          });
        const rondas = REGLAS.codigoFallido.max / MAX_INTENTOS_CODIGO;
        const sesiones: { galleta: string; codigo: string }[] = [];
        // Una sesión más de las que hacen falta: su código queda vivo para el final.
        for (let i = 0; i <= rondas; i++) {
          await atrasar(2 * 60_000);
          const ip = `203.0.113.${i + 1}`;
          const galleta = galletaCliente(await identificar(web, cliente.documento, { ip }))!;
          sesiones.push({ galleta, codigo: correos.at(-1)!.codigo });
        }
        for (const { galleta, codigo } of sesiones.slice(0, rondas)) {
          for (let i = 0; i < MAX_INTENTOS_CODIGO; i++) {
            await verificar(web, galleta, otroCodigo(codigo));
          }
        }
        // Llegado el tope, ni el código correcto de otra sesión sirve.
        const viva = sesiones[rondas]!;
        const correcto = await verificar(web, viva.galleta, viva.codigo);
        expect(correcto.statusCode).toBe(429);
        expect(cuerpo(correcto)).toMatchObject({ mensaje: REGLAS.codigoFallido.mensaje });
        // Y no se emiten más códigos.
        await atrasar(2 * 60 * 60_000);
        const enviados = correos.length;
        const bloqueado = await identificar(web, cliente.documento, { ip: '203.0.113.99' });
        expect(bloqueado.statusCode).toBe(429);
        expect(cuerpo(bloqueado)).toMatchObject({ mensaje: REGLAS.codigoFallido.mensaje });
        expect(correos).toHaveLength(enviados);

        // El admin lo ve y lo libera (tarea 4.2): vuelve a recibir códigos y queda auditado.
        const ruta = `/admin-api/clientes/${cliente.id}/codigos`;
        const estado = await enviar('GET', ruta);
        expect(estado.statusCode).toBe(200);
        expect(cuerpo(estado)).toMatchObject({
          fallidos: REGLAS.codigoFallido.max,
          maximo: REGLAS.codigoFallido.max,
          bloqueado: true,
        });
        expect(Date.parse(String(cuerpo(estado)['hasta']))).toBeGreaterThan(Date.now());
        const liberado = await enviar('POST', `${ruta}/liberar`);
        expect(liberado.statusCode).toBe(200);
        expect(cuerpo(liberado)).toEqual({
          fallidos: 0,
          maximo: REGLAS.codigoFallido.max,
          bloqueado: false,
          hasta: null,
        });
        const auditado = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'cliente.codigos_liberados', entidadId: cliente.id },
        });
        // Solo lo que cambió: aquí los pedidos en la hora ya habían vencido.
        expect(auditado.antes).toEqual({ codigosFallidos: REGLAS.codigoFallido.max });
        expect(auditado.despues).toEqual({ codigosFallidos: 0 });
        const otraVez = await identificar(web, cliente.documento, { ip: '203.0.113.98' });
        expect(otraVez.statusCode).toBe(200);
        expect(correos).toHaveLength(enviados + 1);
        // Liberar también borra los códigos pedidos: sin esperar el minuto, puede pedir otro.
        const segunda = await enviar('POST', `${ruta}/liberar`);
        expect(segunda.statusCode).toBe(200);
        const ultima = await bd.auditLog.findFirstOrThrow({
          where: { accion: 'cliente.codigos_liberados', entidadId: cliente.id },
          orderBy: { createdAt: 'desc' },
        });
        expect(ultima.antes).toEqual({ codigosPedidos: 1 });
        const sinEsperar = await identificar(web, cliente.documento, { ip: '203.0.113.97' });
        expect(sinEsperar.statusCode).toBe(200);
        expect(correos).toHaveLength(enviados + 2);
      }));

    it('liberar los códigos de un cliente que no existe: 404', () =>
      conApp(prisma, async ({ enviar }) => {
        const ruta = '/admin-api/clientes/00000000-0000-4000-8000-000000000000/codigos';
        expect((await enviar('GET', ruta)).statusCode).toBe(404);
        expect((await enviar('POST', `${ruta}/liberar`)).statusCode).toBe(404);
      }));

    it('un acierto no cuenta como código equivocado', () =>
      conApp(prisma, async (contexto) => {
        const { galleta, codigo } = await conCodigo(contexto);
        // Se compara antes y después: la BD de desarrollo guarda los fallos de otras corridas
        // (por ejemplo, el código equivocado que escribe el e2e de la web).
        const contarFallos = () =>
          contexto.bd.rateLimitHit.count({ where: { clave: { startsWith: 'codigo-fallido:' } } });
        const antes = await contarFallos();
        expect((await verificar(contexto.web, galleta, codigo)).statusCode).toBe(200);
        expect(await contarFallos()).toBe(antes);
      }));

    it('si la importación tiene tomada la fila del cliente: 503 y los límites se devuelven', () =>
      conApp(prisma, async ({ web, bd, correos }) => {
        // Uno de la semilla: la otra conexión no ve lo creado dentro de la prueba.
        const cliente = await bd.client.findFirstOrThrow({
          where: { activo: true, priceList: { numero: 2 } },
          select: { id: true, tipoDoc: true, documento: true, dv: true },
        });
        const identificarlo = () =>
          web('POST', '/api/cliente/identificar', {
            tipoDoc: cliente.tipoDoc,
            documento: cliente.documento,
            dv: cliente.dv,
            turnstile: TURNSTILE,
          });
        // Otra conexión, como el worker al aplicar clientes (FOR UPDATE).
        const worker = clientePruebas();
        await worker
          .$transaction(
            async (otra) => {
              await otra.$queryRaw`SELECT id FROM "Client" WHERE id = ${cliente.id}::uuid FOR UPDATE`;
              const ocupado = await identificarlo();
              expect(ocupado.statusCode).toBe(503);
            },
            { timeout: 20_000 },
          )
          .finally(() => worker.$disconnect());
        expect(correos).toHaveLength(0);
        // Liberada la fila, el código sale sin esperar el minuto entre códigos.
        const despues = await identificarlo();
        expect(despues.statusCode).toBe(200);
        expect(correos).toHaveLength(1);
      }));

    it('si el correo falla: 503 y no queda código ni sesión pendiente', () =>
      conApp(prisma, async ({ web, bd, correoCaido }) => {
        correoCaido.valor = true;
        const cliente = await clienteEn(bd, 2);
        const respuesta = await identificar(web, cliente.documento);
        expect(respuesta.statusCode).toBe(503);
        expect(await bd.otpCode.count({ where: { clientId: cliente.id, usedAt: null } })).toBe(0);
        expect(
          await bd.clientSession.count({
            where: { revokedAt: null, otps: { some: { clientId: cliente.id } } },
          }),
        ).toBe(0);
        // El intento fallido no gastó el minuto entre códigos: se puede reintentar ya.
        correoCaido.valor = false;
        const reintento = await identificar(web, cliente.documento);
        expect(cuerpo(reintento)).toMatchObject({ estado: 'CODIGO_ENVIADO' });
      }));

    it('si el correo falla al reenviar, el código anterior sigue sirviendo', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, correoCaido } = contexto;
        const { galleta, codigo } = await conCodigo(contexto);
        await bd.rateLimitHit.updateMany({
          data: { createdAt: new Date(Date.now() - 2 * 60_000) },
        });
        correoCaido.valor = true;
        const caido = await web('POST', '/api/cliente/codigo/reenviar', undefined, { galleta });
        expect(caido.statusCode).toBe(503);
        correoCaido.valor = false;
        expect((await verificar(web, galleta, codigo)).statusCode).toBe(200);
      }));
  });

  describe('cambios del admin', () => {
    it('cambiar el correo anula el código pendiente y cierra la sesión que lo espera', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, correos, enviar } = contexto;
        const cliente = await clienteEn(bd, 2);
        const galleta = galletaCliente(await identificar(web, cliente.documento))!;
        const codigo = correos.at(-1)!.codigo;
        const cambio = await enviar('PATCH', `/admin-api/clientes/${cliente.id}`, {
          correo: 'nuevo.correo@ejemplo.co',
        });
        expect(cambio.statusCode).toBe(200);
        expect(await sesionDe(bd, galleta)).toBeNull();
        expect(await bd.otpCode.count({ where: { clientId: cliente.id, usedAt: null } })).toBe(0);
        expect((await verificar(web, galleta, codigo)).statusCode).toBe(409);
      }));

    it('un cliente desactivado entre el envío y la verificación no entra', () =>
      conApp(prisma, async (contexto) => {
        const { web, bd, correos } = contexto;
        const cliente = await clienteEn(bd, 2);
        const galleta = galletaCliente(await identificar(web, cliente.documento))!;
        // Directo en la BD (sin el admin, que cerraría la sesión): la verificación lo revisa.
        await bd.client.update({ where: { id: cliente.id }, data: { activo: false } });
        const respuesta = await verificar(web, galleta, correos.at(-1)!.codigo);
        expect(respuesta.statusCode).toBe(400);
        expect(await bd.clientSession.count({ where: { clientId: cliente.id } })).toBe(0);
      }));
  });

  describe('registro', () => {
    const registro = (documento: string, extra: Record<string, unknown> = {}) => ({
      tipo: 'PERSONA_NATURAL',
      tipoDoc: 'CC',
      documento,
      nombre: '  Ana   Pérez ',
      correo: 'Ana.Perez@Ejemplo.co',
      autorizaDatos: true,
      versionAutorizacion: VERSION_HABEAS_DATA,
      turnstile: TURNSTILE,
      ...extra,
    });

    it('crea el cliente en la lista por defecto, con Habeas Data, y da acceso', () =>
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
        const sesion = await sesionDe(bd, galletaCliente(respuesta)!);
        expect(sesion?.clientId).toBe(cliente.id);
        const auditoria = await bd.auditLog.findFirstOrThrow({
          where: { entidadId: cliente.id, accion: 'cliente.registrado' },
        });
        expect(auditoria.actorId).toBeNull();
        expect(JSON.stringify(auditoria)).not.toContain('Ana');
        expect(JSON.stringify(auditoria)).not.toContain(documento);
      }));

    it('sin autorizar los datos, con lista elegida o empresa sin NIT: 400', () =>
      conApp(prisma, async ({ web }) => {
        for (const extra of [
          { autorizaDatos: false },
          { autorizaDatos: undefined },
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
  });
});
