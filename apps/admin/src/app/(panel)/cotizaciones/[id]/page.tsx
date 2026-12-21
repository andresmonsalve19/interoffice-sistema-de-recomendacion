'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { Seccion } from '../../../../componentes/pagina';
import { EnlaceRegreso } from '../../../../componentes/regreso';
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
} from '../../../../componentes/tabla';
import { AYUDA, AreaTexto, Boton, RegionMensaje, Selector } from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import { fechaHora24, type Lista, numero, numeroCotizacion, pesos } from '../../../../lib/catalogo';
import {
  type CotizacionDetalle,
  type EstadoVenta,
  envioVisible,
  MAX_NOTA_VENTA,
  type MotivoPerdida,
  NOMBRE_MOTIVO_PERDIDA,
  NOMBRE_VENTA,
  TONO_VENTA,
  type VentaCotizacion,
} from '../../../../lib/conversaciones';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { esUuid } from '../../../../lib/filtros';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

/** Por qué comercial confirma la línea (context/12 B44, B45 y B62). */
const MOTIVO = {
  SOBRE_STOCK: 'Confirmar cantidad',
  AGOTADO: 'Agotado al cotizar',
  PROXIMAMENTE: 'Próximamente al cotizar',
} as const;

/** «15/12/2026, 10:58», como el diseño. */
function fechaConComa(iso: string): string {
  return fechaHora24(iso).replace(' ', ', ');
}

