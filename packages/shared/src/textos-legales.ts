/**
 * Los textos legales que edita el panel (Configuración → Clientes y acceso, ADR-051): la
 * autorización de datos, la casilla del seguimiento comercial y la política de tratamiento.
 *
 * Cada cambio es una versión nueva en la tabla `TextoLegal`, que no se modifica ni se borra: es la
 * prueba del texto que aceptó cada cliente. Sin filas rigen los originales de aquí.
 */
import {
  TEXTO_HABEAS_DATA,
  TEXTO_SEGUIMIENTO,
  VERSION_HABEAS_DATA,
  VERSION_SEGUIMIENTO,
  VERSIONES_HABEAS_DATA_ANTERIORES,
} from './identificacion.js';

export const TIPOS_TEXTO_LEGAL = ['AUTORIZACION', 'SEGUIMIENTO', 'POLITICA'] as const;
export type TipoTextoLegal = (typeof TIPOS_TEXTO_LEGAL)[number];

export interface TextoLegalVigente {
  version: string;
  texto: string;
}

/** Donde la política dice desde cuándo rige: la fecha sale de su versión. */
export const MARCA_VIGENCIA = '{vigente_desde}';

/**
 * La versión de la política que trae el sistema. La del 2026-12-17 (ADR-045) decía que una
 * autorización nueva se acepta otra vez; desde el ADR-051 solo la aceptan los clientes nuevos.
 */
export const VERSION_POLITICA_DATOS = '2026-12-21';

/**
 * Política de tratamiento de datos personales (Ley 1581 de 2012; Decreto 1074 de 2015, art.
 * 2.2.2.25.3.1). Un título por línea con `## `, viñetas con `- ` y negrita con `**`. Conviene que
 * la revise un abogado (context/12 B5).
 */
export const TEXTO_POLITICA_DATOS = `## 1. Quién es el responsable

Comercializadora Interoffice S.A.S. («Interoffice»), NIT 901.735.027-1, con domicilio en la Calle 77 #73-20 de Barranquilla, Colombia. Correo: comercial@interoffice.com.co. Teléfonos: 313 529 34 49 y 314 594 89 23.

## 2. A qué datos aplica

A los datos de las personas y empresas que usan el asesor virtual de Interoffice:

- tipo y número de documento, nombre o razón social y correo electrónico;
- la contraseña, guardada de forma que nadie la puede leer;
- lo que escriben al asesor, las calificaciones y comentarios sobre sus respuestas y lo que buscan sin encontrar;
- los productos que agregan o quitan de su cotización, las cotizaciones que piden y si piden hablar con un asesor;
- una huella cifrada de la conexión, que sirve para limitar los intentos.

No se piden datos sensibles.

## 3. Para qué se usan

- Identificar al cliente y mostrarle los precios de la lista que le corresponde.
- Atender sus consultas con el asesor virtual y enviarle por correo las cotizaciones que pida.
- Enviarle avisos de su cuenta, como la creación o el cambio de su contraseña.
- Analizar de forma estadística cómo se usa el asesor, para mejorar la atención y el catálogo.
- Revisar la calidad de las respuestas del asesor virtual.
- Solo si el cliente lo acepta aparte: que el área comercial lo contacte por correo electrónico, o por WhatsApp al número que le haya dado, sobre sus cotizaciones, los productos que dejó en su cotización o su solicitud de hablar con un asesor, viendo con su nombre lo que hizo en el asesor. Este permiso es opcional y se puede retirar en cualquier momento escribiendo a comercial@interoffice.com.co.

## 4. Cómo se protegen

- La conexión con el sitio va cifrada.
- Las contraseñas se guardan transformadas, de forma que no se pueden leer.
- Solo entra al panel de administración el personal autorizado, con contraseña y un segundo código.
- Las lecturas de las conversaciones y de las listas de clientes desde el panel quedan registradas.

## 5. Proveedores y transferencia internacional

Interoffice se apoya en proveedores que tratan los datos solo bajo sus instrucciones. Todos están fuera de Colombia:

- Hostinger (Estados Unidos), donde funciona el servidor del sistema.
- Backblaze (Estados Unidos), que guarda las copias de seguridad cifradas.
- Cloudflare (Estados Unidos), que protege el sitio.
- Brevo (Francia), que envía los correos.
- OpenAI, Anthropic y Google (Estados Unidos), cuyos servicios de inteligencia artificial procesan lo que el cliente escribe al asesor. Antes de enviárselo, el sistema oculta los correos y los números de documento que reconoce.

Al aceptar la autorización, el cliente autoriza el envío de sus datos a estos proveedores.

## 6. Cuánto tiempo se guardan

- Las conversaciones con el asesor se borran a los 90 días de creadas.
- El registro de los cambios de la cotización, de las solicitudes de asesor y de lo que se buscó sin encontrar, y la huella de la conexión, a los 90 días.
- Los datos de la cuenta y las cotizaciones se guardan mientras el cliente tenga su cuenta. Si pide suprimirlos, se borran sus datos y las cotizaciones quedan sin ellos, solo con sus cifras.
- Las copias de seguridad cifradas guardan lo anterior hasta unos 6 meses más. Lo borrado sale de ellas cuando vencen.

## 7. Derechos de los titulares

Quien es dueño de los datos puede:

- conocer, actualizar y rectificar sus datos;
- pedir prueba de la autorización que dio;
- saber cómo se han usado sus datos;
- revocar la autorización o pedir que se supriman sus datos, cuando no haya un deber legal o contractual de conservarlos;
- consultar gratis sus datos;
- presentar quejas ante la Superintendencia de Industria y Comercio, después de hacer la consulta o el reclamo ante Interoffice.

## 8. Cómo ejercerlos

El área comercial de Interoffice atiende las consultas y los reclamos en comercial@interoffice.com.co. Escriba su nombre, su documento, lo que pide y cómo le respondemos.

- **Consultas:** se responden en máximo 10 días hábiles desde que llegan. Si no se puede en ese plazo, se le avisa el motivo y se responde en máximo 5 días hábiles más.
- **Reclamos** (corregir, actualizar o suprimir datos, o revocar la autorización): se responden en máximo 15 días hábiles desde que llegan completos. Si no se puede en ese plazo, se le avisa el motivo y se responde en máximo 8 días hábiles más. Si falta información, se le pide dentro de los 5 días hábiles siguientes; si pasan 2 meses sin recibirla, se entiende que desistió del reclamo.

## 9. Prueba de la autorización

El sistema guarda la fecha y la versión del texto que cada cliente aceptó, y aparte, si aceptó el seguimiento comercial.

## 10. Vigencia

Esta política rige desde el ${MARCA_VIGENCIA}. Los datos se tratan mientras sigan sirviendo a las finalidades de arriba y en los plazos del punto 6. Los cambios se publican en esta página con su fecha.`;

