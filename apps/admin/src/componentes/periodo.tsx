'use client';

import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import {
  anteriorDe,
  diasDe,
  MAX_DIAS_PERIODO,
  diaCorto,
  type IdPeriodo,
  IDS_PERIODO,
  indiceMes,
  NOMBRE_PERIODO,
  nombreLargoDia,
  type Rango,
  rangoDe,
  semanasDelMes,
  textoRango,
  textoRangoConDias,
  tituloMes,
} from '../lib/periodo-gasto';
import { Boton } from './ui';

const MESES_ATRAS = 24;

export interface PeriodoElegido {
  id: IdPeriodo;
  rango: Rango;
  comparar: boolean;
}

const DIAS_CORTOS = [
  ['lun', 'lunes'],
  ['mar', 'martes'],
  ['mié', 'miércoles'],
  ['jue', 'jueves'],
  ['vie', 'viernes'],
  ['sáb', 'sábado'],
  ['dom', 'domingo'],
] as const;

const ICONO = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/**
 * El periodo del tablero de gasto (diseño PanelGasto `.fe-*`): un botón con el periodo y sus
 * fechas que abre la ventana de periodos rápidos, los usados hace poco, dos meses de calendario
 * y «Comparar con el periodo anterior». Nada cambia hasta «Aplicar».
 */