export default function PaginaCotizacion() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const cotizacion = useConsulta<CotizacionDetalle>(valido ? `cotizaciones/${segmento(id)}` : null);
  const listas = useConsulta<{ filas: Lista[] }>(valido ? 'listas' : null);
  const datos = cotizacion.datos;
  useTitulo(datos ? `Cotización ${numeroCotizacion(datos.numero)}` : null, 'Cotizaciones');

  const volver = <EnlaceRegreso href="/cotizaciones" destino="Cotizaciones" />;
  if (!valido || cotizacion.estadoError === 404) {
    return (
      <div className="flex flex-col gap-[18px]">
        {volver}
        <h1 className="text-[28px] leading-tight font-bold text-indigo">
          Cotización no encontrada
        </h1>
        <p className="text-suave">
          {valido
            ? 'No hay una cotización con esta dirección: pudo borrarse.'
            : 'La dirección no corresponde a una cotización.'}
        </p>
      </div>
    );
  }
  if (!datos) {
    return (
      <div className="flex flex-col gap-[18px]">
        {volver}
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Cotización</h1>
        {cotizacion.error ? (
          <ErrorCarga mensaje={cotizacion.error} alReintentar={cotizacion.recargar} />
        ) : (
          <p role="status" className="text-suave">
            Cargando la cotización…
          </p>
        )}
      </div>
    );
  }

  const nombreLista = listas.datos?.filas.find((l) => l.numero === datos.lista)?.nombre;
  const envio = envioVisible(datos.envioEstado);

  return (
    <div className="flex flex-col gap-[18px]">
      {volver}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-[28px] leading-tight font-bold text-indigo">
          Cotización {numeroCotizacion(datos.numero)}
        </h1>
        {datos.cliente?.esPrueba ? <Etiqueta>Dato de prueba</Etiqueta> : null}
      </div>

      <div className="flex flex-wrap items-start gap-[18px]">
        <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-[18px]">
          <Seccion titulo="Datos de la cotización">
            <dl className="grid grid-cols-[minmax(0,150px)_minmax(0,1fr)] gap-x-3.5 gap-y-2.5">
              <dt className="text-suave">Número</dt>
              <dd className="font-mono text-[13px] font-semibold">
                {numeroCotizacion(datos.numero)}
              </dd>
              <dt className="text-suave">Fecha</dt>
              <dd className="cifra font-semibold">{fechaConComa(datos.createdAt)}</dd>
              <dt className="text-suave">Cliente</dt>
              <dd className="font-semibold">
                {datos.cliente ? (
                  <Link href={`/clientes/${datos.cliente.id}`} className={ENLACE}>
                    {datos.cliente.nombre}
                  </Link>
                ) : (
                  'Sin identificar'
                )}
              </dd>
              <dt className="text-suave">Lista de precios</dt>
              <dd className="font-semibold">
                Lista {datos.lista}
                {nombreLista ? ` · ${nombreLista}` : ''}
              </dd>
              <dt className="text-suave">Conversación</dt>
              <dd className="font-semibold">
                {datos.conversacionId ? (
                  <Link href={`/conversaciones/${datos.conversacionId}`} className={ENLACE}>
                    Abrir la conversación
                  </Link>
                ) : (
                  'Ya no existe'
                )}
              </dd>
              <dt className="text-suave">Destino</dt>
              <dd>
                {datos.enviadaA.length === 0 ? (
                  'Sin correo'
                ) : (
                  <ul>
                    {datos.enviadaA.map((correo, i) => (
                      <li key={`${i}-${correo}`} className="break-words">
                        {/* Si no cabe, se parte después de la «@», no a mitad de palabra. */}
                        {correo.split('@').map((parte, j) => (
                          <span key={j}>
                            {j > 0 ? (
                              <>
                                @<wbr />
                              </>
                            ) : null}
                            {parte}
                          </span>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
                {datos.enviadaA.length > 0 ? (
                  <span className={`block ${AYUDA}`}>
                    {datos.envioEstado === 'ENVIADA' && datos.enviadaAt
                      ? `Enviada el ${fechaConComa(datos.enviadaAt)}`
                      : envio.texto}
                  </span>
                ) : null}
                {datos.enviadaA.length > 0
                  ? (
                      [
                        ['También a', datos.otrosPara],
                        ['Copia', datos.cc],
                        // `copiaA`: la copia de las cotizaciones de antes de la 0.26.
                        ['Copia oculta', datos.copiaA ? [...datos.cco, datos.copiaA] : datos.cco],
                      ] as const
                    ).map(([rotulo, correos]) =>
                      correos.length > 0 ? (
                        <span key={rotulo} className={`block wrap-anywhere ${AYUDA}`}>
                          {rotulo}: {correos.join(', ')}
                        </span>
                      ) : null,
                    )
                  : null}
              </dd>
            </dl>
          </Seccion>

          <Venta
            // Sin volver a montar al guardar: el mensaje de «Guardado» se queda.
            key={datos.id}
            cotizacionId={datos.id}
            venta={datos.venta}
            conCliente={datos.cliente !== null}
          />
        </div>

        <Seccion titulo="Productos" className="flex-[2_1_560px]">
          <Tabla
            titulo={`Productos de la cotización ${numeroCotizacion(datos.numero)}`}
            anchoMinimo={560}
          >
            <Encabezado>
              <th scope="col" className={`${TH} w-[40%]`}>
                Producto
              </th>
              <th scope="col" className={`${TH_NUM} w-[14%]`}>
                Cantidad
              </th>
              <th scope="col" className={`${TH_NUM} w-[22%]`}>
                Precio unitario
              </th>
              <th scope="col" className={`${TH_NUM} w-[24%]`}>
                Subtotal
              </th>
            </Encabezado>
            <tbody>
              {datos.items.map((item) => (
                <tr key={item.id} className={FILA}>
                  <th scope="row" className={`${TD} text-left font-semibold`}>
                    {item.descripcion}
                    {item.motivoConfirmacion ? (
                      <span className="mt-1 block">
                        <Etiqueta tono="alerta">{MOTIVO[item.motivoConfirmacion]}</Etiqueta>
                      </span>
                    ) : null}
                    {item.paqueteId ? (
                      <span className="mt-1 block">
                        <Etiqueta>Paquete</Etiqueta>
                      </span>
                    ) : null}
                  </th>
                  <td className={`${TD} text-right tabular-nums`}>{numero(item.cantidad)}</td>
                  <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                    {pesos(item.precioUnit)}
                  </td>
                  <td className={`${TD} text-right whitespace-nowrap tabular-nums`}>
                    {pesos(item.totalLinea)}
                  </td>
                </tr>
              ))}
            </tbody>
          </Tabla>
          {/* Diseño `.totales`: dos columnas alineadas a la derecha y el total grande. */}
          <dl className="ml-auto grid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-2 sm:min-w-[300px]">
            <dt className="text-right text-suave">Subtotal sin IVA</dt>
            <dd className="text-right font-semibold tabular-nums">{pesos(datos.subtotal)}</dd>
            <dt className="text-right text-suave">IVA {numero(datos.ivaPorcentaje)} %</dt>
            <dd className="text-right font-semibold tabular-nums">{pesos(datos.iva)}</dd>
            <dt className="text-right text-suave">Total con IVA</dt>
            <dd className="text-right font-titulo text-[22px] font-semibold text-tinta tabular-nums">
              {pesos(datos.total)}
            </dd>
          </dl>
          <p className={AYUDA}>
            Los precios se copiaron de la lista {datos.lista} al momento de cotizar. Si la lista
            cambia después, esta cotización no cambia.
          </p>
        </Seccion>
      </div>
    </div>
  );
}

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

/**
 * Cómo va la venta (docs/11 tarea 6.3; no está en el diseño). Cualquier admin la marca, sin
 * confirmar su identidad, y la cambia cuando quiera; cada cambio queda en la auditoría, sin el
 * texto de la nota.
 */
function Venta({
  cotizacionId,
  venta: inicial,
  conCliente,
}: {
  cotizacionId: string;
  venta: VentaCotizacion;
  /** Sin cliente (se suprimió) no se escribe una nota: la API la rechaza. */
  conCliente: boolean;
}) {
  // La venta guardada sale de la respuesta del cambio: volver a pedir la cotización dejaría
  // otra lectura en la auditoría.
  const [venta, setVenta] = useState<VentaCotizacion>(inicial);
  const { pedir } = useSesion();
  const { ocupado, ejecutar } = useEnvio();
  const [estado, setEstado] = useState<EstadoVenta>(venta.estado);
  const [motivo, setMotivo] = useState<MotivoPerdida | ''>(venta.motivo ?? '');
  const [nota, setNota] = useState(venta.nota ?? '');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const formulario = useRef<HTMLFormElement>(null);

  function enfocar(campo: string) {
    requestAnimationFrame(() =>
      formulario.current?.querySelector<HTMLElement>(`[name="${campo}"]`)?.focus(),
    );
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setMensaje(null);
      setErrores({});
      const perdida = estado === 'PERDIDA';
      const notaLimpia = nota.trim();
      // Lo mismo que revisa la API, para decirlo junto al campo sin ir al servidor.
      if (perdida && motivo === '') {
        setErrores({ motivo: 'Elija por qué se perdió.' });
        setMensaje({ texto: 'Revise el campo marcado.', tono: 'error' });
        enfocar('motivo');
        return;
      }
      if (perdida && motivo === 'OTRO' && notaLimpia === '') {
        setErrores({ nota: 'Escriba en pocas palabras por qué se perdió.' });
        setMensaje({ texto: 'Revise el campo marcado.', tono: 'error' });
        enfocar('nota');
        return;
      }
      const cuerpo = {
        estado,
        ...(perdida ? { motivo } : {}),
        ...(perdida && motivo === 'OTRO' ? { nota: notaLimpia } : {}),
      };
      try {
        const guardada = await pedir<VentaCotizacion>(
          `cotizaciones/${segmento(cotizacionId)}/venta`,
          {
            metodo: 'PUT',
            cuerpo,
            accion: 'marcar la venta',
          },
        );
        setVenta(guardada);
        setMensaje({ texto: `Se guardó la venta: ${NOMBRE_VENTA[estado]}.`, tono: 'exito' });
      } catch (falla) {
        const porCampo = erroresPorCampo(falla);
        if (porCampo.motivo || porCampo.nota) {
          setErrores(porCampo);
          setMensaje({ texto: 'Revise el campo marcado.', tono: 'error' });
          enfocar(porCampo.motivo ? 'motivo' : 'nota');
        } else {
          setMensaje(resultadoDeError(falla));
        }
      }
    });
  }

  return (
    <Seccion
      titulo="Venta"
      acciones={<Etiqueta tono={TONO_VENTA[venta.estado]}>{NOMBRE_VENTA[venta.estado]}</Etiqueta>}
    >
      <form ref={formulario} onSubmit={enviar} noValidate className="flex flex-col gap-3.5">
        <Selector
          etiqueta="¿Cómo va la venta?"
          name="estado"
          value={estado}
          onChange={(e) => {
            setEstado(e.target.value as EstadoVenta);
            // Un aviso de antes ya no habla de lo que se ve.
            setMensaje(null);
            setErrores({});
          }}
          opciones={Object.entries(NOMBRE_VENTA)}
        />
        {estado === 'PERDIDA' ? (
          <Selector
            etiqueta="¿Por qué se perdió? (obligatorio)"
            name="motivo"
            vacia="Elija un motivo"
            required
            value={motivo}
            onChange={(e) => {
              setMotivo(e.target.value as MotivoPerdida | '');
              setMensaje(null);
              setErrores({});
            }}
            opciones={Object.entries(NOMBRE_MOTIVO_PERDIDA).filter(
              ([clave]) => conCliente || clave !== 'OTRO' || venta.motivo === 'OTRO',
            )}
            ayuda={
              conCliente
                ? undefined
                : 'Esta cotización ya no tiene cliente: el motivo «Otro» con nota no está disponible.'
            }
            error={errores.motivo ?? null}
          />
        ) : null}
        {estado === 'PERDIDA' && motivo === 'OTRO' ? (
          <AreaTexto
            etiqueta="Nota corta (obligatoria)"
            name="nota"
            rows={2}
            required
            maxLength={MAX_NOTA_VENTA}
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            ayuda={`Hasta ${numero(MAX_NOTA_VENTA)} caracteres. No escriba datos personales del cliente.`}
            error={errores.nota ?? null}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar la venta
          </Boton>
          {venta.marcadaAt ? (
            <p className={AYUDA}>
              Marcada el {fechaConComa(venta.marcadaAt)}
              {venta.marcadaPor ? ` por ${venta.marcadaPor}` : ''}.
            </p>
          ) : null}
        </div>
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      </form>
    </Seccion>
  );
}
