'use client';

import Link from 'next/link';
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react';
import { numeroCotizacion, pesos, TIPOS_CLIENTE } from '../lib/catalogo';
import { dolares, entero, porcentaje, sumarPorMoneda, textoTotales } from '../lib/gasto';
import { AGENTE, type Agente, esProveedor, NOMBRE_PROVEEDOR } from '../lib/ia';
import { diaCorto, MESES } from '../lib/periodo-gasto';
import {
  type Cambio,
  type ClientesTablero,
  DIAS_MAPA,
  DIAS_MAPA_LARGOS,
  diaDelMes,
  dondeSePierden,
  ESCALA_MAPA,
  fechaCorta,
  type Grupo,
  horasDelMapa,
  nivelMapa,
  NOMBRE_GRUPO,
  pasosDelEmbudo,
  type ResumenTablero,
  resumenMapa,
  textoCelda,
  textoCorreosPorTipo,
  textoMinutos,
} from '../lib/tablero';
import { ENLACE, Encabezado, Etiqueta, FILA, SinDato, Tabla, TD, TH, TH_NUM } from './tabla';
import { AvisoSinPrecio } from './ia';
import { FOCO } from './ui';

const NUM = `${TD} text-right tabular-nums`;
/**
 * El nombre que abre la ficha, dentro de la fila: en línea, para que el subtítulo quede pegado
 * (la fila ya pasa de 44 px y el objetivo de los 24 px de WCAG 2.5.8).
 */
const ENLACE_EN_FILA = `rounded-sm font-bold text-indigo underline underline-offset-3 hover:text-indigo-osc ${FOCO}`;
const mayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);
const SUB = 'block text-xs font-normal text-suave';
/** El encabezado de una fila (el nombre): a la izquierda, como las celdas. */
const TH_FILA = `${TD} text-left font-semibold`;

/** Diseño `.tb-sec`: la tarjeta de una sección, con su número y su introducción. */
export function Seccion({
  numero,
  titulo,
  intro,
  children,
}: {
  numero: number;
  titulo: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-3.5 rounded-tarjeta border border-filete bg-white px-4 py-5 sm:px-[22px]"
    >
      <h2
        id={id}
        className="flex items-center gap-2.5 font-titulo text-xl leading-snug font-bold text-tinta"
      >
        <span
          aria-hidden="true"
          className="inline-grid size-7 flex-none place-items-center rounded-lg bg-lila text-[15px] text-indigo"
        >
          {numero}
        </span>
        {titulo}
      </h2>
      <p className="-mt-1.5 max-w-[90ch] text-sm text-suave">{intro}</p>
      {children}
    </section>
  );
}

/** Diseño `.tb-k`: una cifra con su nombre y una línea de detalle. */
export function Cifra({
  titulo,
  valor,
  detalle,
  tono,
  href,
  alPulsar,
  borde,
  compacta = false,
}: {
  titulo: string;
  valor: ReactNode;
  detalle?: ReactNode;
  tono?: string | undefined;
  href?: string;
  alPulsar?: () => void;
  /** Un borde ámbar para la cifra que avisa (la proyección que pasa el tope). */
  borde?: 'aviso' | undefined;
  /** Valor a 22 px en vez de 26: toda la fila lo usa si alguna cifra es larga (que no se parta). */
  compacta?: boolean;
}) {
  const clase = `flex min-w-0 flex-col gap-[3px] rounded-xl border bg-white px-4 py-3.5 text-left text-tinta ${
    borde === 'aviso' ? 'border-aviso-borde' : 'border-filete'
  }`;
  const contenido = (
    <>
      <span className="text-[13px] font-semibold text-suave">{titulo}</span>
      <span
        className={`font-titulo leading-tight font-bold whitespace-nowrap tabular-nums ${
          compacta ? 'text-[22px]' : 'text-[26px]'
        } ${tono ?? 'text-tinta'}`}
      >
        {valor}
      </span>
      {detalle ? <span className="text-[13px] text-suave">{detalle}</span> : null}
    </>
  );
  if (href) {
    return (
      <Link href={href} className={`${clase} hover:border-indigo ${FOCO}`}>
        {contenido}
      </Link>
    );
  }
  if (alPulsar) {
    return (
      <button
        type="button"
        onClick={alPulsar}
        className={`${clase} cursor-pointer hover:border-indigo ${FOCO}`}
      >
        {contenido}
      </button>
    );
  }
  return <div className={clase}>{contenido}</div>;
}

/** «▲ 12 % frente al anterior»: la flecha y la palabra, no solo el color (WCAG 1.4.1). */
export function TextoCambio({ cambio }: { cambio: Cambio | null }) {
  if (!cambio) return <>en el periodo</>;
  if (cambio.sentido === 'nuevo') return <>{cambio.texto}</>;
  if (cambio.sentido === 'igual') return <>{cambio.texto} que el periodo anterior</>;
  const sube = cambio.sentido === 'sube';
  return (
    <>
      <span className={`font-bold ${sube ? 'text-ok' : 'text-error'}`}>
        <span aria-hidden="true">{sube ? '▲' : '▼'}</span>
        <span className="sr-only">{sube ? 'Subió' : 'Bajó'}</span> {cambio.texto}
      </span>{' '}
      frente al anterior
    </>
  );
}

/** Un medidor de 12 px (diseño `.tb-medidor`), con su valor en texto para el lector de pantalla. */
function Medidor({ pct, texto, nombre }: { pct: number; texto: string; nombre: string }) {
  const tono = pct >= 100 ? 'bg-error' : pct >= 80 ? 'bg-aviso' : 'bg-accion';
  return (
    <div
      role="meter"
      aria-label={nombre}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(100, Math.round(pct))}
      aria-valuetext={texto}
      className="h-3 overflow-hidden rounded bg-arena"
    >
      <i className={`block h-full rounded ${tono}`} style={{ width: `${Math.min(100, pct)}%` }} />
    </div>
  );
}

interface Barra {
  clave: string;
  nombre: string;
  sub?: string | null;
  valor: number;
  texto: string;
}

/**
 * Diseño `.tb-bf`: barras horizontales de un solo tono, de mayor a menor, con el nombre y la
 * cifra escritos (la barra no se lee en voz alta: el texto ya lo dice). Una lista, para que el
 * lector de pantalla diga cuántas hay.
 */
