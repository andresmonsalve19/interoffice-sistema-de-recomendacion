import { type Agente, errorDeModelo, esProveedor, type Proveedor } from './ia';

/** Lo que responde `GET /admin-api/ia/gasto` (y cada `event: resumen` del flujo). */
export interface Totales {
  costoUsd: number;
  llamadas: number;
  tokensIn: number;
  tokensOut: number;
}

export type AccionTope = 'DEGRADAR' | 'BLOQUEAR';
export const ACCIONES_TOPE: readonly AccionTope[] = ['DEGRADAR', 'BLOQUEAR'];

/**
 * Qué hace la IA cuando el gasto del mes llega al tope: «modelo barato o bloqueo» (docs/03 §1).
 * Lo aplica el gateway (tarea 5.5, ADR-020): `DEGRADAR` sin modelo económico también la detiene.
 */
export const NOMBRE_ACCION: Record<AccionTope, string> = {
  DEGRADAR: 'Seguir con un modelo más económico',
  BLOQUEAR: 'Detener la IA',
};

/** La misma acción en medio de una frase (sin pasar «IA» a minúsculas). */
export const ACCION_EN_FRASE: Record<AccionTope, string> = {
  DEGRADAR: 'seguir con un modelo más económico',
  BLOQUEAR: 'detener la IA',
};

export type EstadoConversacion = 'ACTIVA' | 'CERRADA' | 'ESCALADA';
export const NOMBRE_ESTADO_CONVERSACION: Record<EstadoConversacion, string> = {
  ACTIVA: 'Activa',
  CERRADA: 'Cerrada',
  ESCALADA: 'Escalada',
};

export interface ModeloEconomico {
  proveedor: Proveedor;
  modelo: string;
}

export interface Presupuesto {
  topeMensualUsd: number;
  alertasPct: number[];
  accionAlTope: AccionTope;
  /** El modelo de `DEGRADAR`, o `null`. */
  economico: ModeloEconomico | null;
  updatedAt: string;
}

/**
 * Lo que hace la IA al tope, en medio de una frase, con el modelo económico si lo hay. Sin él,
 * `DEGRADAR` también la detiene: el gateway no elige un modelo por su cuenta.
 */
export function accionEnFrase(presupuesto: Pick<Presupuesto, 'accionAlTope' | 'economico'>) {
  if (presupuesto.accionAlTope === 'BLOQUEAR') return ACCION_EN_FRASE.BLOQUEAR;
  if (!presupuesto.economico) return 'detener la IA, porque falta elegir el modelo económico';
  return `seguir con el modelo económico ${presupuesto.economico.modelo} hasta el doble del tope, y ahí detener la IA`;
}

/** Un modelo en uso sin precio registrado. */
export interface ModeloSinPrecio {
  proveedor: string;
  modelo: string;
}

export interface ResumenGasto {
  generadoAt: string;
  zonaHoraria: string;
  /** `AAAA-MM-DD` y `AAAA-MM` en la hora de Colombia. */
  dia: string;
  mes: string;
  diasDelMes: number;
  /** Fracción del mes que ya pasó (de 0 a 1). */
  transcurridoMes: number;
  /**
   * Los modelos en uso sin precio en la pestaña Precios: sus llamadas se guardan con costo 0 y
   * las cifras calculadas no las cuentan.
   */
  sinPrecio: ModeloSinPrecio[];
  hoy: Totales;
  totalMes: Totales;
  /** Gasto del mes a este ritmo; `null` el primer día (muy poco para proyectar). */
  proyeccionMesUsd: number | null;
  hoyPorAgente: { agente: Agente; costoUsd: number }[];
  /** El periodo elegido (sin elegir: este mes hasta hoy, comparado con el mes anterior). */
  periodo: {
    desde: string;
    hasta: string;
    total: Totales;
    /** Solo los días con gasto. */
    porDia: { dia: string; costoUsd: number }[];
    porAgente: ({ agente: Agente } & Totales)[];
    porModelo: ({ proveedor: string; modelo: string } & Totales)[];
    conversaciones: {
      cantidad: number;
      promedioUsd: number | null;
      sinConversacionUsd: number;
      mayores: ({
        id: string;
        inicio: string | null;
        estado: EstadoConversacion | null;
      } & Totales)[];
    };
    anterior: { desde: string; hasta: string; total: Totales } | null;
  };
  presupuesto:
    | (Presupuesto & {
        usadoPct: number;
        alertasAlcanzadas: number[];
        /** El gasto llegó al tope (sin redondear: `usadoPct` puede dar 100 antes de llegar). */
        topeAlcanzado: boolean;
        /** Por qué el modelo económico no serviría hoy (sin clave o sin precio), o `null`. */
        problemaEconomico: string | null;
      })
    | null;
}

