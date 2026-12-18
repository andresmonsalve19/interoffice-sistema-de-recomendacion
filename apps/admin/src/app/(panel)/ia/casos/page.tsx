'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { CabeceraIA, SeccionIA } from '../../../../componentes/ia';
import {
  BarraFiltros,
  ENLACE,
  ENLACE_SUELTO,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  Paginacion,
  TD,
  TH,
  Tabla,
  valorDe,
} from '../../../../componentes/tabla';
import {
  Aviso,
  Boton,
  Casilla,
  Confirmacion,
  FOCO,
  RegionMensaje,
  Selector,
} from '../../../../componentes/ui';
import { ErrorPanel, segmento } from '../../../../lib/api';
import { fechaCorta, fechaHora, fechaLarga, numero } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { resultadoDeError } from '../../../../lib/errores';
import { consulta, hayFiltros, leerFiltros, leerPagina } from '../../../../lib/filtros';
import {
  AVISO_PROPUESTAS_CASO,
  ESTADOS_CASO,
  type FilaCaso,
  type ListadoCasos,
  NOMBRE_ESTADO_CASO,
  resumenCaso,
  TONO_ESTADO_CASO,
} from '../../../../lib/ia';
import { useSesion } from '../../../../lib/sesion';

/** `pronto=1`: solo los activos que se borran pronto con su conversación (ADR-037). */
const DEFINICION = { estado: ESTADOS_CASO, pronto: /^1$/ } as const;

type Mensaje = { texto: string; tono: 'exito' | 'error' | 'info' };

/** Diseño `.btn.chico`, como enlace: «Nuevo caso» abre su página. */
const ENLACE_BOTON_CHICO = `inline-flex min-h-9 items-center justify-center rounded-boton bg-accion px-3 text-sm font-semibold whitespace-nowrap text-white shadow-boton hover:bg-accion-osc pointer-coarse:min-h-11 ${FOCO}`;

