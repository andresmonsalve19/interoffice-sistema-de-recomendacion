import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { sqlstateCrudo } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { Huellas } from './huellas.js';
import { HUELLAS } from './tokens.js';

export interface Regla {
  /** Nombre estable: va en la clave guardada. */
  nombre: string;
  max: number;
  ventanaMs: number;
  /** Lo que ve la persona al pasarse (sin datos: ni la IP ni el documento). */
  mensaje: string;
  /**
   * Llenarla no es un evento de seguridad (p. ej. «ya se auditó el aviso»): no se escribe la
   * advertencia que vigilan las alertas.
   */
  silenciosa?: boolean;
}

/**
 * El 429 de un límite. `regla` dice cuál se llenó; no la hay cuando la clave estaba ocupada por
 * muchas solicitudes a la vez (nadie excedió nada).
 */
export class ErrorLimite extends ErrorApi {
  constructor(
    mensaje: string,
    readonly regla?: string,
  ) {
    super(429, 'demasiados_intentos', mensaje);
  }
}

const MINUTO = 60_000;
const HORA = 60 * MINUTO;

/**
 * Límites de la identificación del cliente (docs/03 §2, §15 y §42). Los de identificar son los
 * de docs/03; los de registro, el total por documento, los de la contraseña y los del enlace para
 * cambiarla son provisionales (context/12 B32, B88 y B92).
 */
export const REGLAS = {
  identificarIp: {
    nombre: 'identificar-ip',
    max: 10,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiados intentos desde esta conexión. Espere unos minutos.',
  },
  /**
   * Por documento y conexión: así quien insiste con el documento de otro desde su conexión no
   * deja al dueño sin entrar desde la suya.
   */
  identificarDocumento: {
    nombre: 'identificar-documento-ip',
    max: 5,
    ventanaMs: HORA,
    mensaje: 'Demasiados intentos con ese documento. Intente más tarde.',
  },
  /** Por documento desde cualquier conexión: el techo para quien cambia de IP. */
  identificarDocumentoTotal: {
    nombre: 'identificar-documento',
    max: 20,
    ventanaMs: HORA,
    mensaje: 'Demasiados intentos con ese documento. Intente más tarde.',
  },
  registroIp: {
    nombre: 'registro-ip',
    max: 5,
    ventanaMs: HORA,
    mensaje: 'Demasiados registros desde esta conexión. Intente más tarde.',
  },
  /** Entrar con la contraseña o crearla, desde una conexión. */
  contrasenaIp: {
    nombre: 'contrasena-ip',
    max: 30,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiados intentos desde esta conexión. Espere unos minutos.',
  },
  /**
   * Contraseñas equivocadas de un cliente desde una conexión: quien adivina desde la suya no deja
   * al dueño sin entrar desde la de él.
   */
  contrasenaFallida: {
    nombre: 'contrasena-fallida-ip',
    max: 10,
    ventanaMs: HORA,
    mensaje:
      'Demasiadas contraseñas equivocadas. Intente en una hora o comuníquese con Interoffice.',
  },
  /**
   * Contraseñas equivocadas de un cliente en un día, desde cualquier conexión: el techo para
   * quien cambia de IP. El admin lo pone en cero desde el panel.
   */
  contrasenaFallidaTotal: {
    nombre: 'contrasena-fallida',
    max: 30,
    ventanaMs: 24 * HORA,
    mensaje:
      'Por seguridad, se bloqueó la entrada de este cliente por hoy. Intente mañana o ' +
      'comuníquese con Interoffice.',
  },
  /** Pedir el enlace para cambiar la contraseña, desde una conexión (ADR-038). */
  recuperarIp: {
    nombre: 'recuperar-ip',
    max: 5,
    ventanaMs: HORA,
    mensaje: 'Demasiadas solicitudes desde esta conexión. Intente más tarde.',
  },
  /**
   * Enlaces pedidos para un documento desde cualquier conexión, esté o no registrado: nadie llena
   * el correo de otro con enlaces, y la respuesta no dice si el documento existe.
   */
  recuperarDocumento: {
    nombre: 'recuperar-documento',
    max: 3,
    ventanaMs: HORA,
    mensaje:
      'Ya pedimos varios enlaces para ese documento. Revise su correo, también la carpeta de ' +
      'spam, o intente en una hora.',
  },
  /** Y al día: con el documento público (un NIT), nadie le manda más de 6 correos en 24 h. */
  recuperarDocumentoDia: {
    nombre: 'recuperar-documento-dia',
    max: 6,
    ventanaMs: 24 * HORA,
    mensaje:
      'Ya pedimos varios enlaces para ese documento hoy. Revise su correo, también la carpeta ' +
      'de spam, o escríbale a Interoffice.',
  },
  /** Revisar o usar un enlace, desde una conexión (ADR-038). */
  restablecerIp: {
    nombre: 'restablecer-ip',
    max: 20,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiados intentos desde esta conexión. Espere unos minutos.',
  },
  /**
   * La configuración pública de la web (ADR-042): cada página la pide al abrir. Generoso, para
   * una oficina detrás de una sola IP; frena a quien la pide sin parar.
   */
  configuracionIp: {
    nombre: 'configuracion-ip',
    max: 300,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas solicitudes desde esta conexión. Espere unos minutos.',
  },
  /** Los textos legales (ADR-051): los pide el registro, la autorización y la política. */
  textosLegalesIp: {
    nombre: 'textos-legales-ip',
    max: 300,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiadas solicitudes desde esta conexión. Espere unos minutos.',
  },
  /** Aceptar la autorización de datos (ADR-045): basta una vez; frena a quien la repite. */
  autorizacionSesion: {
    nombre: 'autorizacion-sesion',
    max: 5,
    ventanaMs: HORA,
    mensaje: 'Demasiados intentos. Espere unos minutos.',
  },
} as const satisfies Record<string, Regla>;

