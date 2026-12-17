'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { SeccionIA } from '../../../../componentes/ia';
import { EnlaceRegreso } from '../../../../componentes/regreso';
import {
  ENLACE,
  ENLACE_FILA,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../componentes/tabla';
import { AYUDA, ENLACE_SECUNDARIO, FOCO } from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import { fechaHora24, numero, numeroCotizacion, pesos } from '../../../../lib/catalogo';
import {
  agruparCalificaciones,
  type Calificacion,
  type ConversacionDetalle,
  type EvaluacionConversacion,
  type Mensaje,
  NOMBRE_CRITERIO,
  NOMBRE_ESTADO_EVALUACION,
  NOMBRE_RETRO,
  NOMBRE_ROL,
  nombreAgente,
  nombreErrorEvaluacion,
  PUNTAJE_MAXIMO_CRITERIO,
  UMBRAL_FALLA,
} from '../../../../lib/conversaciones';
import { useConsulta } from '../../../../lib/datos';
import { esUuid } from '../../../../lib/filtros';
import { NOMBRE_ESTADO_CONVERSACION, usd } from '../../../../lib/gasto';
import { NOMBRE_PROVEEDOR } from '../../../../lib/ia';
import { useTitulo } from '../../../../lib/titulo';

export default function PaginaConversacion() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const conversacion = useConsulta<ConversacionDetalle>(
    valido ? `conversaciones/${segmento(id)}` : null,
  );
  const datos = conversacion.datos;
  useTitulo(datos ? `Conversación del ${fechaConComa(datos.createdAt)}` : null, 'Conversaciones');

  const volver = <EnlaceRegreso href="/conversaciones" destino="Conversaciones" />;
  if (!valido || conversacion.estadoError === 404) {
    return (
      <div className="flex flex-col gap-[18px]">
        {volver}
        <h1 className="text-[26px] leading-tight font-bold text-indigo">
          Conversación no encontrada
        </h1>
        <p className="text-suave">
          {valido
            ? 'No hay una conversación con esta dirección: pudo borrarse.'
            : 'La dirección no corresponde a una conversación.'}
        </p>
      </div>
    );
  }
  if (!datos) {
    return (
      <div className="flex flex-col gap-[18px]">
        {volver}
        <h1 className="text-[26px] leading-tight font-bold text-indigo">Conversación</h1>
        {conversacion.error ? (
          <ErrorCarga mensaje={conversacion.error} alReintentar={conversacion.recargar} />
        ) : (
          <p role="status" className="text-suave">
            Cargando la conversación…
          </p>
        )}
      </div>
    );
  }

  const { porMensaje, generales, deOmitidos } = agruparCalificaciones(
    datos.retroalimentacion,
    new Set(datos.mensajes.map((mensaje) => mensaje.id)),
  );
  const { omitidos } = datos;
  const totalMensajes = datos.mensajes.length + datos.mensajesOmitidos;
  const totalCotizaciones = datos.cotizaciones.length + omitidos.cotizaciones;

  return (
    <div className="flex flex-col gap-[18px]">
      {volver}
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[26px] leading-tight font-bold text-indigo">
            Conversación del {fechaConComa(datos.createdAt)}
          </h1>
          <Etiqueta tono={TONO_ESTADO[datos.estado]}>
            {NOMBRE_ESTADO_CONVERSACION[datos.estado]}
          </Etiqueta>
          <Etiqueta>Lista {datos.lista}</Etiqueta>
          {datos.cliente?.esPrueba ? <Etiqueta>Dato de prueba</Etiqueta> : null}
        </div>
        <p className="text-suave">
          {datos.cliente ? (
            <Link href={`/clientes/${datos.cliente.id}`} className={ENLACE}>
              {datos.cliente.nombre}
            </Link>
          ) : (
            'Sin identificar'
          )}
          {' · '}
          {numero(totalMensajes)} {totalMensajes === 1 ? 'mensaje' : 'mensajes'}
          {' · '}
          {numero(totalCotizaciones)} {totalCotizaciones === 1 ? 'cotización' : 'cotizaciones'}
          {datos.cotizaciones.length > 0
            ? ` (${datos.cotizaciones.map((c) => numeroCotizacion(c.numero)).join(', ')})`
            : ''}
          {' · '}Costo IA {usd(datos.uso.costoUsd)}
        </p>
      </div>

      <div className="flex flex-wrap items-start gap-[18px]">
        <div className="flex min-w-0 flex-[3_1_440px] flex-col gap-[18px]">
          <SeccionIA titulo="Mensajes" idTitulo="titulo-mensajes">
            {datos.mensajesOmitidos > 0 ? (
              <p className={AYUDA}>
                Se muestran los {numero(datos.mensajes.length)} más recientes; los{' '}
                {numero(datos.mensajesOmitidos)} más antiguos no se cargan en el panel.
              </p>
            ) : null}
            {omitidos.retroalimentacion > 0 ? (
              <p className={AYUDA}>
                Hay {numero(omitidos.retroalimentacion)} calificaciones más que no se cargan en el
                panel; están en Retroalimentación.
              </p>
            ) : null}
            {datos.mensajes.length === 0 ? (
              <p className="text-suave">La conversación no tiene mensajes.</p>
            ) : (
              // Diseño `.hilo`: se desplaza por dentro y con el teclado.
              <ol
                tabIndex={0}
                aria-label="Mensajes de la conversación"
                // En el celular, como mucho dos tercios de la pantalla: el resto de la página sigue a la vista.
                className={`flex max-h-[min(560px,65dvh)] flex-col gap-3 overflow-auto overscroll-contain rounded-sm pr-1.5 ${FOCO}`}
              >
                {datos.mensajes.map((mensaje) => (
                  <Burbuja
                    key={mensaje.id}
                    mensaje={mensaje}
                    calificaciones={porMensaje.get(mensaje.id) ?? []}
                  />
                ))}
              </ol>
            )}
            {generales.length > 0 ? (
              <div className="flex flex-col gap-2 border-t border-filete pt-3">
                <h3 className="text-[15px] font-bold text-tinta">
                  Calificaciones de toda la conversación
                </h3>
                <ListaCalificaciones calificaciones={generales} />
              </div>
            ) : null}
            {deOmitidos.length > 0 ? (
              <div className="flex flex-col gap-2 border-t border-filete pt-3">
                <h3 className="text-[15px] font-bold text-tinta">
                  Calificaciones de mensajes no cargados
                </h3>
                <p className={AYUDA}>Son de mensajes antiguos que no se muestran arriba.</p>
                <ListaCalificaciones calificaciones={deOmitidos} />
              </div>
            ) : null}
          </SeccionIA>

          {/* No están en el diseño; el usuario pidió conservarlas (docs/11 §5, etapa 6). */}
          <SeccionIA
            titulo={`Productos recomendados (${numero(
              datos.recomendaciones.length + omitidos.recomendaciones,
            )})`}
            idTitulo="titulo-recomendaciones"
          >
            <Omitidas
              cantidad={omitidos.recomendaciones}
              mostradas={datos.recomendaciones.length}
            />
            {datos.recomendaciones.length === 0 ? (
              <p className="text-suave">El asesor no recomendó productos.</p>
            ) : (
              <Tabla titulo="Productos recomendados" anchoMinimo={560}>
                <Encabezado>
                  <th scope="col" className={`${TH} w-[30%]`}>
                    Producto
                  </th>
                  <th scope="col" className={`${TH} w-[34%]`}>
                    Motivo
                  </th>
                  <th scope="col" className={`${TH} w-[16%]`}>
                    Resultado
                  </th>
                  <th scope="col" className={`${TH} w-[20%]`}>
                    Fecha
                  </th>
                </Encabezado>
                <tbody>
                  {datos.recomendaciones.map((recomendacion) => (
                    <tr key={recomendacion.id} className={FILA}>
                      <th scope="row" className={`${TD} text-left font-normal`}>
                        {recomendacion.producto ? (
                          <>
                            <Link
                              href={`/productos/${recomendacion.producto.id}`}
                              className={ENLACE}
                            >
                              {recomendacion.producto.nombre}
                            </Link>
                            <span className="block text-xs text-suave">
                              {recomendacion.producto.codigo ?? recomendacion.producto.referencia}
                            </span>
                          </>
                        ) : (
                          'Producto eliminado'
                        )}
                      </th>
                      <td className={`${TD} whitespace-pre-line`}>
                        {textoMotivo(recomendacion.motivo)}
                      </td>
                      <td className={TD}>
                        {recomendacion.aceptada === null ? (
                          <SinDato texto="Sin respuesta" />
                        ) : recomendacion.aceptada ? (
                          <Etiqueta tono="bien">Aceptada</Etiqueta>
                        ) : (
                          <Etiqueta tono="apagado">Descartada</Etiqueta>
                        )}
                      </td>
                      <td className={`${TD} cifra whitespace-nowrap`}>
                        {fechaHora24(recomendacion.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Tabla>
            )}
          </SeccionIA>

          <SeccionIA
            titulo={`Cotizaciones (${numero(totalCotizaciones)})`}
            idTitulo="titulo-cotizaciones"
          >
            <Omitidas cantidad={omitidos.cotizaciones} mostradas={datos.cotizaciones.length} />
            {datos.cotizaciones.length === 0 ? (
              <p className="text-suave">No se generaron cotizaciones.</p>
            ) : (
              <ul className="flex flex-col">
                {datos.cotizaciones.map((cotizacion) => (
                  <li key={cotizacion.id} className="flex flex-wrap items-center gap-x-3 text-sm">
                    <Link href={`/cotizaciones/${cotizacion.id}`} className={ENLACE_FILA}>
                      Cotización {numeroCotizacion(cotizacion.numero)}
                    </Link>
                    <span className="cifra text-suave">
                      {fechaHora24(cotizacion.createdAt)} · {pesos(cotizacion.total)} con IVA
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </SeccionIA>
        </div>

        <div className="flex min-w-0 flex-[2_1_360px] flex-col gap-[18px]">
          <SeccionIA titulo="Costo por agente" idTitulo="titulo-uso">
            {datos.uso.porAgente.length === 0 ? (
              <p className="text-suave">No hay llamadas a la IA registradas.</p>
            ) : (
              <Tabla titulo="Costo por agente">
                <Encabezado>
                  <th scope="col" className={`${TH} w-[30%] whitespace-normal!`}>
                    Agente
                  </th>
                  <th scope="col" className={`${TH_NUM} w-[14%] whitespace-normal!`}>
                    Llamadas
                  </th>
                  <th scope="col" className={`${TH_NUM} w-[20%] whitespace-normal!`}>
                    Tokens de entrada
                  </th>
                  <th scope="col" className={`${TH_NUM} w-[18%] whitespace-normal!`}>
                    Tokens de salida
                  </th>
                  <th scope="col" className={`${TH_NUM} w-[18%] whitespace-normal!`}>
                    Costo
                  </th>
                </Encabezado>
                <tbody>
                  {datos.uso.porAgente.map((uso) => (
                    <tr key={uso.agente} className={FILA}>
                      <th scope="row" className={`${TD} text-left font-semibold`}>
                        {nombreAgente(uso.agente)}
                      </th>
                      <td className={`${TD} text-right tabular-nums`}>{numero(uso.llamadas)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{numero(uso.tokensIn)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{numero(uso.tokensOut)}</td>
                      <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                        {usd(uso.costoUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Tabla>
            )}
          </SeccionIA>

          <Rubrica evaluacion={datos.evaluacion} puntaje={datos.puntaje} resumen={datos.resumen} />

          {datos.memoriaDesdeConversacion && !datos.suprimida && datos.mensajes.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              <Link href={`/ia/casos/nuevo?conversacion=${datos.id}`} className={ENLACE_SECUNDARIO}>
                Guardar como caso exitoso
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Diseño: activa en verde, cerrada en lila y escalada en ámbar. */
const TONO_ESTADO = { ACTIVA: 'bien', CERRADA: 'neutro', ESCALADA: 'alerta' } as const;

/** «15/12/2026, 10:42», como el título del diseño. */
function fechaConComa(iso: string): string {
  return fechaHora24(iso).replace(' ', ', ');
}

/** «10:42», la hora del mensaje en Colombia. */
function hora(iso: string): string {
  return fechaHora24(iso).slice(-5);
}

/** Lo que pasó del tope de 200 por parte que carga el panel. */
function Omitidas({ cantidad, mostradas }: { cantidad: number; mostradas: number }) {
  if (cantidad === 0) return null;
  return (
    <p className={AYUDA}>
      Se muestran {numero(mostradas)}; las otras {numero(cantidad)} no se cargan en el panel.
    </p>
  );
}

/**
 * Diseño `.msg`: el cliente a la derecha en índigo y el asesor a la izquierda en arena. El texto
 * va plano (React lo escapa: lo que escribió el cliente o el modelo nunca se interpreta como
 * HTML). Debajo, la hora, quién lo dijo y su calificación.
 */
function Burbuja({
  mensaje,
  calificaciones,
}: {
  mensaje: Mensaje;
  calificaciones: Calificacion[];
}) {
  const delCliente = mensaje.rol === 'USUARIO';
  const meta = [
    hora(mensaje.createdAt),
    // Diseño: «Asesor» (el registro no guarda qué agente escribió cada mensaje).
    delCliente ? null : mensaje.rol === 'ASISTENTE' ? 'Asesor' : NOMBRE_ROL[mensaje.rol],
    ...calificaciones.map((c) => NOMBRE_RETRO[c.valor]),
  ].filter(Boolean);
  const comentarios = calificaciones.filter((c) => c.comentario);
  return (
    <li
      className={`max-w-[82%] rounded-[14px] px-3.5 py-3 leading-normal ${
        delCliente
          ? 'self-end rounded-br-[4px] bg-indigo text-white'
          : mensaje.rol === 'ASISTENTE'
            ? 'self-start rounded-bl-[4px] border border-filete bg-arena-hover text-tinta'
            : 'self-start border border-dashed border-filete bg-white text-tinta'
      }`}
    >
      <p className="break-words whitespace-pre-wrap">
        <span className="sr-only">
          {NOMBRE_ROL[mensaje.rol]}, {fechaHora24(mensaje.createdAt)}:{' '}
        </span>
        {mensaje.contenido}
      </p>
      <small className="mt-1.5 block text-xs opacity-80">{meta.join(' · ')}</small>
      {comentarios.map((c) => (
        <small key={c.id} className="mt-1 block text-xs whitespace-pre-line opacity-90">
          Comentario: «{c.comentario}»
        </small>
      ))}
    </li>
  );
}

function ListaCalificaciones({ calificaciones }: { calificaciones: Calificacion[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {calificaciones.map((calificacion) => (
        <li key={calificacion.id} className="text-sm text-tinta">
          <Etiqueta tono={calificacion.valor === 'UP' ? 'bien' : 'alerta'}>
            {NOMBRE_RETRO[calificacion.valor]}
          </Etiqueta>{' '}
          <span className="cifra text-xs text-suave">{fechaHora24(calificacion.createdAt)}</span>
          {calificacion.comentario ? (
            <span className="mt-0.5 block whitespace-pre-line">«{calificacion.comentario}»</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Qué sigue con una calificación fallida: reintento con fecha, la próxima pasada o un mensaje. */
function queSigue(evaluacion: EvaluacionConversacion): string {
  const { proximoIntentoAt } = evaluacion;
  if (evaluacion.suprimida) {
    return 'No se vuelve a calificar: se suprimieron los datos del cliente.';
  }
  if (proximoIntentoAt === null) {
    return evaluacion.intentos >= evaluacion.intentosMaximos
      ? 'Se agotaron los intentos: se vuelve a calificar cuando el cliente escriba de nuevo.'
      : 'Se vuelve a calificar cuando el cliente escriba de nuevo.';
  }
  return new Date(proximoIntentoAt).getTime() <= Date.now()
    ? 'Se vuelve a intentar en una próxima pasada del evaluador, con la conversación terminada.'
    : `Se vuelve a intentar desde ${fechaHora24(proximoIntentoAt)}.`;
}

/** «4,6 de 5»: el puntaje de 0 a 100 es el promedio de los criterios llevado a 100. */
function notaDe5(puntaje: number): string {
  return `${(puntaje / (100 / PUNTAJE_MAXIMO_CRITERIO)).toLocaleString('es-CO', {
    maximumFractionDigits: 1,
  })} de ${PUNTAJE_MAXIMO_CRITERIO}`;
}

/**
 * «Calificación del evaluador» (diseño): la nota de 0 a 5 y cada criterio con su barra, su
 * puntaje y el motivo. Se muestra siempre, también sin calificación, para que se sepa que la
 * conversación no se evaluó.
 */
function Rubrica({
  evaluacion,
  puntaje,
  resumen,
}: {
  evaluacion: EvaluacionConversacion | null;
  puntaje: number | null;
  resumen: string | null;
}) {
  const conPuntajes = evaluacion?.criterios.some((c) => c.puntaje !== null) ?? false;
  const conFallas =
    evaluacion?.criterios.some((c) => c.puntaje !== null && c.puntaje <= UMBRAL_FALLA) ?? false;
  const quien =
    evaluacion?.modelo && evaluacion.proveedor
      ? `${NOMBRE_PROVEEDOR[evaluacion.proveedor]} · ${evaluacion.modelo}`
      : (evaluacion?.modelo ?? null);
  return (
    <SeccionIA
      titulo="Calificación del evaluador"
      idTitulo="titulo-rubrica"
      accion={
        puntaje === null ? (
          <Etiqueta>Sin evaluar</Etiqueta>
        ) : (
          <Etiqueta tono={conFallas ? 'alerta' : 'bien'}>
            <span className="cifra">{notaDe5(puntaje)}</span>
            {conFallas ? <span className="sr-only">, con fallas</span> : null}
          </Etiqueta>
        )
      }
    >
      {evaluacion === null ? (
        <p className={AYUDA}>
          Esta conversación aún no tiene evaluación. El evaluador califica las conversaciones
          terminadas cuando está activo.
        </p>
      ) : (
        <>
          {evaluacion.estado !== 'CALIFICADA' || evaluacion.calificadaAt ? (
            <p className={AYUDA}>
              {evaluacion.estado !== 'CALIFICADA' ? (
                <>
                  <Etiqueta tono={evaluacion.estado === 'FALLIDA' ? 'alerta' : 'neutro'}>
                    {NOMBRE_ESTADO_EVALUACION[evaluacion.estado]}
                  </Etiqueta>{' '}
                </>
              ) : null}
              {evaluacion.calificadaAt
                ? `Calificada el ${fechaHora24(evaluacion.calificadaAt)}${quien ? ` con ${quien}` : ''}.`
                : 'Sin calificación todavía.'}
            </p>
          ) : null}
          {evaluacion.estado === 'FALLIDA' ? (
            <p className="text-sm break-words text-tinta">
              <b>Por qué no se calificó:</b>{' '}
              {evaluacion.error ? nombreErrorEvaluacion(evaluacion.error) : 'Sin detalle'}
              {evaluacion.intentos > 0
                ? ` (${numero(evaluacion.intentos)} de ${numero(evaluacion.intentosMaximos)} ${
                    evaluacion.intentos === 1 ? 'intento' : 'intentos'
                  })`
                : ''}
              . {queSigue(evaluacion)}
            </p>
          ) : null}
          {conPuntajes && evaluacion.estado !== 'CALIFICADA' ? (
            <p className={AYUDA}>
              Los puntajes de abajo son de una calificación anterior a los últimos mensajes de la
              conversación.
            </p>
          ) : null}
          {conPuntajes ? (
            <>
              {evaluacion.motivosSuprimidos ? (
                <p className={AYUDA}>
                  Los motivos se borraron al suprimir los datos del cliente a su solicitud; los
                  puntajes se conservan porque no contienen datos personales.
                </p>
              ) : null}
              <Tabla titulo="Puntaje por criterio" anchoMinimo={420}>
                <Encabezado>
                  <th scope="col" className={`${TH} w-[38%]`}>
                    Criterio
                  </th>
                  <th scope="col" className={`${TH} w-[24%]`}>
                    Puntaje
                  </th>
                  <th scope="col" className={`${TH} w-[38%]`}>
                    Motivo
                  </th>
                </Encabezado>
                <tbody>
                  {evaluacion.criterios.map((c) => (
                    <tr key={c.criterio} className={FILA}>
                      <th scope="row" className={`${TD} text-left font-semibold`}>
                        {NOMBRE_CRITERIO[c.criterio] ?? c.criterio}
                        {c.critico ? (
                          <span className="block text-xs font-normal text-suave">
                            Criterio crítico
                          </span>
                        ) : null}
                      </th>
                      <td className={`${TD} whitespace-nowrap tabular-nums`}>
                        {c.puntaje === null ? (
                          <SinDato texto="Sin puntaje" />
                        ) : (
                          <BarraPuntaje puntaje={c.puntaje} />
                        )}
                      </td>
                      <td
                        className={`${TD} text-[13px] break-words whitespace-pre-line text-suave`}
                      >
                        {c.motivo ??
                          (evaluacion.motivosSuprimidos ? (
                            <SinDato texto="Suprimido" />
                          ) : (
                            <SinDato texto="Sin motivo" />
                          ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Tabla>
              <p className={AYUDA}>
                Cada criterio va de 0 a {PUNTAJE_MAXIMO_CRITERIO}; {UMBRAL_FALLA} o menos es una
                falla. Un «Criterio crítico» nunca puede empeorar con una propuesta de mejora.
              </p>
            </>
          ) : evaluacion.estado === 'EN_CURSO' ? (
            <p className={AYUDA}>
              La calificación está en curso o pendiente de retomarse; los puntajes aparecen al
              terminar.
            </p>
          ) : null}
        </>
      )}
      {/* No está en el diseño; el usuario pidió conservarlo (docs/11 §5, etapa 6). */}
      {resumen ? (
        <div className="flex flex-col gap-1 border-t border-filete pt-3">
          <h3 className="text-[15px] font-bold text-tinta">Resumen del evaluador</h3>
          <p className="text-sm whitespace-pre-line text-tinta">{resumen}</p>
        </div>
      ) : null}
    </SeccionIA>
  );
}

/** Diseño `.barra-p`: 70 × 8 px, verde; roja si es una falla (que también se dice en texto). */
function BarraPuntaje({ puntaje }: { puntaje: number }) {
  const falla = puntaje <= UMBRAL_FALLA;
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className="inline-block h-2 w-[70px] overflow-hidden rounded bg-arena align-middle"
      >
        <i
          className={`block h-full ${falla ? 'bg-error' : 'bg-accion'}`}
          style={{ width: `${(puntaje / PUNTAJE_MAXIMO_CRITERIO) * 100}%` }}
        />
      </span>
      {numero(puntaje)}
      <span className="sr-only"> de {PUNTAJE_MAXIMO_CRITERIO}</span>
      {falla ? <span className="text-xs font-semibold text-error">Falla</span> : null}
    </span>
  );
}

/**
 * El motivo de una recomendación. Desde la 0.21 se guardan los productos que Offi mostró en
 * tarjetas (ADR-043) con el motivo `tarjeta`, una fila por respuesta.
 */
function textoMotivo(motivo: string): string {
  return motivo === 'tarjeta' ? 'Se mostró en una tarjeta' : motivo;
}
