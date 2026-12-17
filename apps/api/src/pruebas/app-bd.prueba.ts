import { VERSION_HABEAS_DATA } from '@interoffice/shared';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ClientePrisma, crearClientePrisma } from '@interoffice/db';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';
import { crearApp } from '../app.js';
import type { OpcionesApp } from '../app.module.js';
import { nuevoToken, sha256 } from '../auth-admin/codigos.js';
import { CABECERA_CSRF, tokenCsrf } from '../auth-admin/csrf.js';
import { GALLETA_CLIENTE, NOMBRE_GALLETA } from '../auth-admin/galleta.js';
import type { Entorno } from '../entorno.js';
import { ENTORNO_PRUEBA } from '../entorno.prueba.js';
import type { Encolador } from '../cola/cola.js';

/** IP de las solicitudes de la web en las pruebas (TEST-NET-2, RFC 5737). */
export const IP_CLIENTE = '198.51.100.7';
/** La contraseña con la que `entrarCliente` crea y usa la de cada cliente de prueba. */
export const CONTRASENA_PRUEBA = 'mesa-verde-lampara-27';
/** Una contraseña que el Pwned Passwords falso da por filtrada. */
export const CONTRASENA_FILTRADA = 'filtrada-en-internet-1';

/**
 * Pruebas de punta a punta de la API del admin contra PostgreSQL (PRUEBAS_BD=1 y
 * DATABASE_URL, job de integración de CI). Cada prueba levanta la app completa dentro de una
 * transacción que se deshace al final: no deja filas, ni siquiera en `AuditLog`, que es de
 * solo inserción.
 *
 * Los `$transaction` de la app corren como SAVEPOINT dentro de esa transacción: si fallan, se
 * deshace solo lo suyo, igual que en producción, y la prueba puede seguir.
 *
 * Límite: todo corre en una sola conexión. Estas pruebas no ven carreras entre transacciones
 * (un `FOR UPDATE` nunca se disputa), y las solicitudes de una prueba deben ir una tras otra:
 * dos en paralelo intercalarían sus SAVEPOINT y un `ROLLBACK TO` desharía trabajo ajeno.
 */
export const conBd = process.env['PRUEBAS_BD'] === '1' && !!process.env['DATABASE_URL'];

/**
 * Tope de cada prueba de punta a punta: levanta la app completa y, en la suite entera, comparte
 * la máquina con argon2 y sharp. Los 5 s por defecto de Vitest se quedan cortos.
 */
export const TOPE_E2E = 30_000;

class Deshacer extends Error {}

/** El cliente de la transacción, con `$transaction` hecho de SAVEPOINT. */
function conPuntosDeGuardado(tx: ClientePrisma): ClientePrisma {
  let siguiente = 0;
  const bd: ClientePrisma = new Proxy(tx, {
    get(objetivo, propiedad, receptor) {
      if (propiedad === '$transaction') {
        return async (operacion: unknown) => {
          if (typeof operacion !== 'function') {
            throw new Error('Use $transaction con una función (sin lotes) en la API.');
          }
          const nombre = `sp_${++siguiente}`;
          await tx.$executeRawUnsafe(`SAVEPOINT ${nombre}`);
          try {
            const resultado: unknown = await (operacion as (b: ClientePrisma) => unknown)(bd);
            await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${nombre}`);
            return resultado;
          } catch (error) {
            await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${nombre}`);
            throw error;
          }
        };
      }
      // La app cierra su cliente al apagarse: aquí la conexión es de la prueba.
      if (propiedad === '$disconnect') return () => Promise.resolve();
      return Reflect.get(objetivo, propiedad, receptor) as unknown;
    },
  });
  return bd;
}

