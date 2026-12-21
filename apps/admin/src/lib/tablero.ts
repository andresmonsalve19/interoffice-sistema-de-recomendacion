/**
 * Tablero del negocio del Inicio (etapa 9 del rediseño, diseño PanelInicio, ADR-044): los tipos
 * de lo que da la API (`admin-api/tablero` y `admin-api/tablero/clientes`) y las cuentas que se
 * muestran. Las cifras salen todas de la API; aquí solo se comparan y se escriben.
 */
import type { TipoCliente } from './catalogo';
import type { Rango } from './periodo-gasto';

export type TipoCorreo =
  | 'COTIZACION'
  | 'CONTRASENA_CLIENTE'
  | 'RECUPERACION'
  | 'CUENTA_ADMIN'
  | 'AVISO_ADMIN'
  | 'SOLICITUD_ASESOR';
export type Grupo = 'ALTO' | 'RIESGO' | 'NUEVO' | 'OCASIONAL';

export interface FiltrosTablero {
  lista: number | null;
  tipo: TipoCliente | null;
}

export interface CifrasPeriodo {
  conversaciones: number;
  cotizaciones: number;
  valorSinIva: number;
  ticketPromedio: number | null;
  conversanYCotizanPct: number | null;
  iaUsd: number;
}

export interface Embudo {
  entran: number;
  identifican: number;
  conversan: number;
  agregan: number;
  cotizan: number;
  reciben: number;
  mensajesHastaCotizar: number | null;
  minutosHastaCotizar: number | null;
  quitadosVeces: number;
  quitados: { nombre: string; veces: number; unidades: number }[];
}

export interface ProductoDemanda {
  nombre: string;
  codigo: string | null;
  unidades: number;
  valorSinIva: number;
  cotizaciones: number;
}

export interface ResumenTablero {
  generadoAt: string;
  hoy: string;
  periodo: Rango & { comparar: Rango | null };
  filtros: FiltrosTablero;
  cifras: { actual: CifrasPeriodo; anterior: CifrasPeriodo | null };
  embudo: Embudo;
  demanda: {
    porUnidades: ProductoDemanda[];
    porValor: ProductoDemanda[];
    porCategoria: { nombre: string; valorSinIva: number }[];
    noAtendida: (ProductoDemanda & { estado: string | null; disponibleDesde: string | null })[];
    sinResultado: { texto: string; veces: number; conversaciones: number }[];
    recomendadosYCotizados: { nombre: string; recomendado: number; cotizado: number }[];
  };
  costos: {
    periodoUsd: number;
    mes: string;
    mesUsd: number;
    proyeccionMesUsd: number | null;
    topeMensualUsd: number | null;
    accionAlTope: 'DEGRADAR' | 'BLOQUEAR' | null;
    usadoPct: number | null;
    diaTope: number | null;
    porAgente: { agente: string; usd: number }[];
    porConversacionUsd: number | null;
    porCotizacionUsd: number | null;
    /** Lo que cobraron los proveedores en el periodo, leído de su cuenta (días UTC). */
    cobrado: {
      totales: { moneda: string; monto: string }[];
      /** Los proveedores con alguna lectura buena y hasta qué día tienen datos. */
      leidos: { proveedor: string; datosHasta: string | null }[];
    };
    /** Modelos en uso sin precio: las cifras calculadas no cuentan sus llamadas. */
    sinPrecio: { proveedor: string; modelo: string }[];
  };
  correo: {
    cupoDiario: number;
    avisoPct: number;
    hoy: {
      usados: number;
      restantes: number;
      leidoAt: string;
      avisado: boolean;
      /** De dónde sale `usados`: el saldo de Brevo o la cuenta del sistema (la mayor). */
      segun: 'BREVO' | 'SISTEMA';
    } | null;
    hoyPorTipo: Partial<Record<TipoCorreo, number>>;
    hoyEnviados: number;
    periodoPorTipo: Partial<Record<TipoCorreo, number>>;
    periodoEnviados: number;
    diaConMas: { dia: string; correos: number } | null;
    fallidos: number;
  };
  atencion: {
    calificaciones: number;
    utiles: number;
    utilesPct: number | null;
    evaluadorDe5: number | null;
    calificadasEvaluador: number;
    conversacionesPorConfirmar: number;
    /** Lunes a domingo por 24 horas, en la hora de Colombia. */
    mapaHorario: number[][];
  };
  paraLlamarHoy: number;
  umbrales: { mensajesHastaCotizar: number; diasParaLlamar: number };
}

