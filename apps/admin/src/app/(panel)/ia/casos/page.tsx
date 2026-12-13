'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import {
  BarraFiltros,
  ENLACE,
  ENLACE_SUELTO,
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
} from '../../../../componentes/tabla';
import { ENLACE_BOTON } from '../../../../componentes/importacion';
import { Boton, Confirmacion, RegionMensaje, Selector } from '../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../lib/api';
import { fechaHora, numero } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { resultadoDeError } from '../../../../lib/errores';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../../lib/filtros';
import {
  ESTADOS_CASO,
  type FilaCaso,
  type ListadoCasos,
  NOMBRE_ESTADO_CASO,
  resumenCaso,
  TONO_ESTADO_CASO,
} from '../../../../lib/ia';
import { useSesion } from '../../../../lib/sesion';

const DEFINICION = { estado: ESTADOS_CASO } as const;

type Mensaje = { texto: string; tono: 'exito' | 'error' | 'info' };

export default function PaginaCasos() {
  return (
    <Suspense fallback={<p className="text-neutral-700">Cargando casos…</p>}>
      <Casos />
    </Suspense>
  );
}

function Casos() {
  const router = useRouter();
  const parametros = useSearchParams();
  const filtros = leerFiltros(parametros, DEFINICION);
  const pagina = leerPagina(parametros);
  const casos = useConsulta<ListadoCasos>(`ia/casos${consulta({ ...filtros, pagina })}`);
  const datos = casos.datos;
  const titulo = useRef<HTMLHeadingElement>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(
    parametros.get('guardado') === '1'
      ? {
          texto: 'Caso guardado: el asesor lo usará desde el próximo mensaje parecido.',
          tono: 'exito',
        }
      : null,
  );
  const lleno = datos !== null && datos.activos >= datos.maximoActivos;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/ia" className={`self-start text-sm ${ENLACE_SUELTO}`}>
        Volver a inteligencia artificial
      </Link>
      <div>
        <h1 ref={titulo} tabIndex={-1} className="text-2xl font-semibold text-neutral-900">
          Memoria de casos exitosos
        </h1>
        <p className="mt-1 max-w-3xl text-neutral-700">
          Conversaciones que salieron bien, resumidas en lo que necesitaba el cliente y cómo se
          resolvió. Cuando un cliente escribe algo parecido, el asesor recibe hasta 2 como ejemplo
          de qué preguntar y cómo responder; nunca como precios ni como reglas. El texto va al
          proveedor de IA: no deje nombres ni datos de clientes.
        </p>
        <p className="mt-2 max-w-3xl text-sm text-neutral-700">
          Un caso no se edita: si algo cambió, retírelo y cree otro. Crear o retirar casos vence las
          propuestas del optimizador pendientes, porque se midieron con la memoria anterior.
        </p>
      </div>

      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {lleno ? (
          <p className="text-sm text-neutral-900">
            Ya hay {numero(datos.maximoActivos)} casos activos, el máximo. Retire alguno para crear
            otro.
          </p>
        ) : (
          <Link href="/ia/casos/nuevo" className={ENLACE_BOTON}>
            Escribir un caso nuevo
          </Link>
        )}
        <p className="text-sm text-neutral-700">
          También puede guardar un caso desde una{' '}
          <Link href="/conversaciones" className={ENLACE}>
            conversación
          </Link>
          .
        </p>
      </div>

      <BarraFiltros
        nombre="casos"
        valores={filtros}
        hrefLimpiar="/ia/casos"
        hayFiltros={hayFiltros(filtros)}
        alFiltrar={(valores) =>
          router.push(`/ia/casos${consulta({ estado: valorDe(valores, 'estado') })}`)
        }
      >
        <Selector
          etiqueta="Estado"
          name="estado"
          vacia="Todos"
          defaultValue={filtros.estado}
          opciones={ESTADOS_CASO.map((e) => [e, NOMBRE_ESTADO_CASO[e]])}
        />
      </BarraFiltros>

      {casos.error ? (
        <ErrorCarga
          mensaje={casos.error}
          alReintentar={casos.recargar}
          desactualizado={datos !== null}
        />
      ) : null}

      <p role="status" className="text-sm text-neutral-700">
        {casos.cargando
          ? 'Cargando casos…'
          : datos
            ? `${numero(datos.total)} ${datos.total === 1 ? 'caso' : 'casos'}; ${numero(
                datos.activos,
              )} de ${numero(datos.maximoActivos)} activos en total.${
                casos.error ? ' No se pudo actualizar; se muestran los datos anteriores.' : ''
              }`
            : ''}
      </p>

      {datos ? (
        <>
          <Tabla titulo="Casos" ocupada={casos.cargando}>
            <Encabezado>
              <th scope="col" className={TH}>
                Creado
              </th>
              <th scope="col" className={TH}>
                Lo que necesitaba el cliente
              </th>
              <th scope="col" className={TH}>
                Estado
              </th>
              <th scope="col" className={TH}>
                Origen
              </th>
              <th scope="col" className={TH}>
                <span className="sr-only">Acciones</span>
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.length === 0 ? (
                <tr>
                  <td colSpan={5} className={`${TD} py-6 text-center text-neutral-700`}>
                    {hayFiltros(filtros)
                      ? 'No hay casos con este filtro.'
                      : 'Aún no hay casos. El asesor responde sin ejemplos.'}
                  </td>
                </tr>
              ) : null}
              {datos.filas.map((fila) => (
                <Fila
                  key={fila.id}
                  fila={fila}
                  alEmpezar={() => setMensaje(null)}
                  alTerminar={(texto) => {
                    setMensaje({ texto, tono: 'exito' });
                    casos.recargar();
                    titulo.current?.focus();
                  }}
                  alFallar={(falla) => {
                    setMensaje(resultadoDeError(falla));
                    if (
                      falla instanceof ErrorPanel &&
                      (falla.estado === 404 || falla.estado === 409)
                    ) {
                      casos.recargar();
                    }
                  }}
                />
              ))}
            </tbody>
          </Tabla>
          <Paginacion
            nombre="casos"
            pagina={pagina}
            porPagina={datos.porPagina}
            total={datos.total}
            hrefDe={(p) => `/ia/casos${consulta({ ...filtros, pagina: p })}`}
          />
        </>
      ) : null}
    </div>
  );
}