function Barras({
  titulo,
  barras,
  color = 'bg-marino',
  vacio,
}: {
  titulo: string;
  barras: readonly Barra[];
  color?: string;
  vacio: string;
}) {
  if (barras.length === 0) return <p className="text-sm text-suave">{vacio}</p>;
  const maximo = Math.max(1, ...barras.map((b) => b.valor));
  return (
    <ul aria-label={titulo} className="flex flex-col gap-2">
      {barras.map((barra) => (
        <li
          key={barra.clave}
          className="grid grid-cols-[minmax(120px,220px)_1fr_auto] items-center gap-3 text-sm max-[520px]:grid-cols-[1fr_auto] max-[520px]:gap-y-1"
        >
          <span className="min-w-0 break-words">
            {barra.nombre}
            {barra.sub ? <span className={SUB}>{barra.sub}</span> : null}
          </span>
          <span
            aria-hidden="true"
            className="h-3.5 rounded bg-arena-media max-[520px]:order-last max-[520px]:col-span-2"
          >
            <i
              className={`block h-full rounded-r ${color}`}
              style={{
                width: `${barra.valor > 0 ? Math.max(1, (barra.valor / maximo) * 100) : 0}%`,
              }}
            />
          </span>
          <span className="text-right font-semibold tabular-nums">{barra.texto}</span>
        </li>
      ))}
    </ul>
  );
}

function Subtitulo({ children }: { children: ReactNode }) {
  return <h3 className="font-titulo text-base font-semibold text-pretty text-tinta">{children}</h3>;
}

