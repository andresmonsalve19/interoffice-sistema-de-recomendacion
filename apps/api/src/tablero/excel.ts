import { crearLibroReporte, type HojaReporte } from '@interoffice/importacion';
import { numeroVisible } from '@interoffice/shared';
import type { TableroService } from './tablero.service.js';

type Resumen = Awaited<ReturnType<TableroService['resumen']>>;
type Clientes = Awaited<ReturnType<TableroService['clientes']>>;

const PESOS = '#,##0';
const USD = '#,##0.00';

const TIPO: Record<string, string> = { EMPRESA: 'Empresa', PERSONA_NATURAL: 'Persona natural' };
const GRUPO: Record<string, string> = {
  ALTO: 'Activos de alto valor',
  RIESGO: 'En riesgo',
  NUEVO: 'Nuevos',
  OCASIONAL: 'Ocasionales',
};
const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

/** El nombre del cliente; los ficticios del piloto lo dicen. */
function nombreDe(c: { nombre: string; esPrueba: boolean }): string {
  return c.esPrueba ? `${c.nombre} (dato de prueba)` : c.nombre;
}

/** La fecha y hora de Colombia, `AAAA-MM-DD HH:MM`. */
function enBogota(fecha: Date): string {
  return new Date(fecha.getTime() - 5 * 60 * 60_000).toISOString().slice(0, 16).replace('T', ' ');
}

/**
 * «Descargar en Excel» del Inicio (etapa 9, ADR-044): una hoja por tabla del periodo y los
 * filtros elegidos. Los textos que escribió un cliente (búsquedas) los protege `textoSeguro`.
 */