export interface ContextoE2e {
  app: NestFastifyApplication;
  /** La BD dentro de la transacción de la prueba. */
  bd: ClientePrisma;
  adminId: string;
  /** Carpeta temporal de las imágenes (se borra al final). */
  imagenesDir: string;
  /** Carpeta temporal de los Excel subidos (se borra al final). */
  importacionesDir: string;
  /** Lo que la API encoló (no hay pg-boss en estas pruebas). */
  encolados: { cola: string; datos: object }[];
  /** Si es `true`, encolar falla (cola caída). */
  colaCaida: { valor: boolean };
  /** Solicitud con la sesión del admin, el origen del panel y el token CSRF. */
  enviar: (
    metodo: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    cuerpo?: unknown,
    cabeceras?: Record<string, string>,
  ) => Promise<LightMyRequestResponse>;
  /** Marca la sesión como recién reautenticada (contraseña + TOTP). */
  reautenticar: () => Promise<void>;
  /** Avisos de contraseña creada que la API mandó por correo (no hay SMTP en estas pruebas). */
  correos: { destino: string }[];
  /** Enlaces para cambiar la contraseña que la API mandó por correo (ADR-038). */
  enlaces: { destino: string; enlace: string }[];
  /** Avisos de contraseña cambiada con un enlace. */
  cambios: { destino: string }[];
  /** Correos de la cuenta del admin (Mi cuenta): el código al correo nuevo y el aviso al anterior. */
  correosAdmin: { tipo: 'codigo' | 'aviso' | 'aviso_app'; destino: string; contenido: string }[];
  /** Si es `true`, enviar el correo falla. */
  correoCaido: { valor: boolean };
  /** Lo que responde Turnstile (por defecto, válido). */
  turnstileValido: { valor: boolean };
  /** Contraseñas que el Pwned Passwords falso da por filtradas. */
  filtradas: Set<string>;
  /**
   * Entra como el cliente del documento por la API, con `CONTRASENA_PRUEBA`: la crea si no tiene
   * y, si ya la tiene, entra con ella. Devuelve el token de la cookie.
   */
  /**
   * Entra con el documento y la contraseña de prueba. Antes, si el cliente no tiene la
   * autorización de datos vigente, se la marca como aceptada (sin eso, `GuardiaCliente` no deja
   * usar el asesor); con `sinAutorizacion`, no.
   */
  entrarCliente: (
    documento: string,
    tipoDoc?: string,
    opciones?: { sinAutorizacion?: boolean },
  ) => Promise<string>;
  /**
   * Solicitud desde la web del cliente: su origen, la IP `ip` (por defecto IP_CLIENTE) y, si se
   * da, el token de su cookie. Sin la sesión del admin.
   */
  web: (
    metodo: 'GET' | 'POST' | 'PUT',
    url: string,
    cuerpo?: object,
    opciones?: { galleta?: string | null; ip?: string; cabeceras?: Record<string, string> },
  ) => Promise<LightMyRequestResponse>;
}

/** El token de la cookie de la sesión del cliente que puso una respuesta, o null. */
export function galletaCliente(respuesta: LightMyRequestResponse): string | null {
  const cabecera = respuesta.headers['set-cookie'];
  const valores = Array.isArray(cabecera) ? cabecera : cabecera ? [String(cabecera)] : [];
  for (const valor of valores) {
    const [par] = valor.split(';');
    if (par?.startsWith(`${GALLETA_CLIENTE}=`)) return par.slice(GALLETA_CLIENTE.length + 1);
  }
  return null;
}

/** Cliente de la BD para un archivo de pruebas (cerrar en `afterAll`). */
export function clientePruebas(): ClientePrisma {
  return crearClientePrisma(process.env['DATABASE_URL'] ?? '', { maxConexiones: 1 });
}

