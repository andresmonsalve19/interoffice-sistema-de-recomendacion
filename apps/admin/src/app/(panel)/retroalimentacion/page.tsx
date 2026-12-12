'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import {
  BarraFiltros,
  ENLACE,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  Paginacion,
  SinDato,
  TD,
  TH,
  Tabla,
  valorDe,
} from '../../../componentes/tabla';
import { Campo, Selector, Tarjeta } from '../../../componentes/ui';
import { fechaHora, numero, type Pagina } from '../../../lib/catalogo';
import {
  fechasEnOrden,
  NOMBRE_RETRO,
  NOMBRE_ROL,
  type RetroFila,
} from '../../../lib/conversaciones';
import { useConsulta } from '../../../lib/datos';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../lib/filtros';
import { porcentaje } from '../../../lib/gasto';

const POR_PAGINA = 50;
const DEFINICION = {
  desde: 'fecha',
  hasta: 'fecha',
  valor: Object.keys(NOMBRE_RETRO),
  conComentario: ['true', 'false'],
} as const;

type Respuesta = Pagina<RetroFila> & { resumen: { positivas: number; negativas: number } };

export default function PaginaRetroalimentacion() {
  return (
    <Suspense fallback={<p className="text-neutral-700">Cargando calificaciones…</p>}>
      <Retroalimentacion />
    </Suspense>
  );
}

function Retroalimentacion() {
  const router = useRouter();
  const parametros = useSearchParams();
  const filtros = leerFiltros(parametros, DEFINICION);
  const pagina = leerPagina(parametros);
  const retro = useConsulta<Respuesta>(
    `retroalimentacion${consulta({ ...filtros, pagina, porPagina: POR_PAGINA })}`,
  );
  const datos = retro.datos;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Retroalimentación</h1>
        <p className="mt-1 text-neutral-700">
          Las calificaciones «Útil» y «No útil» que dejaron los clientes, con su comentario y el
          mensaje calificado. Sirven al evaluador y al optimizador de prompts (fase 7).
        </p>
      </div>

      <BarraFiltros
        nombre="calificaciones"
        valores={filtros}
        hrefLimpiar="/retroalimentacion"
        hayFiltros={hayFiltros(filtros)}
        alFiltrar={(valores) => {
          const fechas = fechasEnOrden(valorDe(valores, 'desde'), valorDe(valores, 'hasta'));
          router.push(
            `/retroalimentacion${consulta({
              ...fechas,
              valor: valorDe(valores, 'valor'),
              conComentario: valorDe(valores, 'conComentario'),
            })}`,
          );
        }}
      >
        <Campo etiqueta="Desde" name="desde" type="date" defaultValue={filtros.desde} />
        <Campo etiqueta="Hasta" name="hasta" type="date" defaultValue={filtros.hasta} />
        <Selector
          etiqueta="Calificación"
          name="valor"
          vacia="Todas"
          defaultValue={filtros.valor}
          opciones={Object.entries(NOMBRE_RETRO)}
        />
        <Selector
          etiqueta="Comentario"
          name="conComentario"
          vacia="Con o sin comentario"
          defaultValue={filtros.conComentario}
          opciones={[
            ['true', 'Con comentario'],
            ['false', 'Sin comentario'],
          ]}
        />
      </BarraFiltros>

      {retro.error ? (
        <ErrorCarga
          mensaje={retro.error}
          alReintentar={retro.recargar}
          desactualizado={datos !== null}
        />
      ) : null}

      {datos ? <Resumen {...datos.resumen} /> : null}

      <p role="status" className="text-sm text-neutral-700">
        {retro.cargando
          ? 'Cargando calificaciones…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'calificación' : 'calificaciones'}.`
            : ''}
      </p>

      {datos ? (
        <>
          <Tabla titulo="Calificaciones" ocupada={retro.cargando}>
            <Encabezado>
              <th scope="col" className={TH}>
                Fecha
              </th>
              <th scope="col" className={TH}>
                Calificación
              </th>
              <th scope="col" className={TH}>
                Comentario
              </th>
              <th scope="col" className={TH}>
                Mensaje calificado
              </th>
              <th scope="col" className={TH}>
                Conversación
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.length === 0 ? (
                <tr>
                  <td colSpan={5} className={`${TD} py-6 text-center text-neutral-700`}>
                    No hay calificaciones con estos filtros.
                  </td>
                </tr>
              ) : null}
              {datos.filas.map((fila) => (
                <tr key={fila.id} className={FILA}>
                  <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
                    {fechaHora(fila.createdAt)}
                  </th>
                  <td className={TD}>
                    <Etiqueta tono={fila.valor === 'UP' ? 'bien' : 'alerta'}>
                      {NOMBRE_RETRO[fila.valor]}
                    </Etiqueta>
                  </td>
                  <td className={`${TD} max-w-xs whitespace-pre-line`}>
                    {fila.comentario ?? <SinDato texto="Sin comentario" />}
                  </td>
                  <td className={`${TD} max-w-md`}>
                    {fila.mensaje ? (
                      <>
                        <span className="block text-xs font-medium text-neutral-700">
                          {NOMBRE_ROL[fila.mensaje.rol]}
                        </span>
                        <span className="break-words whitespace-pre-line">
                          {fila.mensaje.extracto}
                        </span>
                      </>
                    ) : (
                      'Toda la conversación'
                    )}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <Link href={`/conversaciones/${fila.conversacionId}`} className={ENLACE}>
                      Abrir
                      <span className="sr-only"> la conversación de esta calificación</span>
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </Tabla>
          <Paginacion
            nombre="calificaciones"
            pagina={pagina}
            porPagina={POR_PAGINA}
            total={datos.total}
            hrefDe={(otra) => `/retroalimentacion${consulta({ ...filtros, pagina: otra })}`}
          />
        </>
      ) : null}
    </div>
  );
}

/** Útiles y no útiles con los filtros de fecha y comentario (no el de calificación). */
function Resumen({ positivas, negativas }: { positivas: number; negativas: number }) {
  const total = positivas + negativas;
  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Proporción</h2>
      {total === 0 ? (
        <p className="mt-1 text-neutral-700">Aún no hay calificaciones en este periodo.</p>
      ) : (
        <p className="mt-1 text-neutral-900">
          {numero(positivas)} {positivas === 1 ? 'útil' : 'útiles'} (
          {porcentaje((positivas / total) * 100)}) y {numero(negativas)}{' '}
          {negativas === 1 ? 'no útil' : 'no útiles'} ({porcentaje((negativas / total) * 100)}), sin
          contar el filtro de calificación.
        </p>
      )}
    </Tarjeta>
  );
}
