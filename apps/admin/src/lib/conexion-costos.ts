/**
 * La guía para conectar la lectura del gasto real de cada proveedor desde el panel (ADR-047). Un
 * proveedor nuevo agrega aquí su guía (y su lector en `apps/worker/src/costos/lectores.ts`).
 *
 * La validación de verdad la hace la API (`packages/shared/src/conexion-costos.ts`); aquí solo se
 * avisa lo más común antes de pedir confirmar la identidad.
 */
import type { Proveedor } from './ia';

export interface PasoGuia {
  texto: string;
  enlace?: { url: string; texto: string };
}

export interface GuiaConexion {
  pasos: PasoGuia[];
  /** Cómo empieza la clave que sirve (OpenAI y Anthropic). */
  prefijo: string | null;
  etiquetaCampo: string;
  ayudaCampo: string;
  /** Google: el archivo JSON entero y la tabla de BigQuery. */
  conTabla: boolean;
  nota: string;
}

export const GUIAS: Record<Proveedor, GuiaConexion> = {
  OPENAI: {
    pasos: [
      {
        texto:
          'Entre a la consola de OpenAI con la cuenta dueña de la organización: solo el dueño puede crear estas claves.',
        enlace: {
          url: 'https://platform.openai.com/settings/organization/admin-keys',
          texto: 'Abrir las claves de administrador de OpenAI',
        },
      },
      {
        texto:
          'En Settings → Organization → Admin keys, presione «Create new admin key» y póngale un nombre que la identifique, por ejemplo «Interoffice gasto».',
      },
      { texto: 'Copie la clave. Empieza por sk-admin- y OpenAI la muestra una sola vez.' },
      {
        texto: 'Péguela abajo y presione «Conectar». El panel le pedirá confirmar su identidad.',
      },
    ],
    prefijo: 'sk-admin-',
    etiquetaCampo: 'Clave de administrador de OpenAI',
    ayudaCampo: 'Empieza por sk-admin-. La clave normal de la API (sk-proj-…) no sirve para esto.',
    conTabla: false,
    nota: 'Esta clave puede administrar la organización de OpenAI, no solo leer el gasto. Aquí se guarda cifrada y solo la abre el lector del gasto, que solo puede hablar con OpenAI. No la mande por chat ni por correo.',
  },
  ANTHROPIC: {
    pasos: [
      {
        texto:
          'Entre a la consola de Anthropic con una cuenta que tenga el rol de administrador de la organización.',
        enlace: {
          url: 'https://console.anthropic.com/settings/admin-keys',
          texto: 'Abrir las claves de administrador de Anthropic',
        },
      },
      {
        texto:
          'En Settings → Admin keys, cree una clave nueva con un nombre como «Interoffice gasto».',
      },
      { texto: 'Cópiela. Empieza por sk-ant-admin y la consola la muestra una sola vez.' },
      {
        texto: 'Péguela abajo y presione «Conectar». El panel le pedirá confirmar su identidad.',
      },
    ],
    prefijo: 'sk-ant-admin',
    etiquetaCampo: 'Clave de administrador de Anthropic',
    ayudaCampo:
      'Empieza por sk-ant-admin. La clave normal de la API (sk-ant-api…) no sirve para esto.',
    conTabla: false,
    nota: 'Esta clave puede administrar la organización de Anthropic, no solo leer el gasto. Aquí se guarda cifrada y solo la abre el lector del gasto, que solo puede hablar con Anthropic. No la mande por chat ni por correo.',
  },
  GOOGLE: {
    pasos: [
      {
        texto:
          'Active la exportación de la facturación a BigQuery: en Facturación → Exportación de la facturación → BigQuery, active «Costo de uso estándar» y elija un conjunto de datos. Solo trae datos desde ese día, y la primera tabla puede tardar unas horas en aparecer.',
        enlace: {
          url: 'https://console.cloud.google.com/billing/export',
          texto: 'Abrir la exportación de la facturación',
        },
      },
      {
        texto: 'Cree una cuenta de servicio y dele en el proyecto solo el rol «BigQuery Job User».',
        enlace: {
          url: 'https://console.cloud.google.com/iam-admin/serviceaccounts',
          texto: 'Abrir las cuentas de servicio',
        },
      },
      {
        texto:
          'En BigQuery, comparta solo el conjunto de datos de la exportación con esa cuenta, con el rol «BigQuery Data Viewer».',
      },
      {
        texto:
          'En la cuenta de servicio, entre a Claves → Agregar clave → JSON. Se descarga un archivo .json.',
      },
      {
        texto:
          'Abra ese archivo con el Bloc de notas, copie todo su contenido y péguelo abajo. Después borre el archivo de Descargas y vacíe la papelera.',
      },
      {
        texto:
          'Escriba el nombre de la tabla tal como lo muestra BigQuery (proyecto.conjunto.gcp_billing_export_v1_…) y presione «Conectar».',
      },
    ],
    prefijo: null,
    etiquetaCampo: 'Contenido del archivo .json de la cuenta de servicio',
    ayudaCampo: 'Todo el texto, desde la primera { hasta la última }.',
    conTabla: true,
    nota: 'La cuenta de servicio solo puede leer la tabla de la facturación. Aquí se guarda cifrada y solo la abre el lector del gasto, que solo puede hablar con Google.',
  },
};

/** El aviso rápido antes de enviar, o `null` (la API revisa todo de nuevo). */
export function problemaRapido(proveedor: Proveedor, texto: string, tabla: string): string | null {
  const limpio = texto.trim();
  if (!limpio)
    return GUIAS[proveedor].conTabla ? 'Pegue el contenido del archivo.' : 'Pegue la clave.';
  const prefijo = GUIAS[proveedor].prefijo;
  if (prefijo && !limpio.startsWith(prefijo)) {
    return `Esa no es una clave de administrador. La que sirve empieza por ${prefijo}`;
  }
  if (GUIAS[proveedor].conTabla && !tabla.trim()) return 'Escriba el nombre de la tabla.';
  return null;
}

/** Qué quiere decir el error de la última lectura, en palabras del admin. */
export function textoDelError(tipo: string): string {
  if (tipo === 'HTTP_401' || tipo === 'HTTP_403') {
    return 'El proveedor rechazó la clave. Revise que sea de administrador y que siga activa, y péguela de nuevo.';
  }
  if (tipo === 'HTTP_429')
    return 'El proveedor pidió esperar. Se intenta de nuevo en la próxima lectura.';
  if (/^HTTP_5\d\d$/.test(tipo)) return 'El proveedor tuvo una falla. Se intenta de nuevo solo.';
  if (tipo === 'CredencialIlegible') {
    return 'No se pudo abrir la clave guardada (cambió la llave del servidor). Péguela de nuevo.';
  }
  if (tipo === 'TablaInvalida')
    return 'El nombre de la tabla no sirve. Conéctelo de nuevo con el nombre correcto.';
  if (tipo === 'CuentaInvalida')
    return 'El archivo de la cuenta de servicio no sirve. Péguelo de nuevo.';
  if (tipo === 'LecturaIncompleta') {
    return 'El proveedor todavía no tiene todos los días. Se intenta de nuevo solo.';
  }
  return `Falló la lectura (${tipo}). Se intenta de nuevo solo; si sigue, revise la clave.`;
}
