'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  Suspense,
  useRef,
  useState,
} from 'react';
import { CampoModelo } from '../../../../componentes/campo-modelo';
import { AvisoSinPrecio, SeccionIA } from '../../../../componentes/ia';
import { type PeriodoElegido, SelectorPeriodo } from '../../../../componentes/periodo';
import {
  ENLACE,
  Encabezado,
  ErrorCarga,
  FILA,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../componentes/tabla';
import { Aviso, Boton, Campo, FOCO, RegionMensaje, Selector } from '../../../../componentes/ui';
import { fechaHora } from '../../../../lib/catalogo';
import { type Consulta, useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { useValores } from '../../../../lib/formulario';
import type { ACCIONES_TOPE } from '../../../../lib/gasto';
import {
  accionEnFrase,
  ALERTAS_SUGERIDAS,
  type DatosPresupuesto,
  entero,
  type ErroresPresupuesto,
  nivelPresupuesto,
  NOMBRE_ACCION,
  NOMBRE_ESTADO_CONVERSACION,
  nombreMes,
  porcentaje,
  type ResumenGasto,
  type Totales,
  dolares,
  enMoneda,
  type GastoProveedores,
  sumarPorMoneda,
  textoTotales,
  validarPresupuesto,
} from '../../../../lib/gasto';
import { type EstadoFlujo, TEXTO_OCUPADO, useGastoEnVivo } from '../../../../lib/gasto-en-vivo';
import { textoDelError } from '../../../../lib/conexion-costos';
import { ConexionesCosto } from './conexiones';
import { AGENTE, esProveedor, NOMBRE_PROVEEDOR, PROVEEDORES } from '../../../../lib/ia';
import {
  anteriorDe,
  cubosDeGasto,
  diasDe,
  esDia,
  esIdPeriodo,
  MAX_DIAS_PERIODO,
  type IdPeriodo,
  MESES,
  pasoDelEje,
  rangoDe,
  textoCambio,
  textoHoy,
  textoProyeccion,
  textoRango,
} from '../../../../lib/periodo-gasto';
import { useSesion } from '../../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };
type Rapido = Exclude<IdPeriodo, 'pers'>;

const TEXTO_ESTADO: Record<EstadoFlujo, string> = {
  conectando: 'Conectando…',
  en_vivo: 'En vivo',
  reconectando: 'Sin conexión: reintentando…',
  pausado: 'Pausado mientras la pestaña no se ve',
  ocupado: TEXTO_OCUPADO,
  detenido: 'Sin datos de este periodo',
};

// Sin partir: «< US$ 0,01» no deja el «<» solo en su renglón.
const NUM = 'text-right tabular-nums whitespace-nowrap';
const RECIENTES = 'interoffice.gasto.recientes';
const RECIENTES_INICIALES: Rapido[] = ['d7', 'mes', 'mesPas'];

/** El día de hoy en Colombia según el equipo: solo hasta que la API diga el suyo. */
function hoyEnColombia(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

/**
 * El periodo de la dirección: `?periodo=d7` (un periodo rápido, que se mueve con los días) o
 * `?periodo=pers&desde=…&hasta=…`; `comparar=0` lo deja sin comparar. Sin nada, «Este mes».
 */
function periodoDeLaDireccion(parametros: URLSearchParams, hoy: string): PeriodoElegido {
  const id = parametros.get('periodo');
  const comparar = parametros.get('comparar') !== '0';
  const desde = parametros.get('desde');
  const hasta = parametros.get('hasta');
  if (
    id === 'pers' &&
    esDia(desde) &&
    esDia(hasta) &&
    desde <= hasta &&
    hasta <= hoy &&
    diasDe({ desde, hasta }) <= MAX_DIAS_PERIODO
  ) {
    return { id: 'pers', rango: { desde, hasta }, comparar };
  }
  const rapido: Rapido = esIdPeriodo(id) && id !== 'pers' ? id : 'mes';
  return { id: rapido, rango: rangoDe(rapido, hoy), comparar };
}

function consultaDe(periodo: PeriodoElegido): string {
  const parametros = new URLSearchParams({
    desde: periodo.rango.desde,
    hasta: periodo.rango.hasta,
  });
  if (periodo.comparar) {
    const anterior = anteriorDe(periodo.id, periodo.rango);
    parametros.set('compDesde', anterior.desde);
    parametros.set('compHasta', anterior.hasta);
  }
  return `?${parametros.toString()}`;
}

/** Los periodos rápidos usados hace poco, guardados en este navegador (no son datos personales). */
function leerRecientes(): Rapido[] {
  if (typeof window === 'undefined') return RECIENTES_INICIALES;
  try {
    const guardados: unknown = JSON.parse(localStorage.getItem(RECIENTES) ?? 'null');
    if (!Array.isArray(guardados)) return RECIENTES_INICIALES;
    const validos = guardados.filter(
      (id): id is Rapido => typeof id === 'string' && esIdPeriodo(id) && id !== 'pers',
    );
    return validos.length > 0 ? validos.slice(0, 3) : RECIENTES_INICIALES;
  } catch {
    return RECIENTES_INICIALES;
  }
}

export default function PaginaGasto() {
  return (
    <Suspense fallback={<p className="text-suave">Cargando el gasto…</p>}>
      <Gasto />
    </Suspense>
  );
}

function Gasto() {
  const router = useRouter();
  const ruta = usePathname();
  const parametros = useSearchParams();
  // El «hoy» de la API manda en cuanto llega: el reloj del equipo puede estar corrido.
  const [hoyApi, setHoyApi] = useState<string | null>(null);
  const hoy = hoyApi ?? hoyEnColombia();
  const periodo = periodoDeLaDireccion(new URLSearchParams(parametros.toString()), hoy);
  // «Este mes» comparado es lo que la API da sin periodo: la primera carga no se repite.
  const consulta = periodo.id === 'mes' && periodo.comparar ? '' : consultaDe(periodo);
  const { resumen, estado, anuncio, error, refrescar, reintentar } = useGastoEnVivo(
    hoyApi === null && periodo.id !== 'pers' ? '' : consulta,
  );
  const [mensaje, setMensaje] = useState<string | null>(null);
  // Solo se muestran al abrir la ventana del periodo: leerlos al montar no cambia el HTML.
  const [recientes, setRecientes] = useState<Rapido[]>(leerRecientes);

  if (resumen && resumen.dia !== hoyApi) setHoyApi(resumen.dia);

  function aplicar(nuevo: PeriodoElegido) {
    if (nuevo.id !== 'pers') {
      const lista = [nuevo.id, ...recientes.filter((id) => id !== nuevo.id)].slice(0, 3);
      setRecientes(lista);
      try {
        localStorage.setItem(RECIENTES, JSON.stringify(lista));
      } catch {
        // Sin almacenamiento local: la lista dura lo que dure la página.
      }
    }
    const nuevos = new URLSearchParams();
    if (nuevo.id !== 'mes') nuevos.set('periodo', nuevo.id);
    if (nuevo.id === 'pers') {
      nuevos.set('desde', nuevo.rango.desde);
      nuevos.set('hasta', nuevo.rango.hasta);
    }
    if (!nuevo.comparar) nuevos.set('comparar', '0');
    const texto = nuevos.toString();
    router.replace(texto ? `${ruta}?${texto}` : ruta, { scroll: false });
  }

  // Lo que se ve es del periodo pedido; mientras llega el nuevo, el anterior queda marcado.
  const esperado = periodo.comparar ? anteriorDe(periodo.id, periodo.rango) : null;
  const alDia =
    resumen !== null &&
    resumen.periodo.desde === periodo.rango.desde &&
    resumen.periodo.hasta === periodo.rango.hasta &&
    (resumen.periodo.anterior?.desde ?? null) === (esperado?.desde ?? null) &&
    (resumen.periodo.anterior?.hasta ?? null) === (esperado?.hasta ?? null);

  return (
    <div className="flex flex-col gap-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] leading-tight font-bold text-indigo">Gasto de la IA</h1>
        <EstadoConexion estado={estado} anuncio={anuncio} reintentar={reintentar} />
      </div>
      <div
        role="group"
        aria-label="Periodo"
        className="flex flex-wrap items-end gap-x-[18px] gap-y-2.5 border-b border-filete pb-3.5"
      >
        <SelectorPeriodo hoy={hoy} elegido={periodo} recientes={recientes} alAplicar={aplicar} />
        <p className="pb-[13px] text-sm text-suave">
          {periodo.comparar
            ? `Comparado con ${textoRango(anteriorDe(periodo.id, periodo.rango))}`
            : 'Sin comparar'}
        </p>
      </div>
      <RegionMensaje
        mensaje={error && resumen ? `${error} Lo que ve abajo puede no estar al día.` : error}
      />
      <RegionMensaje mensaje={mensaje} tono="exito" />
      {resumen ? (
        <div aria-busy={!alDia} className={`flex flex-col gap-[18px] ${alDia ? '' : 'opacity-60'}`}>
          <Contenido resumen={resumen} avisar={setMensaje} refrescar={refrescar} />
        </div>
      ) : error ? null : (
        // Sin región viva: la carga inicial es breve y anunciarla solo agrega ruido.
        <p className="text-suave">Cargando el gasto…</p>
      )}
    </div>
  );
}

/** Diseño `.vivo`: punto verde con halo y «En vivo»; los demás estados, en su color. */
function EstadoConexion({
  estado,
  anuncio,
  reintentar,
}: {
  estado: EstadoFlujo;
  anuncio: string;
  reintentar: () => void;
}) {
  const enVivo = estado === 'en_vivo';
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {/*
        El texto visible no se lee en voz alta: cambia al volver a la pestaña o tras una
        reautenticación. Solo se anuncian un corte, la vuelta después de un corte y «ocupado».
      */}
      <p
        aria-hidden="true"
        className={`inline-flex items-center gap-2 text-sm font-semibold ${
          enVivo ? 'text-ok' : estado === 'reconectando' ? 'text-aviso' : 'text-suave'
        }`}
      >
        <span
          className={`size-2.5 rounded-full ${
            enVivo
              ? 'bg-verde shadow-[0_0_0_4px_rgba(0,165,81,.18)]'
              : estado === 'reconectando'
                ? 'bg-aviso'
                : 'bg-suave'
          }`}
        />
        {TEXTO_ESTADO[estado]}
      </p>
      <p role="status" className="sr-only">
        {anuncio}
      </p>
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
  avisar,
  refrescar,
}: {
  resumen: ResumenGasto;
  avisar: (texto: string | null) => void;
  refrescar: () => Promise<void>;
}) {
  const { desde, hasta } = resumen.periodo;
  // Una sola consulta para la cifra de arriba y la tabla de abajo.
  const cobro = useConsulta<GastoProveedores>(
    `ia/gasto/proveedores?${new URLSearchParams({ desde, hasta }).toString()}`,
  );
  return (
    <>
      <AnuncioPresupuesto resumen={resumen} />
      <AvisoPresupuesto resumen={resumen} />
      <AvisoSinPrecio modelos={resumen.sinPrecio} />
      <Cifras resumen={resumen} cobro={cobro} />
      <Grafico resumen={resumen} />
      <div className="flex flex-wrap items-start gap-[18px]">
        {/* Cada base es lo que su tabla necesita para verse entera; solas en su fila, llenan el
            ancho. */}
        <div className="flex min-w-0 flex-[1_1_560px] [&>*]:flex-1">
          <TablaAgentes resumen={resumen} />
        </div>
        <div className="flex min-w-0 flex-[1_1_480px] [&>*]:flex-1">
          <TablaModelos resumen={resumen} />
        </div>
      </div>
      <TablaConversaciones resumen={resumen} />
      {/* Después de lo calculado: llega en su propia consulta y, arriba, empujaba lo demás (CLS). */}
      <GastoReal desde={desde} hasta={hasta} consulta={cobro} />
      <Presupuesto resumen={resumen} avisar={avisar} refrescar={refrescar} />
    </>
  );
}

/** Un día `AAAA-MM-DD` como «16 dic.», sin pasar por la zona horaria del navegador. */
function diaCorto(dia: string): string {
  const [anio, mes, d] = dia.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(anio, mes - 1, d)));
}

