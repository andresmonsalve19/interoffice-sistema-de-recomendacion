import { registroEnBd } from './correos/registro.js';
import { crearClientePrisma } from '@interoffice/db';
import {
  cerrarErroresRemotos,
  iniciarErroresRemotos,
  reportarError,
} from '@interoffice/shared/errores-remotos';
import { CORREO_COMERCIAL } from '@interoffice/shared';
import { PgBoss } from 'pg-boss';
import { crearAvisoKuma } from './aviso-kuma.js';
import { enviadorAvisosSmtp, iniciarAlertasDeGasto } from './correos/alertas-gasto.js';
import { iniciarAvisoCopia } from './correos/aviso-copia.js';
import { iniciarCupoBrevo } from './correos/cupo-brevo.js';
import { iniciarPreciosReferencia } from './precios/referencia.js';
import { iniciarMonitorIa } from './monitoreo/ia.js';
import { iniciarSaludCorreos } from './correos/salud-correos.js';
import { enviadorSmtp, iniciarColaCotizaciones } from './correos/cotizaciones.js';
import { enviadorSolicitudesSmtp, iniciarColaSolicitudes } from './correos/solicitudes-asesor.js';
import { crearTransporte } from './correos/transporte.js';
import { leerEntornoCorreo } from './entorno.js';
import { iniciarRetencionConversaciones } from './retencion/conversaciones.js';

/**
 * Worker de trabajos en segundo plano: el envío de las cotizaciones por correo (tarea 6.3), las
 * solicitudes de «Contactar asesor» a los asesores (ADR-050), las
 * alertas del gasto de la IA a los admins (tarea 8.5) y el borrado de las conversaciones de más
 * de 90 días (ADR-037). La importación de Excel corre aparte
 * (`importaciones.ts`, ADR-009).
 */
const entorno = leerEntornoCorreo();
// El piloto (context/12 C3) puede desviar las respuestas; se avisa para no olvidarlo en producción.
// Sin la dirección: los logs no llevan correos.
if (entorno.CORREO_RESPUESTAS !== CORREO_COMERCIAL) {
  console.warn(
    '[worker] las respuestas a las cotizaciones no van a comercial (CORREO_RESPUESTAS).',
  );
}
// Sin la ficha: es la que deja marcar el monitor.
if (entorno.KUMA_PUSH_RETENCION_MALA) {
  console.warn(
    '[worker] KUMA_PUSH_RETENCION no es una URL de push de Kuma: el aviso del borrado queda apagado.',
  );
}
if (entorno.KUMA_PUSH_CORREOS_MALA) {
  console.warn(
    '[worker] KUMA_PUSH_CORREOS no es una URL de push de Kuma: el monitor del correo queda apagado.',
  );
}
if (entorno.KUMA_PUSH_IA_MALA) {
  console.warn(
    '[worker] KUMA_PUSH_IA no es una URL de push de Kuma: el monitor del chat queda apagado.',
  );
}
// Sentry (8.5, ADR-034): apagado sin SENTRY_DSN. VERSION_APP la pone la imagen (el commit).
iniciarErroresRemotos({
  dsn: entorno.SENTRY_DSN,
  servicio: 'worker',
  entorno: entorno.NODE_ENV,
  version: entorno.VERSION_APP,
});
const bd = crearClientePrisma(entorno.DATABASE_URL, { maxConexiones: 3 });
const transporte = crearTransporte(entorno);
const boss = new PgBoss({
  connectionString: entorno.DATABASE_URL,
  // El esquema lo crea infra/postgres/init/02-roles.sh, propiedad del rol de aplicación,
  // que no tiene CREATE sobre la base (mínimo privilegio).
  schema: 'pgboss',
  createSchema: false,
});

boss.on('error', (error: Error) => {
  console.error('[worker] error de pg-boss:', mensaje(error));
  reportarError(error, { origen: 'pg-boss' });
});

/**
 * Solo el tipo y el código: el mensaje de la BD o del SMTP puede traer la URL con credenciales
 * o el correo de un cliente.
 */
function mensaje(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}

// Cada correo que sale queda anotado por tipo para el tablero (ADR-044).
const registrar = registroEnBd(bd, (texto) => console.warn(texto));