/** Corre una prueba con la app completa y un admin con sesión, y lo deshace todo al final. */
export async function conApp(
  prisma: ClientePrisma,
  prueba: (contexto: ContextoE2e) => Promise<void>,
  extra: Pick<OpcionesApp, 'gasto' | 'ia' | 'evaluador'> & {
    entorno?: Partial<Pick<Entorno, 'MEMORIA_DESDE_CONVERSACION' | 'DOMINIOS_CORREO_EMPRESA'>>;
  } = {},
): Promise<void> {
  const { entorno: entornoExtra, ...opcionesExtra } = extra;
  const imagenesDir = await mkdtemp(join(tmpdir(), 'interoffice-imagenes-'));
  const importacionesDir = await mkdtemp(join(tmpdir(), 'interoffice-importaciones-'));
  const encolados: { cola: string; datos: object }[] = [];
  const colaCaida = { valor: false };
  const correos: { destino: string }[] = [];
  const enlaces: { destino: string; enlace: string }[] = [];
  const cambios: { destino: string }[] = [];
  const correosAdmin: ContextoE2e['correosAdmin'] = [];
  const correoCaido = { valor: false };
  const turnstileValido = { valor: true };
  const filtradas = new Set([CONTRASENA_FILTRADA]);
  const encolador: Encolador = {
    enviar: (cola, datos) => {
      if (colaCaida.valor) return Promise.reject(new Error('cola caída'));
      encolados.push({ cola, datos });
      return Promise.resolve();
    },
  };
  let deshecha = false;
  try {
    await prisma
      .$transaction(
        async (tx) => {
          const bd = conPuntosDeGuardado(tx as unknown as ClientePrisma);
          const ahora = new Date();
          const admin = await bd.adminUser.create({
            data: {
              email: 'e2e@ejemplo.co',
              nombre: 'Admin E2E',
              passwordHash: 'x',
              totpSecretEnc: new Uint8Array([1]),
              totpKeyVersion: 1,
              totpActivadoAt: ahora,
            },
            select: { id: true },
          });
          const token = nuevoToken();
          const sesion = await bd.adminSession.create({
            data: {
              adminId: admin.id,
              tokenHash: sha256(token),
              expiresAt: new Date(ahora.getTime() + 60 * 60_000),
              mfaVerificadaAt: ahora,
              ip: '127.0.0.1',
              userAgent: 'vitest',
            },
            select: { id: true },
          });
          const entorno: Entorno = {
            ...ENTORNO_PRUEBA,
            DATABASE_URL: process.env['DATABASE_URL'] ?? '',
            IMAGENES_DIR: imagenesDir,
            IMPORTACIONES_DIR: importacionesDir,
            ...entornoExtra,
          };
          const app = await crearApp(entorno, {
            prisma: bd,
            encolador,
            identificacion: {
              turnstile: { verificar: () => Promise.resolve(turnstileValido.valor) },
              correo: {
                enviarAvisoContrasena: (destino) => {
                  if (correoCaido.valor) return Promise.reject(new Error('SMTP caído'));
                  correos.push({ destino });
                  return Promise.resolve();
                },
                enviarEnlaceRecuperacion: (destino, enlace) => {
                  if (correoCaido.valor) return Promise.reject(new Error('SMTP caído'));
                  enlaces.push({ destino, enlace });
                  return Promise.resolve();
                },
                enviarAvisoContrasenaCambiada: (destino) => {
                  if (correoCaido.valor) return Promise.reject(new Error('SMTP caído'));
                  cambios.push({ destino });
                  return Promise.resolve();
                },
              },
              filtradas: { filtrada: (contrasena) => Promise.resolve(filtradas.has(contrasena)) },
              tiempoMinimoMs: 0,
            },
            authAdmin: {
              turnstile: { verificar: () => Promise.resolve(turnstileValido.valor) },
              tiempoMinimoMs: 0,
              correo: {
                enviarCodigoCorreoNuevo: (destino, codigo) => {
                  if (correoCaido.valor) return Promise.reject(new Error('SMTP caído'));
                  correosAdmin.push({ tipo: 'codigo', destino, contenido: codigo });
                  return Promise.resolve();
                },
                enviarAvisoCorreoCambiado: (destino, nuevo) => {
                  correosAdmin.push({ tipo: 'aviso', destino, contenido: nuevo });
                  return Promise.resolve();
                },
                enviarAvisoAppCambiada: (destino) => {
                  correosAdmin.push({ tipo: 'aviso_app', destino, contenido: '' });
                  return Promise.resolve();
                },
              },
            },
            ...opcionesExtra,
          });
          await app.init();
          await app.getHttpAdapter().getInstance().ready();
          const web: ContextoE2e['web'] = (metodo, url, cuerpo, opciones = {}) =>
            app.inject({
              method: metodo,
              url,
              remoteAddress: opciones.ip ?? IP_CLIENTE,
              headers: {
                origin: entorno.WEB_ORIGEN,
                ...(opciones.galleta ? { cookie: `${GALLETA_CLIENTE}=${opciones.galleta}` } : {}),
                ...opciones.cabeceras,
              },
              ...(cuerpo === undefined ? {} : { payload: cuerpo }),
            });
          const entrarCliente: ContextoE2e['entrarCliente'] = async (
            documento,
            tipoDoc = 'CC',
            opciones = {},
          ) => {
            const datos = { tipoDoc, documento, turnstile: 'token-de-prueba' };
            if (!opciones.sinAutorizacion) {
              await bd.client.updateMany({
                where: {
                  documento,
                  OR: [
                    { habeasDataVersion: null },
                    { habeasDataVersion: { not: VERSION_HABEAS_DATA } },
                  ],
                },
                data: { habeasDataAt: new Date(), habeasDataVersion: VERSION_HABEAS_DATA },
              });
            }
            const fila = await bd.client.findFirst({
              where: { documento },
              select: { contrasenaAt: true },
            });
            const ruta = fila?.contrasenaAt ? '/api/cliente/ingresar' : '/api/cliente/contrasena';
            const respuesta = await web('POST', ruta, { ...datos, contrasena: CONTRASENA_PRUEBA });
            const galleta = galletaCliente(respuesta);
            if (respuesta.statusCode !== 200 || !galleta) {
              throw new Error(
                `No pudo entrar el cliente (${respuesta.statusCode}): ${respuesta.body}`,
              );
            }
            return galleta;
          };
          try {
            await prueba({
              app,
              bd,
              adminId: admin.id,
              imagenesDir,
              importacionesDir,
              encolados,
              colaCaida,
              enviar: (metodo, url, cuerpo, cabeceras = {}) =>
                app.inject({
                  method: metodo,
                  url,
                  headers: {
                    cookie: `${NOMBRE_GALLETA}=${token}`,
                    origin: entorno.ADMIN_ORIGEN,
                    [CABECERA_CSRF]: tokenCsrf(token),
                    ...cabeceras,
                  },
                  ...(cuerpo === undefined
                    ? {}
                    : Buffer.isBuffer(cuerpo)
                      ? { payload: cuerpo }
                      : { payload: cuerpo as object }),
                }),
              correos,
              enlaces,
              cambios,
              correosAdmin,
              correoCaido,
              turnstileValido,
              filtradas,
              web,
              entrarCliente,
              reautenticar: async () => {
                await bd.adminSession.update({
                  where: { id: sesion.id },
                  data: { reauthAt: new Date() },
                });
              },
            });
          } finally {
            await app.close();
          }
          throw new Deshacer();
        },
        { timeout: 120_000, maxWait: 30_000 },
      )
      .catch((error: unknown) => {
        // Un fallo de la prueba sale tal cual, con su mensaje; Deshacer es el final normal.
        if (!(error instanceof Deshacer)) throw error;
        deshecha = true;
      });
    if (!deshecha) throw new Error('La transacción de la prueba no se deshizo.');
  } finally {
    await rm(imagenesDir, { recursive: true, force: true });
    await rm(importacionesDir, { recursive: true, force: true });
  }
}

/** El cuerpo JSON de una respuesta, tipado a mano por la prueba. */
export function cuerpo<T = Record<string, unknown>>(respuesta: LightMyRequestResponse): T {
  return respuesta.json<T>();
}

/** Un producto creado directo en la BD (sin pasar por la API), con su categoría. */
export async function productoEnBd(
  bd: ClientePrisma,
  datos: { codigo: string | null; referencia: string },
): Promise<{ id: string }> {
  const categoria = await bd.category.upsert({
    where: { slug: 'prueba-e2e' },
    create: { slug: 'prueba-e2e', nombre: 'Prueba E2E', orden: 999 },
    update: {},
    select: { id: true },
  });
  return bd.product.create({
    data: {
      ...datos,
      nombre: datos.referencia,
      tipo: 'PARTE',
      categoryId: categoria.id,
      descripcion: 'Producto de prueba',
      estado: 'NO_APLICA',
      stock: null,
    },
    select: { id: true },
  });
}
