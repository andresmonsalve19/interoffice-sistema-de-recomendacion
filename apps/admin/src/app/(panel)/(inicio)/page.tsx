'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { type PeriodoElegido, SelectorPeriodo } from '../../../componentes/periodo';
import { ErrorCarga, ESPERA_LISTA_MS, SinDato } from '../../../componentes/tabla';
import {
  Cifra,
  type ListaPotencial,
  SeccionAtencion,
  SeccionCorreo,
  SeccionCostos,
  SeccionDemanda,
  SeccionEmbudo,
  SeccionMejores,
  SeccionPotenciales,
  TextoCambio,
} from '../../../componentes/tablero';
import { Boton, FOCO, RegionMensaje } from '../../../componentes/ui';
import type { ArchivoDescargado } from '../../../lib/api';
import { type Lista, pesos } from '../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../lib/datos';
import { llevarALaVista, mascaraDeBordes, useBordesOcultos } from '../../../lib/desborde';
import { guardarArchivo } from '../../../lib/descarga';
import { resultadoDeError } from '../../../lib/errores';
import { dolares, entero, porcentaje } from '../../../lib/gasto';
import {
  anteriorDe,
  diasDe,
  esDia,
  esIdPeriodo,
  type IdPeriodo,
  MAX_DIAS_PERIODO,
  rangoDe,
  textoRango,
} from '../../../lib/periodo-gasto';
import { useSesion } from '../../../lib/sesion';
import {
  cambioEnPuntos,
  cambioPorcentual,
  type ClientesTablero,
  consultaTablero,
  esSeccion,
  NOMBRE_SECCION,
  pideClientes,
  type ResumenTablero,
  type Seccion,
  SECCIONES,
} from '../../../lib/tablero';

type Rapido = Exclude<IdPeriodo, 'pers'>;

const RECIENTES = 'interoffice.tablero.recientes';
const RECIENTES_INICIALES: Rapido[] = ['d7', 'mes', 'mesPas'];
const TIPOS = ['', 'EMPRESA', 'PERSONA_NATURAL'] as const;
const DIAS_VUELVEN = ['30', '60', '90'] as const;
/** Espera con la sección quieta antes de pedir las listas con nombres (quedan en la auditoría). */
const ESPERA_LISTAS_MS = 400;

/** Los trazos de los iconos de las secciones (diseño `SECS`). */
const ICONO_SECCION: Record<Seccion, string> = {
  embudo: 'M3 4h18l-7 8.5V19l-4 2v-8.5z',
  potenciales:
    'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M19 8v6M16 11h6',
  mejores: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  demanda: 'M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  costos: 'M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  correo: 'M3 6h18v12H3zM3 7l9 6 9-6',
  atencion: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
};