/** Las filas de más de un día se borran (ninguna ventana es más larga). */
const RETENCION_MS = 24 * HORA;

/** Una de cada tantas llamadas borra las filas viejas (sin job aparte). */
const PROBABILIDAD_LIMPIEZA = 0.01;

/**
 * Espera máxima por el bloqueo de una clave. Muchas solicitudes a la vez con la misma clave no
 * retienen todas las conexiones del pool: las que no lo obtienen a tiempo reciben 429.
 */
const ESPERA_BLOQUEO = '2s';

/** SQLSTATE de PostgreSQL cuando vence `lock_timeout`. */
const BLOQUEO_VENCIDO = '55P03';

export interface EstadoRegla {
  usados: number;
  maximo: number;
  llena: boolean;
  /** Cuándo deja de estar llena; nulo si no lo está. */
  hasta: Date | null;
}

export interface Entrada {
  regla: Regla;
  valor: string;
  /** Solo revisa que la regla no esté llena: este intento no cuenta. */
  soloRevisar?: boolean;
}

/**
 * Límite de intentos por ventana deslizante, en PostgreSQL (`RateLimitHit`): funciona igual
 * con varias instancias de la API y sobrevive a un reinicio. Cada clave lleva un HMAC del
 * valor (IP, documento o cliente), nunca el valor.
 */
@Injectable()
export class Limitador {
  private readonly registro = new Logger(Limitador.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(HUELLAS) private readonly huellas: Huellas,
  ) {}