/**
 * Lo que cobró cada proveedor según su cuenta (ADR-046), junto a lo que calculó el sistema. Lo
 * lee el worker cada 6 horas; los proveedores cuentan por día UTC y tardan en reportar.
 */
function GastoReal({
  desde,
  hasta,
  consulta,
}: {
  desde: string;
  hasta: string;
  consulta: Consulta<GastoProveedores>;
}) {
  // Mientras llega el periodo nuevo no se muestran las cifras del anterior.
  const datos =
    consulta.datos?.desde === desde && consulta.datos.hasta === hasta ? consulta.datos : null;
  return (
    <SeccionIA
      titulo="Lo que cobró cada proveedor"
      idTitulo="titulo-gasto-real"
      ayuda={
        <>
          El cobro real, leído de la cuenta de cada proveedor cada 6 horas o cuando usted lo pide.
          «Calculado» es lo que estima el sistema con los precios de la pestaña Precios. Los
          proveedores cuentan por día UTC y pueden tardar hasta un día en reportar: los últimos días
          pueden estar incompletos.
        </>
      }
    >
      {consulta.error && !consulta.datos ? (
        <ErrorCarga mensaje={consulta.error} alReintentar={consulta.recargar} />
      ) : !datos ? (
        <p className="text-sm text-suave">Cargando lo que cobró cada proveedor…</p>
      ) : (
        <Tabla titulo="Cobro real y calculado de cada proveedor en el periodo" anchoMinimo={620}>
          <Encabezado>
            <th scope="col" className={`${TH} w-[18%]`}>
              Proveedor
            </th>
            <th scope="col" className={`${TH_NUM} w-[22%]`}>
              Cobrado
            </th>
            <th scope="col" className={`${TH_NUM} w-[18%]`}>
              Calculado
            </th>
            <th scope="col" className={`${TH} w-[42%]`}>
              Lectura
            </th>
          </Encabezado>
          <tbody>
            {datos.proveedores.map((p) => (
              <tr key={p.proveedor} className={FILA}>
                <th scope="row" className={`${TD} text-left font-semibold whitespace-nowrap`}>
                  {esProveedor(p.proveedor) ? NOMBRE_PROVEEDOR[p.proveedor] : p.proveedor}
                </th>
                <td className={`${TD} ${NUM}`}>
                  {!p.leido && p.totales.length === 0 ? (
                    <SinDato texto="Sin lectura" />
                  ) : (
                    textoTotales(p.totales)
                  )}
                  {p.cubreDesde && desde < p.cubreDesde ? (
                    <span className="block text-xs text-suave">
                      Sin datos antes del {diaCorto(p.cubreDesde)}
                    </span>
                  ) : null}
                  {p.servicios.length > 0 ? (
                    <ul className="m-0 mt-1 list-none p-0 text-xs text-suave">
                      {p.servicios.map((s) => (
                        <li key={`${s.servicio}|${s.moneda}`}>
                          {s.servicio}: {enMoneda(s.monto, s.moneda)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </td>
                <td className={`${TD} ${NUM}`}>{dolares(p.estimadoUsd)}</td>
                <td className={`${TD} text-sm`}>
                  {!p.conexion ? (
                    <span className="text-suave">
                      {p.leido && p.leidoAt
                        ? `Desconectado; se muestra lo último leído el ${fechaHora(p.leidoAt)}`
                        : 'Sin conectar.'}
                    </span>
                  ) : p.pedidoAt && !p.pedidoAtrasado ? (
                    <span className="text-suave">Leyendo…</span>
                  ) : p.error ? (
                    <span className="text-error-texto">
                      La última lectura falló{p.error.at ? ` (${fechaHora(p.error.at)})` : ''}:{' '}
                      {textoDelError(p.error.tipo)}
                      {p.leido ? ' Se muestra lo de la anterior.' : ''}
                    </span>
                  ) : !p.leido ? (
                    <span className="text-suave">Esperando la primera lectura.</span>
                  ) : (
                    <span className="text-suave">
                      {p.leidoAt ? `Leído el ${fechaHora(p.leidoAt)}` : 'Leído'}
                      {/* «p. m.» ya termina en punto: el punto final solo tras la fecha del día. */}
                      {p.datosHasta
                        ? `; datos hasta el ${diaCorto(p.datosHasta)} (los últimos días pueden cambiar).`
                        : ''}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
      {consulta.datos ? (
        <ConexionesCosto datos={consulta.datos} recargar={consulta.recargar} />
      ) : null}
    </SeccionIA>
  );
}

/**
 * Lo que cobraron los proveedores en el periodo, sumado (ADR-046): la cifra real junto a las
 * calculadas. Llega en su propia consulta; mientras tanto la tarjeta ya ocupa su lugar.
 */
function CifraCobrado({
  cobro,
  desde,
  hasta,
}: {
  cobro: Consulta<GastoProveedores>;
  desde: string;
  hasta: string;
}) {
  const titulo = 'Cobrado por los proveedores';
  const datos = cobro.datos?.desde === desde && cobro.datos.hasta === hasta ? cobro.datos : null;
  if (!datos) {
    return cobro.error ? (
      <Cifra
        titulo={titulo}
        valor={<SinDato texto="Sin datos" />}
        detalle="No se pudo cargar: vea «Lo que cobró cada proveedor», abajo."
      />
    ) : (
      <Cifra titulo={titulo} valor={<SinDato texto="Cargando…" />} detalle="Leído de su cuenta." />
    );
  }
  const leidos = datos.proveedores.filter((p) => p.leido || p.totales.length > 0);
  if (leidos.length === 0) {
    return (
      <Cifra
        titulo={titulo}
        valor={<SinDato texto="Sin conectar" />}
        detalle="Conecte los proveedores abajo para ver lo que cobraron."
      />
    );
  }
  const nombres = leidos
    .map((p) => (esProveedor(p.proveedor) ? NOMBRE_PROVEEDOR[p.proveedor] : p.proveedor))
    .join(', ');
  const hastas = leidos.flatMap((p) => (p.datosHasta ? [p.datosHasta] : [])).sort();
  const antes = leidos.some((p) => p.cubreDesde !== null && desde < p.cubreDesde);
  return (
    <Cifra
      titulo={titulo}
      valor={textoTotales(sumarPorMoneda(leidos.map((p) => p.totales)))}
      detalle={`${nombres}${hastas[0] ? `, con datos hasta el ${diaCorto(hastas[0])}` : ''}${
        antes ? '; sin datos de los primeros días del periodo' : ''
      }. El último día puede estar incompleto.`}
    />
  );
}

/** Diseño `.tiles`: las cifras en tarjetas, con lo cobrado junto a lo calculado del periodo. */
function Cifras({ resumen, cobro }: { resumen: ResumenGasto; cobro: Consulta<GastoProveedores> }) {
  const { hoy, totalMes, periodo, presupuesto } = resumen;
  const nombreDelMes = MESES[Number(resumen.mes.slice(5, 7)) - 1] ?? '';
  const proyeccion = resumen.proyeccionMesUsd;
  const pasaTope =
    proyeccion !== null && presupuesto !== null && proyeccion > presupuesto.topeMensualUsd;
  const conversaciones = periodo.conversaciones;
  return (
    <section aria-labelledby="titulo-cifras" className="@container">
      <h2 id="titulo-cifras" className="sr-only">
        Cifras del gasto
      </h2>
      {/* Seis tarjetas: tres por fila cuando caben, para no dejar una sola en la segunda. */}
      <dl className="grid grid-cols-1 gap-3.5 @min-[420px]:grid-cols-2 @min-[680px]:grid-cols-3">
        <Cifra
          titulo={textoHoy(resumen.dia)}
          valor={dolares(hoy.costoUsd)}
          detalle={`${entero(hoy.llamadas)} ${hoy.llamadas === 1 ? 'llamada' : 'llamadas'}`}
        />
        <Cifra
          titulo="En el periodo"
          valor={dolares(periodo.total.costoUsd)}
          detalle={textoRango(periodo)}
          extra={
            periodo.anterior ? (
              <span className="text-[13px] font-semibold text-tinta-media">
                {textoCambio(
                  periodo.total.costoUsd,
                  periodo.anterior.total.costoUsd,
                  periodo.anterior,
                )}
              </span>
            ) : null
          }
        />
        <CifraCobrado cobro={cobro} desde={periodo.desde} hasta={periodo.hasta} />
        <Cifra
          titulo={`Tope de ${nombreDelMes}`}
          valor={dolares(totalMes.costoUsd)}
          detalle={
            presupuesto
              ? `${porcentaje(presupuesto.usadoPct)} del tope de ${dolares(presupuesto.topeMensualUsd)}. El tope es mensual.`
              : 'Sin tope mensual: fíjelo en el presupuesto, abajo.'
          }
          extra={presupuesto ? <Medidor resumen={resumen} /> : null}
        />
        <Cifra
          titulo="Proyección del mes"
          valor={proyeccion === null ? <SinDato texto="Sin proyección" /> : dolares(proyeccion)}
          tonoValor={pasaTope ? 'text-aviso' : undefined}
          detalle={textoProyeccion({
            gastoMes: totalMes.costoUsd,
            proyeccion,
            tope: presupuesto?.topeMensualUsd ?? null,
            transcurrido: resumen.transcurridoMes,
            diasDelMes: resumen.diasDelMes,
            mes: resumen.mes,
          })}
        />
        <Cifra
          titulo="Promedio por conversación"
          valor={
            conversaciones.promedioUsd === null ? (
              <SinDato texto="Sin conversaciones en el periodo" />
            ) : (
              dolares(conversaciones.promedioUsd)
            )
          }
          detalle={`${entero(conversaciones.cantidad)} ${
            conversaciones.cantidad === 1 ? 'conversación' : 'conversaciones'
          } en el periodo`}
        />
      </dl>
    </section>
  );
}

function Cifra({
  titulo,
  valor,
  detalle,
  extra,
  tonoValor,
}: {
  titulo: string;
  valor: ReactNode;
  detalle: string;
  extra?: ReactNode;
  tonoValor?: string | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-tarjeta border border-filete bg-white px-[18px] py-4">
      <dt className="text-sm font-semibold text-tinta-media">{titulo}</dt>
      <dd
        className={`font-titulo text-[30px] leading-tight font-bold break-words tabular-nums ${
          tonoValor ?? 'text-tinta'
        }`}
      >
        {valor}
      </dd>
      {extra && titulo.startsWith('Tope') ? <dd>{extra}</dd> : null}
      <dd className="text-[13px] leading-normal text-suave tabular-nums">{detalle}</dd>
      {extra && !titulo.startsWith('Tope') ? <dd>{extra}</dd> : null}
    </div>
  );
}

const COLOR_NIVEL = { normal: 'bg-indigo', alerta: 'bg-aviso', tope: 'bg-error' } as const;

/** Diseño `.medidor`: lo gastado del tope del mes. */
function Medidor({ resumen }: { resumen: ResumenGasto }) {
  const presupuesto = resumen.presupuesto;
  if (!presupuesto) return null;
  const nivel = nivelPresupuesto(presupuesto);
  const gasto = resumen.totalMes.costoUsd;
  return (
    <div
      role="meter"
      aria-label="Gastado del tope mensual"
      aria-valuemin={0}
      aria-valuemax={presupuesto.topeMensualUsd}
      aria-valuenow={Math.min(gasto, presupuesto.topeMensualUsd)}
      aria-valuetext={`${dolares(gasto)} de ${dolares(presupuesto.topeMensualUsd)} (${porcentaje(presupuesto.usadoPct)})`}
      className="relative mt-1.5 h-2.5 overflow-hidden rounded-[5px] bg-arena"
    >
      <i
        className={`block h-full rounded-[5px] ${COLOR_NIVEL[nivel]}`}
        style={{ width: `${Math.min(100, presupuesto.usadoPct)}%` }}
      />
    </div>
  );
}

/**
 * Diseño `.graf`: barras del gasto por día, semana o mes, con el eje en dólares. Las barras se
 * recorren con las flechas (una sola parada del tabulador) y cada una dice su fecha y su gasto.
 */
function Grafico({ resumen }: { resumen: ResumenGasto }) {
  const { periodo } = resumen;
  const { modo, cubos } = cubosDeGasto(periodo, periodo.porDia, resumen.dia);
  const maximo = Math.max(0, ...cubos.map((c) => c.valor));
  const paso = pasoDelEje(maximo);
  const tope = paso * 4;
  const [activo, setActivo] = useState(cubos.length - 1);
  /** Escape esconde la cifra hasta pasar a otra barra (WCAG 1.4.13). */
  const [escondido, setEscondido] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const indice = Math.min(activo, cubos.length - 1);
  const minimo = Math.min(...cubos.map((c) => c.valor));
  const titulo = `Gasto por ${modo} · ${textoRango(periodo)}`;
  const descripcion = `Gasto por ${modo} del ${textoRango(periodo)}: de ${dolares(minimo)} a ${dolares(maximo)}; total ${dolares(periodo.total.costoUsd)}.`;
  const ejeX = [cubos[0], cubos[Math.floor((cubos.length - 1) / 2)], cubos.at(-1)];

  function tecla(evento: KeyboardEvent<HTMLDivElement>) {
    const destino =
      evento.key === 'ArrowRight'
        ? indice + 1
        : evento.key === 'ArrowLeft'
          ? indice - 1
          : evento.key === 'Home'
            ? 0
            : evento.key === 'End'
              ? cubos.length - 1
              : null;
    if (evento.key === 'Escape') {
      setEscondido(true);
      return;
    }
    if (destino === null) return;
    evento.preventDefault();
    const nuevo = Math.max(0, Math.min(cubos.length - 1, destino));
    setActivo(nuevo);
    setEscondido(false);
    area.current?.querySelectorAll<HTMLElement>('[data-barra]')[nuevo]?.focus();
  }

  return (
    <SeccionIA titulo={titulo} idTitulo="titulo-grafico">
      <p className="sr-only">{descripcion} Use las flechas para recorrer las barras.</p>
      <div className="grid grid-cols-[44px_1fr] gap-2">
        <div
          aria-hidden="true"
          className="flex h-[200px] flex-col justify-between text-right text-xs text-suave tabular-nums"
        >
          {[4, 3, 2, 1, 0].map((k) => (
            <span key={k}>{k === 0 ? '0' : dolares(k * paso).replace(/,00$/, '')}</span>
          ))}
        </div>
        <div
          ref={area}
          role="group"
          aria-label={titulo}
          onKeyDown={tecla}
          className="relative flex h-[200px] items-end gap-0.5 border-b border-[#c9bfa6] bg-[repeating-linear-gradient(to_top,transparent_0_49px,#f1ebdd_49px_50px)]"
        >
          {cubos.map((cubo, i) => (
            <div
              key={cubo.desde}
              data-barra
              role="img"
              aria-label={`${cubo.etiqueta}: ${dolares(cubo.valor)}${cubo.hoy ? ', hoy' : ''}`}
              tabIndex={i === indice ? 0 : -1}
              onFocus={() => {
                setActivo(i);
                setEscondido(false);
              }}
              onMouseEnter={() => setEscondido(false)}
              className="group relative flex h-full flex-1 items-end rounded-t outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accion-osc"
            >
              <i
                className={`block min-h-0.5 w-full rounded-t ${
                  cubo.hoy ? 'bg-indigo' : 'bg-marino'
                } group-hover:bg-accion group-focus-visible:bg-accion`}
                style={{ height: `${tope > 0 ? Math.max(1, (cubo.valor / tope) * 100) : 1}%` }}
              />
              {/*
                Sin hueco con la barra (se puede pasar el puntero encima) y anclada adentro en
                los bordes, para no salirse de la pantalla.
              */}
              <span
                aria-hidden="true"
                className={`absolute bottom-full z-[2] hidden pb-1.5 ${
                  escondido ? '' : 'group-hover:block group-focus-visible:block'
                } ${
                  i < cubos.length * 0.2
                    ? 'left-0'
                    : i >= cubos.length * 0.8
                      ? 'right-0'
                      : 'left-1/2 -translate-x-1/2'
                }`}
              >
                <span className="block rounded-md bg-tinta px-2 py-1.5 text-xs whitespace-nowrap text-white">
                  {cubo.etiqueta} · {dolares(cubo.valor)}
                </span>
              </span>
            </div>
          ))}
        </div>
        <div aria-hidden="true" className="col-start-2 flex justify-between text-xs text-suave">
          {ejeX.map((cubo, i) => (
            <span key={i}>{cubo?.eje ?? ''}</span>
          ))}
        </div>
      </div>
      {/* La misma información en texto: sirve en el celular (sin puntero) y con lector. */}
      <details>
        <summary
          className={`inline-flex min-h-11 cursor-pointer items-center rounded-sm text-sm font-semibold text-marino underline underline-offset-2 ${FOCO}`}
        >
          Ver los datos del gráfico
        </summary>
        <div className="mt-2">
          <Tabla titulo={titulo}>
            <Encabezado>
              <th scope="col" className={TH}>
                {modo === 'día' ? 'Día' : modo === 'semana' ? 'Semana' : 'Mes'}
              </th>
              <th scope="col" className={TH_NUM}>
                Gasto
              </th>
            </Encabezado>
            <tbody>
              {cubos.map((cubo) => (
                <tr key={cubo.desde} className={FILA}>
                  <th scope="row" className={`${TD} text-left font-normal`}>
                    {cubo.etiqueta}
                    {cubo.hoy ? ' (hoy)' : ''}
                  </th>
                  <td className={`${TD} ${NUM}`}>{dolares(cubo.valor)}</td>
                </tr>
              ))}
            </tbody>
          </Tabla>
        </div>
      </details>
    </SeccionIA>
  );
}

/** Tokens de entrada y salida juntos: en millones (diseño «24,1 M») o enteros si son pocos. */
function textoTokens(totales: Totales): string {
  const tokens = totales.tokensIn + totales.tokensOut;
  if (tokens < 100_000) return entero(tokens);
  return `${(tokens / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} M`;
}

function TablaAgentes({ resumen }: { resumen: ResumenGasto }) {
  return (
    <SeccionIA titulo="Por agente" idTitulo="titulo-agentes">
      <Tabla titulo="Gasto por agente, hoy y en el periodo" anchoMinimo={480} compacta>
        <Encabezado>
          <th scope="col" className={`${TH} w-[30%]`}>
            Agente
          </th>
          <th scope="col" className={`${TH_NUM} w-[16%]`}>
            Hoy
          </th>
          <th scope="col" className={`${TH_NUM} w-[18%]`}>
            En el periodo
          </th>
          <th scope="col" className={`${TH_NUM} w-[18%]`}>
            Llamadas
          </th>
          <th scope="col" className={`${TH_NUM} w-[18%]`}>
            Tokens
          </th>
        </Encabezado>
        <tbody>
          {resumen.periodo.porAgente.map((fila) => {
            const { nombre, apodo } = AGENTE[fila.agente];
            return (
              <tr key={fila.agente} className={FILA}>
                <th scope="row" className={`${TD} text-left font-semibold`}>
                  {apodo ? `${nombre} (${apodo})` : nombre}
                </th>
                <td className={`${TD} ${NUM}`}>
                  {dolares(
                    resumen.hoyPorAgente.find((h) => h.agente === fila.agente)?.costoUsd ?? 0,
                  )}
                </td>
                <td className={`${TD} ${NUM}`}>{dolares(fila.costoUsd)}</td>
                <td className={`${TD} ${NUM}`}>{entero(fila.llamadas)}</td>
                <td className={`${TD} ${NUM}`}>{textoTokens(fila)}</td>
              </tr>
            );
          })}
        </tbody>
      </Tabla>
    </SeccionIA>
  );
}

function TablaModelos({ resumen }: { resumen: ResumenGasto }) {
  const filas = resumen.periodo.porModelo;
  return (
    <SeccionIA titulo="Por modelo" idTitulo="titulo-modelos">
      {filas.length === 0 ? (
        <p className="text-sm text-suave">Ningún modelo tuvo gasto en el periodo.</p>
      ) : (
        <Tabla titulo="Gasto por modelo en el periodo, de mayor a menor" anchoMinimo={440} compacta>
          <Encabezado>
            <th scope="col" className={`${TH} w-[34%]`}>
              Modelo
            </th>
            <th scope="col" className={`${TH} w-[18%]`}>
              Proveedor
            </th>
            <th scope="col" className={`${TH_NUM} w-[16%]`}>
              En el periodo
            </th>
            <th scope="col" className={`${TH_NUM} w-[16%]`}>
              Llamadas
            </th>
            <th scope="col" className={`${TH_NUM} w-[16%]`}>
              Tokens
            </th>
          </Encabezado>
          <tbody>
            {filas.map((fila) => (
              <tr key={`${fila.proveedor}|${fila.modelo}`} className={FILA}>
                <th scope="row" className={`${TD} text-left font-mono text-sm whitespace-nowrap`}>
                  {fila.modelo}
                </th>
                <td className={TD}>
                  {esProveedor(fila.proveedor) ? NOMBRE_PROVEEDOR[fila.proveedor] : fila.proveedor}
                </td>
                <td className={`${TD} ${NUM}`}>{dolares(fila.costoUsd)}</td>
                <td className={`${TD} ${NUM}`}>{entero(fila.llamadas)}</td>
                <td className={`${TD} ${NUM}`}>{textoTokens(fila)}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
    </SeccionIA>
  );
}

function TablaConversaciones({ resumen }: { resumen: ResumenGasto }) {
  const { conversaciones } = resumen.periodo;
  return (
    <SeccionIA
      titulo="Conversaciones que más gastan"
      idTitulo="titulo-conversaciones"
      ayuda={
        conversaciones.sinConversacionUsd > 0
          ? `Además, ${dolares(conversaciones.sinConversacionUsd)} del periodo son de llamadas que no pertenecen a una conversación (búsquedas, pruebas y evaluaciones).`
          : undefined
      }
    >
      {conversaciones.mayores.length === 0 ? (
        <p className="text-sm text-suave">Ninguna conversación tuvo gasto en el periodo.</p>
      ) : (
        <Tabla
          titulo={`Las ${conversaciones.mayores.length} conversaciones con más gasto en el periodo`}
          anchoMinimo={720}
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
                <td className={`${TD} ${NUM}`}>{dolares(fila.costoUsd)}</td>
                <td className={`${TD} ${NUM}`}>{entero(fila.llamadas)}</td>
                <td className={`${TD} ${NUM}`}>{textoTokens(fila)}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
    </SeccionIA>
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
      El gasto de {nombreMes(resumen.mes)} es {dolares(resumen.totalMes.costoUsd)}, el{' '}
      {porcentaje(presupuesto.usadoPct)} del tope de {dolares(presupuesto.topeMensualUsd)}.
    </>
  );
  return nivel === 'tope' ? (
    <Aviso tono="error" titulo="Se llegó al tope del mes">
      <p className="[overflow-wrap:anywhere]">
        {cifras} Al tope, la acción elegida es: {accionEnFrase(presupuesto)}.
      </p>
    </Aviso>
  ) : (
    <Aviso tono="advertencia" titulo={`Alerta del ${Math.max(...presupuesto.alertasAlcanzadas)} %`}>
      <p>{cifras}</p>
    </Aviso>
  );
}

/** Diseño `.opc`: una opción grande con su explicación, marcada en lila. */
function OpcionTope({
  valor,
  elegida,
  explicacion,
  alElegir,
}: {
  valor: (typeof ACCIONES_TOPE)[number];
  elegida: boolean;
  explicacion: string;
  alElegir: () => void;
}) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border-2 px-3.5 py-3 ${
        elegida ? 'border-indigo bg-lila' : 'border-filete'
      }`}
    >
      <input
        type="radio"
        name="accionAlTope"
        value={valor}
        checked={elegida}
        onChange={alElegir}
        className="mt-0.5 size-5 flex-none accent-indigo"
      />
      <span>
        <b className="font-semibold">{NOMBRE_ACCION[valor]}</b>
        <br />
        <span className="text-[13px] text-suave">{explicacion}</span>
      </span>
    </label>
  );
}

function Presupuesto({
  resumen,
  avisar,
  refrescar,
}: {
  resumen: ResumenGasto;
  avisar: (texto: string | null) => void;
  refrescar: () => Promise<void>;
}) {
  const presupuesto = resumen.presupuesto;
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
      avisar(null);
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
        avisar('Presupuesto guardado.');
        await refrescar().catch(() => undefined);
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

  const degradar = valores.accionAlTope === 'DEGRADAR';
  return (
    <section
      aria-labelledby="titulo-presupuesto"
      className="flex min-w-0 flex-col rounded-tarjeta border border-filete bg-white p-4 sm:px-[22px] sm:py-5"
    >
      <form onSubmit={enviar} noValidate className="flex flex-col gap-3.5">
        <h2 id="titulo-presupuesto" className="text-[19px] leading-snug font-bold text-tinta">
          Presupuesto mensual
        </h2>
        <p className="text-[13px] leading-normal text-suave">
          Lo aplica la IA al atender clientes. Guardar pide confirmar su identidad.
        </p>
        {presupuesto === null ? (
          <Aviso tono="advertencia" titulo="Sin tope mensual">
            <p>Sin tope, la IA gasta sin límite: no hay alertas y nunca se detiene. Fíjelo aquí.</p>
          </Aviso>
        ) : null}
        {presupuesto?.problemaEconomico ? (
          <Aviso tono="advertencia" titulo="El modelo económico no serviría hoy">
            <p>
              {presupuesto.problemaEconomico}
              {presupuesto.accionAlTope === 'DEGRADAR'
                ? ' Al llegar al tope, la IA no podría seguir con él.'
                : ''}
            </p>
          </Aviso>
        ) : null}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3.5">
          <Campo
            etiqueta="Tope mensual en dólares (US$)"
            name="topeMensualUsd"
            inputMode="decimal"
            autoComplete="off"
            value={valores.topeMensualUsd}
            onChange={(e) => cambiar('topeMensualUsd', e.target.value)}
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
        </div>
        <fieldset
          aria-describedby={errores.accionAlTope ? 'error-accion' : undefined}
          className="flex flex-col gap-2.5"
        >
          <legend className="mb-2 font-semibold">Al llegar al tope</legend>
          <OpcionTope
            valor="DEGRADAR"
            elegida={degradar}
            explicacion="La IA sigue atendiendo con el modelo económico que elija abajo. Si el gasto llega al doble del tope, se detiene igual."
            alElegir={() => cambiar('accionAlTope', 'DEGRADAR')}
          />
          <OpcionTope
            valor="BLOQUEAR"
            elegida={valores.accionAlTope === 'BLOQUEAR'}
            explicacion="La IA deja de responder hasta el mes siguiente o hasta que suba el tope."
            alElegir={() => cambiar('accionAlTope', 'BLOQUEAR')}
          />
          {errores.accionAlTope ? (
            <p id="error-accion" className="text-[13px] font-semibold text-error">
              {errores.accionAlTope}
            </p>
          ) : null}
        </fieldset>
        {/* Siempre montado: el aviso se anuncia al elegir «seguir con un modelo económico». */}
        <div role="status" className="empty:sr-only">
          {degradar && valores.proveedorEconomico === '' ? (
            <Aviso tono="advertencia" titulo="Falta el modelo económico">
              <p>
                Sin él, al llegar al tope la IA se detiene en vez de seguir con un modelo económico.
                Elíjalo abajo.
              </p>
            </Aviso>
          ) : null}
        </div>
        {degradar ? (
          <>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3.5">
              <Selector
                etiqueta="Proveedor del modelo económico"
                name="proveedorEconomico"
                vacia="Sin modelo económico"
                opciones={PROVEEDORES.map((p) => [p, NOMBRE_PROVEEDOR[p]] as const)}
                value={valores.proveedorEconomico}
                onChange={(e) => {
                  if (e.target.value !== valores.proveedorEconomico) {
                    cambiar(
                      'modeloEconomico',
                      e.target.value === presupuesto?.economico?.proveedor
                        ? presupuesto.economico.modelo
                        : '',
                    );
                  }
                  cambiar('proveedorEconomico', e.target.value);
                }}
                error={errores.proveedorEconomico ?? null}
              />
              {valores.proveedorEconomico === '' ? null : (
                <CampoModelo
                  key={`economico-${valores.proveedorEconomico}`}
                  etiqueta="Modelo económico"
                  name="modeloEconomico"
                  proveedor={valores.proveedorEconomico}
                  value={valores.modeloEconomico}
                  onChange={(modelo) => cambiar('modeloEconomico', modelo)}
                  error={errores.modeloEconomico ?? null}
                />
              )}
            </div>
            <p className="text-[13px] leading-normal text-suave">
              Su proveedor necesita una{' '}
              <Link href="/ia/claves" className={ENLACE}>
                clave
              </Link>{' '}
              y el modelo, un{' '}
              <Link href="/ia/precios" className={ENLACE}>
                precio
              </Link>{' '}
              que ya rija. Pruébelo con «Probar el modelo económico» en la página de un{' '}
              <Link href="/ia/ASESOR" className={ENLACE}>
                agente
              </Link>
              .
            </p>
          </>
        ) : null}
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        <div>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar
          </Boton>
        </div>
      </form>
    </section>
  );
}