/** El día de hoy en Colombia según el equipo: solo hasta que la API diga el suyo. */
function hoyEnColombia(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

/** El periodo de la dirección, como en Gasto de la IA. Sin nada, «Este mes» comparado. */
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

/** El número de una lista en la dirección, o vacío: el usuario puede crear las que quiera. */
function numeroDeLista(valor: string | null): string {
  return valor && /^[1-9]\d{0,2}$/.test(valor) ? valor : '';
}

/** Las listas del filtro; la elegida está siempre, aunque aún no lleguen o ya no exista. */
function opcionesDeLista(listas: readonly Lista[], elegida: string): [string, string][] {
  const numeros = listas.map((l) => String(l.numero));
  if (elegida && !numeros.includes(elegida)) numeros.push(elegida);
  return numeros.map((n) => [n, `Lista ${n}`]);
}

function deLista<T extends string>(valor: string | null, opciones: readonly T[]): T {
  const texto = valor ?? '';
  return (opciones as readonly string[]).includes(texto) ? (texto as T) : opciones[0]!;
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

export default function PaginaInicio() {
  return (
    <Suspense fallback={<p className="text-suave">Cargando el tablero…</p>}>
      <Tablero />
    </Suspense>
  );
}

function Tablero() {
  const router = useRouter();
  const ruta = usePathname();
  const parametros = useSearchParams();
  const { pedir } = useSesion();
  const [hoyApi, setHoyApi] = useState<string | null>(null);
  const hoy = hoyApi ?? hoyEnColombia();
  const periodo = periodoDeLaDireccion(new URLSearchParams(parametros.toString()), hoy);
  const lista = numeroDeLista(parametros.get('lista'));
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  const tipo = deLista(parametros.get('tipo'), TIPOS);
  const seccion: Seccion = esSeccion(parametros.get('seccion'))
    ? (parametros.get('seccion') as Seccion)
    : 'embudo';
  const [recientes, setRecientes] = useState<Rapido[]>(leerRecientes);
  const [potencial, setPotencial] = useState<ListaPotencial>('llamar');
  const [dias, setDias] = useState<(typeof DIAS_VUELVEN)[number]>('30');
  const [mensaje, setMensaje] = useState<ReturnType<typeof resultadoDeError> | null>(null);
  const [descargado, setDescargado] = useState<string | null>(null);
  const descarga = useEnvio();
  const barra = useRef<HTMLDivElement>(null);
  useMargenDeLaBarra(barra);

  const comparar = periodo.comparar ? anteriorDe(periodo.id, periodo.rango) : null;
  const filtros = { lista, tipo };
  // Hasta saber el «hoy» de la API, se pide sin periodo (este mes): un equipo con la fecha corrida
  // pediría un día futuro y la API lo rechazaría sin decir qué día es hoy.
  const conPeriodo = hoyApi !== null || periodo.id === 'pers';
  const consulta = conPeriodo
    ? consultaTablero(periodo.rango, comparar, filtros)
    : soloFiltros(filtros);
  const {
    datos: resumen,
    error,
    cargando,
    recargar,
  } = useConsulta<ResumenTablero>(`tablero${consulta}`);
  // Las listas con nombres solo se piden (y quedan en la auditoría) al abrir su sección y
  // quedarse en ella: pasar con las flechas por la pestaña no las pide.
  const quieta = useQuieta(seccion, ESPERA_LISTAS_MS);
  const clientes = useConsulta<ClientesTablero>(
    pideClientes(seccion) && quieta === seccion && conPeriodo
      ? `tablero/clientes${consultaTablero(periodo.rango, null, filtros, { dias })}`
      : null,
  );

  if (resumen && resumen.hoy !== hoyApi) setHoyApi(resumen.hoy);

  function cambiarDireccion(cambios: Record<string, string | null>) {
    const nuevos = new URLSearchParams(parametros.toString());
    for (const [clave, valor] of Object.entries(cambios)) {
      if (valor) nuevos.set(clave, valor);
      else nuevos.delete(clave);
    }
    const texto = nuevos.toString();
    router.replace(texto ? `${ruta}?${texto}` : ruta, { scroll: false });
  }

  function aplicarPeriodo(nuevo: PeriodoElegido) {
    if (nuevo.id !== 'pers') {
      const ultimos = [nuevo.id, ...recientes.filter((id) => id !== nuevo.id)].slice(0, 3);
      setRecientes(ultimos);
      try {
        localStorage.setItem(RECIENTES, JSON.stringify(ultimos));
      } catch {
        // Sin almacenamiento local: la lista dura lo que dure la página.
      }
    }
    cambiarDireccion({
      periodo: nuevo.id === 'mes' ? null : nuevo.id,
      desde: nuevo.id === 'pers' ? nuevo.rango.desde : null,
      hasta: nuevo.id === 'pers' ? nuevo.rango.hasta : null,
      comparar: nuevo.comparar ? null : '0',
    });
  }

  async function descargarExcel() {
    setMensaje(null);
    setDescargado(null);
    await descarga.ejecutar(async () => {
      try {
        const recibido = await pedir<ArchivoDescargado>(
          `tablero/excel${consultaTablero(periodo.rango, null, filtros, { dias })}`,
          { formato: 'archivo', accion: 'descargar el tablero con los nombres de los clientes' },
        );
        const nombre = recibido.nombre ?? 'tablero.xlsx';
        guardarArchivo(recibido, nombre);
        setDescargado(`Se descargó ${nombre}.`);
      } catch (e) {
        setMensaje(resultadoDeError(e));
      }
    });
  }

  // Lo que se ve es del periodo pedido; mientras llega el nuevo, el anterior queda atenuado.
  const alDia =
    resumen !== null &&
    resumen.periodo.desde === periodo.rango.desde &&
    resumen.periodo.hasta === periodo.rango.hasta &&
    !cargando;

  return (
    <div className="flex flex-col gap-[18px]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight font-bold text-indigo">Tablero del negocio</h1>
          <p className="mt-1 text-[15px] text-suave">
            Cómo llegan, qué piden y cuánto cotizan los clientes del asesor.
          </p>
        </div>
        <Boton
          variante="suave"
          ocupado={descarga.ocupado}
          textoOcupado="Preparando el Excel…"
          onClick={() => void descargarExcel()}
        >
          Descargar en Excel
        </Boton>
      </div>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <RegionMensaje mensaje={descargado} tono="exito" />

      <div
        ref={barra}
        role="group"
        aria-label="Periodo y filtros"
        // Fija solo en el computador: debajo de `lg` la cabecera del celular ya ocupa el tope.
        className="sticky top-0 z-[5] flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5 border-b border-filete bg-sol pt-3 pb-3.5 max-lg:static"
      >
        <div className="flex flex-wrap items-end gap-3">
          <SelectorPeriodo
            hoy={hoy}
            elegido={periodo}
            recientes={recientes}
            alAplicar={aplicarPeriodo}
          />
          <Filtro
            etiqueta="Lista"
            valor={lista}
            opciones={[['', 'Todas'], ...opcionesDeLista(listas.datos?.filas ?? [], lista)]}
            alCambiar={(valor) => cambiarDireccion({ lista: valor || null })}
          />
          <Filtro
            etiqueta="Tipo de cliente"
            valor={tipo}
            opciones={[
              ['', 'Todos'],
              ['EMPRESA', 'Empresa'],
              ['PERSONA_NATURAL', 'Persona natural'],
            ]}
            alCambiar={(valor) => cambiarDireccion({ tipo: valor || null })}
          />
        </div>
        <p className="pb-3 text-sm text-tinta-media">
          {comparar ? `Comparado con ${textoRango(comparar)}` : 'Sin comparar'} · hora de Bogotá
        </p>
      </div>

      {error && !resumen ? (
        <ErrorCarga mensaje={error} alReintentar={recargar} />
      ) : resumen ? (
        <div aria-busy={!alDia} className={`flex flex-col gap-[18px] ${alDia ? '' : 'opacity-60'}`}>
          {error ? <ErrorCarga mensaje={error} alReintentar={recargar} desactualizado /> : null}
          <Cifras
            resumen={resumen}
            alVerCostos={() => {
              cambiarDireccion({ seccion: 'costos' });
              document.getElementById('seccion-costos')?.focus();
            }}
          />
          <Secciones
            actual={seccion}
            cuentaLlamar={resumen.paraLlamarHoy}
            alCambiar={(s) => cambiarDireccion({ seccion: s === 'embudo' ? null : s })}
          >
            {seccion === 'embudo' ? (
              <SeccionEmbudo resumen={resumen} filtrado={Boolean(lista || tipo)} />
            ) : seccion === 'potenciales' ? (
              <>
                {clientes.error ? (
                  <ErrorCarga
                    mensaje={clientes.error}
                    alReintentar={clientes.recargar}
                    desactualizado={clientes.datos !== null}
                  />
                ) : null}
                <SeccionPotenciales
                  clientes={clientes.datos}
                  cargando={clientes.cargando}
                  lista={potencial}
                  alElegirLista={setPotencial}
                  dias={dias}
                  alElegirDias={(valor) => setDias(deLista(valor, DIAS_VUELVEN))}
                />
              </>
            ) : seccion === 'mejores' ? (
              <>
                {clientes.error ? (
                  <ErrorCarga
                    mensaje={clientes.error}
                    alReintentar={clientes.recargar}
                    desactualizado={clientes.datos !== null}
                  />
                ) : null}
                <SeccionMejores clientes={clientes.datos} cargando={clientes.cargando} />
              </>
            ) : seccion === 'demanda' ? (
              <SeccionDemanda resumen={resumen} />
            ) : seccion === 'costos' ? (
              <SeccionCostos resumen={resumen} />
            ) : seccion === 'correo' ? (
              <SeccionCorreo resumen={resumen} />
            ) : (
              <SeccionAtencion resumen={resumen} />
            )}
          </Secciones>
        </div>
      ) : (
        <Esqueleto />
      )}
    </div>
  );
}

/**
 * Mientras llega el primer tablero: las seis cifras, la franja de pestañas y una sección vacías,
 * a su altura final, para que nada salte al llegar (el parpadeo respeta «reducir movimiento»).
 */
function Esqueleto() {
  return (
    <div aria-busy="true" className="flex flex-col gap-[18px]">
      <p role="status" className="sr-only">
        Cargando el tablero…
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div
            key={i}
            className="h-[104px] rounded-xl border border-filete bg-white motion-safe:animate-pulse"
          />
        ))}
      </div>
      <div className="h-[58px] rounded-tarjeta bg-[#f1ebdd]" />
      <div className="h-[420px] rounded-tarjeta border border-filete bg-arena-media motion-safe:animate-pulse" />
    </div>
  );
}

