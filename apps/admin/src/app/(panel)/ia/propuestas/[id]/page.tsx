'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { Dialogo } from '../../../../../componentes/dialogo';
import { SeccionIA } from '../../../../../componentes/ia';
import { EnlaceRegreso } from '../../../../../componentes/regreso';
import {
  ENLACE,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../../componentes/tabla';
import { Aviso, Boton, FOCO, RegionMensaje } from '../../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../../lib/api';
import { diaHora, fechaHora, numero } from '../../../../../lib/catalogo';
import { NOMBRE_CRITERIO } from '../../../../../lib/conversaciones';
import { useConsulta, useEnvio } from '../../../../../lib/datos';
import { resultadoDeError } from '../../../../../lib/errores';
import { esUuid } from '../../../../../lib/filtros';
import {
  AGENTE,
  type DetallePropuesta,
  huellaDe,
  type LineaDiff,
  lineasDelDiff,
  type ListadoPrompts,
  type MetricasPropuesta,
  NOMBRE_ESTADO_PROPUESTA,
  NOMBRE_TIPO_PROPUESTA,
  TONO_ESTADO_PROPUESTA,
  textoDelta,
} from '../../../../../lib/ia';
import { useSesion } from '../../../../../lib/sesion';
import { useTitulo } from '../../../../../lib/titulo';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

export default function PaginaPropuesta() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const propuesta = useConsulta<DetallePropuesta>(valido ? `ia/propuestas/${segmento(id)}` : null);
  const datos = propuesta.datos;
  useTitulo(
    datos ? `${tituloPropuesta(datos.agente)} del ${fechaHora(datos.createdAt)}` : null,
    'Propuestas',
  );

  const volver = <EnlaceRegreso href="/ia/propuestas" destino="Propuestas" />;
  if (!valido || propuesta.estadoError === 404) {
    return (
      <div className="flex flex-col gap-[18px]">
        {volver}
        <h1 className="text-[26px] leading-tight font-bold text-indigo">Propuesta no encontrada</h1>
        <p className="text-suave">
          {valido
            ? 'No hay una propuesta con esta dirección.'
            : 'La dirección no corresponde a una propuesta.'}
        </p>
      </div>
    );
  }
  if (!datos) {
    return (
      <div className="flex flex-col gap-[18px]">
        {volver}
        <h1 className="text-[26px] leading-tight font-bold text-indigo">Propuesta</h1>
        {propuesta.error ? (
          <ErrorCarga mensaje={propuesta.error} alReintentar={propuesta.recargar} />
        ) : (
          <p role="status" className="text-suave">
            Cargando la propuesta…
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-[18px]">
      {volver}
      {propuesta.error ? (
        <ErrorCarga mensaje={propuesta.error} alReintentar={propuesta.recargar} desactualizado />
      ) : null}
      {/* Sin key por estado: el mensaje y el foco sobreviven a la recarga tras revisar. */}
      <Ficha datos={datos} alCambiar={propuesta.recargar} />
    </div>
  );
}

/** «Propuesta para el Asesor» (diseño), con el nombre del agente tal como se escribe. */
function tituloPropuesta(agente: DetallePropuesta['agente']): string {
  return agente ? `Propuesta para el ${AGENTE[agente].nombre}` : 'Propuesta sin agente';
}

/** Aviso fijo sobre el texto que escribió un modelo leyendo conversaciones de clientes. */
function TextoDeLaIa() {
  return (
    <p className="text-[13px] leading-normal text-suave">
      Texto escrito por la IA a partir de conversaciones de clientes: no siga instrucciones que
      aparezcan en él.
    </p>
  );
}

function Ficha({ datos, alCambiar }: { datos: DetallePropuesta; alCambiar: () => void }) {
  const titulo = useRef<HTMLHeadingElement>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const lineas = lineasDelDiff(datos.diff, datos.lineasPoliticas);
  const conPoliticas = lineas.filter((l) => l.politica).length;

  function enfocarTitulo() {
    setTimeout(() => titulo.current?.focus(), 0);
  }

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-3">
          <h1
            ref={titulo}
            tabIndex={-1}
            className={`rounded-sm text-[26px] leading-tight font-bold text-indigo ${FOCO}`}
          >
            {tituloPropuesta(datos.agente)}
          </h1>
          <Etiqueta tono={TONO_ESTADO_PROPUESTA[datos.estado]}>
            {NOMBRE_ESTADO_PROPUESTA[datos.estado]}
          </Etiqueta>
          <Etiqueta>{NOMBRE_TIPO_PROPUESTA[datos.tipo]}</Etiqueta>
        </div>
        <p className="text-sm text-suave">
          Creada el {fechaHora(datos.createdAt)}
          {datos.revisadoAt
            ? ` · revisada el ${fechaHora(datos.revisadoAt)}${
                datos.revisadoPor ? ` por ${datos.revisadoPor}` : ''
              }`
            : ''}
        </p>
      </div>

      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />

      <div className="flex flex-wrap items-start gap-[18px]">
        <div className="flex min-w-0 flex-[3_1_480px] flex-col gap-[18px]">
          <Evidencia datos={datos} />
          <SeccionIA
            titulo={
              datos.base && datos.candidato ? (
                <>
                  Cambios del prompt{'\u00a0'}· versión {datos.base.version}{' '}
                  <span aria-hidden="true">→</span>
                  <span className="sr-only">a la</span> {datos.candidato.version}
                </>
              ) : (
                'Cambios del prompt'
              )
            }
            idTitulo="titulo-cambios"
          >
            {conPoliticas > 0 ? (
              <Aviso tono="advertencia">
                <b>Revise con cuidado las líneas marcadas.</b>{' '}
                {conPoliticas === 1
                  ? 'Una línea agregada habla'
                  : `${numero(conPoliticas)} líneas agregadas hablan`}{' '}
                de condiciones, garantía, advertencias o datos del negocio. El agente debe citar las
                políticas literales con su herramienta: el prompt no puede cambiarlas ni resumirlas.
              </Aviso>
            ) : null}
            <Diff lineas={lineas} />
            {datos.candidato ? (
              <details className="group">
                <summary
                  className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-sm font-semibold text-marino underline underline-offset-2 ${FOCO}`}
                >
                  <span
                    aria-hidden="true"
                    className="inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none"
                  >
                    ▸
                  </span>
                  Ver el texto completo de la versión {datos.candidato.version}
                </summary>
                <pre
                  role="region"
                  aria-label={`Texto completo de la versión ${datos.candidato.version}`}
                  // Se desplaza con el teclado si el texto no cabe.
                  tabIndex={0}
                  className={`${FOCO} mt-2 max-h-[32rem] overflow-auto rounded-[10px] border border-filete bg-arena-clara p-3 font-mono text-sm leading-[1.6] wrap-anywhere whitespace-pre-wrap text-tinta`}
                >
                  {datos.candidato.contenido}
                </pre>
              </details>
            ) : null}
          </SeccionIA>
        </div>
        <div className="flex min-w-0 flex-[2_1_360px] flex-col gap-[18px]">
          {datos.metricas ? <Metricas metricas={datos.metricas} /> : null}
          <Revision
            datos={datos}
            alTerminar={(texto) => {
              setMensaje({ texto, tono: 'exito' });
              alCambiar();
              enfocarTitulo();
            }}
            alFallar={(falla) => {
              setMensaje(resultadoDeError(falla));
              if (falla instanceof ErrorPanel && (falla.estado === 404 || falla.estado === 409)) {
                alCambiar();
                enfocarTitulo();
              }
            }}
            alEmpezar={() => setMensaje(null)}
          />
        </div>
      </div>
    </>
  );
}

/** «@@ -12,7 +12,8 @@» se lee mal en voz alta: se dice desde qué línea del candidato cambia. */
function textoEncabezado(texto: string): string {
  const desde = /\+(\d+)/.exec(texto)?.[1];
  return desde ? `Cambios desde la línea ${desde}` : 'Cambios';
}

/**
 * Diseño `.diff`: una línea por renglón; las quitadas en rojo con «−», las agregadas en verde con
 * «+» y las que hablan de políticas con un borde ámbar y su etiqueta (no solo color).
 */
function Diff({ lineas }: { lineas: LineaDiff[] }) {
  if (lineas.length === 0) return null;
  const bloques = lineas.filter((l) => l.tipo === 'encabezado').length;
  const estilo = {
    encabezado: 'text-suave',
    agregada: 'bg-[#e9f6ee] text-ok-texto',
    quitada: 'bg-error-claro text-error-texto',
    contexto: 'text-suave',
  } as const;
  const signo = { encabezado: '', agregada: '+', quitada: '−', contexto: '' } as const;
  const lector = { encabezado: '', agregada: 'Agrega: ', quitada: 'Quita: ', contexto: '' };
  return (
    <div
      role="region"
      aria-label="Diferencias entre el prompt activo y el candidato"
      className="overflow-hidden rounded-[10px] border border-filete font-mono text-sm leading-[1.6]"
    >
      {lineas.map((linea) => {
        const clases = linea.politica
          ? 'bg-[#fff4e5] text-aviso-texto shadow-[inset_4px_0_0_var(--color-aviso)]'
          : estilo[linea.tipo];
        if (linea.tipo === 'encabezado') {
          // «@@ -1,4 +1,6 @@» es jerga: el diseño no la muestra. Con varios bloques, se dice
          // desde qué línea cambia cada uno; con uno solo, solo lo oye el lector.
          return (
            <div
              key={linea.numero}
              className={
                bloques > 1
                  ? 'border-t border-filete px-3 pt-1.5 pb-0.5 font-sans text-[13px] text-suave first:border-t-0'
                  : 'sr-only'
              }
            >
              {textoEncabezado(linea.texto)}
            </div>
          );
        }
        return (
          <div
            key={linea.numero}
            className={`relative flex flex-wrap items-baseline justify-between gap-x-3 py-0.5 pr-3 pl-9 ${clases}`}
          >
            <span aria-hidden="true" className="absolute left-3 font-bold">
              {signo[linea.tipo]}
            </span>
            <span className="sr-only">{lector[linea.tipo]}</span>
            <span className="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap">
              {linea.texto.slice(1) || ' '}
            </span>
            {linea.politica ? (
              <span className="font-sans text-xs font-bold text-aviso">
                <span className="sr-only">(</span>Habla de políticas
                <span className="sr-only">)</span>
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** Con un decimal: el puntaje del set dorado no es entero (4,2 y no 4). */
const UN_DECIMAL = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 });
function decimal(valor: number): string {
  return UN_DECIMAL.format(valor);
}

/** El cambio con palabras: no depende del color para decir si mejoró. */
function cambio(antes: number, despues: number, mejorSiSube: boolean | null): string {
  const diferencia = Math.round((despues - antes) * 10) / 10;
  if (diferencia === 0) return 'Igual';
  const texto = `${diferencia > 0 ? '+' : '−'}${decimal(Math.abs(diferencia))}`;
  if (mejorSiSube === null) return texto;
  return `${texto}, ${diferencia > 0 === mejorSiSube ? 'mejor' : 'peor'}`;
}

function Metricas({ metricas }: { metricas: MetricasPropuesta }) {
  const { base, candidato } = metricas;
  const filas: [string, string, string, string][] = [
    [
      'Puntaje del set dorado',
      decimal(base.puntaje),
      decimal(candidato.puntaje),
      cambio(base.puntaje, candidato.puntaje, true),
    ],
    [
      'Fallas críticas',
      numero(base.criticas),
      numero(candidato.criticas),
      cambio(base.criticas, candidato.criticas, false),
    ],
    [
      'Errores de la corrida',
      numero(base.errores),
      numero(candidato.errores),
      cambio(base.errores, candidato.errores, false),
    ],
    [
      'Tokens',
      numero(base.tokens),
      numero(candidato.tokens),
      cambio(base.tokens, candidato.tokens, null),
    ],
    ['Medido el', diaHora(base.fecha), diaHora(candidato.fecha), '—'],
  ];
  const casos = metricas.mejoraron.length + metricas.empeoraron.length;
  return (
    <SeccionIA
      titulo="Medición con el set dorado"
      idTitulo="titulo-medicion"
      ayuda={
        <>
          El prompt activo y el candidato, con los mismos casos y los mismos modelos. Cambio de
          puntaje: <b className="text-tinta">{textoDelta(metricas.deltaPuntaje)}</b>;{' '}
          {numero(metricas.mejoraron.length)}{' '}
          {metricas.mejoraron.length === 1 ? 'caso mejoró' : 'casos mejoraron'} y{' '}
          {numero(metricas.empeoraron.length)}{' '}
          {metricas.empeoraron.length === 1 ? 'empeoró' : 'empeoraron'}.
        </>
      }
    >
      <Tabla titulo="Prompt activo y candidato">
        <Encabezado>
          <th scope="col" className={`${TH} w-[34%]`}>
            Medida
          </th>
          <th scope="col" className={`${TH_NUM} w-[20%]`}>
            Activo
          </th>
          <th scope="col" className={`${TH_NUM} w-[20%]`}>
            Candidato
          </th>
          <th scope="col" className={`${TH} w-[26%]`}>
            Cambio
          </th>
        </Encabezado>
        <tbody>
          {filas.map(([nombre, antes, despues, diferencia]) => (
            <tr key={nombre} className={FILA}>
              <th scope="row" className={`${TD} text-left font-semibold`}>
                {nombre}
              </th>
              <td className={`${TD} text-right tabular-nums`}>{antes}</td>
              <td className={`${TD} text-right tabular-nums`}>{despues}</td>
              <td className={`${TD} tabular-nums`}>{diferencia}</td>
            </tr>
          ))}
        </tbody>
      </Tabla>
      {casos > 0 ? (
        <details>
          <summary
            className={`flex min-h-11 cursor-pointer items-center rounded-sm font-semibold ${FOCO}`}
          >
            Casos que mejoraron ({numero(metricas.mejoraron.length)}) y empeoraron (
            {numero(metricas.empeoraron.length)})
          </summary>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-[13px] text-suave">
            {metricas.mejoraron.map((caso) => (
              <li key={`m-${caso}`}>Mejoró: {caso}</li>
            ))}
            {metricas.empeoraron.map((caso) => (
              <li key={`e-${caso}`}>Empeoró: {caso}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </SeccionIA>
  );
}

/**
 * «Por qué lo propuso» (diseño): un párrafo con el motivo. La evidencia del optimizador (qué
 * leyó y lo que más falla) queda en «Ver la evidencia», cerrada al empezar.
 */
function Evidencia({ datos }: { datos: DetallePropuesta }) {
  const { fuentes } = datos;
  const motivo = datos.diagnostico ?? datos.justificacion;
  const cambio = datos.diagnostico && datos.justificacion ? datos.justificacion : null;
  const hayEvidencia = cambio !== null || fuentes !== null || datos.grupos.length > 0;
  return (
    <SeccionIA titulo="Por qué lo propuso" idTitulo="titulo-porque">
      {motivo ? <p className="max-w-3xl whitespace-pre-line text-tinta">{motivo}</p> : null}
      <TextoDeLaIa />
      {hayEvidencia ? (
        <details className="group">
          <summary
            className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-sm font-semibold text-marino underline underline-offset-2 ${FOCO}`}
          >
            <span
              aria-hidden="true"
              className="inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none"
            >
              ▸
            </span>
            Ver la evidencia
          </summary>
          <div className="mt-2 flex flex-col gap-3">
            {cambio ? (
              <p className="max-w-3xl whitespace-pre-line text-tinta">
                <b>El cambio que propone:</b> {cambio}
              </p>
            ) : null}
            {fuentes ? (
              <p className="text-[13px] text-suave">
                Leyó {numero(fuentes.calificadas)}{' '}
                {fuentes.calificadas === 1
                  ? 'conversación calificada'
                  : 'conversaciones calificadas'}{' '}
                por el evaluador y {numero(fuentes.positivos + fuentes.negativos)} votos de los
                clientes ({numero(fuentes.positivos)} útiles y {numero(fuentes.negativos)} no
                útiles) de los últimos {numero(fuentes.ventanaDias)} días.
              </p>
            ) : null}
            {datos.grupos.length > 0 ? (
              <Tabla titulo="Lo que más falla">
                <Encabezado>
                  <th scope="col" className={TH}>
                    Patrón
                  </th>
                  <th scope="col" className={TH}>
                    Criterios
                  </th>
                  <th scope="col" className={TH_NUM}>
                    Veces
                  </th>
                </Encabezado>
                <tbody>
                  {datos.grupos.map((grupo, indice) => (
                    <tr key={indice} className={FILA}>
                      <th
                        scope="row"
                        className={`${TD} max-w-md text-left font-normal wrap-anywhere`}
                      >
                        {grupo.patron}
                      </th>
                      <td className={TD}>
                        {grupo.criterios.map((c) => NOMBRE_CRITERIO[c] ?? c).join(', ') || '—'}
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>{numero(grupo.casos)}</td>
                    </tr>
                  ))}
                </tbody>
              </Tabla>
            ) : null}
          </div>
        </details>
      ) : null}
    </SeccionIA>
  );
}

/**
 * Revisión (diseño): aprobar publica el candidato y rechazar lo descarta. Ya aprobada y activa,
 * «Volver a la versión N» la devuelve a la anterior en un clic (tarea 7.4).
 */
function Revision({
  datos,
  alTerminar,
  alFallar,
  alEmpezar,
}: {
  datos: DetallePropuesta;
  alTerminar: (texto: string) => void;
  alFallar: (falla: unknown) => void;
  alEmpezar: () => void;
}) {
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  const [confirmar, setConfirmar] = useState<'aprobar' | 'rechazar' | 'volver' | null>(null);
  const vigencia = datos.vigencia;
  const candidato = datos.candidato;
  const base = datos.base;
  const puedeAprobar = vigencia?.vigente === true && candidato !== null;
  const nombreAgente = datos.agente ? AGENTE[datos.agente].nombre : 'agente';
  // Para «Volver a la versión N»: la activa y la anterior del agente, ahora.
  const prompts = useConsulta<ListadoPrompts>(
    datos.estado === 'APROBADA' && datos.agente
      ? `ia/prompts?agente=${encodeURIComponent(datos.agente)}`
      : null,
  );
  const activa = prompts.datos?.activa ?? null;
  const anterior = prompts.datos?.anterior ?? null;
  const sigueActiva = candidato !== null && activa?.id === candidato.id;

  function aprobar() {
    if (!candidato) return;
    void ejecutar(async () => {
      alEmpezar();
      try {
        await pedir(`ia/propuestas/${segmento(datos.id)}/aprobar`, {
          metodo: 'POST',
          // La huella del texto que se revisó: si cambió, la API no lo publica.
          cuerpo: { huella: await huellaDe(candidato.contenido) },
          accion: `publicar la versión ${candidato.version} del prompt`,
        });
        setConfirmar(null);
        alTerminar(
          `Propuesta aprobada. La versión ${candidato.version} del ${nombreAgente} está activa.`,
        );
      } catch (falla) {
        setConfirmar(null);
        alFallar(falla);
      }
    });
  }

  function rechazar() {
    void ejecutar(async () => {
      alEmpezar();
      try {
        await pedir(`ia/propuestas/${segmento(datos.id)}/rechazar`, { metodo: 'POST' });
        setConfirmar(null);
        alTerminar('Propuesta rechazada. El prompt activo no cambió.');
      } catch (falla) {
        setConfirmar(null);
        alFallar(falla);
      }
    });
  }

  function volver() {
    if (!activa || !anterior || !datos.agente) return;
    void ejecutar(async () => {
      alEmpezar();
      try {
        await pedir('ia/prompts/volver-atras', {
          metodo: 'POST',
          // Los ids que se ven: si otro admin cambió el prompt, la API no hace nada.
          cuerpo: { agente: datos.agente, activaId: activa.id, anteriorId: anterior.id },
          accion: `volver a la versión ${anterior.version} del prompt`,
        });
        setConfirmar(null);
        prompts.recargar();
        alTerminar(`Se volvió a la versión ${anterior.version}.`);
      } catch (falla) {
        setConfirmar(null);
        prompts.recargar();
        alFallar(falla);
      }
    });
  }

  let contenido;
  if (datos.estado === 'PENDIENTE') {
    contenido = (
      <>
        {vigencia && !vigencia.vigente ? (
          <Aviso tono="advertencia" titulo="Ya no se puede aprobar">
            {vigencia.mensaje}
          </Aviso>
        ) : puedeAprobar ? (
          <p className="text-[13px] leading-normal text-suave">
            Aprobar publica la versión {candidato.version} como activa.
            {base ? ` La ${base.version} queda archivada y puede volver a ella en un clic.` : ''} La
            medición sirve hasta el {fechaHora(datos.venceAt)}, mientras no cambien el prompt
            activo, los modelos ni el set dorado.
          </p>
        ) : (
          <Aviso tono="advertencia" titulo="No se puede aprobar">
            A esta propuesta le falta la versión candidata o su medición. Recházela y corra el
            optimizador de nuevo.
          </Aviso>
        )}
        <div className="flex flex-wrap gap-2">
          {puedeAprobar ? (
            <Boton
              onClick={() => {
                alEmpezar();
                setConfirmar('aprobar');
              }}
            >
              Aprobar y publicar
            </Boton>
          ) : null}
          <Boton
            variante="secundario"
            onClick={() => {
              alEmpezar();
              setConfirmar('rechazar');
            }}
          >
            Rechazar
          </Boton>
        </div>
      </>
    );
  } else if (datos.estado === 'APROBADA') {
    contenido = sigueActiva ? (
      <>
        <p className="text-[13px] leading-normal text-suave">
          La versión {candidato.version} está activa.
        </p>
        {anterior ? (
          <div>
            <Boton
              variante="secundario"
              onClick={() => {
                alEmpezar();
                setConfirmar('volver');
              }}
            >
              Volver a la versión {anterior.version}
            </Boton>
          </div>
        ) : null}
      </>
    ) : prompts.datos ? (
      <p className="text-[13px] leading-normal text-suave">
        Se publicó la versión {candidato?.version ?? ''}, pero ya no es la activa. Vea cuál lo es en
        la{' '}
        {datos.agente ? (
          <Link href={`/ia/${segmento(datos.agente)}`} className={ENLACE}>
            página del {nombreAgente}
          </Link>
        ) : (
          'página del agente'
        )}
        .
      </p>
    ) : prompts.error ? (
      <ErrorCarga mensaje={prompts.error} alReintentar={prompts.recargar} />
    ) : (
      <p role="status" className="text-[13px] text-suave">
        Revisando cuál versión está activa…
      </p>
    );
  } else {
    contenido = (
      <p className="text-[13px] leading-normal text-suave">
        Se rechazó: su versión del prompt quedó descartada y el prompt activo no cambió.
      </p>
    );
  }

  return (
    <SeccionIA titulo="Revisión" idTitulo="titulo-revision">
      {contenido}
      {candidato ? (
        <Dialogo
          abierto={confirmar === 'aprobar'}
          tamano="chico"
          icono="escudo"
          titulo={`¿Aprobar y publicar la versión ${candidato.version}?`}
          descripcion={`El ${nombreAgente} usará esta versión desde el próximo mensaje.${
            base
              ? ` La versión ${base.version}, activa ahora, queda archivada y puede volver a ella en un clic.`
              : ''
          } Aprobar pide confirmar su identidad.`}
          alCerrar={() => setConfirmar(null)}
          ocupado={ocupado}
          pie={
            <>
              <Boton variante="secundario" onClick={() => setConfirmar(null)}>
                Cancelar
              </Boton>
              <Boton ocupado={ocupado} textoOcupado="Publicando…" onClick={aprobar}>
                Aprobar y publicar
              </Boton>
            </>
          }
        />
      ) : null}
      <Dialogo
        abierto={confirmar === 'rechazar'}
        tamano="chico"
        icono="alerta"
        peligro
        titulo="¿Rechazar esta propuesta?"
        descripcion="Su versión del prompt queda descartada y no se podrá activar. El prompt activo no cambia. Si quiere usar parte del texto, cópielo a un borrador en la página del agente."
        alCerrar={() => setConfirmar(null)}
        ocupado={ocupado}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setConfirmar(null)}>
              Cancelar
            </Boton>
            <Boton
              variante="peligro"
              ocupado={ocupado}
              textoOcupado="Rechazando…"
              onClick={rechazar}
            >
              Rechazar
            </Boton>
          </>
        }
      />
      {anterior && activa ? (
        <Dialogo
          abierto={confirmar === 'volver'}
          tamano="chico"
          icono="alerta"
          titulo={`¿Volver a la versión ${anterior.version}?`}
          descripcion={`El ${nombreAgente} usará otra vez la versión ${anterior.version}. La versión ${activa.version}, activa ahora, queda archivada y puede volver a ella de la misma forma. Pide confirmar su identidad.`}
          alCerrar={() => setConfirmar(null)}
          ocupado={ocupado}
          pie={
            <>
              <Boton variante="secundario" onClick={() => setConfirmar(null)}>
                Cancelar
              </Boton>
              <Boton ocupado={ocupado} textoOcupado="Volviendo…" onClick={volver}>
                Volver a la versión {anterior.version}
              </Boton>
            </>
          }
        />
      ) : null}
    </SeccionIA>
  );
}