  /**
   * Cuenta un intento en cada regla, o ninguno: si alguna ya llegó a su máximo, responde 429
   * con su mensaje y no anota nada (pasarse no alarga el bloqueo). Devuelve las filas anotadas,
   * para `liberar` las de un intento que no llegó a hacerse.
   */
  async consumir(entradas: readonly Entrada[]): Promise<string[]> {
    const ahora = this.reloj();
    const claves = entradas
      .map((e) => ({ ...e, clave: this.huellas.limite(e.regla.nombre, e.valor) }))
      // En orden: dos solicitudes con las mismas claves no se bloquean mutuamente.
      .sort((a, b) => (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));
    let resultado: { excedida: Regla } | { ids: string[] };
    try {
      resultado = await this.bd.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${ESPERA_BLOQUEO}'`);
        for (const { clave } of claves) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clave}, 0))`;
        }
        for (const { regla, clave } of claves) {
          const usados = await tx.rateLimitHit.count({
            where: { clave, createdAt: { gt: new Date(ahora - regla.ventanaMs) } },
          });
          if (usados >= regla.max) return { excedida: regla };
        }
        const anotadas = await tx.rateLimitHit.createManyAndReturn({
          data: claves
            .filter((c) => !c.soloRevisar)
            .map(({ clave }) => ({ clave, createdAt: new Date(ahora) })),
          select: { id: true },
        });
        return { ids: anotadas.map((fila) => fila.id) };
      });
    } catch (error) {
      if (sqlstateCrudo(error) !== BLOQUEO_VENCIDO) throw error;
      this.registro.warn('Límite: espera de bloqueo vencida');
      throw new ErrorLimite('Hay muchas solicitudes a la vez. Intente en unos segundos.');
    }
    if ('excedida' in resultado) {
      const { excedida } = resultado;
      // Evento de seguridad para las alertas (docs/03 §15): solo la regla, sin el valor.
      if (!excedida.silenciosa) this.registro.warn(`Límite alcanzado: ${excedida.nombre}`);
      throw new ErrorLimite(excedida.mensaje, excedida.nombre);
    }
    if (Math.random() < PROBABILIDAD_LIMPIEZA) await this.limpiar();
    return resultado.ids;
  }

  /**
   * Anota un uso en la regla para el valor, sin revisar el máximo (quien llama ya miró `estado`
   * en la misma transacción). Para topes que no responden 429 sino que dejan de guardar algo.
   */
  async anotar(
    regla: Regla,
    valor: string,
    bd: Pick<ClientePrisma, 'rateLimitHit'> = this.bd,
  ): Promise<void> {
    await bd.rateLimitHit.create({
      data: { clave: this.huellas.limite(regla.nombre, valor), createdAt: new Date(this.reloj()) },
    });
  }

  /** Devuelve los intentos de algo que no llegó a hacerse (p. ej. un correo que falló). */
  async liberar(ids: readonly string[]): Promise<void> {
    if (ids.length > 0) await this.bd.rateLimitHit.deleteMany({ where: { id: { in: [...ids] } } });
  }

  /**
   * Intentos que cuentan hoy en la regla para el valor y, si está llena, cuándo deja de estarlo
   * (cuando vence el intento que la mantiene en su máximo). No anota nada.
   */
  async estado(
    regla: Regla,
    valor: string,
    bd: Pick<ClientePrisma, 'rateLimitHit'> = this.bd,
  ): Promise<EstadoRegla> {
    const ahora = this.reloj();
    const filas = await bd.rateLimitHit.findMany({
      where: {
        clave: this.huellas.limite(regla.nombre, valor),
        createdAt: { gt: new Date(ahora - regla.ventanaMs) },
      },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    const usados = filas.length;
    const llave = usados >= regla.max ? filas[usados - regla.max] : undefined;
    return {
      usados,
      maximo: regla.max,
      llena: llave !== undefined,
      hasta: llave ? new Date(llave.createdAt.getTime() + regla.ventanaMs) : null,
    };
  }

  /**
   * Borra todos los intentos de la regla para el valor (el admin libera a un cliente), también
   * los vencidos que la limpieza no ha borrado. Devuelve cuántas filas borró. Recibe la
   * transacción de quien lo audita.
   */
  async reiniciar(
    regla: Regla,
    valor: string,
    bd: Pick<ClientePrisma, 'rateLimitHit'> = this.bd,
  ): Promise<number> {
    const { count } = await bd.rateLimitHit.deleteMany({
      where: { clave: this.huellas.limite(regla.nombre, valor) },
    });
    return count;
  }

  /** Borra las filas que ya no cuentan en ninguna ventana. */
  async limpiar(): Promise<number> {
    const { count } = await this.bd.rateLimitHit.deleteMany({
      where: { createdAt: { lt: new Date(this.reloj() - RETENCION_MS) } },
    });
    return count;
  }
}