export interface ClienteTablero {
  id: string;
  nombre: string;
  tipo: TipoCliente;
  lista: number;
  /** Dato ficticio del piloto. */
  esPrueba: boolean;
}

export interface ClientesTablero {
  diasSinVolver: number;
  /** Cuántos hay en cada grupo, de todos (la lista `mejores` va cortada por grupo). */
  grupos: Record<Grupo, number>;
  potenciales: {
    llamar: {
      cliente: ClienteTablero;
      cotizacionId: string;
      numero: number;
      totalConIva: number;
      fecha: string;
    }[];
    nuevos: { cliente: ClienteTablero; cotizaciones: number; fecha: string }[];
    sinCotizar: {
      cliente: ClienteTablero;
      lineas: string;
      valorSinIva: number;
      fecha: string;
      conversacionId: string | null;
    }[];
    noVuelven: {
      cliente: ClienteTablero;
      ultimaVez: string;
      cotizoAlFinal: boolean;
      valorSinIva: number;
      diasSinVolver: number;
      diasDesdeUltimaCotizacion: number | null;
    }[];
    pidieronAsesor: {
      cliente: ClienteTablero | null;
      momento: string;
      carritoSinIva: number;
      conversacionId: string | null;
      cotizacion: { id: string; numero: number | null } | null;
    }[];
  };
  mejores: {
    cliente: ClienteTablero;
    valorSinIva: number;
    cotizaciones: number;
    ticketPromedio: number;
    ultima: string;
    grupo: Grupo;
  }[];
  cierre: {
    ganadas: number;
    perdidas: number;
    enSeguimiento: number;
    sinMarcar: number;
    tasaPct: number | null;
  };
}

/** Las 7 secciones del diseño, en su orden. */
export const SECCIONES = [
  'embudo',
  'potenciales',
  'mejores',
  'demanda',
  'costos',
  'correo',
  'atencion',
] as const;
export type Seccion = (typeof SECCIONES)[number];

export const NOMBRE_SECCION: Record<Seccion, string> = {
  embudo: 'Embudo',
  potenciales: 'Clientes potenciales',
  mejores: 'Mejores clientes',
  demanda: 'Demanda',
  costos: 'Costos de la IA',
  correo: 'Correo',
  atencion: 'Calidad y horarios',
};

export function esSeccion(valor: string | null | undefined): valor is Seccion {
  return (SECCIONES as readonly string[]).includes(valor ?? '');
}

/** Las secciones que muestran nombres de clientes: solo ellas piden `tablero/clientes`. */
export function pideClientes(seccion: Seccion): boolean {
  return seccion === 'potenciales' || seccion === 'mejores';
}

export const NOMBRE_GRUPO: Record<Grupo, string> = {
  ALTO: 'Activos de alto valor',
  RIESGO: 'En riesgo',
  NUEVO: 'Nuevos',
  OCASIONAL: 'Ocasionales',
};

export const NOMBRE_CORREO: Record<TipoCorreo, [singular: string, plural: string]> = {
  COTIZACION: ['cotización', 'cotizaciones'],
  CONTRASENA_CLIENTE: ['aviso de contraseña', 'avisos de contraseña'],
  RECUPERACION: ['enlace para recuperar la contraseña', 'enlaces para recuperar la contraseña'],
  CUENTA_ADMIN: ['correo de las cuentas del panel', 'correos de las cuentas del panel'],
  AVISO_ADMIN: ['aviso a los administradores', 'avisos a los administradores'],
  SOLICITUD_ASESOR: ['solicitud de asesor', 'solicitudes de asesor'],
};

/** «24 avisos de contraseña y 14 cotizaciones»: los tipos con correos, de más a menos. */
export function textoCorreosPorTipo(porTipo: Partial<Record<TipoCorreo, number>>): string {
  const partes = (Object.entries(porTipo) as [TipoCorreo, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([tipo, n]) => `${ENTERO.format(n)} ${NOMBRE_CORREO[tipo][n === 1 ? 0 : 1]}`);
  if (partes.length === 0) return 'Ningún correo enviado';
  if (partes.length === 1) return partes[0]!;
  return `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}`;
}

const ENTERO = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const DECIMAL = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 });

