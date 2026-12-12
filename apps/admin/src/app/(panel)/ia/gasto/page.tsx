'use client';

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { ENLACE, Encabezado, FILA, TD, TH, Tabla } from '../../../../componentes/tabla';
import { Aviso, Boton, Campo, RegionMensaje, Selector, Tarjeta } from '../../../../componentes/ui';
import { fechaHora } from '../../../../lib/catalogo';
import { useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { useValores } from '../../../../lib/formulario';
import {
  ACCIONES_TOPE,
  ALERTAS_SUGERIDAS,
  type DatosPresupuesto,
  entero,
  type ErroresPresupuesto,
  MAX_TOPE_USD,
  nivelPresupuesto,
  NOMBRE_ACCION,
  NOMBRE_ESTADO_CONVERSACION,
  nombreDia,
  nombreMes,
  porcentaje,
  type ResumenGasto,
  usd,
  validarPresupuesto,
} from '../../../../lib/gasto';
import { type EstadoFlujo, useGastoEnVivo } from '../../../../lib/gasto-en-vivo';
import { AGENTE, NOMBRE_PROVEEDOR, esProveedor } from '../../../../lib/ia';
import { useSesion } from '../../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

const TEXTO_ESTADO: Record<EstadoFlujo, string> = {
  conectando: 'Conectando…',
  en_vivo: 'En vivo',
  reconectando: 'Sin conexión: reintentando…',
  pausado: 'En pausa mientras la pestaña no se ve',
  ocupado: 'Pausado: el tablero está abierto en otras pestañas',
};

const NUM = 'text-right tabular-nums';
/** Encabezado de una columna de cifras: alineado a la derecha, como sus celdas. */
const TH_NUM = TH.replace('text-left', 'text-right');

export default function PaginaGasto() {
  const { resumen, estado, error, refrescar, reintentar } = useGastoEnVivo();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          <Link href="/ia" className={ENLACE}>
            Inteligencia artificial
          </Link>
        </p>
        <h1 className="text-2xl font-semibold text-neutral-900">Gasto de la IA</h1>
        <p className="max-w-3xl text-neutral-700">
          Lo que cobran los proveedores de IA, en dólares, con el día y el mes de Colombia. Se
          actualiza solo mientras esta página está abierta.
        </p>
        <EstadoConexion
          estado={estado}
          generadoAt={resumen?.generadoAt ?? null}
          reintentar={reintentar}
        />
      </div>
      <RegionMensaje mensaje={error} />
      {resumen ? (
        <Contenido resumen={resumen} refrescar={refrescar} />
      ) : error ? null : (
        <p className="text-neutral-700">Cargando el gasto…</p>
      )}
    </div>
  );
}