function Fila({
  fila,
  alEmpezar,
  alTerminar,
  alFallar,
}: {
  fila: FilaCaso;
  alEmpezar: () => void;
  alTerminar: (texto: string) => void;
  alFallar: (falla: unknown) => void;
}) {
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  const [confirmar, setConfirmar] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);

  function cerrar() {
    setConfirmar(false);
    setTimeout(() => boton.current?.focus(), 0);
  }

  function retirar() {
    void ejecutar(async () => {
      alEmpezar();
      try {
        await pedir(`ia/casos/${segmento(fila.id)}/retirar`, { metodo: 'POST' });
        setConfirmar(false);
        alTerminar('Caso retirado: el asesor ya no lo usa.');
      } catch (falla) {
        alFallar(falla);
        cerrar();
      }
    });
  }

  return (
    <tr className={FILA}>
      <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap`}>
        {fechaHora(fila.createdAt)}
        <span className="mt-1 block text-xs text-neutral-700">
          {fila.creadoPor ? `por ${fila.creadoPor}` : 'Admin borrado'}
        </span>
      </th>
      <td className={`${TD} max-w-xl`}>
        <details>
          <summary className="cursor-pointer">{resumenCaso(fila.consulta)}</summary>
          <dl className="mt-2 flex flex-col gap-2">
            <div>
              <dt className="font-medium text-neutral-700">Lo que necesitaba el cliente</dt>
              <dd className="whitespace-pre-line">{fila.consulta}</dd>
            </div>
            <div>
              <dt className="font-medium text-neutral-700">Cómo se resolvió</dt>
              <dd className="whitespace-pre-line">{fila.respuesta}</dd>
            </div>
          </dl>
        </details>
      </td>
      <td className={TD}>
        <Etiqueta tono={TONO_ESTADO_CASO[fila.estado]}>{NOMBRE_ESTADO_CASO[fila.estado]}</Etiqueta>
        {fila.retiradoAt ? (
          <span className="mt-1 block text-xs text-neutral-700">
            El {fechaHora(fila.retiradoAt)}
            {fila.retiradoPor ? ` por ${fila.retiradoPor}` : ''}
          </span>
        ) : null}
      </td>
      <td className={`${TD} whitespace-nowrap`}>
        {fila.conversationId ? (
          <Link href={`/conversaciones/${fila.conversationId}`} className={ENLACE_SUELTO}>
            Ver la conversación
            <span className="sr-only"> del caso del {fechaHora(fila.createdAt)}</span>
          </Link>
        ) : (
          <SinDato texto="Escrito a mano" />
        )}
      </td>
      <td className={`${TD} min-w-40`}>
        {fila.estado === 'ACTIVO' && !confirmar ? (
          <Boton
            ref={boton}
            variante="secundario"
            onClick={() => {
              alEmpezar();
              setConfirmar(true);
            }}
          >
            Retirar
            <span className="sr-only"> el caso del {fechaHora(fila.createdAt)}</span>
          </Boton>
        ) : null}
        {confirmar ? (
          <Confirmacion
            titulo="¿Retirar este caso?"
            textoConfirmar="Retirar"
            textoOcupado="Retirando…"
            ocupado={ocupado}
            alConfirmar={retirar}
            alCancelar={cerrar}
          >
            <p>
              El asesor deja de usarlo desde el próximo mensaje. Un caso retirado no se reactiva.
            </p>
          </Confirmacion>
        ) : null}
      </td>
    </tr>
  );
}