/** El cambio frente al periodo anterior, para la flecha de una cifra. */
export interface Cambio {
  sentido: 'sube' | 'baja' | 'igual' | 'nuevo';
  texto: string;
}

/**
 * «▲ 12 %» de una cantidad (conversaciones, valor). Sin nada antes no hay porcentaje: «En el
 * periodo anterior no hubo» o «Sin datos en este ni en el periodo anterior».
 */
export function cambioPorcentual(actual: number, anterior: number): Cambio {
  if (anterior <= 0) {
    return actual > 0
      ? { sentido: 'nuevo', texto: 'En el periodo anterior no hubo' }
      : { sentido: 'nuevo', texto: 'Sin datos en este ni en el periodo anterior' };
  }
  const cambio = Math.round(((actual - anterior) / anterior) * 100);
  if (cambio === 0) return { sentido: 'igual', texto: 'Igual' };
  return { sentido: cambio > 0 ? 'sube' : 'baja', texto: `${Math.abs(cambio)} %` };
}

/** «▼ 2 puntos» de un porcentaje (la tasa de conversión). */
export function cambioEnPuntos(actual: number | null, anterior: number | null): Cambio | null {
  if (actual === null || anterior === null) return null;
  const puntos = Math.round((actual - anterior) * 10) / 10;
  if (puntos === 0) return { sentido: 'igual', texto: 'Igual' };
  const n = Math.abs(puntos);
  return {
    sentido: puntos > 0 ? 'sube' : 'baja',
    texto: `${DECIMAL.format(n)} ${n === 1 ? 'punto' : 'puntos'}`,
  };
}

export interface PasoEmbudo {
  nombre: string;
  ayuda: string;
  valor: number;
  /** Porcentaje del paso anterior (el primero no tiene). */
  pct: number | null;
  /** Ancho de la barra, de 0 a 100, frente al paso más grande. */
  ancho: number;
}

const PASOS: [keyof Embudo, string, string][] = [
  ['entran', 'Entran', 'Abren el asesor'],
  ['identifican', 'Se identifican', 'Con su documento'],
  ['conversan', 'Conversan', 'Escriben al menos un mensaje'],
  ['agregan', 'Agregan al carrito', 'Al menos un producto'],
  ['cotizan', 'Cotizan', 'Piden la cotización'],
  ['reciben', 'Reciben el correo', 'La cotización llegó'],
];

export function pasosDelEmbudo(embudo: Embudo): PasoEmbudo[] {
  const valores = PASOS.map(([clave]) => embudo[clave] as number);
  const maximo = Math.max(1, ...valores);
  return PASOS.map(([, nombre, ayuda], i) => {
    const valor = valores[i]!;
    const previo = i === 0 ? null : valores[i - 1]!;
    return {
      nombre,
      ayuda,
      valor,
      pct: previo === null || previo === 0 ? null : Math.round((valor / previo) * 100),
      ancho: valor === 0 ? 0 : Math.max(1, Math.round((valor / maximo) * 100)),
    };
  });
}

/**
 * El paso donde se queda más gente: el de menor porcentaje frente al anterior. `null` si no hay
 * datos para comparar o nadie se queda.
 */
export function dondeSePierden(
  pasos: readonly PasoEmbudo[],
): { desde: PasoEmbudo; hasta: PasoEmbudo; quedan: number } | null {
  let peor: number | null = null;
  pasos.forEach((paso, i) => {
    if (paso.pct === null || paso.pct >= 100) return;
    if (peor === null || paso.pct < pasos[peor]!.pct!) peor = i;
  });
  if (peor === null) return null;
  const hasta = pasos[peor]!;
  const desde = pasos[(peor as number) - 1]!;
  return { desde, hasta, quedan: desde.valor - hasta.valor };
}

/** «6 min», «1 h 20 min» o «menos de 1 min». */
export function textoMinutos(minutos: number): string {
  if (minutos < 1) return 'menos de 1 min';
  const total = Math.round(minutos);
  if (total < 60) return `${total} min`;
  const horas = Math.floor(total / 60);
  const resto = total % 60;
  return resto === 0 ? `${horas} h` : `${horas} h ${resto} min`;
}