/** Límites del presupuesto: los mismos que valida la API. */
export const MAX_TOPE_USD = 100_000;
export const MAX_ALERTAS = 5;
/** Umbrales que propone el formulario la primera vez (docs/03: avisos al 50, 80 y 100 %). */
export const ALERTAS_SUGERIDAS = [50, 80, 100] as const;

const USD = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const USD_FINO = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const ENTERO = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const DOS_DECIMALES = new Intl.NumberFormat('es-CO', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const PORCENTAJE = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 });

/**
 * Dólares como en Colombia (`US$ 1.234,50`). Bajo un dólar se muestran hasta 4 decimales: una
 * llamada cuesta centavos de centavo y redondearla a `US$ 0,00` escondería el gasto.
 */
export function usd(valor: number): string {
  return (Math.abs(valor) < 1 ? USD_FINO : USD).format(valor);
}

/**
 * Dólares con 2 decimales fijos, como el diseño del gasto (PanelGasto). Un gasto mayor que cero
 * pero menor que un centavo dice «< US$ 0,01»: redondearlo a «US$ 0,00» lo escondería.
 */
export function dolares(valor: number): string {
  if (valor > 0 && valor < 0.01) return `< ${USD.format(0.01)}`;
  return USD.format(valor);
}

export function entero(valor: number): string {
  return ENTERO.format(valor);
}

export function porcentaje(valor: number): string {
  return `${PORCENTAJE.format(valor)} %`;
}

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** `2031-05` → «mayo de 2031». */
export function nombreMes(mes: string): string {
  const [anio, numero] = mes.split('-');
  const nombre = MESES[Number(numero) - 1];
  return nombre && anio ? `${nombre} de ${anio}` : mes;
}

/** `2031-05-15` → «15 de mayo». */
export function nombreDia(dia: string): string {
  const [, numero, fecha] = dia.split('-');
  const nombre = MESES[Number(numero) - 1];
  return nombre && fecha ? `${Number(fecha)} de ${nombre}` : dia;
}

export type NivelPresupuesto = 'normal' | 'alerta' | 'tope';

/** Cómo se muestra el medidor: el tope es lo más grave; una alerta alcanzada, aviso. */
export function nivelPresupuesto(
  presupuesto: Pick<
    NonNullable<ResumenGasto['presupuesto']>,
    'topeAlcanzado' | 'alertasAlcanzadas'
  >,
): NivelPresupuesto {
  if (presupuesto.topeAlcanzado) return 'tope';
  return presupuesto.alertasAlcanzadas.length > 0 ? 'alerta' : 'normal';
}

/** Los campos llevan el nombre de la API, para poner junto a cada uno el error que devuelva. */
export interface ValoresPresupuesto {
  topeMensualUsd: string;
  alertasPct: string;
  accionAlTope: AccionTope | '';
  /** Vacío: sin modelo económico. */
  proveedorEconomico: string;
  modeloEconomico: string;
}

export type DatosPresupuesto = Omit<Presupuesto, 'updatedAt'>;

export type ErroresPresupuesto = Partial<Record<keyof ValoresPresupuesto, string>>;

/**
 * Valida el formulario del presupuesto como la API: tope de 1 a 100 000 dólares con hasta 2
 * decimales (acepta coma o punto decimal, sin separador de miles), y de 1 a 5 umbrales enteros
 * del 1 al 100, separados por comas.
 */