/** El último valor que se quedó quieto `ms` (al principio, ninguno). */
function useQuieta<T>(valor: T, ms: number): T | null {
  const [quieta, setQuieta] = useState<T | null>(null);
  useEffect(() => {
    const espera = setTimeout(() => setQuieta(valor), ms);
    return () => clearTimeout(espera);
  }, [valor, ms]);
  return quieta;
}

/**
 * La barra fija de filtros no debe tapar lo que recibe el foco (WCAG 2.4.11): mientras está fija,
 * la página deja ese alto arriba al desplazarse hasta un elemento.
 */
function useMargenDeLaBarra(barra: { current: HTMLDivElement | null }) {
  useEffect(() => {
    const elemento = barra.current;
    if (!elemento) return;
    const raiz = document.documentElement;
    const antes = raiz.style.scrollPaddingTop;
    const medir = () => {
      const fija = getComputedStyle(elemento).position === 'sticky';
      raiz.style.scrollPaddingTop = fija ? `${elemento.offsetHeight + 16}px` : antes;
    };
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(elemento);
    window.addEventListener('resize', medir);
    return () => {
      observador.disconnect();
      window.removeEventListener('resize', medir);
      raiz.style.scrollPaddingTop = antes;
    };
  }, [barra]);
}

/** La consulta solo con los filtros (sin periodo: la API da este mes). */
function soloFiltros(filtros: { lista: string; tipo: string }): string {
  const parametros = new URLSearchParams();
  if (filtros.lista) parametros.set('lista', filtros.lista);
  if (filtros.tipo) parametros.set('tipo', filtros.tipo);
  const texto = parametros.toString();
  return texto ? `?${texto}` : '';
}