/** La franja mínima del mapa, la del diseño: de 7 a 18 (la jornada de comercial). */
export const FRANJA_MAPA = { desde: 7, hasta: 18 } as const;
export const DIAS_MAPA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'] as const;
export const DIAS_MAPA_LARGOS = [
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
  'domingo',
] as const;

/** La escala de un solo tono del diseño (`.tb-esc`), de menos a más. */
export const ESCALA_MAPA = ['#F1F0FA', '#D5D6F0', '#A9ACE0', '#6D71C4', '#2D318C'] as const;

/**
 * Las horas que muestra el mapa: de 7 a 18 y, si hubo conversaciones antes o después, desde la
 * primera hasta la última (esconder la noche engañaría sobre cuándo llegan los clientes).
 */
export function horasDelMapa(mapa: readonly (readonly number[])[]): number[] {
  let desde: number = FRANJA_MAPA.desde;
  let hasta: number = FRANJA_MAPA.hasta;
  for (const fila of mapa) {
    fila.forEach((valor, hora) => {
      if (valor <= 0) return;
      desde = Math.min(desde, hora);
      hasta = Math.max(hasta, hora);
    });
  }
  return Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i);
}

/**
 * El tono de una celda frente a la celda más alta del periodo: 0 sin conversaciones y de 1 a 4
 * por cuartos del máximo (con números absolutos, un mes con mucho tráfico se vería todo oscuro).
 */
export function nivelMapa(valor: number, maximo: number): number {
  if (valor <= 0 || maximo <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((valor / maximo) * 4)));
}

/** «lunes 9:00 · 3 conversaciones». */
export function textoCelda(dia: number, hora: number, valor: number): string {
  return `${DIAS_MAPA_LARGOS[dia] ?? ''} ${hora}:00 · ${ENTERO.format(valor)} ${
    valor === 1 ? 'conversación' : 'conversaciones'
  }`;
}

/**
 * El mapa en una frase: cuántas hubo y las horas de más conversaciones (si hay más de una con el
 * mismo máximo, cuántas son, en vez de nombrar dos al azar).
 */
export function resumenMapa(mapa: readonly (readonly number[])[]): string {
  const celdas = mapa.flatMap((fila, dia) => fila.map((valor, hora) => ({ dia, hora, valor })));
  const total = celdas.reduce((s, c) => s + c.valor, 0);
  if (total === 0) return 'Sin conversaciones en el periodo.';
  const maximo = Math.max(...celdas.map((c) => c.valor));
  const altas = celdas.filter((c) => c.valor === maximo);
  const inicio = `${ENTERO.format(total)} ${total === 1 ? 'conversación' : 'conversaciones'} en el periodo.`;
  if (altas.length > 2) {
    return `${inicio} ${altas.length} horas empatan con el máximo, ${ENTERO.format(maximo)} ${
      maximo === 1 ? 'conversación' : 'conversaciones'
    }.`;
  }
  const nombres = altas.map((c) => `${DIAS_MAPA_LARGOS[c.dia]} a las ${c.hora}:00`);
  return `${inicio} Más concurrida${altas.length > 1 ? 's' : ''}: ${nombres.join(' y ')}, con ${ENTERO.format(maximo)} ${
    maximo === 1 ? 'conversación' : 'conversaciones'
  }.`;
}

/** «2026-12-15T14:05:00Z» → «15/12/2026», en la hora de Colombia. */
export function fechaCorta(iso: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(iso));
}

/** «AAAA-MM-DD» → «9 de diciembre». */
export function diaDelMes(dia: string): string {
  const [, mes, d] = dia.split('-').map(Number) as [number, number, number];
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
  return `${d} de ${MESES[mes - 1] ?? ''}`;
}

/** La consulta del tablero: el periodo, con qué compararlo y los filtros. */
export function consultaTablero(
  rango: Rango,
  comparar: Rango | null,
  filtros: { lista: string; tipo: string },
  extra: Record<string, string> = {},
): string {
  const parametros = new URLSearchParams({ desde: rango.desde, hasta: rango.hasta });
  if (comparar) {
    parametros.set('compDesde', comparar.desde);
    parametros.set('compHasta', comparar.hasta);
  }
  if (filtros.lista) parametros.set('lista', filtros.lista);
  if (filtros.tipo) parametros.set('tipo', filtros.tipo);
  for (const [clave, valor] of Object.entries(extra)) parametros.set(clave, valor);
  return `?${parametros.toString()}`;
}