function EstadoConexion({
  estado,
  generadoAt,
  reintentar,
}: {
  estado: EstadoFlujo;
  generadoAt: string | null;
  reintentar: () => void;
}) {
  const color =
    estado === 'en_vivo'
      ? 'bg-emerald-700'
      : estado === 'reconectando'
        ? 'bg-amber-600'
        : 'bg-neutral-500';
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-neutral-800">
      {/* Solo el estado de la conexión es una región viva: cada resumen nuevo no se anuncia. */}
      <p role="status" className="flex items-center gap-2">
        <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${color}`} />
        {TEXTO_ESTADO[estado]}
      </p>
      {generadoAt ? <p>Datos de las {fechaHora(generadoAt)}</p> : null}
      {estado === 'ocupado' ? (
        <Boton variante="enlace" onClick={reintentar}>
          Volver a conectar
        </Boton>
      ) : null}
    </div>
  );
}

function Contenido({
  resumen,
  refrescar,
}: {
  resumen: ResumenGasto;
  refrescar: () => Promise<void>;
}) {
  const { totalMes, hoy, conversaciones, presupuesto } = resumen;
  const mes = nombreMes(resumen.mes);
  return (
    <>
      <AvisoPresupuesto resumen={resumen} />
      {totalMes.llamadas === 0 ? (
        <Aviso tono="info">
          Aún no hay gasto en {mes}. Se registra cada llamada a un modelo cuando la IA atienda
          conversaciones.
        </Aviso>
      ) : null}

      <section aria-labelledby="titulo-cifras">
        <h2 id="titulo-cifras" className="sr-only">
          Cifras principales
        </h2>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Cifra
            titulo={`Hoy, ${nombreDia(resumen.dia)}`}
            valor={usd(hoy.costoUsd)}
            detalle={`${entero(hoy.llamadas)} ${hoy.llamadas === 1 ? 'llamada' : 'llamadas'}`}
          />
          <Cifra
            titulo={`En ${mes}`}
            valor={usd(totalMes.costoUsd)}
            detalle={`${entero(totalMes.llamadas)} ${totalMes.llamadas === 1 ? 'llamada' : 'llamadas'}`}
          />
          <Cifra
            titulo="Proyección del mes"
            valor={resumen.proyeccionMesUsd === null ? '—' : usd(resumen.proyeccionMesUsd)}
            detalle={
              resumen.proyeccionMesUsd === null
                ? 'Se calcula desde el segundo día del mes.'
                : `Al ritmo de lo que va del mes (${resumen.diasDelMes} días).`
            }
          />
          <Cifra
            titulo="Promedio por conversación"
            valor={conversaciones.promedioUsd === null ? '—' : usd(conversaciones.promedioUsd)}
            detalle={`${entero(conversaciones.cantidad)} ${conversaciones.cantidad === 1 ? 'conversación' : 'conversaciones'} en ${mes}.`}
          />
        </dl>
      </section>

      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">Presupuesto mensual</h2>
        {presupuesto ? (
          <Medidor presupuesto={presupuesto} gastoMes={totalMes.costoUsd} />
        ) : (
          <p className="mt-2 text-neutral-800">
            Aún no hay un tope mensual. Fíjelo aquí para ver cuánto se ha usado y recibir las
            alertas.
          </p>
        )}
        <FormularioPresupuesto presupuesto={presupuesto} alGuardar={refrescar} />
      </Tarjeta>

      <TablaAgentes resumen={resumen} />
      <TablaModelos resumen={resumen} />
      <TablaConversaciones resumen={resumen} />
    </>
  );
}

function Cifra({ titulo, valor, detalle }: { titulo: string; valor: string; detalle: string }) {
  return (
    <div className="flex flex-col rounded-lg border border-neutral-300 bg-white p-4 shadow-sm">
      <dt className="text-sm font-medium text-neutral-700">{titulo}</dt>
      <dd className="mt-1 text-3xl font-semibold text-neutral-900 tabular-nums">{valor}</dd>
      <dd className="mt-1 text-sm text-neutral-700">{detalle}</dd>
    </div>
  );
}

/** Aviso cuando el gasto del mes alcanzó una alerta o el tope. Se anuncia solo si cambia. */
function AvisoPresupuesto({ resumen }: { resumen: ResumenGasto }) {
  const presupuesto = resumen.presupuesto;
  const nivel = presupuesto ? nivelPresupuesto(presupuesto) : 'normal';
  let contenido = null;
  if (presupuesto && nivel === 'tope') {
    contenido = (
      <Aviso tono="error" titulo="Se llegó al tope del mes">
        <p>
          El gasto de {nombreMes(resumen.mes)} es {usd(resumen.totalMes.costoUsd)}, el{' '}
          {porcentaje(presupuesto.usadoPct)} del tope de {usd(presupuesto.topeMensualUsd)}. Al tope,
          la acción elegida es: {NOMBRE_ACCION[presupuesto.accionAlTope].toLowerCase()}.
        </p>
      </Aviso>
    );
  } else if (presupuesto && nivel === 'alerta') {
    const alerta = Math.max(...presupuesto.alertasAlcanzadas);
    contenido = (
      <Aviso tono="advertencia" titulo={`Alerta del ${alerta} %`}>
        <p>
          El gasto de {nombreMes(resumen.mes)} es {usd(resumen.totalMes.costoUsd)}, el{' '}
          {porcentaje(presupuesto.usadoPct)} del tope de {usd(presupuesto.topeMensualUsd)}.
        </p>
      </Aviso>
    );
  }
  return (
    <div role="status" aria-atomic="true">
      {contenido}
    </div>
  );
}

const COLOR_NIVEL = {
  normal: 'bg-sky-700',
  alerta: 'bg-amber-600',
  tope: 'bg-red-700',
} as const;

function Medidor({
  presupuesto,
  gastoMes,
}: {
  presupuesto: NonNullable<ResumenGasto['presupuesto']>;
  gastoMes: number;
}) {
  const nivel = nivelPresupuesto(presupuesto);
  const ancho = Math.min(100, presupuesto.usadoPct);
  const texto = `${usd(gastoMes)} de ${usd(presupuesto.topeMensualUsd)} (${porcentaje(presupuesto.usadoPct)})`;
  return (
    <div className="mt-3 flex flex-col gap-2">
      <p className="flex flex-wrap items-baseline justify-between gap-2 text-neutral-900">
        <span id="etiqueta-medidor" className="font-medium">
          Usado en el mes
        </span>
        <span className="tabular-nums">{texto}</span>
      </p>
      <div
        role="meter"
        aria-labelledby="etiqueta-medidor"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={ancho}
        aria-valuetext={texto}
        className="relative h-3 w-full rounded-full bg-neutral-200"
      >
        <div className={`h-3 rounded-full ${COLOR_NIVEL[nivel]}`} style={{ width: `${ancho}%` }} />
        {presupuesto.alertasPct
          .filter((pct) => pct < 100)
          .map((pct) => (
            <span
              key={pct}
              aria-hidden="true"
              className="absolute top-0 h-3 w-0.5 bg-white"
              style={{ left: `${pct}%` }}
            />
          ))}
      </div>
      <p className="text-sm text-neutral-700">
        Alertas al {presupuesto.alertasPct.map((pct) => `${pct} %`).join(', ')}. Al llegar al tope:{' '}
        {NOMBRE_ACCION[presupuesto.accionAlTope].toLowerCase()}.{' '}
        {/* Sin punto final: la hora ya termina en «a. m.» o «p. m.». */}
        Cambiado el {fechaHora(presupuesto.updatedAt)}
      </p>
    </div>
  );
}

function FormularioPresupuesto({
  presupuesto,
  alGuardar,
}: {
  presupuesto: ResumenGasto['presupuesto'];
  alGuardar: () => Promise<void>;
}) {
  const { pedir } = useSesion();
  const { valores, cambiar, marcarGuardado } = useValores(
    {
      topeMensualUsd: presupuesto ? String(presupuesto.topeMensualUsd).replace('.', ',') : '',
      alertasPct: (presupuesto?.alertasPct ?? ALERTAS_SUGERIDAS).join(', '),
      accionAlTope: presupuesto?.accionAlTope ?? ('' as const),
    },
    presupuesto?.updatedAt ?? 'nuevo',
  );
  const [errores, setErrores] = useState<ErroresPresupuesto>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  function sinCambios(datos: DatosPresupuesto) {
    return (
      presupuesto !== null &&
      presupuesto.topeMensualUsd === datos.topeMensualUsd &&
      presupuesto.accionAlTope === datos.accionAlTope &&
      presupuesto.alertasPct.join(',') === datos.alertasPct.join(',')
    );
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    const enfocar = (campo: string | undefined) => {
      if (campo) formulario.querySelector<HTMLElement>(`[name="${campo}"]`)?.focus();
    };
    void ejecutar(async () => {
      setMensaje(null);
      const resultado = validarPresupuesto(valores);
      if ('errores' in resultado) {
        setErrores(resultado.errores);
        setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
        enfocar(Object.keys(resultado.errores)[0]);
        return;
      }
      setErrores({});
      if (sinCambios(resultado.datos)) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      try {
        await pedir('ia/gasto/presupuesto', {
          metodo: 'PUT',
          cuerpo: resultado.datos,
          accion: 'cambiar el presupuesto de la IA',
        });
        marcarGuardado();
        setMensaje({ texto: 'Presupuesto guardado.', tono: 'exito' });
        await alGuardar().catch(() => undefined);
      } catch (falla) {
        const porCampo = erroresPorCampo(falla);
        setErrores(porCampo);
        setMensaje(
          Object.keys(porCampo).length > 0
            ? { texto: 'Revise los campos marcados.', tono: 'error' }
            : resultadoDeError(falla),
        );
        enfocar(Object.keys(porCampo)[0]);
      }
    });
  }

  return (
    <form onSubmit={enviar} noValidate className="mt-6 flex max-w-2xl flex-col gap-4">
      <h3 className="text-base font-semibold text-neutral-900">
        {presupuesto ? 'Cambiar el presupuesto' : 'Fijar el presupuesto'}
      </h3>
      <Campo
        etiqueta="Tope mensual en dólares (US$)"
        name="topeMensualUsd"
        inputMode="decimal"
        autoComplete="off"
        value={valores.topeMensualUsd}
        onChange={(e) => cambiar('topeMensualUsd', e.target.value)}
        ayuda={`De 1 a ${entero(MAX_TOPE_USD)}, con hasta 2 decimales. Ejemplo: 150,50`}
        error={errores.topeMensualUsd ?? null}
      />
      <Campo
        etiqueta="Alertas (% del tope)"
        name="alertasPct"
        autoComplete="off"
        value={valores.alertasPct}
        onChange={(e) => cambiar('alertasPct', e.target.value)}
        ayuda="De 1 a 5 porcentajes enteros, separados por comas. Ejemplo: 50, 80, 100"
        error={errores.alertasPct ?? null}
      />
      <Selector
        etiqueta="Al llegar al tope"
        name="accionAlTope"
        vacia="Elija una opción"
        opciones={ACCIONES_TOPE.map((accion) => [accion, NOMBRE_ACCION[accion]] as const)}
        value={valores.accionAlTope}
        onChange={(e) =>
          cambiar('accionAlTope', e.target.value as (typeof valores)['accionAlTope'])
        }
        ayuda="Lo aplicará la IA cuando atienda clientes. Guardar pide confirmar su identidad."
        error={errores.accionAlTope ?? null}
      />
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      <div>
        <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
          Guardar presupuesto
        </Boton>
      </div>
    </form>
  );
}

function TablaAgentes({ resumen }: { resumen: ResumenGasto }) {
  return (
    <section aria-labelledby="titulo-agentes" className="flex flex-col gap-2">
      <h2 id="titulo-agentes" className="text-lg font-semibold text-neutral-900">
        Por agente
      </h2>
      <Tabla titulo={`Gasto por agente, hoy y en ${nombreMes(resumen.mes)}`}>
        <Encabezado>
          <th scope="col" className={TH}>
            Agente
          </th>
          <th scope="col" className={TH_NUM}>
            Hoy
          </th>
          <th scope="col" className={TH_NUM}>
            En el mes
          </th>
          <th scope="col" className={TH_NUM}>
            Llamadas del mes
          </th>
          <th scope="col" className={TH_NUM}>
            Tokens de entrada
          </th>
          <th scope="col" className={TH_NUM}>
            Tokens de salida
          </th>
        </Encabezado>
        <tbody>
          {resumen.porAgente.map((fila) => (
            <tr key={fila.agente} className={FILA}>
              <th scope="row" className={`${TD} text-left font-medium`}>
                {AGENTE[fila.agente]?.nombre ?? fila.agente}
              </th>
              <td className={`${TD} ${NUM}`}>{usd(fila.hoyUsd)}</td>
              <td className={`${TD} ${NUM}`}>{usd(fila.mes.costoUsd)}</td>
              <td className={`${TD} ${NUM}`}>{entero(fila.mes.llamadas)}</td>
              <td className={`${TD} ${NUM}`}>{entero(fila.mes.tokensIn)}</td>
              <td className={`${TD} ${NUM}`}>{entero(fila.mes.tokensOut)}</td>
            </tr>
          ))}
        </tbody>
      </Tabla>
    </section>
  );
}

function TablaModelos({ resumen }: { resumen: ResumenGasto }) {
  return (
    <section aria-labelledby="titulo-modelos" className="flex flex-col gap-2">
      <h2 id="titulo-modelos" className="text-lg font-semibold text-neutral-900">
        Por modelo
      </h2>
      {resumen.porModelo.length === 0 ? (
        <p className="text-neutral-700">{`Ningún modelo ha tenido gasto en ${nombreMes(resumen.mes)}.`}</p>
      ) : (
        <Tabla titulo={`Gasto por modelo en ${nombreMes(resumen.mes)}, de mayor a menor`}>
          <Encabezado>
            <th scope="col" className={TH}>
              Modelo
            </th>
            <th scope="col" className={TH}>
              Proveedor
            </th>
            <th scope="col" className={TH_NUM}>
              En el mes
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
          </Encabezado>
          <tbody>
            {resumen.porModelo.map((fila) => (
              <tr key={`${fila.proveedor}|${fila.modelo}`} className={FILA}>
                <th scope="row" className={`${TD} text-left font-medium break-all`}>
                  {fila.modelo}
                </th>
                <td className={TD}>
                  {esProveedor(fila.proveedor) ? NOMBRE_PROVEEDOR[fila.proveedor] : fila.proveedor}
                </td>
                <td className={`${TD} ${NUM}`}>{usd(fila.costoUsd)}</td>
                <td className={`${TD} ${NUM}`}>{entero(fila.llamadas)}</td>
                <td className={`${TD} ${NUM}`}>{entero(fila.tokensIn)}</td>
                <td className={`${TD} ${NUM}`}>{entero(fila.tokensOut)}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
    </section>
  );
}

function TablaConversaciones({ resumen }: { resumen: ResumenGasto }) {
  const { conversaciones } = resumen;
  const mes = nombreMes(resumen.mes);
  return (
    <section aria-labelledby="titulo-conversaciones" className="flex flex-col gap-2">
      <h2 id="titulo-conversaciones" className="text-lg font-semibold text-neutral-900">
        Conversaciones más costosas
      </h2>
      {conversaciones.sinConversacionUsd > 0 ? (
        <p className="text-sm text-neutral-700">
          Además, {usd(conversaciones.sinConversacionUsd)} de {mes} son de llamadas que no
          pertenecen a una conversación.
        </p>
      ) : null}
      {conversaciones.mayores.length === 0 ? (
        <p className="text-neutral-700">{`Ninguna conversación ha tenido gasto en ${mes}.`}</p>
      ) : (
        <Tabla
          titulo={`Las ${conversaciones.mayores.length} conversaciones con más gasto en ${mes}`}
        >
          <Encabezado>
            <th scope="col" className={TH}>
              Conversación
            </th>
            <th scope="col" className={TH}>
              Inicio
            </th>
            <th scope="col" className={TH}>
              Estado
            </th>
            <th scope="col" className={TH_NUM}>
              Gasto
            </th>
            <th scope="col" className={TH_NUM}>
              Llamadas
            </th>
            <th scope="col" className={TH_NUM}>
              Tokens
            </th>
          </Encabezado>
          <tbody>
            {conversaciones.mayores.map((fila) => (
              <tr key={fila.id} className={FILA}>
                <th scope="row" className={`${TD} text-left font-normal`}>
                  <code className="text-xs break-all">{fila.id}</code>
                </th>
                <td className={`${TD} whitespace-nowrap`}>
                  {fila.inicio ? fechaHora(fila.inicio) : '—'}
                </td>
                <td className={TD}>
                  {fila.estado ? NOMBRE_ESTADO_CONVERSACION[fila.estado] : '—'}
                </td>
                <td className={`${TD} ${NUM}`}>{usd(fila.costoUsd)}</td>
                <td className={`${TD} ${NUM}`}>{entero(fila.llamadas)}</td>
                <td className={`${TD} ${NUM}`}>{entero(fila.tokensIn + fila.tokensOut)}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
    </section>
  );
}