export default function PaginaCasos() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col gap-[18px]">
          <CabeceraIA actual="/ia/casos" />
          <p className="text-suave">Cargando casos…</p>
        </div>
      }
    >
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
  const [guardado, setGuardado] = useState(() => parametros.get('guardado') === '1');
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  // Una sola confirmación abierta a la vez, para que cada «Retirar» sea inequívoco.
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const lleno = datos !== null && datos.activos >= datos.maximoActivos;

  // El aviso de guardado se muestra una vez: recargar o volver atrás no lo repite.
  useEffect(() => {
    if (parametros.get('guardado') === '1') router.replace('/ia/casos');
  }, [parametros, router]);

  function enfocarTitulo() {
    setTimeout(() => document.getElementById('titulo-casos')?.focus(), 0);
  }

  return (
    <div className="flex flex-col gap-[18px]">
      <CabeceraIA actual="/ia/casos" />
      {guardado ? <AvisoGuardado /> : null}
      {datos && datos.porBorrarse > 0 ? (
        <Aviso tono="advertencia" titulo={tituloPorBorrarse(datos)}>
          <p>
            Los casos guardados desde una conversación se borran con su conversación cuando esta
            cumple {numero(datos.diasRetencion)} días. Para conservar uno: retírelo, copie su texto
            (el retirado sigue en la tabla hasta que se borre) y guárdelo con «Nuevo caso». Los
            escritos a mano no se borran.
          </p>
          {filtros.pronto ? null : (
            <p className="mt-1">
              {/* El enlace desaparece al usarlo: el foco pasa al título y no se pierde. */}
              <Link href="/ia/casos?pronto=1" className={ENLACE_SUELTO} onClick={enfocarTitulo}>
                Ver solo los que se borran pronto
              </Link>
            </p>
          )}
        </Aviso>
      ) : null}
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />

      <SeccionIA
        titulo="Casos exitosos"
        idTitulo="titulo-casos"
        tituloEnfocable
        accion={
          lleno ? null : (
            <Link href="/ia/casos/nuevo" className={ENLACE_BOTON_CHICO}>
              Nuevo caso
            </Link>
          )
        }
        ayuda={
          <>
            El asesor recibe hasta 2 casos parecidos como ejemplo. Sin datos personales, precios ni
            promesas. Un caso no se edita: si algo cambió, retírelo y cree otro. También se guarda
            un caso desde una{' '}
            <Link href="/conversaciones" className={ENLACE}>
              conversación
            </Link>
            .
          </>
        }
      >
        {lleno ? (
          <p className="text-sm text-tinta">
            Ya hay {numero(datos.maximoActivos)} casos activos, el máximo. Retire alguno para crear
            otro.
          </p>
        ) : null}

        <BarraFiltros
          nombre="casos"
          // «Se borran pronto» ya son solo los activos: el estado no aplica.
          valores={{ estado: filtros.pronto ? '' : filtros.estado }}
          hrefLimpiar="/ia/casos"
          hayFiltros={hayFiltros(filtros)}
          alFiltrar={(valores) => {
            setGuardado(false);
            setMensaje(null);
            setConfirmando(null);
            // «Se borran pronto» ya son solo los activos: con la casilla, el estado no aplica.
            router.push(
              `/ia/casos${consulta(
                valorDe(valores, 'pronto') === '1'
                  ? { pronto: '1' }
                  : { estado: valorDe(valores, 'estado') },
              )}`,
            );
          }}
        >
          <Selector
            etiqueta="Estado"
            name="estado"
            vacia="Todos"
            defaultValue={filtros.pronto ? '' : filtros.estado}
            opciones={ESTADOS_CASO.map((e) => [e, NOMBRE_ESTADO_CASO[e]])}
          />
          {/* La clave la vuelve a montar cuando cambia la dirección: BarraFiltros solo copia valores. */}
          <Casilla
            key={filtros.pronto ? 'pronto' : 'todos'}
            etiqueta="Solo los que se borran pronto"
            ayuda="Solo los activos; el estado no aplica."
            name="pronto"
            value="1"
            defaultChecked={Boolean(filtros.pronto)}
          />
        </BarraFiltros>

        {casos.error ? (
          <ErrorCarga
            mensaje={casos.error}
            alReintentar={casos.recargar}
            desactualizado={datos !== null}
          />
        ) : null}

        {filtros.pronto && datos ? (
          <p className="text-sm text-tinta">
            Se muestran solo los casos activos que se borran en los próximos{' '}
            {numero(datos.diasAviso)} días, ordenados por fecha de borrado, el más próximo primero.{' '}
            <Link href="/ia/casos" className={ENLACE} onClick={enfocarTitulo}>
              Ver todos los casos
            </Link>
          </p>
        ) : null}

        <p role="status" className="text-sm text-suave">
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
            <Tabla titulo="Casos guardados" ocupada={casos.cargando} anchoMinimo={760}>
              <Encabezado>
                <th scope="col" className={`${TH} w-[13%]`}>
                  Creado
                </th>
                <th scope="col" className={`${TH} w-[47%]`}>
                  Lo que necesitaba el cliente
                </th>
                <th scope="col" className={`${TH} w-[13%]`}>
                  Estado
                </th>
                <th scope="col" className={`${TH} w-[17%]`}>
                  Origen
                </th>
                <th scope="col" className={`${TH} w-[10%]`}>
                  <span className="sr-only">Acciones</span>
                </th>
              </Encabezado>
              <tbody>
                {datos.filas.length === 0 ? (
                  <tr>
                    <td colSpan={5} className={`${TD} py-6! text-center text-suave!`}>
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
                    confirmando={confirmando === fila.id}
                    alConfirmar={(abrir) => {
                      setGuardado(false);
                      setMensaje(null);
                      setConfirmando(abrir ? fila.id : null);
                    }}
                    alTerminar={(texto) => {
                      setConfirmando(null);
                      setMensaje({ texto, tono: 'exito' });
                      casos.recargar();
                      // Con el filtro «Activo» la fila se va: el foco vuelve al título.
                      if (filtros.estado === 'ACTIVO') {
                        enfocarTitulo();
                        return false;
                      }
                      return true;
                    }}
                    alFallar={(falla) => {
                      setConfirmando(null);
                      setMensaje(resultadoDeError(falla));
                      const cambio =
                        falla instanceof ErrorPanel &&
                        (falla.estado === 404 || falla.estado === 409);
                      if (cambio) {
                        // El caso ya no está o ya no es activo: el botón desaparece al recargar.
                        casos.recargar();
                        enfocarTitulo();
                      }
                      return cambio;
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
              enPagina={datos.filas.length}
              hrefDe={(p) => `/ia/casos${consulta({ ...filtros, pagina: p })}`}
            />
          </>
        ) : null}
      </SeccionIA>
    </div>
  );
}

/**
 * «1 caso activo se borra el 30 de diciembre de 2026» o «3 casos activos se borran en los
 * próximos 14 días; el primero, el 30 de diciembre de 2026».
 */
function tituloPorBorrarse(datos: ListadoCasos): string {
  const fecha = datos.proximoBorrado ? fechaLarga(datos.proximoBorrado) : '';
  if (datos.porBorrarse === 1) {
    return fecha
      ? `1 caso activo se borra el ${fecha}`
      : `1 caso activo se borra en los próximos ${numero(datos.diasAviso)} días`;
  }
  const cuantos = `${numero(datos.porBorrarse)} casos activos se borran en los próximos ${numero(
    datos.diasAviso,
  )} días`;
  return fecha ? `${cuantos}; el primero, el ${fecha}` : cuantos;
}

/**
 * Confirmación al volver de guardar un caso. Recibe el foco para que se lea (una región viva que
 * ya trae el texto al montarse no siempre se anuncia) y no deja el foco en el `<body>`.
 */
function AvisoGuardado() {
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => caja.current?.focus(), []);
  return (
    <div ref={caja} tabIndex={-1} className="outline-none">
      <Aviso tono="exito">
        Caso guardado: el asesor lo usará desde el próximo mensaje parecido.
      </Aviso>
    </div>
  );
}

