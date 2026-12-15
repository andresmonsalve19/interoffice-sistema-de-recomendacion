'use client';

import Link from 'next/link';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import {
  ENLACE,
  Encabezado,
  FILA,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../componentes/tabla';
import { Aviso, Boton, Campo, RegionMensaje, Selector, Tarjeta } from '../../../../componentes/ui';
import { fechaHora } from '../../../../lib/catalogo';
import { useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { useValores } from '../../../../lib/formulario';
import {
  accionEnFrase,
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
import { type EstadoFlujo, TEXTO_OCUPADO, useGastoEnVivo } from '../../../../lib/gasto-en-vivo';
import {
  AGENTE,
  AYUDA_MODELO,
  esProveedor,
  NOMBRE_PROVEEDOR,
  PROVEEDORES,
} from '../../../../lib/ia';
import { useSesion } from '../../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

const TEXTO_ESTADO: Record<EstadoFlujo, string> = {
  conectando: 'Conectando…',
  en_vivo: 'En vivo',
  reconectando: 'Sin conexión: reintentando…',
  pausado: 'Pausado mientras la pestaña no se ve',
  ocupado: TEXTO_OCUPADO,
};

const NUM = 'text-right tabular-nums';

export default function PaginaGasto() {
  const { resumen, estado, anuncio, error, refrescar, reintentar } = useGastoEnVivo();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          <Link href="/ia" className={`inline-flex min-h-11 items-center ${ENLACE}`}>
            Volver a inteligencia artificial
          </Link>
        </p>
        <h1 className="text-2xl font-semibold text-neutral-900">Gasto de la IA</h1>
        <p className="max-w-3xl text-neutral-700">
          Lo que cobran los proveedores de IA, en dólares, con el día y el mes en la hora de
          Colombia. Se actualiza solo mientras esta página está abierta.
        </p>
        <EstadoConexion
          estado={estado}
          anuncio={anuncio}
          generadoAt={resumen?.generadoAt ?? null}
          reintentar={reintentar}
        />
      </div>
      <RegionMensaje
        mensaje={error && resumen ? `${error} Lo que ve abajo puede no estar al día.` : error}
      />
      {resumen ? (
        <Contenido resumen={resumen} refrescar={refrescar} />
      ) : error ? null : (
        // Sin región viva: la carga inicial es breve y anunciarla solo agrega ruido.
        <p className="text-neutral-700">Cargando el gasto…</p>
      )}
    </div>
  );
}

function EstadoConexion({
  estado,
  anuncio,
  generadoAt,
  reintentar,
}: {
  estado: EstadoFlujo;
  anuncio: string;
  generadoAt: string | null;
  reintentar: () => void;
}) {
  const color =
    estado === 'en_vivo'
      ? 'bg-emerald-700'
      : estado === 'reconectando'
        ? 'bg-amber-700'
        : 'bg-neutral-500';
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-neutral-800">
      {/*
        El texto visible no se lee en voz alta: cambia al volver a la pestaña o tras una
        reautenticación. Solo se anuncian un corte, la vuelta después de un corte y «ocupado».
      */}
      <p aria-hidden="true" className="flex items-center gap-2">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${color}`} />
        {TEXTO_ESTADO[estado]}
      </p>
      <p role="status" className="sr-only">
        {anuncio}
      </p>
      {generadoAt ? <p>Actualizado el {fechaHora(generadoAt)}</p> : null}
      {estado === 'ocupado' || estado === 'reconectando' ? (
        <Boton
          variante="enlace"
          onClick={() => {
            // El botón se desmonta al reconectar: el foco pasa antes al contenido de la página.
            document.getElementById('contenido')?.focus();
            reintentar();
          }}
        >
          {estado === 'ocupado' ? 'Volver a conectar' : 'Reintentar ahora'}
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
      <AnuncioPresupuesto resumen={resumen} />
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
            valor={
              resumen.proyeccionMesUsd === null ? (
                <SinDato texto="Sin proyección" />
              ) : (
                usd(resumen.proyeccionMesUsd)
              )
            }
            detalle={
              resumen.proyeccionMesUsd === null
                ? 'Se calcula desde el segundo día del mes.'
                : `Si sigue al ritmo de lo que va del mes, en sus ${resumen.diasDelMes} días.`
            }
          />
          <Cifra
            titulo="Promedio por conversación"
            valor={
              conversaciones.promedioUsd === null ? (
                <SinDato texto="Sin dato" />
              ) : (
                usd(conversaciones.promedioUsd)
              )
            }
            detalle={`${entero(conversaciones.cantidad)} ${conversaciones.cantidad === 1 ? 'conversación' : 'conversaciones'} en ${mes}.`}
          />
        </dl>
      </section>

      <Tarjeta>
        <h2 className="text-lg font-semibold text-neutral-900">Presupuesto mensual</h2>
        <AvisoPresupuesto resumen={resumen} />
        {presupuesto?.problemaEconomico ? (
          <div className="mt-3">
            <Aviso tono="advertencia" titulo="El modelo económico no serviría hoy">
              <p>
                {presupuesto.problemaEconomico}
                {presupuesto.accionAlTope === 'DEGRADAR'
                  ? ' Al llegar al tope, la IA no podría seguir con él.'
                  : ''}
              </p>
            </Aviso>
          </div>
        ) : null}
        {presupuesto ? (
          <Medidor presupuesto={presupuesto} gastoMes={totalMes.costoUsd} />
        ) : (
          <div className="mt-3">
            <Aviso tono="advertencia" titulo="Sin tope mensual">
              <p>
                Sin tope, la IA gasta sin límite: no hay alertas y nunca se detiene. Fíjelo aquí
                para ver cuánto se ha usado y recibir las alertas.
              </p>
            </Aviso>
          </div>
        )}
        <FormularioPresupuesto presupuesto={presupuesto} alGuardar={refrescar} />
      </Tarjeta>

      <TablaAgentes resumen={resumen} />
      <TablaModelos resumen={resumen} />
      <TablaConversaciones resumen={resumen} />
    </>
  );
}

function Cifra({ titulo, valor, detalle }: { titulo: string; valor: ReactNode; detalle: string }) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-neutral-300 bg-white p-4 shadow-sm">
      <dt className="text-sm font-medium text-neutral-700">{titulo}</dt>
      <dd className="mt-1 text-2xl font-semibold break-words text-neutral-900 tabular-nums sm:text-3xl">
        {valor}
      </dd>
      <dd className="mt-1 text-sm text-neutral-700">{detalle}</dd>
    </div>
  );
}

/**
 * Lo que se lee en voz alta del presupuesto: solo el nivel y la alerta más alta alcanzada, sin
 * cifras, para que cada resumen nuevo (cada pocos segundos) no se anuncie otra vez. La región
 * está siempre montada, así que se lee solo cuando ese texto cambia.
 */
function AnuncioPresupuesto({ resumen }: { resumen: ResumenGasto }) {
  const presupuesto = resumen.presupuesto;
  const nivel = presupuesto ? nivelPresupuesto(presupuesto) : 'normal';
  let texto = '';
  if (presupuesto && nivel === 'tope') {
    texto = `Se llegó al tope de gasto de la IA del mes. Al tope: ${accionEnFrase(presupuesto)}.`;
  } else if (presupuesto && nivel === 'alerta') {
    texto = `El gasto de la IA llegó a la alerta del ${Math.max(...presupuesto.alertasAlcanzadas)} % del tope.`;
  }
  return (
    <p role="status" className="sr-only">
      {texto}
    </p>
  );
}

/** Aviso visible cuando el gasto del mes alcanzó una alerta o el tope (se anuncia aparte). */
function AvisoPresupuesto({ resumen }: { resumen: ResumenGasto }) {
  const presupuesto = resumen.presupuesto;
  const nivel = presupuesto ? nivelPresupuesto(presupuesto) : 'normal';
  if (!presupuesto || nivel === 'normal') return null;
  const cifras = (
    <>
      El gasto de {nombreMes(resumen.mes)} es {usd(resumen.totalMes.costoUsd)}, el{' '}
      {porcentaje(presupuesto.usadoPct)} del tope de {usd(presupuesto.topeMensualUsd)}.
    </>
  );
  return (
    <div className="mt-3">
      {nivel === 'tope' ? (
        <Aviso tono="error" titulo="Se llegó al tope del mes">
          <p className="[overflow-wrap:anywhere]">
            {cifras} Al tope, la acción elegida es: {accionEnFrase(presupuesto)}.
          </p>
        </Aviso>
      ) : (
        <Aviso
          tono="advertencia"
          titulo={`Alerta del ${Math.max(...presupuesto.alertasAlcanzadas)} %`}
        >
          <p>{cifras}</p>
        </Aviso>
      )}
    </div>
  );
}

const COLOR_NIVEL = {
  normal: 'bg-sky-700',
  alerta: 'bg-amber-700',
  tope: 'bg-red-700',
} as const;

function Medidor({
  presupuesto,
  gastoMes,
}: {
  presupuesto: NonNullable<ResumenGasto['presupuesto']>;
  gastoMes: number;
}) {
  const etiqueta = useId();
  const nivel = nivelPresupuesto(presupuesto);
  const ancho = Math.min(100, presupuesto.usadoPct);
  const texto = `${usd(gastoMes)} de ${usd(presupuesto.topeMensualUsd)} (${porcentaje(presupuesto.usadoPct)})`;
  return (
    <div className="mt-3 flex flex-col gap-2">
      <p className="flex flex-wrap items-baseline justify-between gap-2 text-neutral-900">
        <span id={etiqueta} className="font-medium">
          Usado en el mes
        </span>
        <span className="tabular-nums">{texto}</span>
      </p>
      <div
        role="meter"
        aria-labelledby={etiqueta}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={ancho}
        aria-valuetext={texto}
        className="relative h-3 w-full rounded-full border border-neutral-500 bg-neutral-100"
      >
        <div
          className={`h-full rounded-full ${COLOR_NIVEL[nivel]}`}
          style={{ width: `${ancho}%` }}
        />
        {presupuesto.alertasPct
          .filter((pct) => pct < 100)
          .map((pct) => (
            <span
              key={pct}
              aria-hidden="true"
              className="absolute -top-1 h-4 w-0.5 bg-neutral-900 ring-1 ring-white"
              style={{ left: `${pct}%` }}
            />
          ))}
      </div>
      <p className="text-sm text-neutral-700 [overflow-wrap:anywhere]">
        Alertas al {presupuesto.alertasPct.map((pct) => `${pct} %`).join(', ')}. Al llegar al tope:{' '}
        {accionEnFrase(presupuesto)}.{' '}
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
      proveedorEconomico: presupuesto?.economico?.proveedor ?? '',
      modeloEconomico: presupuesto?.economico?.modelo ?? '',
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
      presupuesto.alertasPct.join(',') === datos.alertasPct.join(',') &&
      presupuesto.economico?.proveedor === datos.economico?.proveedor &&
      presupuesto.economico?.modelo === datos.economico?.modelo
    );
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    // Tras pintar el error: así el lector de pantalla lee el campo con su mensaje.
    const enfocar = (campo: string | undefined) => {
      if (campo) {
        requestAnimationFrame(() =>
          formulario.querySelector<HTMLElement>(`[name="${campo}"]`)?.focus(),
        );
      }
    };
    const revisar = (cuantos: number): Mensaje => ({
      texto: cuantos === 1 ? 'Revise el campo marcado.' : `Revise los ${cuantos} campos marcados.`,
      tono: 'error',
    });
    void ejecutar(async () => {
      setMensaje(null);
      const resultado = validarPresupuesto(valores);
      if ('errores' in resultado) {
        setErrores(resultado.errores);
        setMensaje(revisar(Object.keys(resultado.errores).length));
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
        // La API marca el modelo económico como `economico.modelo`; aquí es `modeloEconomico`.
        const { economico, ...porCampo }: Record<string, string> = erroresPorCampo(falla);
        if (economico) porCampo['modeloEconomico'] = economico;
        setErrores(porCampo);
        setMensaje(
          Object.keys(porCampo).length > 0
            ? revisar(Object.keys(porCampo).length)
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
        ayuda="Lo aplica la IA al atender clientes. Guardar pide confirmar su identidad."
        error={errores.accionAlTope ?? null}
      />
      {/* Siempre montado: el aviso se anuncia al elegir «seguir con un modelo económico». */}
      <div role="status">
        {valores.accionAlTope === 'DEGRADAR' && valores.proveedorEconomico === '' ? (
          <Aviso tono="advertencia" titulo="Falta el modelo económico">
            <p>
              Sin él, al llegar al tope la IA se detiene en vez de seguir con un modelo económico.
              Elíjalo abajo.
            </p>
          </Aviso>
        ) : null}
      </div>
      <fieldset className="flex flex-col gap-4 border-t border-neutral-200 pt-4">
        <legend className="text-base font-semibold text-neutral-900">Modelo económico</legend>
        <p className="text-sm text-neutral-700">
          Con «{NOMBRE_ACCION.DEGRADAR}», al llegar al tope todos los agentes pasan a este modelo,
          sin respaldo. Si no lo elige, la IA se detiene. Si el gasto llega al doble del tope, la IA
          se detiene igual. Con «{NOMBRE_ACCION.BLOQUEAR}», el modelo se guarda pero no se usa.
        </p>
        <p className="text-sm text-neutral-700">
          Su proveedor necesita una{' '}
          <Link href="/ia" className={ENLACE}>
            clave registrada
          </Link>
          , y el modelo, un{' '}
          <Link href="/ia/precios" className={ENLACE}>
            precio
          </Link>{' '}
          que ya rija para que su gasto se mida: sin ellos no se puede guardar. Después de
          guardarlo, pruébelo con «Probar el modelo económico» en la página de un{' '}
          <Link href="/ia/ASESOR" className={ENLACE}>
            agente
          </Link>
          .
        </p>
        <Selector
          etiqueta="Proveedor del modelo económico"
          name="proveedorEconomico"
          vacia="Sin modelo económico"
          opciones={PROVEEDORES.map((p) => [p, NOMBRE_PROVEEDOR[p]] as const)}
          value={valores.proveedorEconomico}
          onChange={(e) => cambiar('proveedorEconomico', e.target.value)}
          error={errores.proveedorEconomico ?? null}
        />
        <Campo
          etiqueta="Modelo económico"
          name="modeloEconomico"
          maxLength={100}
          autoComplete="off"
          spellCheck={false}
          value={valores.modeloEconomico}
          onChange={(e) => cambiar('modeloEconomico', e.target.value)}
          error={errores.modeloEconomico ?? null}
          ayuda={`${AYUDA_MODELO} Déjelo vacío si no elige proveedor.`}
        />
      </fieldset>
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
              Tokens (entrada + salida)
            </th>
          </Encabezado>
          <tbody>
            {conversaciones.mayores.map((fila) => (
              <tr key={fila.id} className={FILA}>
                <th scope="row" className={`${TD} text-left font-normal`}>
                  {fila.estado ? (
                    // La conversación sigue: se puede abrir (queda en la auditoría).
                    <Link href={`/conversaciones/${fila.id}`} className={ENLACE}>
                      <span className="sr-only">Abrir la conversación </span>
                      <code className="text-xs wrap-anywhere">{fila.id}</code>
                    </Link>
                  ) : (
                    <code className="text-xs break-all">{fila.id}</code>
                  )}
                </th>
                <td className={`${TD} whitespace-nowrap`}>
                  {fila.inicio ? fechaHora(fila.inicio) : <SinDato texto="Sin dato" />}
                </td>
                <td className={TD}>
                  {fila.estado ? (
                    NOMBRE_ESTADO_CONVERSACION[fila.estado]
                  ) : (
                    <SinDato texto="Sin dato" />
                  )}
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
