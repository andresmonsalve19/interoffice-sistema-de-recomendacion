/**
 * Periodos del tablero de gasto (diseño PanelGasto): los periodos rápidos, el periodo con el que
 * se compara, los textos de las fechas y los grupos del gráfico. Todo en días de Colombia
 * (`AAAA-MM-DD`): el «hoy» lo da la API, no el reloj del equipo.
 */

/** El periodo más largo que acepta la API (`MAX_DIAS_PERIODO` de `apps/api/src/gasto/periodos.ts`). */
export const MAX_DIAS_PERIODO = 400;

export const IDS_PERIODO = [
  'hoy',
  'ayer',
  'hoyAyer',
  'd7',
  'd14',
  'd28',
  'd30',
  'semana',
  'semPas',
  'mes',
  'mesPas',
  'd90',
  'anio',
  'pers',
] as const;
export type IdPeriodo = (typeof IDS_PERIODO)[number];

export const NOMBRE_PERIODO: Record<IdPeriodo, string> = {
  hoy: 'Hoy',
  ayer: 'Ayer',
  hoyAyer: 'Hoy y ayer',
  d7: 'Últimos 7 días',
  d14: 'Últimos 14 días',
  d28: 'Últimos 28 días',
  d30: 'Últimos 30 días',
  semana: 'Esta semana',
  semPas: 'Semana pasada',
  mes: 'Este mes',
  mesPas: 'Mes pasado',
  d90: 'Últimos 90 días',
  anio: 'Este año',
  pers: 'Personalizado',
};

export function esIdPeriodo(valor: string | null | undefined): valor is IdPeriodo {
  return (IDS_PERIODO as readonly string[]).includes(valor ?? '');
}

export interface Rango {
  desde: string;
  hasta: string;
}

const DIA_MS = 86_400_000;
export const MESES = [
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
export const MESES_CORTOS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];
export const DIAS_SEMANA = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

/** Un día `AAAA-MM-DD` como fecha UTC (sin hora: solo para contar días). */
export function aFecha(dia: string): Date {
  const [anio, mes, d] = dia.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(anio, mes - 1, d));
}

export function aDia(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}

export function sumarDias(dia: string, dias: number): string {
  return aDia(new Date(aFecha(dia).getTime() + dias * DIA_MS));
}

/** Días del periodo, contando los dos extremos. */
export function diasDe(rango: Rango): number {
  return Math.round((aFecha(rango.hasta).getTime() - aFecha(rango.desde).getTime()) / DIA_MS) + 1;
}

