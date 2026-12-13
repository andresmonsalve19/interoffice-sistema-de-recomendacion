'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ENLACE,
  ENLACE_SUELTO,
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
import { Dato, Tarjeta } from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import { fechaHora, numero, pesos } from '../../../../lib/catalogo';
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
  useTitulo(datos ? `Conversación del ${fechaHora(datos.createdAt)}` : null, 'Conversaciones');

  const volver = (
    <Link href="/conversaciones" className={`self-start text-sm ${ENLACE_SUELTO}`}>
      Volver a conversaciones
    </Link>
  );
  if (!valido || conversacion.estadoError === 404) {
    return (
      <div className="flex flex-col gap-4">
        {volver}
        <h1 className="text-2xl font-semibold text-neutral-900">Conversación no encontrada</h1>
        <p className="text-neutral-700">
          {valido
            ? 'No hay una conversación con esta dirección: pudo borrarse.'
            : 'La dirección no corresponde a una conversación.'}
        </p>
      </div>
    );
  }
  if (!datos) {
    return (
      <div className="flex flex-col gap-4">
        {volver}
        <h1 className="text-2xl font-semibold text-neutral-900">Conversación</h1>
        {conversacion.error ? (
          <ErrorCarga mensaje={conversacion.error} alReintentar={conversacion.recargar} />
        ) : (
          <p role="status" className="text-neutral-700">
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

  return (
    <div className="flex flex-col gap-6">
      {volver}
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">
          Conversación del {fechaHora(datos.createdAt)}
        </h1>
        <p className="mt-1 text-neutral-700">
          Solo lectura. Abrirla quedó registrado en la auditoría con su nombre y la hora.
        </p>
        {datos.memoriaDesdeConversacion && !datos.suprimida && datos.mensajes.length > 0 ? (
          <p className="mt-2 text-sm text-neutral-700">
            ¿Salió bien?{' '}
            <Link href={`/ia/casos/nuevo?conversacion=${datos.id}`} className={ENLACE_SUELTO}>
              Guardar esta conversación como caso exitoso
            </Link>{' '}
            para que el asesor la use de ejemplo.
          </p>
        ) : null}
      </div>

      <Tarjeta>
        <h2 className="mb-3 text-lg font-semibold text-neutral-900">Datos de la conversación</h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Dato termino="Cliente">
            {datos.cliente ? (
              <>
                <Link href={`/clientes/${datos.cliente.id}`} className={ENLACE_SUELTO}>
                  {datos.cliente.nombre}
                </Link>{' '}
                {datos.cliente.esPrueba ? <Etiqueta tono="apagado">Dato de prueba</Etiqueta> : null}
              </>
            ) : (
              'Sin identificar'
            )}
          </Dato>
          <Dato termino="Lista de precios">Lista {datos.lista}</Dato>
          <Dato termino="Estado">
            <Etiqueta tono={datos.estado === 'ESCALADA' ? 'alerta' : 'neutro'}>
              {NOMBRE_ESTADO_CONVERSACION[datos.estado]}
            </Etiqueta>
          </Dato>
          <Dato termino="Última actividad">{fechaHora(datos.updatedAt)}</Dato>
          <Dato termino="Puntaje del evaluador">
            {datos.puntaje === null
              ? 'Sin evaluar'
              : `${datos.puntaje.toLocaleString('es-CO', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })} de 100`}
          </Dato>
          <Dato termino="Costo de la IA">
            {usd(datos.uso.costoUsd)} en {numero(datos.uso.llamadas)}{' '}
            {datos.uso.llamadas === 1 ? 'llamada' : 'llamadas'}
          </Dato>
        </dl>
        {datos.resumen ? (
          <div className="mt-4">
            <h3 className="text-sm font-semibold text-neutral-900">Resumen del evaluador</h3>
            <p className="mt-1 text-sm whitespace-pre-line text-neutral-800">{datos.resumen}</p>
          </div>
        ) : null}
      </Tarjeta>

      <Rubrica evaluacion={datos.evaluacion} />

      <section aria-labelledby="titulo-mensajes" className="flex flex-col gap-3">
        <h2 id="titulo-mensajes" className="text-lg font-semibold text-neutral-900">
          Mensajes ({numero(datos.mensajes.length + datos.mensajesOmitidos)})
        </h2>
        {datos.mensajesOmitidos > 0 ? (
          <p className="text-sm text-neutral-700">
            Se muestran los {numero(datos.mensajes.length)} más recientes; los{' '}
            {numero(datos.mensajesOmitidos)} más antiguos no se cargan en el panel.
          </p>
        ) : null}
        {omitidos.retroalimentacion > 0 ? (
          <p className="text-sm text-neutral-700">
            Hay {numero(omitidos.retroalimentacion)} calificaciones más que no se cargan en el
            panel; están en Retroalimentación.
          </p>
        ) : null}
        {datos.mensajes.length === 0 ? (
          <p className="text-neutral-700">La conversación no tiene mensajes.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {datos.mensajes.map((mensaje) => (
              <li key={mensaje.id}>
                <Burbuja mensaje={mensaje} calificaciones={porMensaje.get(mensaje.id) ?? []} />
              </li>
            ))}
          </ol>
        )}
      </section>

      {generales.length > 0 ? (
        <section aria-labelledby="titulo-generales" className="flex flex-col gap-2">
          <h2 id="titulo-generales" className="text-lg font-semibold text-neutral-900">
            Calificaciones de toda la conversación
          </h2>
          <ListaCalificaciones calificaciones={generales} />
        </section>
      ) : null}

      {deOmitidos.length > 0 ? (
        <section aria-labelledby="titulo-omitidas" className="flex flex-col gap-2">
          <h2 id="titulo-omitidas" className="text-lg font-semibold text-neutral-900">
            Calificaciones de mensajes no cargados
          </h2>
          <p className="text-sm text-neutral-700">
            Son de mensajes antiguos que no se muestran arriba.
          </p>
          <ListaCalificaciones calificaciones={deOmitidos} />
        </section>
      ) : null}

      <section aria-labelledby="titulo-recomendaciones" className="flex flex-col gap-2">
        <h2 id="titulo-recomendaciones" className="text-lg font-semibold text-neutral-900">
          Recomendaciones ({numero(datos.recomendaciones.length + omitidos.recomendaciones)})
        </h2>
        <Omitidas cantidad={omitidos.recomendaciones} mostradas={datos.recomendaciones.length} />
        {datos.recomendaciones.length === 0 ? (
          <p className="text-neutral-700">El asesor no recomendó productos.</p>
        ) : (
          <Tabla titulo="Productos recomendados">
            <Encabezado>
              <th scope="col" className={TH}>
                Producto
              </th>
              <th scope="col" className={TH}>
                Motivo
              </th>
              <th scope="col" className={TH}>
                Resultado
              </th>
              <th scope="col" className={TH}>
                Fecha
              </th>
            </Encabezado>
            <tbody>
              {datos.recomendaciones.map((recomendacion) => (
                <tr key={recomendacion.id} className={FILA}>
                  <th scope="row" className={`${TD} text-left font-normal`}>
                    {recomendacion.producto ? (
                      <Link href={`/productos/${recomendacion.producto.id}`} className={ENLACE}>
                        {recomendacion.producto.nombre}
                      </Link>
                    ) : (
                      'Producto eliminado'
                    )}
                    {recomendacion.producto ? (
                      <span className="block text-xs text-neutral-700">
                        {recomendacion.producto.codigo ?? recomendacion.producto.referencia}
                      </span>
                    ) : null}
                  </th>
                  <td className={`${TD} whitespace-pre-line`}>{recomendacion.motivo}</td>
                  <td className={TD}>
                    {recomendacion.aceptada === null ? (
                      <SinDato texto="Sin respuesta" />
                    ) : recomendacion.aceptada ? (
                      <Etiqueta tono="bien">Aceptada</Etiqueta>
                    ) : (
                      <Etiqueta tono="apagado">Descartada</Etiqueta>
                    )}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    {fechaHora(recomendacion.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </Tabla>
        )}
      </section>

      <section aria-labelledby="titulo-cotizaciones" className="flex flex-col gap-2">
        <h2 id="titulo-cotizaciones" className="text-lg font-semibold text-neutral-900">
          Cotizaciones ({numero(datos.cotizaciones.length + omitidos.cotizaciones)})
        </h2>
        <Omitidas cantidad={omitidos.cotizaciones} mostradas={datos.cotizaciones.length} />
        {datos.cotizaciones.length === 0 ? (
          <p className="text-neutral-700">No se generaron cotizaciones.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {datos.cotizaciones.map((cotizacion) => (
              <li key={cotizacion.id} className="flex flex-wrap items-center gap-x-2 text-sm">
                <Link href={`/cotizaciones/${cotizacion.id}`} className={ENLACE_SUELTO}>
                  Cotización N.º {cotizacion.numero}
                </Link>
                <span className="text-neutral-900">
                  {fechaHora(cotizacion.createdAt)} · {pesos(cotizacion.total)} con IVA
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="titulo-uso" className="flex flex-col gap-2">
        <h2 id="titulo-uso" className="text-lg font-semibold text-neutral-900">
          Uso de la IA por agente
        </h2>
        {datos.uso.porAgente.length === 0 ? (
          <p className="text-neutral-700">No hay llamadas a la IA registradas.</p>
        ) : (
          <Tabla titulo="Llamadas, tokens y costo por agente">
            <Encabezado>
              <th scope="col" className={TH}>
                Agente
              </th>
              <th scope="col" className={TH_NUM}>
                Llamadas
              </th>
              <th scope="col" className={TH_NUM}>
                Tokens de entrada
              </th>
              <th scope="col" className={TH_NUM}>
                Tokens de salida
              </th>
              <th scope="col" className={TH_NUM}>
                Costo
              </th>
            </Encabezado>
            <tbody>
              {datos.uso.porAgente.map((uso) => (
                <tr key={uso.agente} className={FILA}>
                  <th scope="row" className={`${TD} text-left font-normal`}>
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
      </section>
    </div>
  );
}

/** Lo que pasó del tope de 200 por parte que carga el panel. */
function Omitidas({ cantidad, mostradas }: { cantidad: number; mostradas: number }) {
  if (cantidad === 0) return null;
  return (
    <p className="text-sm text-neutral-700">
      Se muestran {numero(mostradas)}; las otras {numero(cantidad)} no se cargan en el panel.
    </p>
  );
}

/**
 * Un mensaje como texto plano (React lo escapa: lo que escribió el cliente o el modelo nunca se
 * interpreta como HTML), con quién lo dijo, la hora y sus calificaciones.
 */
function Burbuja({
  mensaje,
  calificaciones,
}: {
  mensaje: Mensaje;
  calificaciones: Calificacion[];
}) {
  const delCliente = mensaje.rol === 'USUARIO';
  return (
    <article
      aria-label={`${NOMBRE_ROL[mensaje.rol]}, ${fechaHora(mensaje.createdAt)}`}
      className={`rounded-lg border p-3 ${
        delCliente
          ? 'border-sky-300 bg-sky-50 sm:mr-12'
          : mensaje.rol === 'ASISTENTE'
            ? 'border-neutral-300 bg-white sm:ml-12'
            : 'border-dashed border-neutral-400 bg-neutral-50'
      }`}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-neutral-900">{NOMBRE_ROL[mensaje.rol]}</span>
        <span className="text-xs text-neutral-700">
          {fechaHora(mensaje.createdAt)}
          {mensaje.rol === 'ASISTENTE' && mensaje.tokensIn + mensaje.tokensOut > 0
            ? ` · ${numero(mensaje.tokensIn)} + ${numero(mensaje.tokensOut)} tokens`
            : ''}
        </span>
      </header>
      <p className="mt-1 text-sm break-words whitespace-pre-wrap text-neutral-900">
        {mensaje.contenido}
      </p>
      {calificaciones.length > 0 ? (
        <div className="mt-2 border-t border-neutral-200 pt-2">
          <ListaCalificaciones calificaciones={calificaciones} />
        </div>
      ) : null}
    </article>
  );
}

function ListaCalificaciones({ calificaciones }: { calificaciones: Calificacion[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {calificaciones.map((calificacion) => (
        <li key={calificacion.id} className="text-sm text-neutral-900">
          <Etiqueta tono={calificacion.valor === 'UP' ? 'bien' : 'alerta'}>
            {NOMBRE_RETRO[calificacion.valor]}
          </Etiqueta>{' '}
          <span className="text-xs text-neutral-700">{fechaHora(calificacion.createdAt)}</span>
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
    : `Se vuelve a intentar desde ${fechaHora(proximoIntentoAt)}.`;
}

/**
 * La calificación del evaluador por criterio (docs/04 §6): puntaje de 0 a 5 y su motivo. Se
 * muestra siempre, también sin calificación, para que se sepa que la conversación no se evaluó.
 */
function Rubrica({ evaluacion }: { evaluacion: EvaluacionConversacion | null }) {
  const conPuntajes = evaluacion?.criterios.some((c) => c.puntaje !== null) ?? false;
  const quien =
    evaluacion?.modelo && evaluacion.proveedor
      ? `${NOMBRE_PROVEEDOR[evaluacion.proveedor]} · ${evaluacion.modelo}`
      : (evaluacion?.modelo ?? null);
  return (
    <section aria-labelledby="titulo-rubrica" className="flex flex-col gap-3">
      <h2 id="titulo-rubrica" className="text-lg font-semibold text-neutral-900">
        Rúbrica del evaluador
      </h2>
      {evaluacion === null ? (
        <p className="text-sm text-neutral-700">
          Esta conversación aún no tiene evaluación. El evaluador califica las conversaciones
          terminadas cuando está activo.
        </p>
      ) : (
        <>
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            <Dato termino="Estado">
              <Etiqueta tono={evaluacion.estado === 'FALLIDA' ? 'alerta' : 'neutro'}>
                {NOMBRE_ESTADO_EVALUACION[evaluacion.estado]}
              </Etiqueta>
            </Dato>
            <Dato termino="Última calificación">
              {evaluacion.calificadaAt
                ? `${fechaHora(evaluacion.calificadaAt)}${quien ? ` con ${quien}` : ''}`
                : 'Ninguna todavía'}
            </Dato>
            {evaluacion.estado === 'FALLIDA' ? (
              <Dato termino="Por qué no se calificó">
                <span className="break-words">
                  {evaluacion.error ? nombreErrorEvaluacion(evaluacion.error) : 'Sin detalle'}
                  {evaluacion.intentos > 0
                    ? ` (${numero(evaluacion.intentos)} de ${numero(evaluacion.intentosMaximos)} ${
                        evaluacion.intentos === 1 ? 'intento' : 'intentos'
                      })`
                    : ''}
                  . {queSigue(evaluacion)}
                </span>
              </Dato>
            ) : null}
          </dl>
          {conPuntajes && evaluacion.estado !== 'CALIFICADA' ? (
            <p className="text-sm text-neutral-700">
              Los puntajes de abajo son de una calificación anterior a los últimos mensajes de la
              conversación.
            </p>
          ) : null}
          {conPuntajes ? (
            <>
              <p className="text-sm text-neutral-700">
                Cada criterio va de 0 a {PUNTAJE_MAXIMO_CRITERIO}. Un puntaje de {UMBRAL_FALLA} o
                menos es una falla. Los marcados como «Criterio crítico» son los que una propuesta
                de mejora nunca puede empeorar.
              </p>
              {evaluacion.motivosSuprimidos ? (
                <p className="text-sm text-neutral-700">
                  Los motivos se borraron al suprimir los datos del cliente a su solicitud; los
                  puntajes se conservan porque no contienen datos personales.
                </p>
              ) : null}
              <Tabla titulo="Puntaje por criterio">
                <Encabezado>
                  <th scope="col" className={TH}>
                    Criterio
                  </th>
                  <th scope="col" className={TH}>
                    Puntaje
                  </th>
                  <th scope="col" className={TH}>
                    Motivo
                  </th>
                </Encabezado>
                <tbody>
                  {evaluacion.criterios.map((c) => (
                    <tr key={c.criterio} className={FILA}>
                      <th scope="row" className={`${TD} text-left font-normal`}>
                        {NOMBRE_CRITERIO[c.criterio] ?? c.criterio}
                        {c.critico ? (
                          <span className="block text-xs text-neutral-700">Criterio crítico</span>
                        ) : null}
                      </th>
                      <td className={`${TD} whitespace-nowrap tabular-nums`}>
                        {c.puntaje === null ? (
                          <SinDato texto="Sin puntaje" />
                        ) : (
                          <>
                            {numero(c.puntaje)} de {PUNTAJE_MAXIMO_CRITERIO}
                            {c.puntaje <= UMBRAL_FALLA ? (
                              <>
                                {' '}
                                <Etiqueta tono="alerta">Falla</Etiqueta>
                              </>
                            ) : null}
                          </>
                        )}
                      </td>
                      <td className={`${TD} break-words whitespace-pre-line`}>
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
            </>
          ) : evaluacion.estado === 'EN_CURSO' ? (
            <p className="text-sm text-neutral-700">
              La calificación está en curso o pendiente de retomarse; los puntajes aparecen al
              terminar.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
