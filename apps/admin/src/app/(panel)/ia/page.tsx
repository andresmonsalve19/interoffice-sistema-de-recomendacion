'use client';

import Link from 'next/link';
import { CabeceraIA, SeccionIA } from '../../../componentes/ia';
import {
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../componentes/tabla';
import { FOCO } from '../../../componentes/ui';
import { segmento } from '../../../lib/api';
import { useConsulta } from '../../../lib/datos';
import { AGENTE, type FilaAgente, NOMBRE_PROVEEDOR, textoTemperatura } from '../../../lib/ia';

/** Diseño `.ag-link`: el nombre del agente, índigo y en negrita. */
const ENLACE_AGENTE = `rounded-sm font-bold text-indigo underline-offset-3 hover:underline ${FOCO}`;
const NUM = 'text-right tabular-nums';

/** Pestaña «Agentes» de Inteligencia artificial (diseño PanelIA). */
export default function PaginaIa() {
  const { datos, error, recargar, cargando } = useConsulta<{ filas: FilaAgente[] }>('ia/agentes');
  return (
    <div className="flex flex-col gap-[18px]">
      <CabeceraIA actual="/ia" />
      <SeccionIA
        titulo="Agentes de IA"
        idTitulo="titulo-agentes"
        ayuda="Cada agente usa el proveedor y el modelo que se elija en la página de cada agente, y la versión activa de su prompt."
      >
        {error ? (
          <ErrorCarga mensaje={error} alReintentar={recargar} desactualizado={datos !== null} />
        ) : null}
        {datos === null ? (
          error ? null : (
            <p role="status" className="text-suave">
              Cargando agentes…
            </p>
          )
        ) : (
          <Tabla titulo="Agentes y sus modelos" ocupada={cargando} anchoMinimo={980}>
            <Encabezado>
              <th scope="col" className={`${TH} w-[17%]`}>
                Agente
              </th>
              <th scope="col" className={`${TH} w-[30%]`}>
                Qué hace
              </th>
              <th scope="col" className={`${TH} w-[22%]`}>
                Proveedor y modelo
              </th>
              <th scope="col" className={`${TH_NUM} w-[10%]`}>
                Temperatura
              </th>
              <th scope="col" className={`${TH_NUM} w-[10%]`}>
                Tope de tokens
              </th>
              <th scope="col" className={`${TH} w-[11%]`}>
                Prompt activo
              </th>
            </Encabezado>
            <tbody>
              {datos.filas.map((fila) => (
                <FilaDeAgente key={fila.agente} fila={fila} />
              ))}
            </tbody>
          </Tabla>
        )}
      </SeccionIA>
    </div>
  );
}

function FilaDeAgente({ fila }: { fila: FilaAgente }) {
  const { nombre, tarea, apodo } = AGENTE[fila.agente];
  const config = fila.config;
  return (
    <tr className={FILA}>
      <th scope="row" className={`${TD} text-left`}>
        <Link href={`/ia/${segmento(fila.agente)}`} className={ENLACE_AGENTE}>
          {apodo ? `${nombre} (${apodo})` : nombre}
        </Link>
      </th>
      <td className={`${TD} text-[13px] text-suave!`}>{tarea}</td>
      <td className={TD}>
        {config ? (
          <>
            {NOMBRE_PROVEEDOR[config.proveedor]} ·{' '}
            <span className="font-mono text-sm break-words">{config.modelo}</span>
            {config.proveedorRespaldo && config.modeloRespaldo ? (
              <span className="mt-1 block text-[13px] text-suave">
                Respaldo: {NOMBRE_PROVEEDOR[config.proveedorRespaldo]} ·{' '}
                <span className="font-mono break-words">{config.modeloRespaldo}</span>
              </span>
            ) : null}
            {fila.proveedorConClave ? null : (
              <span className="mt-1 block">
                <Etiqueta tono="alerta">Sin clave del proveedor</Etiqueta>
              </span>
            )}
          </>
        ) : (
          <Etiqueta tono="alerta">Sin configurar</Etiqueta>
        )}
      </td>
      <td className={`${TD} ${NUM}`}>
        {config ? textoTemperatura(config.temperatura) : <SinDato texto="Sin configurar" />}
      </td>
      <td className={`${TD} ${NUM}`}>
        {config ? config.maxTokens.toLocaleString('es-CO') : <SinDato texto="Sin configurar" />}
      </td>
      <td className={TD}>
        {fila.promptActivo ? (
          <Etiqueta tono="bien">Versión {fila.promptActivo.version}</Etiqueta>
        ) : (
          <Etiqueta>Sin prompt activo</Etiqueta>
        )}
      </td>
    </tr>
  );
}