/** Un filtro de la barra (diseño `.tb-sel`): cambia el tablero al elegir. */
function Filtro({
  etiqueta,
  valor,
  opciones,
  alCambiar,
}: {
  etiqueta: string;
  valor: string;
  opciones: readonly (readonly [string, string])[];
  alCambiar: (valor: string) => void;
}) {
  const id = useId();
  // Con las flechas sobre la lista cerrada, cada opción cambiaría el tablero: se espera a que
  // se quede quieta (como `BarraFiltros`).
  const [local, setLocal] = useState(valor);
  const [anterior, setAnterior] = useState(valor);
  if (valor !== anterior) {
    setAnterior(valor);
    setLocal(valor);
  }
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (espera.current) clearTimeout(espera.current);
    },
    [],
  );
  return (
    <div className="flex flex-col gap-1">
      {/* La etiqueta no envuelve la lista: su nombre sería también el texto de las opciones. */}
      <label htmlFor={id} className="text-[13px] font-semibold text-tinta-media">
        {etiqueta}
      </label>
      <select
        id={id}
        value={local}
        onChange={(evento) => {
          const elegido = evento.target.value;
          setLocal(elegido);
          if (espera.current) clearTimeout(espera.current);
          espera.current = setTimeout(() => alCambiar(elegido), ESPERA_LISTA_MS);
        }}
        className={`min-h-12 rounded-campo border border-[#d9d0bc] bg-white px-3 text-sm font-medium text-tinta ${FOCO}`}
      >
        {opciones.map(([clave, nombre]) => (
          <option key={clave} value={clave}>
            {nombre}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Diseño «Resumen del periodo»: seis cifras con su cambio frente al periodo anterior. */
function Cifras({ resumen, alVerCostos }: { resumen: ResumenTablero; alVerCostos: () => void }) {
  const { actual: k, anterior: a } = resumen.cifras;
  const porCot = resumen.costos.porCotizacionUsd;
  const valores = [
    pesos(k.valorSinIva),
    k.ticketPromedio === null ? '' : pesos(k.ticketPromedio),
    dolares(k.iaUsd),
  ];
  // Toda la fila a 22 px si alguna cifra es larga: así no se parte y las seis quedan parejas.
  const compacta = valores.some((v) => v.length > 9);
  return (
    <section
      aria-label="Resumen del periodo"
      className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-3"
    >
      <Cifra
        compacta={compacta}
        titulo="Conversaciones"
        valor={entero(k.conversaciones)}
        detalle={
          <TextoCambio cambio={a ? cambioPorcentual(k.conversaciones, a.conversaciones) : null} />
        }
      />
      <Cifra
        compacta={compacta}
        titulo="Cotizaciones"
        valor={entero(k.cotizaciones)}
        detalle={
          <TextoCambio cambio={a ? cambioPorcentual(k.cotizaciones, a.cotizaciones) : null} />
        }
      />
      <Cifra
        compacta={compacta}
        titulo="Valor cotizado sin IVA"
        valor={pesos(k.valorSinIva)}
        detalle={<TextoCambio cambio={a ? cambioPorcentual(k.valorSinIva, a.valorSinIva) : null} />}
      />
      <Cifra
        compacta={compacta}
        titulo="Ticket promedio"
        valor={
          k.ticketPromedio === null ? <SinDato texto="Sin cotizaciones" /> : pesos(k.ticketPromedio)
        }
        detalle="por cotización, sin IVA"
      />
      <Cifra
        compacta={compacta}
        titulo="Conversan y cotizan"
        valor={
          k.conversanYCotizanPct === null ? (
            <SinDato texto="Sin conversaciones" />
          ) : (
            porcentaje(k.conversanYCotizanPct)
          )
        }
        detalle={
          <TextoCambio
            cambio={a ? cambioEnPuntos(k.conversanYCotizanPct, a.conversanYCotizanPct) : null}
          />
        }
      />
      <Cifra
        compacta={compacta}
        titulo="Costo de la IA"
        valor={dolares(k.iaUsd)}
        detalle={
          <>
            {porCot === null ? 'Sin cotizaciones' : `${dolares(porCot)} por cotización`} ·{' '}
            <span className="underline underline-offset-2">ver detalle</span>
          </>
        }
        alPulsar={alVerCostos}
      />
    </section>
  );
}

/**
 * Diseño `.tb-secs`: las 7 secciones como pestañas (flechas, Inicio y Fin; activación automática)
 * y, debajo, «Sección N de 7» con la anterior y la siguiente.
 */
function Secciones({
  actual,
  cuentaLlamar,
  alCambiar,
  children,
}: {
  actual: Seccion;
  cuentaLlamar: number;
  alCambiar: (seccion: Seccion) => void;
  children: ReactNode;
}) {
  const botones = useRef<(HTMLButtonElement | null)[]>([]);
  const lista = useRef<HTMLDivElement>(null);
  const bordes = useBordesOcultos(lista);
  const anterior = useRef<HTMLButtonElement>(null);
  const siguiente = useRef<HTMLButtonElement>(null);
  const indiceActual = SECCIONES.indexOf(actual);
  const indice = indiceActual;
  const ultimo = SECCIONES.length - 1;

  // La elegida a la vista en la fila que se desliza (en el celular), sin mover la página.
  useEffect(() => {
    const contenedor = lista.current;
    const boton = botones.current[indice];
    if (!contenedor || !boton) return;
    llevarALaVista(contenedor, boton);
  }, [indice]);

  function alTecla(evento: KeyboardEvent<HTMLDivElement>) {
    if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
    // Desde la pestaña enfocada: la dirección se pone al día después, y varias flechas seguidas
    // calcularían con la sección vieja.
    const enfocada = botones.current.findIndex((b) => b === document.activeElement);
    const indice = enfocada >= 0 ? enfocada : indiceActual;
    const destino =
      evento.key === 'ArrowRight'
        ? indice === ultimo
          ? 0
          : indice + 1
        : evento.key === 'ArrowLeft'
          ? indice === 0
            ? ultimo
            : indice - 1
          : evento.key === 'Home'
            ? 0
            : evento.key === 'End'
              ? ultimo
              : null;
    if (destino === null) return;
    evento.preventDefault();
    alCambiar(SECCIONES[destino]!);
    botones.current[destino]?.focus();
  }

  /** «Anterior» y «Siguiente»: si el botón pulsado desaparece (en la punta), el foco pasa al otro. */
  /** «Anterior» y «Siguiente»: el foco y la vista van al principio de la sección nueva. */
  function pasar(destino: number) {
    alCambiar(SECCIONES[destino]!);
    const panel = document.getElementById('panel-seccion');
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }

  return (
    <>
      <div
        ref={lista}
        role="tablist"
        aria-label="Secciones del tablero"
        onKeyDown={alTecla}
        // El borde con más secciones se desvanece: la pista de que la fila se desliza.
        style={mascaraDeBordes(bordes)}
        className="flex scroll-px-10 gap-1 overflow-x-auto rounded-tarjeta bg-[#f1ebdd] p-[5px] [scrollbar-width:thin]"
      >
        {SECCIONES.map((s, i) => {
          const elegida = s === actual;
          return (
            <button
              key={s}
              ref={(b) => {
                botones.current[i] = b;
              }}
              id={`seccion-${s}`}
              type="button"
              role="tab"
              aria-selected={elegida}
              aria-controls="panel-seccion"
              tabIndex={elegida ? 0 : -1}
              onClick={() => alCambiar(s)}
              className={`flex min-h-12 flex-[1_0_auto] cursor-pointer items-center justify-center gap-2 rounded-[10px] px-4 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-accion-osc ${
                elegida
                  ? 'bg-white text-indigo shadow-[inset_0_-3px_0_var(--color-indigo),0_1px_3px_rgba(27,31,59,.12),0_0_0_1px_var(--color-filete)]'
                  : 'text-[#4a4d63] hover:bg-white/60 hover:text-tinta'
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className={`size-[18px] flex-none fill-none stroke-current stroke-[1.9] [stroke-linecap:round] [stroke-linejoin:round] ${
                  elegida ? 'text-verde opacity-100' : 'opacity-80'
                }`}
              >
                <path d={ICONO_SECCION[s]} />
              </svg>
              {NOMBRE_SECCION[s]}
              {s === 'potenciales' && cuentaLlamar > 0 ? (
                <em className="inline-grid h-[22px] min-w-[22px] place-items-center rounded-full bg-indigo px-1.5 text-xs font-bold not-italic text-white">
                  <span aria-hidden="true">{entero(cuentaLlamar)}</span>
                  <span className="sr-only">, {entero(cuentaLlamar)} para llamar hoy</span>
                </em>
              ) : null}
            </button>
          );
        })}
      </div>
      <div
        id="panel-seccion"
        role="tabpanel"
        aria-labelledby={`seccion-${actual}`}
        tabIndex={0}
        className={`flex min-w-0 flex-col gap-[18px] rounded-tarjeta ${FOCO}`}
      >
        {children}
      </div>
      <nav
        aria-label="Pasar de sección"
        className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 max-[640px]:grid-cols-2"
      >
        <span className="text-center text-[13px] text-suave max-[640px]:col-span-2 max-[640px]:row-start-1 min-[641px]:col-start-2 min-[641px]:row-start-1">
          Sección {indice + 1} de {SECCIONES.length}
        </span>
        {indice > 0 ? (
          <BotonPaso
            ref={anterior}
            alPulsar={() => pasar(indice - 1)}
            direccion="anterior"
            clase="justify-self-start min-[641px]:col-start-1 min-[641px]:row-start-1"
          >
            {NOMBRE_SECCION[SECCIONES[indice - 1]!]}
          </BotonPaso>
        ) : null}
        {indice < ultimo ? (
          <BotonPaso
            ref={siguiente}
            alPulsar={() => pasar(indice + 1)}
            direccion="siguiente"
            clase="col-start-2 justify-self-end min-[641px]:col-start-3 min-[641px]:row-start-1"
          >
            {NOMBRE_SECCION[SECCIONES[indice + 1]!]}
          </BotonPaso>
        ) : null}
      </nav>
    </>
  );
}

function BotonPaso({
  ref,
  alPulsar,
  direccion,
  clase,
  children,
}: {
  ref: Ref<HTMLButtonElement>;
  alPulsar: () => void;
  direccion: 'anterior' | 'siguiente';
  clase: string;
  children: ReactNode;
}) {
  const flecha = (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-5 fill-none stroke-current stroke-[2.2] [stroke-linecap:round] [stroke-linejoin:round]"
    >
      <path d={direccion === 'anterior' ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6'} />
    </svg>
  );
  return (
    <button
      ref={ref}
      type="button"
      onClick={alPulsar}
      className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border border-[#d9d0bc] bg-white px-4 text-sm font-semibold whitespace-nowrap text-indigo hover:border-indigo ${clase} ${FOCO}`}
    >
      {direccion === 'anterior' ? flecha : null}
      <span className="sr-only">
        {direccion === 'anterior' ? 'Sección anterior: ' : 'Sección siguiente: '}
      </span>
      {children}
      {direccion === 'siguiente' ? flecha : null}
    </button>
  );
}