export interface DefinicionTextoLegal {
  nombre: string;
  min: number;
  max: number;
  original: TextoLegalVigente;
}

export const TEXTOS_LEGALES: Readonly<Record<TipoTextoLegal, DefinicionTextoLegal>> = {
  AUTORIZACION: {
    nombre: 'Autorización de datos',
    min: 200,
    max: 20_000,
    original: { version: VERSION_HABEAS_DATA, texto: TEXTO_HABEAS_DATA },
  },
  SEGUIMIENTO: {
    nombre: 'Seguimiento comercial',
    min: 40,
    max: 2_000,
    original: { version: VERSION_SEGUIMIENTO, texto: TEXTO_SEGUIMIENTO },
  },
  POLITICA: {
    nombre: 'Política de tratamiento de datos',
    min: 200,
    max: 40_000,
    original: { version: VERSION_POLITICA_DATOS, texto: TEXTO_POLITICA_DATOS },
  },
};

/** Saltos de línea y espacios al final iguales en todos lados: así «sin cambios» es comparable. */
export function normalizarTextoLegal(texto: string): string {
  return texto
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((linea) => linea.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * La versión de un texto que se guarda hoy: `2026-12-21` y, si ese día ya hubo otra,
 * `2026-12-21.2`. `usadas` trae todas las del mismo tipo, con la original.
 */
export function versionNueva(dia: string, usadas: readonly string[]): string {
  if (!usadas.includes(dia)) return dia;
  let n = 2;
  while (usadas.includes(`${dia}.${n}`)) n += 1;
  return `${dia}.${n}`;
}

/** El día de una versión, `AAAA-MM-DD`. */
export function diaDeVersion(version: string): string {
  return version.slice(0, 10);
}

/**
 * ¿El cliente ya aceptó una autorización que sirve? Decisión del usuario (2026-12-21, ADR-051):
 * un texto nuevo lo aceptan solo los clientes nuevos; los demás conservan el que aceptaron. El
 * borrador de antes de la 0.23 no cuenta: no nombraba al responsable ni a los proveedores.
 */
export function autorizacionAceptada(version: string | null): boolean {
  return (
    version !== null && !(VERSIONES_HABEAS_DATA_ANTERIORES as readonly string[]).includes(version)
  );
}