export function SelectorPeriodo({
  hoy,
  elegido,
  recientes,
  alAplicar,
}: {
  /** El día de hoy en Colombia, según la API. */
  hoy: string;
  elegido: PeriodoElegido;
  /** Los periodos rápidos usados hace poco (hasta 3). */
  recientes: readonly Exclude<IdPeriodo, 'pers'>[];
  alAplicar: (periodo: PeriodoElegido) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const idEtiqueta = useId();
  const idBoton = useId();

  function cerrar({ devolverFoco = true }: { devolverFoco?: boolean } = {}) {
    setAbierto(false);
    if (devolverFoco) boton.current?.focus();
  }

  return (
    <div className="relative flex flex-col gap-1">
      <span id={idEtiqueta} className="text-[13px] font-semibold text-tinta-media">
        Periodo
      </span>
      <button
        ref={boton}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={abierto}
        id={idBoton}
        aria-labelledby={`${idEtiqueta} ${idBoton}`}
        onClick={() => (abierto ? cerrar() : setAbierto(true))}
        className={`flex min-h-12 w-full items-center gap-3 rounded-xl border bg-white px-3.5 py-1.5 text-left text-sm font-medium text-tinta hover:border-indigo focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accion-osc sm:w-auto sm:min-w-[330px] ${
          abierto ? 'border-indigo shadow-[0_0_0_3px_var(--color-lila)]' : 'border-[#d9d0bc]'
        }`}
      >
        <svg {...ICONO} className="flex-none text-indigo">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
        <span className="flex flex-1 flex-col leading-tight">
          <b className="text-sm font-bold">{NOMBRE_PERIODO[elegido.id]}</b>
          <span className="text-[13px] text-suave tabular-nums">
            {textoRangoConDias(elegido.rango)}
          </span>
        </span>
        <svg {...ICONO} className="flex-none text-suave">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {abierto ? (
        <VentanaPeriodo
          hoy={hoy}
          elegido={elegido}
          recientes={recientes}
          alCancelar={cerrar}
          alSalir={() => cerrar({ devolverFoco: false })}
          alAplicar={(periodo) => {
            alAplicar(periodo);
            cerrar();
          }}
        />
      ) : null}
    </div>
  );
}

function VentanaPeriodo({
  hoy,
  elegido,
  recientes,
  alCancelar,
  alSalir,
  alAplicar,
}: {
  hoy: string;
  elegido: PeriodoElegido;
  recientes: readonly Exclude<IdPeriodo, 'pers'>[];
  alCancelar: () => void;
  /** El foco salió de la ventana (Tab): se cierra sin cambiar nada y sin mover el foco. */
  alSalir: () => void;
  alAplicar: (periodo: PeriodoElegido) => void;
}) {
  // El borrador: lo que se ve en la ventana hasta «Aplicar».
  const [borrador, setBorrador] = useState(elegido);
  /** Ya se tocó el primer día de un periodo personalizado: falta el último. */
  const [eligiendo, setEligiendo] = useState(false);
  const maximo = indiceMes(hoy);
  /** El calendario retrocede hasta `MESES_ATRAS` meses, para no recorrer meses sin fin. */
  const minimo = maximo - MESES_ATRAS;
  const [derecho, setDerecho] = useState(() =>
    Math.min(maximo, Math.max(indiceMes(elegido.rango.hasta), indiceMes(elegido.rango.desde) + 1)),
  );
  const ventana = useRef<HTMLDivElement>(null);
  const idRecientes = useId();

  // Al abrir, el foco va al periodo elegido (como un grupo de opciones). Una lista de
  // selectores daría el primero del documento: por eso van en dos pasos.
  useEffect(() => {
    const raiz = ventana.current;
    (
      raiz?.querySelector<HTMLInputElement>('input[type=radio]:checked') ??
      raiz?.querySelector<HTMLInputElement>('input[type=radio]')
    )?.focus();
  }, []);

  // Escape cierra aunque el foco no esté en la ventana (por ejemplo, tras un clic en el fondo).
  useEffect(() => {
    const alTeclear = (evento: globalThis.KeyboardEvent) => {
      if (evento.key === 'Escape' && !ventana.current?.contains(document.activeElement)) {
        alCancelar();
      }
    };
    document.addEventListener('keydown', alTeclear);
    return () => document.removeEventListener('keydown', alTeclear);
  }, [alCancelar]);

  function elegirRapido(id: Exclude<IdPeriodo, 'pers'>) {
    const rango = rangoDe(id, hoy);
    setEligiendo(false);
    setBorrador((b) => ({ ...b, id, rango }));
    setDerecho(Math.min(maximo, Math.max(indiceMes(rango.hasta), indiceMes(rango.desde) + 1)));
  }

  function elegirDia(dia: string) {
    if (!eligiendo) {
      setBorrador((b) => ({ ...b, id: 'pers', rango: { desde: dia, hasta: dia } }));
      setEligiendo(true);
      return;
    }
    setEligiendo(false);
    setBorrador((b) => ({
      ...b,
      id: 'pers',
      rango:
        dia < b.rango.desde
          ? { desde: dia, hasta: b.rango.desde }
          : { desde: b.rango.desde, hasta: dia },
    }));
  }

  function tecla(evento: KeyboardEvent<HTMLDivElement>) {
    if (evento.key === 'Escape') {
      evento.stopPropagation();
      alCancelar();
    }
  }

  const anterior = anteriorDe(borrador.id, borrador.rango);
  const dias = diasDe(borrador.rango);
  const largo = dias > MAX_DIAS_PERIODO;
  const opcion = (id: IdPeriodo, grupo: string) => {
    const activo = borrador.id === id;
    return (
      <label
        key={`${grupo}-${id}`}
        className={`flex min-h-10 cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 text-sm ${
          activo ? 'bg-lila font-semibold text-indigo' : 'text-tinta hover:bg-arena-media'
        }`}
      >
        <input
          type="radio"
          name={grupo}
          checked={activo}
          onChange={() => (id === 'pers' ? setBorrador((b) => ({ ...b, id })) : elegirRapido(id))}
          className="size-[18px] cursor-pointer accent-indigo"
        />
        <span>{NOMBRE_PERIODO[id]}</span>
      </label>
    );
  };

  return (
    <>
      {/* Clic fuera: cancela (diseño `.fe-fondo`). */}
      <div aria-hidden="true" className="fixed inset-0 z-20" onClick={alCancelar} />
      <div
        ref={ventana}
        role="dialog"
        aria-label="Elegir el periodo"
        // Un clic en un texto de la ventana le deja el foco a ella y no a la página de atrás
        // (que la cerraría por `onBlur`).
        tabIndex={-1}
        onKeyDown={tecla}
        onBlur={(evento) => {
          // El foco se fue a otra parte de la página: la ventana no queda abierta tapándola.
          const destino = evento.relatedTarget;
          if (destino instanceof Node && !ventana.current?.contains(destino)) alSalir();
        }}
        className="absolute top-[calc(100%+8px)] left-0 z-[21] grid outline-none w-[min(820px,calc(100vw-2.5rem))] overflow-hidden rounded-2xl border border-filete bg-white shadow-[0_18px_48px_rgba(27,31,59,.18),0_2px_6px_rgba(27,31,59,.08)] md:grid-cols-[210px_1fr]"
      >
        {/* Dos grupos con su nombre: el lector no oye cada periodo dos veces sin saber de cuál. */}
        <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto border-b border-filete bg-sol px-2 py-3 md:max-h-[480px] md:border-r md:border-b-0">
          {recientes.length > 0 ? (
            <>
              <div role="radiogroup" aria-labelledby={idRecientes} className="contents">
                <span
                  id={idRecientes}
                  className="px-2.5 pt-2 pb-1 text-xs font-bold tracking-[0.04em] text-suave uppercase"
                >
                  Usados hace poco
                </span>
                {recientes.map((id) => opcion(id, 'recientes'))}
              </div>
              <span aria-hidden="true" className="mx-2.5 my-1.5 h-px bg-filete" />
            </>
          ) : null}
          <div role="radiogroup" aria-label="Periodos rápidos" className="contents">
            {IDS_PERIODO.map((id) => opcion(id, 'periodos'))}
          </div>
        </div>
        <div className="flex flex-col gap-3.5 px-5 pt-4 pb-[18px]">
          <div className="relative grid gap-7 sm:grid-cols-2">
            <button
              type="button"
              aria-label="Ver los meses anteriores"
              disabled={derecho - 1 <= minimo}
              onClick={() => setDerecho((d) => Math.max(minimo + 1, d - 1))}
              className="absolute -top-1 left-0 grid size-9 place-items-center rounded-[10px] text-indigo hover:bg-arena-media focus-visible:outline-3 focus-visible:outline-accion-osc disabled:cursor-not-allowed disabled:text-[#c9c3b4] disabled:hover:bg-transparent"
            >
              <svg {...ICONO}>
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            {derecho < maximo ? (
              <button
                type="button"
                aria-label="Ver los meses siguientes"
                onClick={() => setDerecho((d) => Math.min(maximo, d + 1))}
                className="absolute -top-1 right-0 grid size-9 place-items-center rounded-[10px] text-indigo hover:bg-arena-media focus-visible:outline-3 focus-visible:outline-accion-osc"
              >
                <svg {...ICONO}>
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            ) : (
              <span
                aria-hidden="true"
                title="No hay datos del futuro"
                className="absolute -top-1 right-0 grid size-9 place-items-center text-[#c9c3b4]"
              >
                <svg {...ICONO}>
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </span>
            )}
            {[derecho - 1, derecho].map((indice, i) => (
              <Mes
                key={indice}
                indice={indice}
                hoy={hoy}
                rango={borrador.rango}
                // En el celular, solo el mes de la derecha.
                oculto={i === 0}
                alElegir={elegirDia}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 border-t border-[#efe8d8] pt-3.5">
            <CampoFecha titulo="Desde" valor={diaCorto(borrador.rango.desde)} />
            <span aria-hidden="true" className="text-suave">
              –
            </span>
            <CampoFecha
              titulo="Hasta"
              valor={eligiendo ? 'Elija el último día' : diaCorto(borrador.rango.hasta)}
              activo={eligiendo}
            />
            <p aria-live="polite" className="text-[13px] text-suave">
              {eligiendo
                ? 'Toque el último día del periodo en el calendario.'
                : largo
                  ? `${dias} días: el periodo puede tener máximo ${MAX_DIAS_PERIODO}.`
                  : dias === 1
                    ? '1 día'
                    : `${dias} días`}
            </p>
          </div>
          <div>
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold">
              <input
                type="checkbox"
                checked={borrador.comparar}
                onChange={(e) => setBorrador((b) => ({ ...b, comparar: e.target.checked }))}
                className="size-5 accent-indigo"
              />
              Comparar con el periodo anterior
            </label>
            {borrador.comparar ? (
              <p className="ml-[30px] text-[13px] text-suave">
                Se compara con {textoRango(anterior)}.
              </p>
            ) : null}
          </div>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] text-suave">
              Las fechas van en hora de Colombia (Bogotá).
            </span>
            <div className="flex gap-2">
              <Boton variante="secundario" onClick={alCancelar}>
                Cancelar
              </Boton>
              <Boton disabled={eligiendo || largo} onClick={() => alAplicar(borrador)}>
                Aplicar
              </Boton>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function CampoFecha({
  titulo,
  valor,
  activo = false,
}: {
  titulo: string;
  valor: string;
  activo?: boolean;
}) {
  return (
    <div
      className={`flex min-w-[150px] flex-col gap-0.5 rounded-[10px] border px-3 py-1.5 ${
        activo ? 'border-indigo bg-white' : 'border-[#d9d0bc] bg-sol'
      }`}
    >
      <span className="text-xs font-semibold text-suave">{titulo}</span>
      <b className="text-sm tabular-nums">{valor}</b>
    </div>
  );
}

function Mes({
  indice,
  hoy,
  rango,
  oculto,
  alElegir,
}: {
  indice: number;
  hoy: string;
  rango: Rango;
  oculto: boolean;
  alElegir: (dia: string) => void;
}) {
  const titulo = tituloMes(indice);
  const semanas = semanasDelMes(indice);
  return (
    <div className={oculto ? 'max-sm:hidden' : ''}>
      <h3 className="mb-2 text-center font-titulo text-[15px] leading-7 font-semibold text-tinta first-letter:uppercase">
        {titulo}
      </h3>
      <table className="w-full border-separate border-spacing-x-0 border-spacing-y-[3px] text-sm">
        <caption className="sr-only">{titulo}</caption>
        <thead>
          <tr>
            {DIAS_CORTOS.map(([corto, largo]) => (
              <th
                key={corto}
                scope="col"
                abbr={largo}
                className="pb-1 text-center text-xs font-semibold text-suave"
              >
                {corto}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {semanas.map((semana, s) => (
            <tr key={s}>
              {semana.map((dia, d) => {
                if (dia === null) return <td key={d} className="h-9 p-0" />;
                const futuro = dia > hoy;
                const enRango = !futuro && dia >= rango.desde && dia <= rango.hasta;
                const extremo = dia === rango.desde || dia === rango.hasta;
                const numero = Number(dia.slice(8));
                const ultimoDelMes = semanas.flat().filter(Boolean).at(-1) === dia;
                const unico = rango.desde === rango.hasta;
                const inicioFranja = dia === rango.desde || d === 0 || numero === 1;
                const finFranja = dia === rango.hasta || d === 6 || ultimoDelMes;
                const franja =
                  enRango && !unico
                    ? `bg-[#e3e4f6] ${inicioFranja ? 'rounded-l-full' : ''} ${finFranja ? 'rounded-r-full' : ''}`
                    : '';
                return (
                  <td key={d} className={`h-9 p-0 text-center ${franja}`}>
                    {futuro ? (
                      <span
                        aria-hidden="true"
                        className="inline-grid size-9 place-items-center rounded-full text-[#b9b4a6] tabular-nums"
                      >
                        {numero}
                      </span>
                    ) : (
                      <button
                        type="button"
                        aria-label={`${nombreLargoDia(dia)}${dia === hoy ? ', hoy' : ''}${
                          dia === rango.desde
                            ? ', primer día del periodo'
                            : dia === rango.hasta
                              ? ', último día del periodo'
                              : ''
                        }`}
                        aria-pressed={enRango}
                        onClick={() => alElegir(dia)}
                        className={`inline-grid size-9 place-items-center rounded-full tabular-nums focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-accion-osc ${
                          extremo
                            ? 'bg-indigo font-bold text-white'
                            : dia === hoy
                              ? 'font-bold text-accion shadow-[inset_0_0_0_1.5px_var(--color-verde)]'
                              : 'text-tinta hover:shadow-[inset_0_0_0_1.5px_var(--color-indigo)]'
                        }`}
                      >
                        {numero}
                      </button>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
