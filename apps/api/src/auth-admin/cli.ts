import { parseArgs } from 'node:util';
import { crearClientePrisma } from '@interoffice/db';
import { z } from 'zod';
import {
  cerrarSesiones,
  crearAdmin,
  desbloquearAdmin,
  ErrorDeConsola,
  restablecerAdmin,
} from './consola.js';
import { variablesConSecretos } from '../entorno.js';

/**
 * Cuentas del admin desde la consola (solo DATABASE_URL):
 *
 *   pnpm --filter @interoffice/api admin crear --correo <correo> --nombre "<nombre>"
 *   pnpm --filter @interoffice/api admin restablecer --correo <correo>
 *   pnpm --filter @interoffice/api admin desbloquear --correo <correo>
 *   pnpm --filter @interoffice/api admin cerrar-sesiones --correo <correo> | --todas --confirmar
 *
 * En el VPS: `docker compose exec api node dist/auth-admin/cli.js crear …` (docs/05).
 * La contraseña se genera al azar y se muestra UNA vez, y es temporal: en el primer ingreso
 * (dentro de 24 h) la persona configura la app autenticadora, la cambia por una propia y recibe
 * sus 10 códigos de recuperación.
 * `desbloquear` levanta los límites del login y el bloqueo de la cuenta sin cambiar nada más.
 * `cerrar-sesiones` cierra las sesiones de un admin o, con `--todas`, las del panel y las de los
 * clientes (ASVS 7.4.5), sin tocar contraseñas ni TOTP; `--todas` exige `--confirmar`, porque
 * saca a todo el mundo.
 */
const USO = `Uso:
  admin crear --correo <correo> --nombre "<nombre>"
  admin restablecer --correo <correo>
  admin desbloquear --correo <correo>
  admin cerrar-sesiones --correo <correo>
  admin cerrar-sesiones --todas --confirmar`;

const correo = z.string().trim().toLowerCase().pipe(z.email().max(254));
const esquemaCrear = z.object({
  correo,
  nombre: z.string().trim().min(1).max(120),
});

async function main(argumentos: string[]): Promise<number> {
  let leidos;
  try {
    leidos = parseArgs({
      args: argumentos,
      allowPositionals: true,
      options: {
        correo: { type: 'string' },
        nombre: { type: 'string' },
        todas: { type: 'boolean' },
        confirmar: { type: 'boolean' },
      },
    });
  } catch {
    // Opción desconocida (p. ej. el `--rol` que ya no existe) o sin valor.
    console.error(USO);
    return 2;
  }
  const { positionals, values } = leidos;
  const [comando] = positionals;
  if (
    comando !== 'crear' &&
    comando !== 'restablecer' &&
    comando !== 'desbloquear' &&
    comando !== 'cerrar-sesiones'
  ) {
    console.error(USO);
    return 2;
  }
  // `--todas` solo va con cerrar-sesiones, y nunca junto con un correo.
  if (values.todas && (comando !== 'cerrar-sesiones' || values.correo !== undefined)) {
    console.error(USO);
    return 2;
  }
  // `--confirmar` solo con `--todas`, y `--todas` siempre con él: cierra también a los clientes.
  if (Boolean(values.confirmar) !== Boolean(values.todas)) {
    console.error(
      values.todas
        ? `--todas cierra las sesiones del panel y las de todos los clientes: agregue --confirmar.\n${USO}`
        : USO,
    );
    return 2;
  }
  let variables: NodeJS.ProcessEnv;
  try {
    // DATABASE_URL puede venir en un archivo (secretos de Docker, docs/03 §8 P4).
    variables = variablesConSecretos();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'No se pudieron leer los secretos.');
    return 2;
  }
  const url = z.url({ protocol: /^postgres(ql)?$/ }).safeParse(variables['DATABASE_URL']);
  if (!url.success) {
    console.error('Falta DATABASE_URL o no es de PostgreSQL.');
    return 2;
  }

  const prisma = crearClientePrisma(url.data, { maxConexiones: 1 });
  try {
    if (comando === 'crear') {
      const datos = esquemaCrear.safeParse(values);
      if (!datos.success) {
        console.error(
          `Datos inválidos (${datos.error.issues.map((i) => i.path.join('.')).join(', ')}).\n${USO}`,
        );
        return 2;
      }
      const { contrasena } = await prisma.$transaction((tx) => crearAdmin(tx, datos.data));
      console.info(`Cuenta del admin creada para ${datos.data.correo}.`);
      mostrarContrasena(contrasena);
      return 0;
    }
    if (comando === 'cerrar-sesiones' && values.todas) {
      const { sesionesAdmin, sesionesClientes } = await prisma.$transaction((tx) =>
        cerrarSesiones(tx, { todas: true }),
      );
      console.info(
        `Sesiones cerradas: ${sesionesAdmin} del panel y ${sesionesClientes} de clientes.`,
      );
      return 0;
    }
    const datos = correo.safeParse(values.correo);
    if (!datos.success) {
      console.error(`Correo inválido.\n${USO}`);
      return 2;
    }
    if (comando === 'cerrar-sesiones') {
      const { sesionesAdmin } = await prisma.$transaction((tx) =>
        cerrarSesiones(tx, { correo: datos.data }),
      );
      console.info(`${sesionesAdmin} sesión(es) cerrada(s). La contraseña y el TOTP no cambian.`);
      return 0;
    }
    if (comando === 'desbloquear') {
      const { intentosBorrados } = await prisma.$transaction((tx) =>
        desbloquearAdmin(tx, datos.data),
      );
      console.info(
        `Cuenta desbloqueada: ${intentosBorrados} fallo(s) del login borrado(s). La contraseña y el TOTP no cambian.`,
      );
      return 0;
    }
    const { contrasena, sesionesCerradas } = await prisma.$transaction((tx) =>
      restablecerAdmin(tx, datos.data),
    );
    console.info(
      `Cuenta restablecida: TOTP y códigos borrados, ${sesionesCerradas} sesión(es) cerrada(s).`,
    );
    mostrarContrasena(contrasena);
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

function mostrarContrasena(contrasena: string) {
  console.info(`\nContraseña temporal (se muestra una sola vez):\n\n  ${contrasena}\n`);
  console.info(
    'Sirve 24 h, solo para el primer ingreso: ahí se configura la app autenticadora, se cambia por una contraseña propia y se entregan 10 códigos de recuperación.',
  );
}

main(process.argv.slice(2)).then(
  (codigo) => process.exit(codigo),
  (error: unknown) => {
    // Un error propio se explica; uno de la BD puede traer la URL: solo su tipo.
    const mensaje =
      error instanceof ErrorDeConsola
        ? error.message
        : `Error inesperado (${error instanceof Error ? error.name : 'desconocido'}).`;
    console.error(`[admin] ${mensaje}`);
    process.exit(1);
  },
);