export function validarPresupuesto(
  valores: ValoresPresupuesto,
): { datos: DatosPresupuesto } | { errores: ErroresPresupuesto } {
  const errores: ErroresPresupuesto = {};
  const textoTope = valores.topeMensualUsd.trim().replace(',', '.');
  const tope = Number(textoTope);
  if (!/^\d+(\.\d{1,2})?$/.test(textoTope)) {
    errores.topeMensualUsd =
      'Escriba el tope en dólares, con hasta 2 decimales y sin puntos de miles.';
  } else if (tope < 1 || tope > MAX_TOPE_USD) {
    errores.topeMensualUsd = `El tope va de US$ 1 a US$ ${entero(MAX_TOPE_USD)}.`;
  }

  const partes = valores.alertasPct
    .split(/[,;\s]+/)
    .map((parte) => parte.replace('%', '').trim())
    .filter((parte) => parte !== '');
  const alertas = partes.map(Number);
  if (partes.length === 0) {
    errores.alertasPct = 'Escriba al menos un porcentaje de alerta.';
  } else if (
    partes.some((parte) => !/^\d{1,3}$/.test(parte)) ||
    alertas.some((a) => a < 1 || a > 100)
  ) {
    errores.alertasPct = 'Cada alerta es un número entero del 1 al 100.';
  } else if (new Set(alertas).size !== alertas.length) {
    errores.alertasPct = 'No repita un porcentaje.';
  } else if (alertas.length > MAX_ALERTAS) {
    errores.alertasPct = `Escriba como mucho ${MAX_ALERTAS} alertas.`;
  }

  if (valores.accionAlTope === '') errores.accionAlTope = 'Elija qué hace la IA al llegar al tope.';

  const modeloEconomico = valores.modeloEconomico.trim();
  if (valores.proveedorEconomico === '') {
    if (modeloEconomico) {
      errores.proveedorEconomico = 'Elija el proveedor del modelo económico, o borre el modelo.';
    }
  } else if (!esProveedor(valores.proveedorEconomico)) {
    errores.proveedorEconomico = 'Elija el proveedor del modelo económico.';
  } else {
    const error = errorDeModelo(valores.proveedorEconomico, modeloEconomico);
    if (error) errores.modeloEconomico = error;
  }

  if (Object.keys(errores).length > 0 || valores.accionAlTope === '') return { errores };
  return {
    datos: {
      topeMensualUsd: tope,
      alertasPct: [...alertas].sort((a, b) => a - b),
      accionAlTope: valores.accionAlTope,
      economico: esProveedor(valores.proveedorEconomico)
        ? { proveedor: valores.proveedorEconomico, modelo: modeloEconomico }
        : null,
    },
  };
}

/** Un evento del flujo SSE ya separado: su nombre (o `message`) y su texto de datos. */
export interface EventoSse {
  evento: string;
  datos: string;
}

/**
 * Lector incremental de `text/event-stream` (WHATWG HTML §9.2): recibe trozos de texto en
 * cualquier corte y devuelve los eventos completos. Los comentarios (`: latido`) y `retry` no
 * producen eventos. Se usa con `fetch` y no con `EventSource`, que no deja ver el estado HTTP
 * (un 401 o un 429) ni cancelar con una señal.
 */
export class LectorSse {
  private pendiente = '';
  private evento = '';
  private datos: string[] = [];
  /** Lo que suman las líneas `data:` del evento en curso (cuenta para el tope). */
  private largoDatos = 0;

  /** Tope de lo que se guarda sin terminar: una línea sin fin no llena la memoria. */
  static readonly MAX_PENDIENTE = 1024 * 1024;

  agregar(trozo: string): EventoSse[] {
    this.pendiente += trozo;
    const eventos: EventoSse[] = [];
    let corte = this.siguienteFin();
    while (corte !== null) {
      const linea = this.pendiente.slice(0, corte.indice);
      this.pendiente = this.pendiente.slice(corte.indice + corte.largo);
      const evento = this.procesar(linea);
      if (evento) eventos.push(evento);
      corte = this.siguienteFin();
    }
    if (this.pendiente.length + this.largoDatos > LectorSse.MAX_PENDIENTE) {
      throw new Error('El flujo mandó una línea demasiado larga.');
    }
    return eventos;
  }

  private siguienteFin(): { indice: number; largo: number } | null {
    const indice = this.pendiente.search(/\r\n|\r|\n/);
    if (indice === -1) return null;
    // Un `\r` al final del trozo puede ser la mitad de un `\r\n`: se espera al siguiente.
    if (this.pendiente[indice] === '\r' && indice === this.pendiente.length - 1) return null;
    return { indice, largo: this.pendiente.startsWith('\r\n', indice) ? 2 : 1 };
  }

