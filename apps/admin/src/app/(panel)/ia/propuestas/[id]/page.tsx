'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useRef, useState } from 'react';
import {
  ENLACE_SUELTO,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../../componentes/tabla';
import {
  Aviso,
  Boton,
  Confirmacion,
  Dato,
  FOCO,
  RegionMensaje,
  Tarjeta,
} from '../../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../../lib/api';
import { fechaHora, numero } from '../../../../../lib/catalogo';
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
  useTitulo(datos ? `Propuesta del ${fechaHora(datos.createdAt)}` : null, 'Propuestas');

  const volver = (
    <Link href="/ia/propuestas" className={`self-start text-sm ${ENLACE_SUELTO}`}>
      Volver a las propuestas
    </Link>
  );
  if (!valido || propuesta.estadoError === 404) {
    return (
      <div className="flex flex-col gap-4">
        {volver}
        <h1 className="text-2xl font-semibold text-neutral-900">Propuesta no encontrada</h1>
        <p className="text-neutral-700">
          {valido
            ? 'No hay una propuesta con esta dirección.'
            : 'La dirección no corresponde a una propuesta.'}
        </p>
      </div>
    );
  }
  if (!datos) {
    return (
      <div className="flex flex-col gap-4">
        {volver}
        <h1 className="text-2xl font-semibold text-neutral-900">Propuesta</h1>
        {propuesta.error ? (
          <ErrorCarga mensaje={propuesta.error} alReintentar={propuesta.recargar} />
        ) : (
          <p role="status" className="text-neutral-700">
            Cargando la propuesta…
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {volver}
      {propuesta.error ? (
        <ErrorCarga mensaje={propuesta.error} alReintentar={propuesta.recargar} desactualizado />
      ) : null}
      {/* Otro estado es otra vista: sin confirmaciones abiertas de la anterior. */}
      <Ficha key={datos.estado} datos={datos} alCambiar={propuesta.recargar} />
    </div>
  );
}

function Ficha({ datos, alCambiar }: { datos: DetallePropuesta; alCambiar: () => void }) {
  const nombreAgente = datos.agente ? AGENTE[datos.agente].nombre : 'un agente';
  const titulo = useRef<HTMLHeadingElement>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const lineas = lineasDelDiff(datos.diff, datos.lineasPoliticas);
  const conPoliticas = lineas.filter((l) => l.politica).length;

  return (
    <>
      <div>
        <h1
          ref={titulo}
          tabIndex={-1}
          className={`rounded-sm text-2xl font-semibold text-neutral-900 ${FOCO}`}
        >
          Propuesta para el {nombreAgente.toLowerCase()}
        </h1>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-neutral-700">
          <Etiqueta tono={TONO_ESTADO_PROPUESTA[datos.estado]}>
            {NOMBRE_ESTADO_PROPUESTA[datos.estado]}
          </Etiqueta>
          <span>
            {NOMBRE_TIPO_PROPUESTA[datos.tipo]} · creada el {fechaHora(datos.createdAt)}
            {datos.revisadoAt
              ? ` · revisada el ${fechaHora(datos.revisadoAt)}${
                  datos.revisadoPor ? ` por ${datos.revisadoPor}` : ''
                }`
              : ''}
          </span>
        </p>
      </div>

      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />

      {datos.estado === 'PENDIENTE' ? (
        <Revision
          datos={datos}
          nombreAgente={nombreAgente}
          alTerminar={(texto) => {
            setMensaje({ texto, tono: 'exito' });
            alCambiar();
            setTimeout(() => titulo.current?.focus(), 0);
          }}
          alFallar={(falla) => {
            setMensaje(resultadoDeError(falla));
            if (falla instanceof ErrorPanel && (falla.estado === 404 || falla.estado === 409)) {
              alCambiar();
            }
          }}
          alEmpezar={() => setMensaje(null)}
        />
      ) : datos.estado === 'APROBADA' && datos.agente ? (
        <p className="text-neutral-700">
          Se publicó la versión {datos.candidato?.version ?? ''}. Para volver a la anterior, use
          «Volver a la versión…» en la{' '}
          <Link href={`/ia/${segmento(datos.agente)}`} className={ENLACE_SUELTO}>
            página del {nombreAgente.toLowerCase()}
          </Link>
          .
        </p>
      ) : null}

      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">Qué cambia</h2>
        <p className="mt-2 max-w-3xl whitespace-pre-line text-neutral-900">{datos.justificacion}</p>
        {datos.base && datos.candidato ? (
          <p className="mt-2 text-sm text-neutral-700">
            De la versión {datos.base.version} a la versión {datos.candidato.version}. Las líneas
            con «+» se agregan y las de «−» se quitan.
          </p>
        ) : null}
        {conPoliticas > 0 ? (
          <div className="mt-3">
            <Aviso tono="advertencia" titulo="Revise con cuidado las líneas marcadas">
              {conPoliticas === 1
                ? 'Una línea agregada habla'
                : `${numero(conPoliticas)} líneas agregadas hablan`}{' '}
              de condiciones, garantía, advertencias o datos del negocio. El agente debe citar las
              políticas literales con su herramienta: el prompt no puede cambiarlas ni resumirlas.
            </Aviso>
          </div>
        ) : null}
        <Diff lineas={lineas} />
        {datos.candidato ? (
          <details className="mt-4">
            <summary
              className={`inline-flex min-h-11 cursor-pointer items-center rounded-sm font-medium text-sky-800 ${FOCO}`}
            >
              Ver el texto completo de la versión {datos.candidato.version}
            </summary>
            <pre className="mt-2 max-h-[32rem] overflow-auto rounded-md border border-neutral-300 bg-neutral-50 p-3 text-sm wrap-anywhere whitespace-pre-wrap text-neutral-900">
              {datos.candidato.contenido}
            </pre>
          </details>
        ) : null}
      </Tarjeta>

      {datos.metricas ? <Metricas metricas={datos.metricas} /> : null}
      <Evidencia datos={datos} />
    </>
  );
}

/** El diff en texto plano, una línea por renglón; las marcadas llevan su etiqueta, no solo color. */
function Diff({ lineas }: { lineas: LineaDiff[] }) {
  if (lineas.length === 0) return null;
  const estilo = {
    encabezado: 'text-neutral-700',
    agregada: 'bg-emerald-50 text-emerald-950',
    quitada: 'bg-red-50 text-red-950',
    contexto: 'text-neutral-900',
  } as const;
  const lector = { encabezado: '', agregada: 'Agrega: ', quitada: 'Quita: ', contexto: '' };
  return (
    <div
      role="region"
      aria-label="Cambios del prompt"
      // Se puede desplazar con el teclado si las líneas no caben.
      tabIndex={0}
      className={`mt-3 overflow-x-auto rounded-md border border-neutral-300 ${FOCO}`}
    >
      <pre className="min-w-max py-2 text-sm leading-6">
        {lineas.map((linea) => (
          <span
            key={linea.numero}
            className={`flex gap-2 px-3 ${estilo[linea.tipo]} ${
              linea.politica ? 'border-l-4 border-amber-700 bg-amber-50 pl-2 text-amber-950' : ''
            }`}
          >
            <span className="sr-only">{lector[linea.tipo]}</span>
            <span className="whitespace-pre-wrap">
              {linea.tipo === 'quitada' ? `−${linea.texto.slice(1)}` : linea.texto || ' '}
            </span>
            {linea.politica ? (
              <span className="ml-auto shrink-0 self-center rounded border border-amber-700 px-1 text-xs font-medium">
                Toca las políticas
              </span>
            ) : null}
          </span>
        ))}
      </pre>
    </div>
  );
}

function Metricas({ metricas }: { metricas: MetricasPropuesta }) {
  const { base, candidato } = metricas;
  const filas: [string, string, string][] = [
    ['Puntaje del set dorado', numero(base.puntaje), numero(candidato.puntaje)],
    ['Fallas críticas', numero(base.criticas), numero(candidato.criticas)],
    ['Errores de la corrida', numero(base.errores), numero(candidato.errores)],
    ['Tokens', numero(base.tokens), numero(candidato.tokens)],
    ['Medido el', fechaHora(base.fecha), fechaHora(candidato.fecha)],
  ];
  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Medición con el set dorado</h2>
      <p className="mt-1 text-sm text-neutral-700">
        El prompt activo y el candidato, con los mismos casos y los mismos modelos. Cambio de
        puntaje: <strong className="text-neutral-900">{textoDelta(metricas.deltaPuntaje)}</strong>;{' '}
        {numero(metricas.mejoraron.length)}{' '}
        {metricas.mejoraron.length === 1 ? 'caso mejoró' : 'casos mejoraron'} y{' '}
        {numero(metricas.empeoraron.length)}{' '}
        {metricas.empeoraron.length === 1 ? 'empeoró' : 'empeoraron'}.
      </p>
      <div className="mt-3">
        <Tabla titulo="Prompt activo y candidato">
          <Encabezado>
            <th scope="col" className={TH}>
              Medida
            </th>
            <th scope="col" className={TH_NUM}>
              Activo
            </th>
            <th scope="col" className={TH_NUM}>
              Candidato
            </th>
          </Encabezado>
          <tbody>
            {filas.map(([nombre, antes, despues]) => (
              <tr key={nombre} className={FILA}>
                <th scope="row" className={`${TD} text-left font-medium`}>
                  {nombre}
                </th>
                <td className={`${TD} text-right tabular-nums`}>{antes}</td>
                <td className={`${TD} text-right tabular-nums`}>{despues}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      </div>
      <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <Dato termino="Casos que mejoraron">
          {metricas.mejoraron.length ? metricas.mejoraron.join(', ') : 'Ninguno'}
        </Dato>
        <Dato termino="Casos que empeoraron">
          {metricas.empeoraron.length ? metricas.empeoraron.join(', ') : 'Ninguno'}
        </Dato>
      </dl>
    </Tarjeta>
  );
}

function Evidencia({ datos }: { datos: DetallePropuesta }) {
  const { fuentes } = datos;
  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Por qué lo propuso</h2>
      {datos.diagnostico ? (
        <p className="mt-2 max-w-3xl whitespace-pre-line text-neutral-900">{datos.diagnostico}</p>
      ) : null}
      {fuentes ? (
        <p className="mt-2 text-sm text-neutral-700">
          Leyó {numero(fuentes.calificadas)}{' '}
          {fuentes.calificadas === 1 ? 'conversación calificada' : 'conversaciones calificadas'} por
          el evaluador y {numero(fuentes.positivos + fuentes.negativos)} votos de los clientes (
          {numero(fuentes.positivos)} útiles y {numero(fuentes.negativos)} no útiles) de los últimos{' '}
          {numero(fuentes.ventanaDias)} días.
        </p>
      ) : null}
      {datos.grupos.length > 0 ? (
        <div className="mt-3">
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
                  <th scope="row" className={`${TD} max-w-md text-left font-normal wrap-anywhere`}>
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
        </div>
      ) : null}
    </Tarjeta>
  );
}

/** Aprobar (publica el candidato) o rechazar una propuesta pendiente. */
function Revision({
  datos,
  nombreAgente,
  alTerminar,
  alFallar,
  alEmpezar,
}: {
  datos: DetallePropuesta;
  nombreAgente: string;
  alTerminar: (texto: string) => void;
  alFallar: (falla: unknown) => void;
  alEmpezar: () => void;
}) {
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  const [confirmar, setConfirmar] = useState<'aprobar' | 'rechazar' | null>(null);
  const botonAprobar = useRef<HTMLButtonElement>(null);
  const botonRechazar = useRef<HTMLButtonElement>(null);
  const vigencia = datos.vigencia;
  const candidato = datos.candidato;
  const puedeAprobar = vigencia?.vigente === true && candidato !== null;

  function cerrar() {
    const boton = confirmar === 'rechazar' ? botonRechazar : botonAprobar;
    setConfirmar(null);
    setTimeout(() => boton.current?.focus(), 0);
  }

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
        alTerminar(`Propuesta aprobada: la versión ${candidato.version} es ahora la activa.`);
      } catch (falla) {
        cerrar();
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
        cerrar();
        alFallar(falla);
      }
    });
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Revisión</h2>
      <div className="mt-3 flex flex-col gap-3">
        {vigencia && !vigencia.vigente ? (
          <Aviso tono="advertencia" titulo="Ya no se puede aprobar">
            {vigencia.mensaje}
          </Aviso>
        ) : (
          <p className="text-sm text-neutral-700">
            La medición sirve para aprobar hasta el {fechaHora(datos.venceAt)}, mientras no cambien
            el prompt activo, los modelos ni el set dorado. Aprobar pide confirmar su identidad.
          </p>
        )}
        {confirmar === null ? (
          <div className="flex flex-wrap gap-3">
            {puedeAprobar ? (
              <Boton
                ref={botonAprobar}
                onClick={() => {
                  alEmpezar();
                  setConfirmar('aprobar');
                }}
              >
                Aprobar y publicar
              </Boton>
            ) : null}
            <Boton
              ref={botonRechazar}
              variante="secundario"
              onClick={() => {
                alEmpezar();
                setConfirmar('rechazar');
              }}
            >
              Rechazar
            </Boton>
          </div>
        ) : null}
        {confirmar === 'aprobar' && candidato ? (
          <Confirmacion
            titulo={`¿Publicar la versión ${candidato.version}?`}
            textoConfirmar="Aprobar y publicar"
            textoOcupado="Publicando…"
            ocupado={ocupado}
            peligro={false}
            alConfirmar={aprobar}
            alCancelar={cerrar}
          >
            <p>
              El {nombreAgente.toLowerCase()} usará esta versión.
              {datos.base
                ? ` La versión ${datos.base.version}, activa ahora, queda archivada y puede volver a ella en un clic desde la página del agente.`
                : ''}
            </p>
          </Confirmacion>
        ) : null}
        {confirmar === 'rechazar' ? (
          <Confirmacion
            titulo="¿Rechazar esta propuesta?"
            textoConfirmar="Rechazar"
            textoOcupado="Rechazando…"
            ocupado={ocupado}
            alConfirmar={rechazar}
            alCancelar={cerrar}
          >
            <p>
              Su versión del prompt queda descartada y no se podrá activar. El prompt activo no
              cambia. Si quiere usar parte del texto, puede copiarlo a un borrador desde la página
              del agente.
            </p>
          </Confirmacion>
        ) : null}
      </div>
    </Tarjeta>
  );
}