export function hojasDelTablero(r: Resumen, c: Clientes): Promise<Uint8Array> {
  const k = r.cifras.actual;
  const e = r.embudo;
  const hojas: HojaReporte[] = [
    {
      nombre: 'Resumen',
      columnas: [
        { titulo: 'Cifra', ancho: 34 },
        { titulo: 'Valor', ancho: 20 },
      ],
      filas: [
        ['Periodo', `${r.periodo.desde} a ${r.periodo.hasta} (hora de Bogotá)`],
        ['Lista', r.filtros.lista ? `Lista ${r.filtros.lista}` : 'Las dos'],
        ['Tipo de cliente', r.filtros.tipo ? (TIPO[r.filtros.tipo] ?? r.filtros.tipo) : 'Todos'],
        ['Conversaciones', k.conversaciones],
        ['Cotizaciones', k.cotizaciones],
        ['Valor cotizado sin IVA', k.valorSinIva],
        ['Ticket promedio sin IVA', k.ticketPromedio],
        ['Conversan y cotizan (%)', k.conversanYCotizanPct],
        ['Costo de la IA (US$)', k.iaUsd],
      ],
    },
    {
      nombre: 'Embudo',
      columnas: [
        { titulo: 'Paso', ancho: 26 },
        { titulo: 'Personas', formato: '0' },
      ],
      filas: [
        ['Entran (visitas a la entrada)', e.entran],
        ['Se identifican', e.identifican],
        ['Conversan', e.conversan],
        ['Agregan al carrito', e.agregan],
        ['Cotizan', e.cotizan],
        ['Reciben el correo', e.reciben],
      ],
    },
    {
      nombre: 'Para llamar hoy',
      columnas: [
        { titulo: 'Cliente', ancho: 36 },
        { titulo: 'Tipo', ancho: 16 },
        { titulo: 'Lista', ancho: 8 },
        { titulo: 'Cotización', ancho: 12 },
        { titulo: 'Total con IVA', formato: PESOS },
        { titulo: 'Fecha', ancho: 18 },
      ],
      filas: c.potenciales.llamar.map((x) => [
        nombreDe(x.cliente),
        TIPO[x.cliente.tipo] ?? x.cliente.tipo,
        x.cliente.lista,
        `N.º ${numeroVisible(x.numero)}`,
        x.totalConIva,
        enBogota(x.fecha),
      ]),
    },
    {
      nombre: 'Registrados nuevos',
      columnas: [
        { titulo: 'Cliente', ancho: 36 },
        { titulo: 'Tipo', ancho: 16 },
        { titulo: 'Lista', ancho: 8 },
        { titulo: 'Cotizaciones', formato: '0' },
        { titulo: 'Se registró', ancho: 18 },
      ],
      filas: c.potenciales.nuevos.map((x) => [
        nombreDe(x.cliente),
        TIPO[x.cliente.tipo] ?? x.cliente.tipo,
        x.cliente.lista,
        x.cotizaciones,
        enBogota(x.fecha),
      ]),
    },
    {
      nombre: 'Empezaron y no cotizaron',
      columnas: [
        { titulo: 'Cliente', ancho: 36 },
        { titulo: 'Lista', ancho: 8 },
        { titulo: 'En el carrito', ancho: 50 },
        { titulo: 'Valor sin IVA', formato: PESOS },
        { titulo: 'Última actividad', ancho: 18 },
      ],
      filas: c.potenciales.sinCotizar.map((x) => [
        nombreDe(x.cliente),
        x.cliente.lista,
        x.lineas,
        x.valorSinIva,
        enBogota(x.fecha),
      ]),
    },
    {
      nombre: 'No vuelven',
      columnas: [
        { titulo: 'Cliente', ancho: 36 },
        { titulo: 'Lista', ancho: 8 },
        { titulo: 'Última vez', ancho: 18 },
        { titulo: 'Cotizado sin IVA (todo el historial)', formato: PESOS },
        { titulo: 'Días sin volver', formato: '0' },
      ],
      filas: c.potenciales.noVuelven.map((x) => [
        nombreDe(x.cliente),
        x.cliente.lista,
        enBogota(x.ultimaVez),
        x.valorSinIva,
        x.diasSinVolver,
      ]),
    },
    {
      nombre: 'Pidieron un asesor',
      columnas: [
        { titulo: 'Cliente', ancho: 36 },
        { titulo: 'Momento', ancho: 18 },
        { titulo: 'Carrito sin IVA', formato: PESOS },
        { titulo: 'Cotizó', ancho: 14 },
      ],
      filas: c.potenciales.pidieronAsesor.map((x) => [
        x.cliente ? nombreDe(x.cliente) : 'Sin identificar',
        enBogota(x.momento),
        x.carritoSinIva,
        x.cotizacion?.numero ? `Sí, N.º ${numeroVisible(x.cotizacion.numero)}` : 'No',
      ]),
    },
    {
      nombre: 'Mejores clientes',
      columnas: [
        { titulo: 'Cliente', ancho: 36 },
        { titulo: 'Tipo', ancho: 16 },
        { titulo: 'Lista', ancho: 8 },
        { titulo: 'Valor cotizado sin IVA (todo el historial)', formato: PESOS },
        { titulo: 'Cotizaciones (todo el historial)', formato: '0' },
        { titulo: 'Ticket promedio', formato: PESOS },
        { titulo: 'Última cotización', ancho: 18 },
        { titulo: 'Grupo', ancho: 22 },
      ],
      filas: c.mejores.map((x) => [
        nombreDe(x.cliente),
        TIPO[x.cliente.tipo] ?? x.cliente.tipo,
        x.cliente.lista,
        x.valorSinIva,
        x.cotizaciones,
        x.ticketPromedio,
        enBogota(x.ultima),
        GRUPO[x.grupo] ?? x.grupo,
      ]),
    },
    {
      nombre: 'Más cotizados',
      columnas: [
        { titulo: 'Producto', ancho: 34 },
        { titulo: 'Código', ancho: 18 },
        { titulo: 'Unidades', formato: '0' },
        { titulo: 'Valor sin IVA', formato: PESOS },
        { titulo: 'Cotizaciones', formato: '0' },
      ],
      filas: r.demanda.porValor.map((x) => [
        x.nombre,
        x.codigo,
        x.unidades,
        x.valorSinIva,
        x.cotizaciones,
      ]),
    },
    {
      nombre: 'Por categoría',
      columnas: [
        { titulo: 'Categoría', ancho: 30 },
        { titulo: 'Valor sin IVA', formato: PESOS },
      ],
      filas: r.demanda.porCategoria.map((x) => [x.nombre, x.valorSinIva]),
    },
    {
      nombre: 'Demanda no atendida',
      columnas: [
        { titulo: 'Producto', ancho: 34 },
        { titulo: 'Código', ancho: 18 },
        { titulo: 'Estado', ancho: 16 },
        { titulo: 'Unidades pedidas', formato: '0' },
        { titulo: 'Cotizaciones', formato: '0' },
        { titulo: 'Valor sin IVA', formato: PESOS },
      ],
      filas: r.demanda.noAtendida.map((x) => [
        x.nombre,
        x.codigo,
        x.estado,
        x.unidades,
        x.cotizaciones,
        x.valorSinIva,
      ]),
    },
    {
      nombre: 'Búsquedas sin resultado',
      columnas: [
        { titulo: 'Lo que buscaron', ancho: 40 },
        { titulo: 'Veces', formato: '0' },
        { titulo: 'Conversaciones', formato: '0' },
      ],
      filas: r.demanda.sinResultado.map((x) => [x.texto, x.veces, x.conversaciones]),
    },
    {
      nombre: 'Recomendados y cotizados',
      columnas: [
        { titulo: 'Producto', ancho: 34 },
        { titulo: 'Recomendado (conversaciones)', formato: '0' },
        { titulo: 'Cotizado (cotizaciones)', formato: '0' },
      ],
      filas: r.demanda.recomendadosYCotizados.map((x) => [x.nombre, x.recomendado, x.cotizado]),
    },
    {
      nombre: 'Costos de la IA',
      columnas: [
        { titulo: 'Agente', ancho: 20 },
        { titulo: 'US$ del periodo', formato: USD },
      ],
      filas: r.costos.porAgente.map((x) => [x.agente, x.usd]),
    },
    {
      nombre: 'Horarios',
      columnas: [
        { titulo: 'Día', ancho: 12 },
        ...Array.from({ length: 24 }, (_, h) => ({ titulo: `${h}:00`, ancho: 7, formato: '0' })),
      ],
      filas: r.atencion.mapaHorario.map((fila, i) => [DIAS[i] ?? '', ...fila]),
    },
  ];
  return crearLibroReporte(hojas, 'Tablero del negocio');
}
