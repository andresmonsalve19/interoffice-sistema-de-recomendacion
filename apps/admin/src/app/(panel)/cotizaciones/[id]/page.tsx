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
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../componentes/tabla';
import { Dato, Tarjeta } from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import { fechaHora, numero, pesos } from '../../../../lib/catalogo';
import { type CotizacionDetalle, envioVisible } from '../../../../lib/conversaciones';
import { useConsulta } from '../../../../lib/datos';
import { esUuid } from '../../../../lib/filtros';
import { useTitulo } from '../../../../lib/titulo';

/** Por qué comercial confirma la línea (context/12 B44, B45 y B62). */
const MOTIVO = {
  SOBRE_STOCK: 'Confirmar cantidad',
  AGOTADO: 'Agotado al cotizar',
  PROXIMAMENTE: 'Próximamente al cotizar',
} as const;

export default function PaginaCotizacion() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const cotizacion = useConsulta<CotizacionDetalle>(valido ? `cotizaciones/${segmento(id)}` : null);
  const datos = cotizacion.datos;
  useTitulo(datos ? `Cotización ${datos.numero}` : null, 'Cotizaciones');

  const volver = (
    <Link href="/cotizaciones" className={`self-start text-sm ${ENLACE_SUELTO}`}>
      Volver a cotizaciones
    </Link>
  );
  if (!valido || cotizacion.estadoError === 404) {
    return (
      <div className="flex flex-col gap-4">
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
      <div className="flex flex-col gap-4">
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

  return (
    <div className="flex flex-col gap-6">
      {volver}
      <div>
        <h1 className="text-[28px] leading-tight font-bold text-indigo">
          Cotización {datos.numero}
        </h1>
        <p className="mt-1 text-suave">
          Generada el {fechaHora(datos.createdAt)}. Solo lectura: los precios son los que tenía la
          lista en ese momento.
        </p>
      </div>

      <Tarjeta>
        <h2 className="mb-3 text-[19px] leading-snug font-bold text-tinta">
          Datos de la cotización
        </h2>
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
          <Dato termino="Conversación">
            {datos.conversacionId ? (
              <Link href={`/conversaciones/${datos.conversacionId}`} className={ENLACE_SUELTO}>
                Abrir la conversación
              </Link>
            ) : (
              'Ya no existe'
            )}
          </Dato>
          {/* Sin destinatarios lo dice la etiqueta de «Envío» («Sin correo»). */}
          {datos.enviadaA.length === 0 ? null : (
            <Dato termino="Destino">
              <ul>
                {datos.enviadaA.map((correo, i) => (
                  <li key={`${i}-${correo}`} className="wrap-anywhere">
                    {correo}
                  </li>
                ))}
              </ul>
            </Dato>
          )}
          {datos.copiaA && datos.enviadaA.length > 0 ? (
            <Dato termino="Copia a comercial">
              <span className="wrap-anywhere">{datos.copiaA}</span>
            </Dato>
          ) : null}
          <Dato termino="Envío">
            <Etiqueta tono={envioVisible(datos.envioEstado).tono}>
              {envioVisible(datos.envioEstado).texto}
            </Etiqueta>
            {datos.enviadaAt ? <> el {fechaHora(datos.enviadaAt)}</> : null}
          </Dato>
        </dl>
      </Tarjeta>

      <Tabla titulo={`Ítems de la cotización ${datos.numero}`} tituloVisible>
        <Encabezado>
          <th scope="col" className={TH}>
            Producto
          </th>
          <th scope="col" className={TH_NUM}>
            Cantidad
          </th>
          <th scope="col" className={TH_NUM}>
            Precio unitario
          </th>
          <th scope="col" className={TH_NUM}>
            Total
          </th>
        </Encabezado>
        <tbody>
          {datos.items.map((item) => (
            <tr key={item.id} className={FILA}>
              <th scope="row" className={`${TD} text-left font-normal`}>
                {item.productoId ? (
                  <Link href={`/productos/${item.productoId}`} className={ENLACE}>
                    {item.descripcion}
                  </Link>
                ) : (
                  item.descripcion
                )}
                <span className="block text-xs text-suave">{item.codigo ?? item.referencia}</span>
                {item.paqueteId ? (
                  <span className="mt-1 block">
                    <Etiqueta tono="neutro">Paquete</Etiqueta>
                  </span>
                ) : null}
                {item.motivoConfirmacion ? (
                  <span className="mt-1 block">
                    <Etiqueta tono="alerta">{MOTIVO[item.motivoConfirmacion]}</Etiqueta>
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
        <tfoot className="border-t border-filete bg-arena-clara">
          <Total texto="Subtotal sin IVA" valor={datos.subtotal} />
          <Total texto={`IVA ${numero(datos.ivaPorcentaje)} %`} valor={datos.iva} />
          <Total texto="Total con IVA" valor={datos.total} fuerte />
        </tfoot>
      </Tabla>
    </div>
  );
}

function Total({
  texto,
  valor,
  fuerte = false,
}: {
  texto: string;
  valor: number;
  fuerte?: boolean;
}) {
  return (
    <tr>
      <th
        scope="row"
        colSpan={3}
        className={`${TD} text-right ${fuerte ? 'font-semibold' : 'font-medium'}`}
      >
        {texto}
      </th>
      <td
        className={`${TD} text-right whitespace-nowrap tabular-nums ${fuerte ? 'font-semibold' : ''}`}
      >
        {pesos(valor)}
      </td>
    </tr>
  );
}