/** Si `AAAA-MM-DD` es un día que existe. */
export function esDia(valor: string | null | undefined): valor is string {
  if (!valor || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  return aDia(aFecha(valor)) === valor;
}

const dos = (n: number) => String(n).padStart(2, '0');

/** El periodo de un periodo rápido, terminando hoy (o antes). `pers` no tiene uno fijo. */
export function rangoDe(id: Exclude<IdPeriodo, 'pers'>, hoy: string): Rango {
  const fecha = aFecha(hoy);
  const anio = fecha.getUTCFullYear();
  const mes = fecha.getUTCMonth();
  // La semana empieza el lunes.
  const lunes = sumarDias(hoy, -((fecha.getUTCDay() + 6) % 7));
  switch (id) {
    case 'hoy':
      return { desde: hoy, hasta: hoy };
    case 'ayer':
      return { desde: sumarDias(hoy, -1), hasta: sumarDias(hoy, -1) };
    case 'hoyAyer':
      return { desde: sumarDias(hoy, -1), hasta: hoy };
    case 'd7':
      return { desde: sumarDias(hoy, -6), hasta: hoy };
    case 'd14':
      return { desde: sumarDias(hoy, -13), hasta: hoy };
    case 'd28':
      return { desde: sumarDias(hoy, -27), hasta: hoy };
    case 'd30':
      return { desde: sumarDias(hoy, -29), hasta: hoy };
    case 'd90':
      return { desde: sumarDias(hoy, -89), hasta: hoy };
    case 'semana':
      return { desde: lunes, hasta: hoy };
    case 'semPas':
      return { desde: sumarDias(lunes, -7), hasta: sumarDias(lunes, -1) };
    case 'mes':
      return { desde: `${anio}-${dos(mes + 1)}-01`, hasta: hoy };
    case 'mesPas':
      return {
        desde: aDia(new Date(Date.UTC(anio, mes - 1, 1))),
        hasta: aDia(new Date(Date.UTC(anio, mes, 0))),
      };
    case 'anio':
      return { desde: `${anio}-01-01`, hasta: hoy };
  }
}

/**
 * Con qué se compara (diseño): «Este mes» con los mismos días del mes anterior, «Mes pasado» con
 * el mes de antes, y los demás con los mismos días justo antes.
 */
export function anteriorDe(id: IdPeriodo, rango: Rango): Rango {
  const desde = aFecha(rango.desde);
  const anio = desde.getUTCFullYear();
  const mes = desde.getUTCMonth();
  if (id === 'mes') {
    const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
    const dia = Math.min(aFecha(rango.hasta).getUTCDate(), ultimo);
    const inicio = new Date(Date.UTC(anio, mes - 1, 1));
    return { desde: aDia(inicio), hasta: aDia(new Date(Date.UTC(anio, mes - 1, dia))) };
  }
  if (id === 'mesPas') {
    return {
      desde: aDia(new Date(Date.UTC(anio, mes - 1, 1))),
      hasta: aDia(new Date(Date.UTC(anio, mes, 0))),
    };
  }
  const dias = diasDe(rango);
  return { desde: sumarDias(rango.desde, -dias), hasta: sumarDias(rango.desde, -1) };
}

/** «15 dic 2026». */
export function diaCorto(dia: string): string {
  const fecha = aFecha(dia);
  return `${fecha.getUTCDate()} ${MESES_CORTOS[fecha.getUTCMonth()]} ${fecha.getUTCFullYear()}`;
}

/** «1 dic – 15 dic 2026»; con años distintos, los dos completos; un solo día, ese día. */
export function textoRango(rango: Rango): string {
  if (rango.desde === rango.hasta) return diaCorto(rango.desde);
  const desde = aFecha(rango.desde);
  if (desde.getUTCFullYear() === aFecha(rango.hasta).getUTCFullYear()) {
    return `${desde.getUTCDate()} ${MESES_CORTOS[desde.getUTCMonth()]} – ${diaCorto(rango.hasta)}`;
  }
  return `${diaCorto(rango.desde)} – ${diaCorto(rango.hasta)}`;
}

/** «1 dic – 15 dic 2026 · 15 días» (un solo día, sin la cuenta). */
export function textoRangoConDias(rango: Rango): string {
  const dias = diasDe(rango);
  return dias === 1 ? textoRango(rango) : `${textoRango(rango)} · ${dias} días`;
}

/** «Hoy, martes 15». */
export function textoHoy(hoy: string): string {
  const fecha = aFecha(hoy);
  return `Hoy, ${DIAS_SEMANA[fecha.getUTCDay()]} ${fecha.getUTCDate()}`;
}

/** «martes 15 de diciembre de 2026» (el nombre de un día del calendario). */
export function nombreLargoDia(dia: string): string {
  const fecha = aFecha(dia);
  return `${DIAS_SEMANA[fecha.getUTCDay()]} ${fecha.getUTCDate()} de ${MESES[fecha.getUTCMonth()]} de ${fecha.getUTCFullYear()}`;
}

/**
 * El cambio frente al periodo anterior: «+12 % frente a 1 nov – 15 nov 2026». Sin gasto antes, no
 * hay porcentaje que dar.
 */
export function textoCambio(actual: number, anterior: number, rango: Rango): string {
  const frente = textoRango(rango);
  if (anterior <= 0) {
    return actual > 0 ? `Sin gasto en ${frente}` : `Igual que en ${frente}: sin gasto`;
  }
  const cambio = Math.round(((actual - anterior) / anterior) * 100);
  if (cambio === 0) return `Igual que en ${frente}`;
  return `${cambio > 0 ? '+' : '−'}${Math.abs(cambio)} % frente a ${frente}`;
}

/**
 * Cuándo se llegaría al tope a este ritmo: «Pasaría el tope hacia el 26 de diciembre.». Usa lo
 * gastado en el mes y la parte del mes que ya pasó, como la proyección de la API.
 */
export function textoProyeccion(datos: {
  gastoMes: number;
  proyeccion: number | null;
  tope: number | null;
  transcurrido: number;
  diasDelMes: number;
  mes: string;
}): string {
  const { gastoMes, proyeccion, tope, transcurrido, diasDelMes, mes } = datos;
  if (proyeccion === null) return 'Aún es muy pronto en el mes para proyectar.';
  if (tope === null) return 'Al ritmo de lo que va del mes.';
  if (gastoMes >= tope) return 'Ya se llegó al tope del mes.';
  if (proyeccion <= tope) return 'A este ritmo, el mes termina por debajo del tope.';
  const porDia = gastoMes / (transcurrido * diasDelMes);
  const dia = Math.min(diasDelMes, Math.max(1, Math.ceil(tope / porDia)));
  const numeroMes = Number(mes.slice(5, 7));
  return `Pasaría el tope hacia el ${dia} de ${MESES[numeroMes - 1] ?? ''}.`;
}

export type ModoGrafico = 'día' | 'semana' | 'mes';

export interface Cubo extends Rango {
  valor: number;
  /** Lo que dice la ayuda de la barra: «15 dic 2026», «1 dic – 7 dic 2026» o «diciembre 2026». */
  etiqueta: string;
  /** Lo que dice el eje: «15 dic» o «dic 2026». */
  eje: string;
  hoy: boolean;
}

/**
 * Las barras del gráfico (diseño): por día hasta 62 días, por semana hasta 140 y por mes desde
 * ahí. Los días sin gasto cuentan 0.
 */
export function cubosDeGasto(
  rango: Rango,
  porDia: readonly { dia: string; costoUsd: number }[],
  hoy: string,
): { modo: ModoGrafico; cubos: Cubo[] } {
  const dias = diasDe(rango);
  const modo: ModoGrafico = dias <= 62 ? 'día' : dias <= 140 ? 'semana' : 'mes';
  const valores = new Map(porDia.map((d) => [d.dia, d.costoUsd]));
  const cubos: (Cubo & { clave: string })[] = [];
  for (let i = 0; i < dias; i++) {
    const dia = sumarDias(rango.desde, i);
    const clave =
      modo === 'día' ? dia : modo === 'semana' ? `s${Math.floor(i / 7)}` : dia.slice(0, 7);
    const valor = valores.get(dia) ?? 0;
    const ultimo = cubos.at(-1);
    if (ultimo && ultimo.clave === clave) {
      ultimo.hasta = dia;
      ultimo.valor += valor;
      ultimo.hoy ||= dia === hoy;
    } else {
      cubos.push({ clave, desde: dia, hasta: dia, valor, etiqueta: '', eje: '', hoy: dia === hoy });
    }
  }
  return {
    modo,
    cubos: cubos.map(({ clave: _clave, ...cubo }) => {
      const fecha = aFecha(cubo.desde);
      const mesCorto = `${MESES_CORTOS[fecha.getUTCMonth()]} ${fecha.getUTCFullYear()}`;
      return {
        ...cubo,
        valor: Math.round(cubo.valor * 1e6) / 1e6,
        etiqueta:
          modo === 'día'
            ? diaCorto(cubo.desde)
            : modo === 'semana'
              ? textoRango(cubo)
              : `${MESES[fecha.getUTCMonth()]} ${fecha.getUTCFullYear()}`,
        eje:
          modo === 'mes' ? mesCorto : `${fecha.getUTCDate()} ${MESES_CORTOS[fecha.getUTCMonth()]}`,
      };
    }),
  };
}

/** El paso del eje del gráfico: 4 pasos que cubren el valor más alto (diseño). */
export function pasoDelEje(maximo: number): number {
  const pasos = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 500];
  return pasos.find((paso) => paso * 4 >= maximo) ?? Math.ceil(maximo / 4 / 1000) * 1000;
}

/** Los meses del calendario: el mes de `indice` (año × 12 + mes) en semanas de lunes a domingo. */
export function semanasDelMes(indice: number): (string | null)[][] {
  const anio = Math.floor(indice / 12);
  const mes = indice % 12;
  const primero = new Date(Date.UTC(anio, mes, 1));
  const vacios = (primero.getUTCDay() + 6) % 7;
  const dias = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
  const celdas: (string | null)[] = [
    ...Array.from({ length: vacios }, () => null),
    ...Array.from({ length: dias }, (_, i) => `${anio}-${dos(mes + 1)}-${dos(i + 1)}`),
  ];
  while (celdas.length % 7) celdas.push(null);
  return Array.from({ length: celdas.length / 7 }, (_, i) => celdas.slice(i * 7, i * 7 + 7));
}

/** Año × 12 + mes (desde 0) de un día: para mover el calendario mes a mes. */
export function indiceMes(dia: string): number {
  const fecha = aFecha(dia);
  return fecha.getUTCFullYear() * 12 + fecha.getUTCMonth();
}

export function tituloMes(indice: number): string {
  return `${MESES[indice % 12]} de ${Math.floor(indice / 12)}`;
}