/** Botones que se excluyen entre sí (diseño `.tb-op`), con `aria-pressed`. */
function Opciones<C extends string>({
  etiqueta,
  opciones,
  actual,
  alElegir,
}: {
  etiqueta: string;
  opciones: readonly (readonly [C, string])[];
  actual: C;
  alElegir: (clave: C) => void;
}) {
  return (
    <div role="group" aria-label={etiqueta} className="flex flex-wrap gap-2">
      {opciones.map(([clave, nombre]) => {
        const elegida = clave === actual;
        return (
          <button
            key={clave}
            type="button"
            aria-pressed={elegida}
            onClick={() => alElegir(clave)}
            className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-semibold ${FOCO} ${
              elegida
                ? 'border-indigo bg-indigo text-white'
                : 'border-[#d9d0bc] bg-white text-tinta hover:border-indigo'
            }`}
          >
            {nombre}
          </button>
        );
      })}
    </div>
  );
}

// 1 · Embudo ------------------------------------------------------------------------------------

export function SeccionEmbudo({
  resumen,
  filtrado,
}: {
  resumen: ResumenTablero;
  filtrado: boolean;
}) {
  const { embudo, umbrales } = resumen;
  const pasos = pasosDelEmbudo(embudo);
  const perdida = dondeSePierden(pasos);
  const mensajes = embudo.mensajesHastaCotizar;
  return (
    <Seccion
      numero={1}
      titulo="Embudo: cuánto avanzan los que llegan"
      intro="Cuántas personas pasan cada paso en el periodo y en cuál se quedan. El ancho de cada barra es el número de personas; el porcentaje es frente al paso anterior."
    >
      <ol aria-label="Pasos del embudo" className="flex flex-col gap-2">
        {pasos.map((paso, i) => (
          <li
            key={paso.nombre}
            className="grid min-h-11 grid-cols-[200px_1fr_170px] items-center gap-3.5 max-[760px]:grid-cols-[1fr_auto] max-[760px]:gap-y-1"
          >
            <span className="text-[15px] font-semibold">
              {paso.nombre}
              <small className="block text-xs font-normal text-suave">{paso.ayuda}</small>
            </span>
            <span
              aria-hidden="true"
              className="h-[22px] rounded bg-arena-media max-[760px]:order-last max-[760px]:col-span-2 max-[760px]:h-3.5"
            >
              <i className="block h-full rounded-r bg-indigo" style={{ width: `${paso.ancho}%` }} />
            </span>
            <span className="text-sm text-suave tabular-nums">
              <b className="mr-1.5 font-titulo text-lg text-tinta">{entero(paso.valor)}</b>
              {i === 0
                ? paso.valor === 0
                  ? 'sin visitas registradas'
                  : paso.valor === 1
                    ? 'persona'
                    : 'personas'
                : paso.pct === null
                  ? 'sin base para comparar'
                  : `${entero(paso.pct)} % del paso anterior`}
            </span>
          </li>
        ))}
      </ol>
      {filtrado ? (
        <p className="text-[13px] text-suave">
          «Entran» cuenta las visitas a la entrada del asesor: no se pueden separar por lista ni por
          tipo de cliente, porque aún no se sabe quién es.
        </p>
      ) : null}
      {perdida ? (
        <div className="rounded-[10px] border border-aviso-borde bg-aviso-fondo px-3.5 py-2.5 text-sm text-aviso-texto">
          <b>Aquí se pierden más:</b> de «{perdida.desde.nombre.toLowerCase()}» a «
          {perdida.hasta.nombre.toLowerCase()}» solo sigue el {entero(perdida.hasta.pct ?? 0)} %. Se
          quedan {entero(perdida.quedan)} {perdida.quedan === 1 ? 'persona' : 'personas'}.
        </div>
      ) : null}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3">
        <Cifra
          titulo="Mensajes promedio hasta cotizar"
          valor={
            mensajes === null ? <SinDato texto="Sin cotizaciones" /> : entero(Math.round(mensajes))
          }
          tono={
            mensajes !== null && mensajes > umbrales.mensajesHastaCotizar ? 'text-aviso' : undefined
          }
          detalle={
            mensajes !== null && mensajes > umbrales.mensajesHastaCotizar
              ? `Pasa de ${umbrales.mensajesHastaCotizar}: al cliente le está costando trabajo llegar a cotizar.`
              : `Si pasa de ${umbrales.mensajesHastaCotizar}, el asesor le está costando trabajo al cliente.`
          }
        />
        <Cifra
          titulo="Tiempo promedio hasta cotizar"
          valor={
            embudo.minutosHastaCotizar === null ? (
              <SinDato texto="Sin cotizaciones" />
            ) : (
              textoMinutos(embudo.minutosHastaCotizar)
            )
          }
          detalle="Desde el primer mensaje hasta pedir la cotización."
        />
        <Cifra
          titulo="Productos que quitaron del carrito"
          valor={entero(embudo.quitadosVeces)}
          detalle={
            embudo.quitados.length === 0 ? (
              'Nadie quitó productos en el periodo.'
            ) : (
              <span className="mt-1 flex flex-col gap-0.5">
                {embudo.quitados.slice(0, 3).map((q) => (
                  <span key={q.nombre} className="flex justify-between gap-3">
                    <span className="min-w-0 break-words">{q.nombre}</span>
                    <span className="whitespace-nowrap tabular-nums">
                      {entero(q.veces)} {q.veces === 1 ? 'vez' : 'veces'}
                    </span>
                  </span>
                ))}
              </span>
            )
          }
        />
      </div>
    </Seccion>
  );
}

// 2 · Clientes potenciales ----------------------------------------------------------------------

export const LISTAS_POTENCIALES = [
  ['llamar', 'Para llamar hoy'],
  ['nuevos', 'Registrados nuevos'],
  ['sin', 'Empezaron y no cotizaron'],
  ['vuelven', 'No vuelven'],
  ['asesor', 'Pidieron un asesor'],
] as const;
export type ListaPotencial = (typeof LISTAS_POTENCIALES)[number][0];

const AYUDA_POTENCIAL: Record<ListaPotencial, string> = {
  llamar: 'Cotizaron en los últimos 7 días, de mayor a menor valor. No depende del periodo.',
  nuevos: 'Se registraron desde la web en el periodo y no estaban en la base de Interoffice.',
  sin: 'Conversaron en el periodo y dejaron productos en el carrito, pero no pidieron la cotización.',
  vuelven:
    'Clientes que usaron el asesor y no han vuelto hace tiempo. Sirve para reactivarlos. No depende del periodo.',
  asesor: 'Pulsaron «Hablar con un asesor» en el chat durante el periodo.',
};

function NombreCliente({ cliente }: { cliente: ClientesTablero['mejores'][number]['cliente'] }) {
  return (
    <>
      {cliente.nombre}
      {cliente.esPrueba ? (
        <>
          {' '}
          <Etiqueta tono="apagado">Prueba</Etiqueta>
        </>
      ) : null}
      <span className={SUB}>
        Lista {cliente.lista} · {TIPOS_CLIENTE[cliente.tipo]}
      </span>
    </>
  );
}

export function SeccionPotenciales({
  clientes,
  cargando,
  lista,
  alElegirLista,
  dias,
  alElegirDias,
}: {
  clientes: ClientesTablero | null;
  cargando: boolean;
  lista: ListaPotencial;
  alElegirLista: (lista: ListaPotencial) => void;
  dias: string;
  alElegirDias: (dias: string) => void;
}) {
  const idDias = useId();
  const p = clientes?.potenciales;
  const cuentas: Record<ListaPotencial, number | null> = {
    llamar: p?.llamar.length ?? null,
    nuevos: p?.nuevos.length ?? null,
    sin: p?.sinCotizar.length ?? null,
    vuelven: p?.noVuelven.length ?? null,
    asesor: p?.pidieronAsesor.length ?? null,
  };
  return (
    <Seccion
      numero={2}
      titulo="Clientes potenciales"
      intro="Las listas de llamadas para el equipo comercial. Muestran nombres: cada vez que se abren queda en la auditoría."
    >
      <SubPestanas
        etiqueta="Tipo de cliente potencial"
        pestanas={LISTAS_POTENCIALES.map(([clave, nombre]) => [clave, nombre, cuentas[clave]])}
        actual={lista}
        alCambiar={alElegirLista}
      >
        <p className="text-sm text-tinta-media">{AYUDA_POTENCIAL[lista]}</p>
        {lista === 'vuelven' ? (
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <label htmlFor={idDias}>Sin usar el asesor hace más de</label>
            <select
              id={idDias}
              value={dias}
              onChange={(evento) => alElegirDias(evento.target.value)}
              className={`min-h-11 rounded-campo border border-borde-campo bg-white px-3 text-sm font-medium ${FOCO}`}
            >
              <option value="30">30 días</option>
              <option value="60">60 días</option>
              <option value="90">90 días</option>
            </select>
          </div>
        ) : null}
        {p ? (
          <div aria-busy={cargando || undefined} className={cargando ? 'opacity-60' : undefined}>
            <TablaPotencial lista={lista} p={p} />
          </div>
        ) : (
          <p role="status" className="text-sm text-suave">
            Cargando las listas…
          </p>
        )}
      </SubPestanas>
    </Seccion>
  );
}

function TablaPotencial({
  lista,
  p,
}: {
  lista: ListaPotencial;
  p: ClientesTablero['potenciales'];
}) {
  const titulo = LISTAS_POTENCIALES.find(([c]) => c === lista)?.[1] ?? '';
  const vacio = <p className="text-sm text-suave">No hay clientes con estos filtros.</p>;
  if (lista === 'llamar') {
    if (p.llamar.length === 0) return vacio;
    return (
      <Tabla titulo={titulo} anchoMinimo={680}>
        <Encabezado>
          <th scope="col" className={TH}>
            Cliente
          </th>
          <th scope="col" className={TH}>
            Cotización
          </th>
          <th scope="col" className={TH_NUM}>
            Total con IVA
          </th>
          <th scope="col" className={TH}>
            Fecha
          </th>
          <th scope="col" className={TH}>
            <span className="sr-only">Abrir</span>
          </th>
        </Encabezado>
        <tbody>
          {p.llamar.map((f) => (
            <tr key={f.cotizacionId} className={FILA}>
              <th scope="row" className={TH_FILA}>
                <NombreCliente cliente={f.cliente} />
              </th>
              <td className={TD}>{numeroCotizacion(f.numero)}</td>
              <td className={NUM}>{pesos(f.totalConIva)}</td>
              <td className={TD}>{fechaCorta(f.fecha)}</td>
              <td className={TD}>
                <Link href={`/cotizaciones/${f.cotizacionId}`} className={ENLACE}>
                  Ver cotización
                  <span className="sr-only">
                    {' '}
                    {numeroCotizacion(f.numero)} de {f.cliente.nombre}
                  </span>
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </Tabla>
    );
  }
  if (lista === 'nuevos') {
    if (p.nuevos.length === 0) return vacio;
    return (
      <Tabla titulo={titulo} anchoMinimo={680}>
        <Encabezado>
          <th scope="col" className={TH}>
            Cliente
          </th>
          <th scope="col" className={TH}>
            Tipo
          </th>
          <th scope="col" className={TH_NUM}>
            Cotizaciones
          </th>
          <th scope="col" className={TH}>
            Se registró
          </th>
          <th scope="col" className={TH}>
            <span className="sr-only">Abrir</span>
          </th>
        </Encabezado>
        <tbody>
          {p.nuevos.map((f) => (
            <tr key={f.cliente.id} className={FILA}>
              <th scope="row" className={TH_FILA}>
                <NombreCliente cliente={f.cliente} />
              </th>
              <td className={TD}>{TIPOS_CLIENTE[f.cliente.tipo]}</td>
              <td className={NUM}>{entero(f.cotizaciones)}</td>
              <td className={TD}>{fechaCorta(f.fecha)}</td>
              <td className={TD}>
                <Link href={`/clientes/${f.cliente.id}`} className={ENLACE}>
                  Ver cliente<span className="sr-only"> {f.cliente.nombre}</span>
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </Tabla>
    );
  }
  if (lista === 'sin') {
    if (p.sinCotizar.length === 0) return vacio;
    return (
      <Tabla titulo={titulo} anchoMinimo={680}>
        <Encabezado>
          <th scope="col" className={TH}>
            Cliente
          </th>
          <th scope="col" className={TH}>
            En el carrito
          </th>
          <th scope="col" className={TH_NUM}>
            Valor sin IVA
          </th>
          <th scope="col" className={TH}>
            Última actividad
          </th>
          <th scope="col" className={TH}>
            <span className="sr-only">Abrir</span>
          </th>
        </Encabezado>
        <tbody>
          {p.sinCotizar.map((f, i) => (
            <tr key={`${f.cliente.id}-${i}`} className={FILA}>
              <th scope="row" className={TH_FILA}>
                <NombreCliente cliente={f.cliente} />
              </th>
              <td className={`${TD} max-w-[38ch]`}>{f.lineas}</td>
              <td className={NUM}>{pesos(f.valorSinIva)}</td>
              <td className={TD}>{fechaCorta(f.fecha)}</td>
              <td className={TD}>
                {f.conversacionId ? (
                  <Link href={`/conversaciones/${f.conversacionId}`} className={ENLACE}>
                    Ver conversación<span className="sr-only"> de {f.cliente.nombre}</span>
                  </Link>
                ) : (
                  <SinDato texto="Sin conversación" />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Tabla>
    );
  }
  if (lista === 'vuelven') {
    if (p.noVuelven.length === 0) return vacio;
    return (
      <Tabla titulo={titulo} anchoMinimo={680}>
        <Encabezado>
          <th scope="col" className={TH}>
            Cliente
          </th>
          <th scope="col" className={TH}>
            Última vez
          </th>
          <th scope="col" className={TH_NUM}>
            Cotizado antes, sin IVA
          </th>
          <th scope="col" className={TH_NUM}>
            Días sin volver
          </th>
          <th scope="col" className={TH}>
            <span className="sr-only">Abrir</span>
          </th>
        </Encabezado>
        <tbody>
          {p.noVuelven.map((f) => (
            <tr key={f.cliente.id} className={FILA}>
              <th scope="row" className={TH_FILA}>
                <NombreCliente cliente={f.cliente} />
              </th>
              <td className={TD}>
                {fechaCorta(f.ultimaVez)}
                {f.cotizoAlFinal ? null : <span className={SUB}>sin cotizar</span>}
              </td>
              <td className={NUM}>{pesos(f.valorSinIva)}</td>
              <td className={NUM}>{entero(f.diasSinVolver)}</td>
              <td className={TD}>
                <Link href={`/clientes/${f.cliente.id}`} className={ENLACE}>
                  Ver cliente<span className="sr-only"> {f.cliente.nombre}</span>
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </Tabla>
    );
  }
  if (p.pidieronAsesor.length === 0) return vacio;
  return (
    <Tabla titulo={titulo} anchoMinimo={680}>
      <Encabezado>
        <th scope="col" className={TH}>
          Cliente
        </th>
        <th scope="col" className={TH}>
          Momento
        </th>
        <th scope="col" className={TH_NUM}>
          Carrito sin IVA
        </th>
        <th scope="col" className={TH}>
          Cotizó
        </th>
        <th scope="col" className={TH}>
          <span className="sr-only">Abrir</span>
        </th>
      </Encabezado>
      <tbody>
        {p.pidieronAsesor.map((f, i) => (
          <tr key={`${f.momento}-${i}`} className={FILA}>
            <th scope="row" className={TH_FILA}>
              {f.cliente ? <NombreCliente cliente={f.cliente} /> : 'Sin identificar'}
            </th>
            <td className={TD}>
              {new Intl.DateTimeFormat('es-CO', {
                timeZone: 'America/Bogota',
                dateStyle: 'short',
                timeStyle: 'short',
              }).format(new Date(f.momento))}
            </td>
            <td className={NUM}>{pesos(f.carritoSinIva)}</td>
            <td className={TD}>
              {f.cotizacion?.numero ? `Sí, ${numeroCotizacion(f.cotizacion.numero)}` : 'No'}
            </td>
            <td className={TD}>
              {f.conversacionId ? (
                <Link href={`/conversaciones/${f.conversacionId}`} className={ENLACE}>
                  Ver conversación
                  <span className="sr-only">
                    {' '}
                    de {f.cliente?.nombre ?? 'un cliente sin identificar'}
                  </span>
                </Link>
              ) : (
                <SinDato texto="Sin conversación" />
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </Tabla>
  );
}

/**
 * Las pestañas de una sección (diseño `.tb-tabs`): con la cuenta de cada una y las flechas para
 * pasar de una a otra (activación automática).
 */
function SubPestanas<C extends string>({
  etiqueta,
  pestanas,
  actual,
  alCambiar,
  children,
}: {
  etiqueta: string;
  pestanas: readonly (readonly [C, string, number | null])[];
  actual: C;
  alCambiar: (clave: C) => void;
  children: ReactNode;
}) {
  const id = useId();
  const botones = useRef<(HTMLButtonElement | null)[]>([]);
  function alTecla(evento: KeyboardEvent<HTMLDivElement>) {
    if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
    const indice = pestanas.findIndex(([c]) => c === actual);
    const ultimo = pestanas.length - 1;
    const destino =
      evento.key === 'ArrowRight'
        ? (indice + 1) % pestanas.length
        : evento.key === 'ArrowLeft'
          ? (indice - 1 + pestanas.length) % pestanas.length
          : evento.key === 'Home'
            ? 0
            : evento.key === 'End'
              ? ultimo
              : null;
    if (destino === null) return;
    evento.preventDefault();
    alCambiar(pestanas[destino]![0]);
    botones.current[destino]?.focus();
  }
  return (
    <>
      <div
        role="tablist"
        aria-label={etiqueta}
        onKeyDown={alTecla}
        className="flex flex-wrap gap-1.5 border-b border-filete pb-2.5"
      >
        {pestanas.map(([clave, nombre, cuenta], i) => {
          const elegida = clave === actual;
          return (
            <button
              key={clave}
              ref={(b) => {
                botones.current[i] = b;
              }}
              id={`${id}-${clave}`}
              type="button"
              role="tab"
              aria-selected={elegida}
              aria-controls={`${id}-panel`}
              tabIndex={elegida ? 0 : -1}
              onClick={() => alCambiar(clave)}
              className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] px-3.5 text-sm font-semibold ${FOCO} ${
                elegida
                  ? 'bg-lila text-indigo shadow-[inset_0_-3px_0_var(--color-indigo)]'
                  : 'text-tinta-media hover:bg-arena-media'
              }`}
            >
              {nombre}
              {cuenta === null ? null : (
                <em className="rounded-full border border-[#d9d0bc] bg-white px-2 py-px text-xs text-tinta-media not-italic tabular-nums">
                  <span aria-hidden="true">{entero(cuenta)}</span>
                  <span className="sr-only">
                    , {entero(cuenta)} {cuenta === 1 ? 'cliente' : 'clientes'}
                  </span>
                </em>
              )}
            </button>
          );
        })}
      </div>
      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-${actual}`}
        tabIndex={0}
        className={`flex min-w-0 flex-col gap-3 rounded-md ${FOCO}`}
      >
        {children}
      </div>
    </>
  );
}

// 3 · Mejores clientes --------------------------------------------------------------------------

const TONO_GRUPO: Record<Grupo, string> = {
  ALTO: 'bg-ok-fondo text-ok',
  RIESGO: 'bg-error-fondo text-error-texto',
  NUEVO: 'bg-lila text-indigo',
  OCASIONAL: 'bg-arena-media text-tinta-media',
};

function PildoraGrupo({ grupo }: { grupo: Grupo }) {
  return (
    <span
      className={`rounded-full px-2.5 py-[3px] text-xs font-bold whitespace-nowrap ${TONO_GRUPO[grupo]}`}
    >
      {NOMBRE_GRUPO[grupo]}
    </span>
  );
}

export function SeccionMejores({
  clientes,
  cargando,
}: {
  clientes: ClientesTablero | null;
  cargando: boolean;
}) {
  const [grupo, setGrupo] = useState<Grupo | ''>('');
  const todos = clientes?.mejores ?? [];
  const filas = grupo ? todos.filter((m) => m.grupo === grupo) : todos;
  // Las cuentas vienen de la API, de todos los clientes: la lista va cortada por grupo.
  const cuenta = (g: Grupo | '') =>
    !clientes
      ? 0
      : g
        ? clientes.grupos[g]
        : Object.values(clientes.grupos).reduce((suma, n) => suma + n, 0);
  const opciones = (['', 'ALTO', 'RIESGO', 'NUEVO', 'OCASIONAL'] as const).map(
    (g) => [g, `${g ? NOMBRE_GRUPO[g] : 'Todos'} (${entero(cuenta(g))})`] as const,
  );
  const cierre = clientes?.cierre;
  return (
    <Seccion
      numero={3}
      titulo="Mejores clientes por cotización"
      intro="Clasificados por qué tan reciente, qué tan seguido y por cuánto cotizan (todas sus cotizaciones, no solo las del periodo). Use el filtro «Lista» de arriba para ver solo una lista."
    >
      {clientes ? (
        <div
          aria-busy={cargando || undefined}
          className={`flex flex-col gap-3.5 ${cargando ? 'opacity-60' : ''}`}
        >
          <Opciones
            etiqueta="Grupo de clientes"
            opciones={opciones}
            actual={grupo}
            alElegir={setGrupo}
          />
          {filas.length === 0 ? (
            <p className="text-sm text-suave">No hay clientes con estos filtros.</p>
          ) : (
            <Tabla titulo="Mejores clientes por cotización" anchoMinimo={820}>
              <Encabezado>
                <th scope="col" className={TH}>
                  Cliente
                </th>
                <th scope="col" className={TH}>
                  Lista
                </th>
                <th scope="col" className={TH_NUM}>
                  Valor cotizado sin IVA
                </th>
                <th scope="col" className={TH_NUM}>
                  Cotizaciones
                </th>
                <th scope="col" className={TH_NUM}>
                  Ticket promedio
                </th>
                <th scope="col" className={TH}>
                  Última cotización
                </th>
                <th scope="col" className={TH}>
                  Grupo
                </th>
              </Encabezado>
              <tbody>
                {filas.map((m) => (
                  <tr key={m.cliente.id} className={FILA}>
                    <th scope="row" className={TH_FILA}>
                      <Link href={`/clientes/${m.cliente.id}`} className={ENLACE_EN_FILA}>
                        {m.cliente.nombre}
                      </Link>
                      {m.cliente.esPrueba ? (
                        <>
                          {' '}
                          <Etiqueta tono="apagado">Prueba</Etiqueta>
                        </>
                      ) : null}
                      <span className={SUB}>{TIPOS_CLIENTE[m.cliente.tipo]}</span>
                    </th>
                    <td className={TD}>Lista {m.cliente.lista}</td>
                    <td className={NUM}>{pesos(m.valorSinIva)}</td>
                    <td className={NUM}>{entero(m.cotizaciones)}</td>
                    <td className={NUM}>{pesos(m.ticketPromedio)}</td>
                    <td className={TD}>{fechaCorta(m.ultima)}</td>
                    <td className={TD}>
                      <PildoraGrupo grupo={m.grupo} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Tabla>
          )}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-4">
            <ul className="flex flex-col gap-1.5 text-sm text-tinta-media">
              <li>
                <PildoraGrupo grupo="ALTO" /> cotizaron 2 o más veces en los últimos 30 días, por un
                valor entre el 25 % más alto.
              </li>
              <li>
                <PildoraGrupo grupo="RIESGO" /> antes cotizaban mucho y llevan más de 45 días sin
                cotizar.
              </li>
              <li>
                <PildoraGrupo grupo="NUEVO" /> su primera cotización fue en los últimos 30 días.
              </li>
              <li>
                <PildoraGrupo grupo="OCASIONAL" /> los demás que cotizaron.
              </li>
            </ul>
            {cierre ? (
              <Cifra
                titulo="Tasa de cierre del periodo"
                valor={
                  cierre.tasaPct === null ? (
                    <SinDato texto="Sin cotizaciones marcadas" />
                  ) : (
                    porcentaje(cierre.tasaPct)
                  )
                }
                detalle={
                  <>
                    {entero(cierre.ganadas)} ganadas y {entero(cierre.perdidas)} perdidas;{' '}
                    {entero(cierre.enSeguimiento + cierre.sinMarcar)} siguen abiertas o sin marcar.
                    Se marcan en{' '}
                    <Link href="/cotizaciones" className={ENLACE}>
                      Cotizaciones
                    </Link>
                    .
                  </>
                }
              />
            ) : null}
          </div>
        </div>
      ) : (
        <p role="status" className="text-sm text-suave">
          Cargando los clientes…
        </p>
      )}
    </Seccion>
  );
}

// 4 · Demanda -----------------------------------------------------------------------------------

function EstadoProducto({ estado, desde }: { estado: string | null; desde: string | null }) {
  if (estado === 'AGOTADO') return <Etiqueta tono="error">Agotado</Etiqueta>;
  if (estado === 'PROXIMAMENTE') {
    return (
      <Etiqueta tono="alerta">
        {desde ? `Llega el ${fechaCorta(`${desde}T12:00:00Z`)}` : 'Próximamente'}
      </Etiqueta>
    );
  }
  if (estado === 'DISPONIBLE') return <Etiqueta tono="bien">Ya disponible</Etiqueta>;
  if (estado === 'NO_APLICA') return <Etiqueta tono="apagado">Sin inventario</Etiqueta>;
  return <SinDato texto="Paquete o producto eliminado" />;
}

export function SeccionDemanda({ resumen }: { resumen: ResumenTablero }) {
  const [medida, setMedida] = useState<'u' | 'v'>('u');
  const d = resumen.demanda;
  const top = medida === 'u' ? d.porUnidades : d.porValor;
  return (
    <Seccion
      numero={4}
      titulo="Demanda de productos"
      intro="Lo que más cotizan los clientes y lo que pidieron y no había. Sirve para compras."
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-4">
        <div className="flex min-w-0 flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <Subtitulo>Más cotizados</Subtitulo>
            <Opciones
              etiqueta="Ordenar los más cotizados por"
              opciones={[
                ['u', 'Unidades'],
                ['v', 'Valor'],
              ]}
              actual={medida}
              alElegir={setMedida}
            />
          </div>
          <Barras
            titulo={`Más cotizados por ${medida === 'u' ? 'unidades' : 'valor sin IVA'}`}
            vacio="Nadie cotizó en el periodo."
            barras={top.map((p) => ({
              clave: `${p.nombre}-${p.codigo ?? ''}`,
              nombre: p.nombre,
              sub: `${entero(p.cotizaciones)} ${p.cotizaciones === 1 ? 'cotización' : 'cotizaciones'}`,
              valor: medida === 'u' ? p.unidades : p.valorSinIva,
              texto: medida === 'u' ? `${entero(p.unidades)} u.` : pesos(p.valorSinIva),
            }))}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-2.5">
          <div className="flex min-h-11 items-center">
            <Subtitulo>Por categoría</Subtitulo>
          </div>
          <Barras
            titulo="Valor cotizado sin IVA por categoría"
            vacio="Nadie cotizó en el periodo."
            barras={d.porCategoria.map((c) => ({
              clave: c.nombre,
              nombre: c.nombre,
              valor: c.valorSinIva,
              texto: pesos(c.valorSinIva),
            }))}
          />
        </div>
      </div>

      <Subtitulo>Demanda que no se pudo atender</Subtitulo>
      <p className="-mt-1.5 text-sm text-suave">
        Líneas cotizadas que quedaron por confirmar porque el producto estaba agotado, llegaba
        después o pedían más del stock. El estado es el de hoy. Dice qué importar o reponer.
      </p>
      {d.noAtendida.length === 0 ? (
        <p className="text-sm text-suave">Ninguna línea quedó por confirmar en el periodo.</p>
      ) : (
        <Tabla titulo="Demanda que no se pudo atender" anchoMinimo={560}>
          <Encabezado>
            <th scope="col" className={TH}>
              Producto
            </th>
            <th scope="col" className={TH}>
              Estado hoy
            </th>
            <th scope="col" className={TH_NUM}>
              Unidades pedidas
            </th>
            <th scope="col" className={TH_NUM}>
              Cotizaciones
            </th>
            <th scope="col" className={TH_NUM}>
              Valor sin IVA
            </th>
          </Encabezado>
          <tbody>
            {d.noAtendida.map((f) => (
              <tr key={`${f.nombre}-${f.codigo ?? ''}`} className={FILA}>
                <th scope="row" className={TH_FILA}>
                  {f.nombre}
                  {f.codigo ? <span className={`${SUB} font-mono`}>{f.codigo}</span> : null}
                </th>
                <td className={TD}>
                  <EstadoProducto estado={f.estado} desde={f.disponibleDesde} />
                </td>
                <td className={NUM}>{entero(f.unidades)}</td>
                <td className={NUM}>{entero(f.cotizaciones)}</td>
                <td className={NUM}>
                  {f.valorSinIva > 0 ? pesos(f.valorSinIva) : 'Sin precio en la lista'}
                </td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-4">
        <div className="flex min-w-0 flex-col gap-2.5">
          <Subtitulo>Lo que buscaron y no está en el catálogo</Subtitulo>
          {d.sinResultado.length === 0 ? (
            <p className="text-sm text-suave">Todas las búsquedas del periodo encontraron algo.</p>
          ) : (
            <Tabla titulo="Búsquedas sin resultado">
              <Encabezado>
                <th scope="col" className={TH}>
                  Lo que buscaron
                </th>
                <th scope="col" className={TH_NUM}>
                  Veces
                </th>
                <th scope="col" className={TH_NUM}>
                  Conversaciones
                </th>
              </Encabezado>
              <tbody>
                {d.sinResultado.map((b) => (
                  <tr key={b.texto} className={FILA}>
                    <th scope="row" className={`${TD} text-left font-normal break-words`}>
                      «{b.texto}»
                    </th>
                    <td className={NUM}>{entero(b.veces)}</td>
                    <td className={NUM}>{entero(b.conversaciones)}</td>
                  </tr>
                ))}
              </tbody>
            </Tabla>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2.5">
          <Subtitulo>Más recomendados frente a más cotizados</Subtitulo>
          {d.recomendadosYCotizados.length === 0 ? (
            <p className="text-sm text-suave">El asesor no mostró tarjetas en el periodo.</p>
          ) : (
            <Tabla titulo="Recomendados frente a cotizados">
              <Encabezado>
                <th scope="col" className={TH}>
                  Producto
                </th>
                <th scope="col" className={TH_NUM}>
                  Recomendado
                </th>
                <th scope="col" className={TH_NUM}>
                  Cotizado
                </th>
              </Encabezado>
              <tbody>
                {d.recomendadosYCotizados.map((r) => (
                  <tr key={r.nombre} className={FILA}>
                    <th scope="row" className={TH_FILA}>
                      {r.nombre}
                    </th>
                    <td className={NUM}>
                      {entero(r.recomendado)}{' '}
                      <span className="text-xs text-suave">
                        {r.recomendado === 1 ? 'conversación' : 'conversaciones'}
                      </span>
                    </td>
                    <td className={NUM}>
                      {entero(r.cotizado)}{' '}
                      <span className="text-xs text-suave">
                        {r.cotizado === 1 ? 'cotización' : 'cotizaciones'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Tabla>
          )}
        </div>
      </div>
    </Seccion>
  );
}

// 5 · Costos de la IA ---------------------------------------------------------------------------

export function SeccionCostos({ resumen }: { resumen: ResumenTablero }) {
  const c = resumen.costos;
  const nombreMes = MESES[Number(c.mes.slice(5, 7)) - 1] ?? '';
  const pasa =
    c.proyeccionMesUsd !== null &&
    c.topeMensualUsd !== null &&
    c.proyeccionMesUsd > c.topeMensualUsd;
  const agentes = c.porAgente.filter((a) => a.usd > 0);
  const leidos = c.cobrado.leidos;
  const hastas = leidos.flatMap((l) => (l.datosHasta ? [l.datosHasta] : [])).sort();
  return (
    <Seccion
      numero={5}
      titulo="Costos de la IA"
      intro={
        <>
          Lo que cuesta la IA frente a lo que produce. Es el gasto de todo el asesor: no se separa
          por lista ni por tipo de cliente. El detalle por día y el tope están en{' '}
          <Link href="/ia/gasto" className={ENLACE}>
            Gasto de la IA
          </Link>
          .
        </>
      }
    >
      <AvisoSinPrecio modelos={c.sinPrecio} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
        <Cifra
          titulo="Gasto del periodo"
          valor={dolares(c.periodoUsd)}
          detalle={
            c.topeMensualUsd === null
              ? `${mayuscula(nombreMes)} lleva ${dolares(c.mesUsd)}, sin tope mensual`
              : `${mayuscula(nombreMes)} lleva ${dolares(c.mesUsd)} de un tope de ${dolares(c.topeMensualUsd)}`
          }
        />
        <Cifra
          titulo="Cobrado por los proveedores"
          valor={
            leidos.length === 0 && c.cobrado.totales.length === 0 ? (
              <SinDato texto="Sin conectar" />
            ) : (
              textoTotales(sumarPorMoneda([c.cobrado.totales]))
            )
          }
          detalle={
            leidos.length === 0 ? (
              <>
                Conéctelos en{' '}
                <Link href="/ia/gasto" className={ENLACE}>
                  Gasto de la IA
                </Link>
              </>
            ) : (
              `${leidos
                .map((l) =>
                  esProveedor(l.proveedor) ? NOMBRE_PROVEEDOR[l.proveedor] : l.proveedor,
                )
                .join(', ')}${hastas[0] ? `, datos hasta el ${diaCorto(hastas[0])}` : ''}`
            )
          }
        />
        <Cifra
          titulo="Por conversación"
          valor={
            c.porConversacionUsd === null ? (
              <SinDato texto="Sin conversaciones" />
            ) : (
              dolares(c.porConversacionUsd)
            )
          }
          detalle="promedio del periodo"
        />
        <Cifra
          titulo="Por cotización"
          valor={
            c.porCotizacionUsd === null ? (
              <SinDato texto="Sin cotizaciones" />
            ) : (
              dolares(c.porCotizacionUsd)
            )
          }
          detalle="gasto dividido entre cotizaciones"
        />
        <Cifra
          titulo={`Proyección de ${nombreMes}`}
          valor={
            c.proyeccionMesUsd === null ? (
              <SinDato texto="Aún sin base para proyectar" />
            ) : (
              dolares(c.proyeccionMesUsd)
            )
          }
          tono={pasa ? 'text-aviso' : undefined}
          borde={pasa ? 'aviso' : undefined}
          detalle={
            c.proyeccionMesUsd === null
              ? 'Se calcula desde el segundo día del mes.'
              : c.topeMensualUsd !== null && c.mesUsd >= c.topeMensualUsd
                ? `Ya pasó el tope de ${dolares(c.topeMensualUsd)}.`
                : pasa && c.diaTope
                  ? `Pasaría el tope hacia el ${c.diaTope} de ${nombreMes}.`
                  : pasa && c.topeMensualUsd !== null
                    ? `Pasaría el tope de ${dolares(c.topeMensualUsd)} este mes.`
                    : 'Al ritmo de lo que va del mes.'
          }
        />
      </div>
      {c.usadoPct !== null && c.topeMensualUsd !== null ? (
        <div>
          <Medidor
            nombre={`Gastado del tope de ${nombreMes}`}
            pct={c.usadoPct}
            texto={`${dolares(c.mesUsd)} de ${dolares(c.topeMensualUsd)} (${porcentaje(c.usadoPct)})`}
          />
          <p className="mt-1.5 text-[13px] text-suave">
            {porcentaje(c.usadoPct)} del tope mensual.{' '}
            {c.accionAlTope === 'BLOQUEAR'
              ? 'Al llegar al tope, la IA se detiene.'
              : c.accionAlTope === 'DEGRADAR'
                ? 'Al llegar al tope, la IA sigue con el modelo económico.'
                : null}
          </p>
        </div>
      ) : null}
      <Subtitulo>Gasto del periodo por agente</Subtitulo>
      <Barras
        titulo="Gasto del periodo por agente"
        vacio="Sin gasto de la IA en el periodo."
        barras={agentes.map((a) => {
          const info = AGENTE[a.agente as Agente];
          return {
            clave: a.agente,
            nombre: info ? (info.apodo ? `${info.nombre} (${info.apodo})` : info.nombre) : a.agente,
            valor: a.usd,
            texto: dolares(a.usd),
          };
        })}
      />
    </Seccion>
  );
}

// 6 · Correo ------------------------------------------------------------------------------------

/** «4:00 p. m.», en la hora de Colombia. */
function horaCorta(instante: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    timeStyle: 'short',
  }).format(new Date(instante));
}

export function SeccionCorreo({ resumen }: { resumen: ResumenTablero }) {
  const c = resumen.correo;
  const usados = c.hoy?.usados ?? c.hoyEnviados;
  const restantes = c.hoy?.restantes ?? Math.max(0, c.cupoDiario - usados);
  const pct = c.cupoDiario > 0 ? (usados / c.cupoDiario) * 100 : 0;
  return (
    <Seccion
      numero={6}
      titulo="Correo: cupo de Brevo"
      intro={`El plan de Brevo permite ${entero(c.cupoDiario)} correos al día. Las cotizaciones, los avisos de contraseña y los correos del panel salen del mismo cupo.`}
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-4">
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <Subtitulo>Hoy</Subtitulo>
            <span className="font-titulo text-[22px] font-bold tabular-nums">
              {entero(usados)}{' '}
              <span className="font-sans text-sm font-medium text-suave">
                de {entero(c.cupoDiario)}
              </span>
            </span>
          </div>
          <Medidor
            nombre="Correos de hoy"
            pct={pct}
            texto={`Hoy van ${entero(usados)} de ${entero(c.cupoDiario)} correos (${porcentaje(Math.round(pct))})`}
          />
          <p className="text-sm text-tinta-media">
            {textoCorreosPorTipo(c.hoyPorTipo)}. Quedan {entero(restantes)}. El panel avisa al pasar
            el {entero(c.avisoPct)} %.
          </p>
          <p className="text-[13px] text-suave">
            {!c.hoy
              ? 'Brevo aún no se ha leído hoy: el total es el que cuenta el sistema.'
              : c.hoy.segun === 'BREVO'
                ? `El total es el que dio Brevo a las ${horaCorta(c.hoy.leidoAt)}; el detalle por tipo, el que cuenta el sistema.`
                : `El total es el que cuenta el sistema: Brevo (leído a las ${horaCorta(c.hoy.leidoAt)}) no ha descontado estos correos de su saldo.`}
          </p>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
          <Cifra
            titulo="En el periodo"
            valor={entero(c.periodoEnviados)}
            detalle="correos enviados"
          />
          <Cifra
            titulo="Día con más correos"
            valor={c.diaConMas ? entero(c.diaConMas.correos) : <SinDato texto="Sin correos" />}
            detalle={c.diaConMas ? `el ${diaDelMes(c.diaConMas.dia)}` : 'en el periodo'}
          />
          <Cifra
            titulo="Fallidos"
            valor={entero(c.fallidos)}
            tono={c.fallidos > 0 ? 'text-error' : undefined}
            detalle="envíos que el servidor de correo no aceptó"
          />
        </div>
      </div>
    </Seccion>
  );
}

// 7 · Calidad y horarios ------------------------------------------------------------------------

export function SeccionAtencion({ resumen }: { resumen: ResumenTablero }) {
  const a = resumen.atencion;
  return (
    <Seccion
      numero={7}
      titulo="Calidad de la atención y horarios"
      intro="Qué tan útil le parece el asesor al cliente, y a qué horas llegan, para saber cuándo tener a alguien de comercial disponible."
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3">
        <Cifra
          titulo="Respuestas útiles"
          href="/retroalimentacion"
          valor={
            a.utilesPct === null ? <SinDato texto="Sin calificaciones" /> : porcentaje(a.utilesPct)
          }
          detalle={
            a.calificaciones === 0
              ? 'Nadie calificó respuestas en el periodo'
              : `${entero(a.utiles)} de ${entero(a.calificaciones)} calificaciones del periodo`
          }
        />
        <Cifra
          titulo="Calificación del evaluador"
          valor={
            a.evaluadorDe5 === null ? (
              <SinDato texto="Sin conversaciones calificadas" />
            ) : (
              `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(a.evaluadorDe5)} de 5`
            )
          }
          detalle={
            a.evaluadorDe5 === null
              ? 'El evaluador no calificó conversaciones en el periodo (puede estar apagado).'
              : `promedio de ${entero(a.calificadasEvaluador)} ${a.calificadasEvaluador === 1 ? 'conversación calificada' : 'conversaciones calificadas'}`
          }
        />
        <Cifra
          titulo="Conversaciones con cotización por confirmar"
          valor={entero(a.conversacionesPorConfirmar)}
          detalle="tienen una línea agotada, que llega después o que pide más de lo que hay"
        />
      </div>
      <Subtitulo>Cuándo llegan los clientes</Subtitulo>
      <MapaHorario mapa={a.mapaHorario} />
    </Seccion>
  );
}

/**
 * Diseño `.tb-mapa`: conversaciones por día y hora, en una escala de un solo tono. Va de 7 a 18 y
 * se alarga si hubo conversaciones antes o después. Es una tabla: el lector de pantalla la recorre
 * y cada celda dice su día, su hora y su cifra. Con el teclado hay una sola parada del tabulador
 * y las flechas pasan de celda en celda. La celda señalada (ratón o foco) se escribe en una línea
 * fija sobre el mapa, no en un aviso flotante: no tapa nada ni se recorta (WCAG 1.4.13).
 */
function MapaHorario({ mapa }: { mapa: readonly (readonly number[])[] }) {
  const horas = horasDelMapa(mapa);
  const [activa, setActiva] = useState<[number, number]>([0, 0]);
  const [senalada, setSenalada] = useState<[number, number] | null>(null);
  const tabla = useRef<HTMLTableElement>(null);
  const maximo = Math.max(0, ...mapa.flatMap((fila) => horas.map((h) => fila[h] ?? 0)));
  const [diaS, colS] = senalada ?? [-1, -1];
  const horaS = horas[colS];
  const lectura =
    senalada && horaS !== undefined
      ? mayuscula(textoCelda(diaS, horaS, mapa[diaS]?.[horaS] ?? 0))
      : 'Pase el ratón o el foco por una celda para ver su cifra.';

  function tecla(evento: KeyboardEvent<HTMLTableElement>) {
    const [dia, col] = activa;
    const ultima = horas.length - 1;
    const destino: [number, number] | null =
      evento.key === 'ArrowRight'
        ? [dia, Math.min(ultima, col + 1)]
        : evento.key === 'ArrowLeft'
          ? [dia, Math.max(0, col - 1)]
          : evento.key === 'ArrowDown'
            ? [Math.min(6, dia + 1), col]
            : evento.key === 'ArrowUp'
              ? [Math.max(0, dia - 1), col]
              : evento.key === 'Home'
                ? [dia, 0]
                : evento.key === 'End'
                  ? [dia, ultima]
                  : null;
    if (!destino) return;
    evento.preventDefault();
    setActiva(destino);
    setSenalada(destino);
    tabla.current
      ?.querySelector<HTMLElement>(`[data-celda="${destino[0]}-${destino[1]}"]`)
      ?.focus();
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-tinta-media">{resumenMapa(mapa)}</p>
      <p aria-hidden="true" className="min-h-5 text-[13px] font-semibold text-tinta tabular-nums">
        {lectura}
      </p>
      <div className="overflow-x-auto">
        <table
          ref={tabla}
          onKeyDown={tecla}
          onMouseLeave={() => setSenalada(null)}
          className="w-full table-fixed border-separate border-spacing-[3px] text-xs text-suave"
          style={{ minWidth: 60 + horas.length * 40 }}
        >
          <caption className="sr-only">
            Conversaciones por día y hora, en la hora de Colombia. Use las flechas para recorrer las
            celdas.
          </caption>
          <thead>
            <tr>
              <td className="w-11" aria-hidden="true" />
              {horas.map((h) => (
                <th key={h} scope="col" className="text-center font-normal">
                  {h}
                  <span className="sr-only">:00</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DIAS_MAPA.map((dia, d) => (
              <tr key={dia}>
                <th scope="row" className="pr-1 text-left font-semibold text-tinta-media">
                  <span aria-hidden="true">{dia}</span>
                  <span className="sr-only">{DIAS_MAPA_LARGOS[d]}</span>
                </th>
                {horas.map((h, c) => {
                  const valor = mapa[d]?.[h] ?? 0;
                  return (
                    <td key={h} className="p-0">
                      <div
                        data-celda={`${d}-${c}`}
                        tabIndex={activa[0] === d && activa[1] === c ? 0 : -1}
                        onFocus={() => {
                          setActiva([d, c]);
                          setSenalada([d, c]);
                        }}
                        onBlur={() => setSenalada(null)}
                        onMouseEnter={() => setSenalada([d, c])}
                        className={`h-[30px] rounded outline-none hover:ring-2 hover:ring-tinta focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-tinta ${
                          valor === 0 ? 'ring-1 ring-filete ring-inset' : ''
                        }`}
                        style={{ background: ESCALA_MAPA[nivelMapa(valor, maximo)] }}
                      >
                        <span className="sr-only">{textoCelda(d, h, valor)}</span>
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div aria-hidden="true" className="flex items-center gap-1 text-xs text-suave">
        <span>Menos</span>
        {ESCALA_MAPA.map((color) => (
          <i
            key={color}
            className="inline-block h-3 w-[22px] rounded-[3px]"
            style={{ background: color }}
          />
        ))}
        <span>Más conversaciones</span>
      </div>
    </div>
  );
}
