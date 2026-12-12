'use client';

import Link from 'next/link';
import {
  ENLACE,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  SinDato,
  TD,
  TH,
  Tabla,
} from '../../../componentes/tabla';
import { type Lista, numero } from '../../../lib/catalogo';
import { useConsulta } from '../../../lib/datos';

export default function PaginaListas() {
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Listas de precios</h1>
        <p className="mt-1 text-neutral-700">
          La lista por defecto la ven quienes no están registrados, los recién registrados, los
          clientes inactivos y los clientes asignados a ella. Las demás piden un código enviado al
          correo del cliente. Los precios son en pesos, sin IVA.
        </p>
      </div>
      {listas.error ? <ErrorCarga mensaje={listas.error} alReintentar={listas.recargar} /> : null}
      {!listas.datos ? (
        listas.error ? null : (
          <p role="status" className="text-neutral-700">
            Cargando listas…
          </p>
        )
      ) : (
        <Tabla titulo="Listas de precios">
          <Encabezado>
            <th scope="col" className={TH}>
              Lista
            </th>
            <th scope="col" className={TH}>
              Vigencia
            </th>
            <th scope="col" className={TH}>
              Acceso
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Precios
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Clientes
            </th>
          </Encabezado>
          <tbody>
            {listas.datos.filas.map((lista) => (
              <tr key={lista.id} className={FILA}>
                <th scope="row" className={`${TD} text-left font-normal`}>
                  <Link href={`/listas/${lista.id}`} className={`font-medium ${ENLACE}`}>
                    Lista {lista.numero}: {lista.nombre}
                  </Link>
                  {lista.descripcion ? (
                    <span className="block text-neutral-700">{lista.descripcion}</span>
                  ) : null}
                </th>
                <td className={TD}>{lista.vigencia ?? <SinDato texto="Sin vigencia" />}</td>
                <td className={TD}>
                  {lista.esDefault ? (
                    <Etiqueta tono="bien">Por defecto</Etiqueta>
                  ) : lista.requiereOtp ? (
                    <Etiqueta>Con código al correo</Etiqueta>
                  ) : (
                    <Etiqueta tono="alerta">Sin verificación</Etiqueta>
                  )}
                </td>
                <td className={`${TD} text-right tabular-nums`}>{numero(lista.precios)}</td>
                <td className={`${TD} text-right tabular-nums`}>{numero(lista.clientes)}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
    </div>
  );
}