function Fila({
  fila,
  confirmando,
  alConfirmar,
  alTerminar,
  alFallar,
}: {
  fila: FilaCaso;
  confirmando: boolean;
  alConfirmar: (abrir: boolean) => void;
  /** Devuelve si la fila sigue en pantalla (entonces el foco queda en su estado). */
  alTerminar: (texto: string) => boolean;
  /** Devuelve si ya movió el foco (el caso cambió y su botón desaparece). */
  alFallar: (falla: unknown) => boolean;
}) {
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  // Retirado aquí mismo, sin esperar la recarga: el botón no vuelve a aparecer entretanto.
  const [retirado, setRetirado] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const estado = useRef<HTMLSpanElement>(null);
  const nombre = `«${resumenCaso(fila.consulta, 60)}», del ${fechaHora(fila.createdAt)}`;
  const activo = fila.estado === 'ACTIVO' && !retirado;
  const cortada = resumenCaso(fila.consulta) !== fila.consulta.replace(/\s+/g, ' ').trim();
  const borraEl = fila.borraEl ? fechaLarga(fila.borraEl) : '';

  function cerrar() {
    alConfirmar(false);
    setTimeout(() => boton.current?.focus(), 0);
  }

  function retirar() {
    void ejecutar(async () => {
      try {
        await pedir(`ia/casos/${segmento(fila.id)}/retirar`, { metodo: 'POST' });
        setRetirado(true);
        if (alTerminar('Caso retirado: el asesor ya no lo usa.')) {
          setTimeout(() => estado.current?.focus(), 0);
        }
      } catch (falla) {
        if (!alFallar(falla)) setTimeout(() => boton.current?.focus(), 0);
      }
    });
  }

  return (
    <>
      <tr className={confirmando ? 'border-b-0' : FILA}>
        <th scope="row" className={`${TD} text-left font-normal whitespace-nowrap tabular-nums`}>
          {fechaCorta(fila.createdAt)}
          <span className="mt-1 block text-xs text-suave">
            {fila.creadoPor ? `por ${fila.creadoPor}` : 'por un admin eliminado'}
          </span>
        </th>
        <td className={TD}>
          <details>
            <summary
              className={`inline-flex min-h-11 cursor-pointer items-center rounded-sm ${FOCO}`}
            >
              <span>
                {resumenCaso(fila.consulta)}{' '}
                <span className="text-suave">(ver el caso completo)</span>
              </span>
            </summary>
            <dl className="mt-2 flex flex-col gap-2">
              {cortada ? (
                <div>
                  <dt className="font-medium text-suave">Lo que necesitaba el cliente</dt>
                  <dd className="whitespace-pre-line">{fila.consulta}</dd>
                </div>
              ) : null}
              <div>
                <dt className="font-medium text-suave">Cómo se resolvió</dt>
                <dd className="whitespace-pre-line">{fila.respuesta}</dd>
              </div>
            </dl>
          </details>
        </td>
        <td className={TD}>
          <span ref={estado} tabIndex={-1} className={`inline-block rounded-sm ${FOCO}`}>
            <Etiqueta tono={TONO_ESTADO_CASO[activo ? 'ACTIVO' : 'RETIRADO']}>
              {NOMBRE_ESTADO_CASO[activo ? 'ACTIVO' : 'RETIRADO']}
            </Etiqueta>
            <span className="sr-only"> el caso {nombre}</span>
          </span>
          {fila.retiradoAt ? (
            <span className="mt-1 block text-xs text-suave">
              El {fechaHora(fila.retiradoAt)}
              {fila.retiradoPor ? ` por ${fila.retiradoPor}` : ''}
            </span>
          ) : null}
        </td>
        <td className={`${TD} whitespace-nowrap`}>
          {fila.conversationId ? (
            <>
              <Link href={`/conversaciones/${fila.conversationId}`} className={ENLACE_SUELTO}>
                De una conversación
                <span className="sr-only">: ver la del caso {nombre}</span>
              </Link>
              {borraEl ? (
                <span
                  className={`mt-1 block text-xs whitespace-normal ${
                    fila.seBorraPronto ? 'font-semibold text-tinta' : 'text-suave'
                  }`}
                >
                  {fila.seBorraPronto ? 'Se borra pronto: el ' : 'Se borra el '}
                  {borraEl}
                </span>
              ) : null}
            </>
          ) : (
            'Escrito a mano'
          )}
        </td>
        <td className={TD}>
          {activo && !confirmando ? (
            <Boton
              ref={boton}
              variante="secundario"
              tamano="chico"
              onClick={() => alConfirmar(true)}
            >
              Retirar
              <span className="sr-only"> el caso {nombre}</span>
            </Boton>
          ) : null}
        </td>
      </tr>
      {confirmando ? (
        <tr className={FILA}>
          <td colSpan={5} className={`${TD} pt-0`}>
            <Confirmacion
              titulo={`¿Retirar el caso ${nombre}?`}
              textoConfirmar="Retirar"
              textoOcupado="Retirando…"
              ocupado={ocupado}
              alConfirmar={retirar}
              alCancelar={cerrar}
            >
              <p>
                El asesor deja de usarlo desde el próximo mensaje y no se puede volver a activar.{' '}
                {AVISO_PROPUESTAS_CASO}
              </p>
            </Confirmacion>
          </td>
        </tr>
      ) : null}
    </>
  );
}