try {
  await boss.start();
  await iniciarColaCotizaciones(
    boss,
    bd,
    enviadorSmtp(
      transporte,
      entorno.CORREO_REMITENTE,
      entorno.CORREO_RESPUESTAS,
      entorno.CORREO_RESPUESTAS === CORREO_COMERCIAL ? null : entorno.CORREO_RESPUESTAS,
      registrar,
    ),
    (texto) => console.info(texto),
  );
  // «Contactar asesor» (ADR-050): como las cotizaciones, sin esta cola el worker no arranca.
  await iniciarColaSolicitudes(
    boss,
    bd,
    enviadorSolicitudesSmtp(transporte, entorno.CORREO_REMITENTE, registrar),
    (texto) => console.info(texto),
  );
  // Las alertas son un aviso: si no arrancan, las cotizaciones siguen saliendo (revisión 8.5).
  await iniciarAlertasDeGasto(
    boss,
    bd,
    enviadorAvisosSmtp(transporte, entorno.CORREO_REMITENTE, registrar),
    (texto) => console.info(texto),
  ).catch((error: unknown) => {
    console.error('[worker] no se pudieron iniciar las alertas de gasto:', mensaje(error));
    reportarError(error, { origen: 'alertas-gasto' });
  });
  // Igual que las alertas: un aviso que no arranca no detiene las cotizaciones.
  await iniciarAvisoCopia(
    boss,
    bd,
    enviadorAvisosSmtp(transporte, entorno.CORREO_REMITENTE, registrar),
    (texto) => console.info(texto),
  ).catch((error: unknown) => {
    console.error('[worker] no se pudo iniciar el aviso de la copia:', mensaje(error));
    reportarError(error, { origen: 'aviso-copia' });
  });
  // La retención de las conversaciones (90 días, ADR-037): si no arranca, el cliente igual deja
  // de verlas a los 90 días; se avisa para arreglarlo.
  await iniciarRetencionConversaciones(
    boss,
    bd,
    (texto) => console.info(texto),
    // Kuma (docs/05 §9): apagado sin KUMA_PUSH_RETENCION.
    crearAvisoKuma({
      ficha: entorno.KUMA_PUSH_RETENCION,
      base: entorno.KUMA_URL,
      log: (texto) => console.warn(texto),
    }),
  ).catch((error: unknown) => {
    console.error('[worker] no se pudo iniciar la retención de conversaciones:', mensaje(error));
    reportarError(error, { origen: 'retencion-conversaciones' });
  });
  // El cupo de Brevo es un dato del tablero: si no arranca, el correo sigue saliendo.
  if (entorno.BREVO_API_KEY_MALA) {
    console.warn('[worker] la clave de Brevo no tiene el formato esperado: no se lee el cupo.');
  }
  await iniciarCupoBrevo(
    boss,
    bd,
    entorno.BREVO_API_KEY,
    enviadorAvisosSmtp(transporte, entorno.CORREO_REMITENTE, registrar),
    (texto) => console.info(texto),
  ).catch((error: unknown) => {
    console.error('[worker] no se pudo iniciar la lectura del cupo de Brevo:', mensaje(error));
    reportarError(error, { origen: 'cupo-brevo' });
  });
  // Los precios de referencia solo sugieren (ADR-048): si no arrancan, nada más se detiene.
  await iniciarPreciosReferencia(boss, bd, (texto) => console.info(texto)).catch(
    (error: unknown) => {
      console.error('[worker] no se pudo iniciar la lectura de precios:', mensaje(error));
      reportarError(error, { origen: 'precios-referencia' });
    },
  );
  // El monitor del correo en Kuma (ADR-049): si no arranca, el correo sigue saliendo.
  await iniciarSaludCorreos(
    boss,
    bd,
    () => transporte.verify(),
    entorno.KUMA_PUSH_CORREOS
      ? crearAvisoKuma({
          ficha: entorno.KUMA_PUSH_CORREOS,
          base: entorno.KUMA_URL,
          log: (texto) => console.warn(texto),
        })
      : null,
    (texto) => console.warn(texto),
  ).catch((error: unknown) => {
    console.error('[worker] no se pudo iniciar el monitor del correo:', mensaje(error));
    reportarError(error, { origen: 'salud-correos' });
  });
  // El monitor del chat (ADR-049): lo revisa la API y el worker se lo pasa a Kuma.
  await iniciarMonitorIa(
    boss,
    entorno.KUMA_PUSH_IA
      ? crearAvisoKuma({
          ficha: entorno.KUMA_PUSH_IA,
          base: entorno.KUMA_URL,
          log: (texto) => console.warn(texto),
        })
      : null,
    (texto) => console.warn(texto),
  ).catch((error: unknown) => {
    console.error('[worker] no se pudo iniciar el monitor del chat:', mensaje(error));
    reportarError(error, { origen: 'monitor-ia' });
  });
  console.info('[worker] pg-boss iniciado; esperando trabajos.');
} catch (error) {
  console.error('[worker] no se pudo iniciar pg-boss:', mensaje(error));
  reportarError(error, { origen: 'arranque' });
  await cerrarErroresRemotos();
  process.exit(1);
}

let deteniendo = false;
async function detener(senal: string): Promise<void> {
  if (deteniendo) return;
  deteniendo = true;
  console.info(`[worker] ${senal} recibida; deteniendo con gracia…`);
  try {
    // Un envío en curso (PDF y SMTP, con topes de 30 s) termina antes de salir.
    await boss.stop({ graceful: true, timeout: 45_000 });
    transporte.close();
    await bd.$disconnect();
    await cerrarErroresRemotos();
    process.exit(0);
  } catch (error) {
    console.error('[worker] error al detener pg-boss:', mensaje(error));
    reportarError(error, { origen: 'detener' });
    await cerrarErroresRemotos();
    process.exit(1);
  }
}

for (const senal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(senal, () => void detener(senal));
}