  private procesar(linea: string): EventoSse | null {
    if (linea === '') {
      const evento =
        this.datos.length > 0
          ? { evento: this.evento || 'message', datos: this.datos.join('\n') }
          : null;
      this.evento = '';
      this.datos = [];
      this.largoDatos = 0;
      return evento;
    }
    if (linea.startsWith(':')) return null;
    const dosPuntos = linea.indexOf(':');
    const campo = dosPuntos === -1 ? linea : linea.slice(0, dosPuntos);
    let valor = dosPuntos === -1 ? '' : linea.slice(dosPuntos + 1);
    if (valor.startsWith(' ')) valor = valor.slice(1);
    if (campo === 'event') this.evento = valor;
    else if (campo === 'data') {
      this.datos.push(valor);
      this.largoDatos += valor.length + 1;
    }
    return null;
  }
}

/** Espera antes de reconectar el flujo tras un corte: 2, 4, 8… hasta 60 s. */
export function esperaReconexion(intento: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, intento));
}

/** Lo que cobró cada proveedor en su cuenta en el periodo (ADR-046), de `ia/gasto/proveedores`. */
export interface GastoProveedores {
  desde: string;
  hasta: string;
  /** Si el servidor ya tiene la llave para guardar las claves del gasto real (ADR-047). */
  puedeConectar: boolean;
  proveedores: {
    proveedor: string;
    /** La credencial pegada en el panel: solo sus últimos 4 y, en Google, la tabla. */
    conexion: { ultimos4: string; tabla: string | null; actualizadoAt: string } | null;
    /** «Leer ahora» pendiente. */
    pedidoAt: string | null;
    /** Pendiente hace más de 5 minutos: el lector no está respondiendo. */
    pedidoAtrasado: boolean;
    leido: boolean;
    leidoAt: string | null;
    datosHasta: string | null;
    cubreDesde: string | null;
    error: { tipo: string; at: string | null } | null;
    totales: { moneda: string; monto: string }[];
    servicios: { servicio: string; moneda: string; monto: string }[];
    estimadoUsd: number;
  }[];
}

/**
 * Un monto en su moneda (la del proveedor, sin convertir). Hasta 2 decimales; un monto mayor que
 * cero pero menor que la unidad mínima dice «< …», como `dolares`.
 */
export function enMoneda(monto: string, moneda: string): string {
  const valor = Number(monto);
  let formato: Intl.NumberFormat;
  try {
    formato = new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: moneda,
      // Junto a «US$», el «$» de los pesos se confunde: otra moneda lleva su código («COP 36.780»).
      currencyDisplay: moneda === 'USD' ? 'symbol' : 'code',
      maximumFractionDigits: 2,
    });
  } catch {
    // Un código que el navegador no conoce: el número con el código al lado.
    return `${DOS_DECIMALES.format(valor)} ${moneda}`;
  }
  const minimo = 10 ** -(formato.resolvedOptions().maximumFractionDigits ?? 2);
  if (valor > 0 && valor < minimo) return `< ${formato.format(minimo)}`;
  return formato.format(valor);
}

/** Los totales de un proveedor, uno por moneda («US$ 1,20 + COP 3.000»); sin filas, «US$ 0,00». */
export function textoTotales(totales: { moneda: string; monto: string }[]): string {
  if (totales.length === 0) return enMoneda('0', 'USD');
  return totales.map((t) => enMoneda(t.monto, t.moneda)).join(' + ');
}

/**
 * Suma por moneda los cobros de varios proveedores (sin convertir monedas), para un solo total.
 * Los montos llegan como texto con 6 decimales; para mostrarlos basta con `Number`.
 */
export function sumarPorMoneda(
  listas: { moneda: string; monto: string }[][],
): { moneda: string; monto: string }[] {
  const suma = new Map<string, number>();
  for (const lista of listas) {
    for (const t of lista) suma.set(t.moneda, (suma.get(t.moneda) ?? 0) + Number(t.monto));
  }
  return [...suma.entries()]
    .sort(([a], [b]) => (a === 'USD' ? -1 : b === 'USD' ? 1 : a.localeCompare(b)))
    .map(([moneda, monto]) => ({ moneda, monto: monto.toFixed(6) }));
}
