'use client';

import { type FormEvent, useRef, useState } from 'react';
import { Dialogo } from '../../../../componentes/dialogo';
import { CabeceraIA, SeccionIA } from '../../../../componentes/ia';
import {
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../componentes/tabla';
import { Aviso, Boton, Campo, RegionMensaje, Selector } from '../../../../componentes/ui';
import { fechaHora, fechaHora24 } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { useValores } from '../../../../lib/formulario';
import { AYUDA_MODELO, NOMBRE_PROVEEDOR, PROVEEDORES } from '../../../../lib/ia';
import {
  avisosDePrecio,
  type DatosPrecio,
  type EstadoPrecio,
  type ListadoPrecios,
  limitesVigencia,
  NOMBRE_ESTADO_PRECIO,
  nombreUso,
  cifraPrecio,
  textoPrecio,
  validarPrecio,
  type ValoresPrecio,
} from '../../../../lib/precios';
import { useSesion } from '../../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

const NUM = 'text-right tabular-nums';
const TONO_ESTADO: Record<EstadoPrecio, 'bien' | 'neutro' | 'apagado'> = {
  VIGENTE: 'bien',
  PROGRAMADO: 'neutro',
  ANTERIOR: 'apagado',
};

const VACIO: ValoresPrecio = {
  proveedor: '',
  modelo: '',
  usdPorMTokIn: '',
  usdPorMTokOut: '',
  usdPorMTokCacheLectura: '',
  usdPorMTokCacheEscritura: '',
  vigenteDesde: '',
};

/** Pestaña «Precios de los modelos» de Inteligencia artificial (diseño PanelIA). */
export default function PaginaPrecios() {
  const consulta = useConsulta<ListadoPrecios>('ia/precios');
  const { datos, error, recargar, cargando } = consulta;
  const [abierto, setAbierto] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  return (
    <div className="flex flex-col gap-[18px]">
      <CabeceraIA actual="/ia/precios" />
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      {datos ? <SinPrecio listado={datos} /> : null}
      <SeccionIA
        titulo="Precios de los modelos"
        idTitulo="titulo-precios"
        accion={
          datos ? (
            <Boton
              tamano="chico"
              onClick={() => {
                setMensaje(null);
                setAbierto(true);
              }}
            >
              Registrar un precio
            </Boton>
          ) : null
        }
        ayuda="Precios en dólares por millón de tokens, del más reciente al más antiguo. «—» en la caché: se cobra como la entrada. Un precio no se puede editar ni borrar."
      >
        {error ? (
          <ErrorCarga mensaje={error} alReintentar={recargar} desactualizado={datos !== null} />
        ) : null}
        {datos === null ? (
          error ? null : (
            <p role="status" className="text-suave">
              Cargando precios…
            </p>
          )
        ) : (
          <TablaPrecios listado={datos} cargando={cargando} />
        )}
      </SeccionIA>
      {datos ? (
        <RegistrarPrecio
          abierto={abierto}
          listado={datos}
          alCerrar={() => setAbierto(false)}
          alGuardar={(texto) => {
            setAbierto(false);
            setMensaje({ texto, tono: 'exito' });
            recargar();
          }}
        />
      ) : null}
    </div>
  );
}

function SinPrecio({ listado }: { listado: ListadoPrecios }) {
  if (listado.sinPrecio.length === 0) return null;
  return (
    <Aviso
      tono="advertencia"
      titulo={
        listado.sinPrecio.length === 1
          ? 'Un modelo en uso no tiene precio'
          : `${listado.sinPrecio.length} modelos en uso no tienen precio`
      }
    >
      <p>
        Su gasto se mide en cero y no cuenta para el tope del mes hasta que{' '}
        {listado.sinPrecio.length === 1 ? 'le' : 'les'} ponga precio.
      </p>
      <ul className="mt-2 list-disc pl-5">
        {listado.sinPrecio.map((modelo) => (
          <li key={`${modelo.proveedor}|${modelo.modelo}`}>
            <span className="font-mono font-medium break-all">{modelo.modelo}</span> (
            {NOMBRE_PROVEEDOR[modelo.proveedor]}): {modelo.usos.map(nombreUso).join(', ')}
          </li>
        ))}
      </ul>
    </Aviso>
  );
}

/**
 * Diseño: «Registrar un precio» abre una ventana. Primero se llenan las cifras; después se
 * revisan, porque un precio no se edita, y al registrar se confirma la identidad.
 */
function RegistrarPrecio({
  abierto,
  listado,
  alCerrar,
  alGuardar,
}: {
  abierto: boolean;
  listado: ListadoPrecios;
  alCerrar: () => void;
  alGuardar: (texto: string) => void;
}) {
  const { pedir } = useSesion();
  const [guardados, setGuardados] = useState(0);
  const { valores, cambiar, marcarGuardado } = useValores(VACIO, String(guardados));
  const [errores, setErrores] = useState<Partial<Record<keyof ValoresPrecio, string>>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [porConfirmar, setPorConfirmar] = useState<DatosPrecio | null>(null);
  const cuerpo = useRef<HTMLDivElement>(null);
  const { ocupado, ejecutar } = useEnvio();
  const limites = limitesVigencia(new Date());

  // Tras pintar el error: así el lector de pantalla lee el campo con su mensaje.
  function enfocar(campo: string | undefined) {
    if (campo) {
      requestAnimationFrame(() =>
        cuerpo.current?.querySelector<HTMLElement>(`[name="${campo}"]`)?.focus(),
      );
    }
  }
  function revisar(cuantos: number): Mensaje {
    return {
      texto: cuantos === 1 ? 'Revise el campo marcado.' : `Revise los ${cuantos} campos marcados.`,
      tono: 'error',
    };
  }

  function cerrar() {
    setPorConfirmar(null);
    setErrores({});
    setMensaje(null);
    alCerrar();
  }

  /** Primero valida y muestra el resumen: un precio no se edita después. */
  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (porConfirmar) {
      registrar(porConfirmar);
      return;
    }
    setMensaje(null);
    const resultado = validarPrecio(valores);
    if ('errores' in resultado) {
      setErrores(resultado.errores);
      setMensaje(revisar(Object.keys(resultado.errores).length));
      enfocar(Object.keys(resultado.errores)[0]);
      return;
    }
    setErrores({});
    setPorConfirmar(resultado.datos);
    // El paso cambia sin mover el foco al título: se anuncia, con los avisos del resumen.
    const avisos = avisosDePrecio(resultado.datos, listado.precios);
    setMensaje({
      texto: `¿Registrar este precio? Revise el resumen.${avisos.length ? ` ${avisos.join(' ')}` : ''}`,
      tono: 'info',
    });
    // El resumen reemplaza los campos: el foco va a su primer botón («Corregir»).
    requestAnimationFrame(() =>
      cuerpo.current?.closest('dialog')?.querySelector<HTMLElement>('[data-pie] button')?.focus(),
    );
  }

  function corregir() {
    setPorConfirmar(null);
    setMensaje(null);
    requestAnimationFrame(() =>
      cuerpo.current?.querySelector<HTMLElement>('[name="proveedor"]')?.focus(),
    );
  }

  function registrar(datos: DatosPrecio) {
    void ejecutar(async () => {
      try {
        await pedir('ia/precios', {
          metodo: 'POST',
          cuerpo: datos,
          accion: 'registrar el precio de un modelo',
        });
        setPorConfirmar(null);
        setMensaje(null);
        marcarGuardado();
        setGuardados((n) => n + 1);
        alGuardar(
          datos.vigenteDesde
            ? `Precio de ${datos.modelo} programado para el ${fechaHora(datos.vigenteDesde)}.`
            : `Precio de ${datos.modelo} registrado: rige desde ahora.`,
        );
      } catch (falla) {
        setPorConfirmar(null);
        const porCampo = erroresPorCampo(falla);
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

  const cajaUnidad = '(US$ por millón de tokens';
  return (
    <Dialogo
      abierto={abierto}
      icono="agregar"
      titulo={porConfirmar ? '¿Registrar este precio?' : 'Registrar un precio'}
      descripcion={
        porConfirmar
          ? 'Un precio no se puede editar ni borrar. Registrarlo pide confirmar su identidad.'
          : 'Cópielo de la página de precios del proveedor. Para cambiar un precio, registre otro con la fecha desde la que rige: el gasto ya medido no cambia.'
      }
      alCerrar={cerrar}
      alEnviar={enviar}
      ocupado={ocupado}
      pie={
        porConfirmar ? (
          <>
            <Boton variante="secundario" onClick={corregir}>
              Corregir
            </Boton>
            <Boton type="submit" ocupado={ocupado} textoOcupado="Registrando…">
              Registrar precio
            </Boton>
          </>
        ) : (
          <>
            <Boton variante="secundario" onClick={cerrar}>
              Cancelar
            </Boton>
            <Boton type="submit">Revisar</Boton>
          </>
        )
      }
    >
      <div ref={cuerpo} className="flex flex-col gap-3.5">
        {porConfirmar ? (
          <ResumenPrecio datos={porConfirmar} listado={listado} />
        ) : (
          <>
            <Selector
              etiqueta="Proveedor"
              name="proveedor"
              vacia="Elija un proveedor"
              opciones={PROVEEDORES.map((p) => [p, NOMBRE_PROVEEDOR[p]] as const)}
              value={valores.proveedor}
              onChange={(e) => cambiar('proveedor', e.target.value)}
              error={errores.proveedor ?? null}
            />
            <Campo
              etiqueta="Modelo"
              name="modelo"
              maxLength={100}
              autoComplete="off"
              spellCheck={false}
              value={valores.modelo}
              onChange={(e) => cambiar('modelo', e.target.value)}
              ayuda={AYUDA_MODELO}
              error={errores.modelo ?? null}
            />
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <Campo
                etiqueta={`Entrada ${cajaUnidad})`}
                name="usdPorMTokIn"
                inputMode="decimal"
                autoComplete="off"
                value={valores.usdPorMTokIn}
                onChange={(e) => cambiar('usdPorMTokIn', e.target.value)}
                ayuda="Hasta 6 decimales. Ejemplo: 0,15"
                error={errores.usdPorMTokIn ?? null}
              />
              <Campo
                etiqueta={`Salida ${cajaUnidad})`}
                name="usdPorMTokOut"
                inputMode="decimal"
                autoComplete="off"
                value={valores.usdPorMTokOut}
                onChange={(e) => cambiar('usdPorMTokOut', e.target.value)}
                ayuda="Hasta 6 decimales. Ejemplo: 0,6"
                error={errores.usdPorMTokOut ?? null}
              />
              <Campo
                etiqueta={`Lectura de caché ${cajaUnidad}, opcional)`}
                name="usdPorMTokCacheLectura"
                inputMode="decimal"
                autoComplete="off"
                value={valores.usdPorMTokCacheLectura}
                onChange={(e) => cambiar('usdPorMTokCacheLectura', e.target.value)}
                ayuda="Si lo deja vacío, se cobra al precio de entrada."
                error={errores.usdPorMTokCacheLectura ?? null}
              />
              <Campo
                etiqueta={`Escritura en caché ${cajaUnidad}, opcional)`}
                name="usdPorMTokCacheEscritura"
                inputMode="decimal"
                autoComplete="off"
                value={valores.usdPorMTokCacheEscritura}
                onChange={(e) => cambiar('usdPorMTokCacheEscritura', e.target.value)}
                ayuda="Si lo deja vacío, se cobra al precio de entrada."
                error={errores.usdPorMTokCacheEscritura ?? null}
              />
            </div>
            <Campo
              etiqueta="Rige desde (opcional)"
              name="vigenteDesde"
              type="datetime-local"
              min={limites.min}
              max={limites.max}
              value={valores.vigenteDesde}
              onChange={(e) => cambiar('vigenteDesde', e.target.value)}
              ayuda="Hora de Colombia. Si lo deja vacío, rige desde ahora. Desde ahora hasta un año adelante."
              error={errores.vigenteDesde ?? null}
            />
          </>
        )}
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      </div>
    </Dialogo>
  );
}

function ResumenPrecio({ datos, listado }: { datos: DatosPrecio; listado: ListadoPrecios }) {
  const avisos = avisosDePrecio(datos, listado.precios);
  const cache = (valor: number | null) =>
    valor === null ? 'igual que la entrada' : textoPrecio(String(valor));
  return (
    <>
      <p className="text-sm">Revise las cifras, en US$ por millón de tokens:</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="font-medium">Modelo</dt>
        <dd className="font-mono break-all">
          {datos.modelo} ({NOMBRE_PROVEEDOR[datos.proveedor]})
        </dd>
        <dt className="font-medium">Entrada</dt>
        <dd>{textoPrecio(String(datos.usdPorMTokIn))}</dd>
        <dt className="font-medium">Salida</dt>
        <dd>{textoPrecio(String(datos.usdPorMTokOut))}</dd>
        <dt className="font-medium">Lectura de la caché</dt>
        <dd>{cache(datos.usdPorMTokCacheLectura)}</dd>
        <dt className="font-medium">Escritura en la caché</dt>
        <dd>{cache(datos.usdPorMTokCacheEscritura)}</dd>
        <dt className="font-medium">Rige desde</dt>
        <dd>{datos.vigenteDesde ? fechaHora(datos.vigenteDesde) : 'ahora'}</dd>
      </dl>
      {avisos.length > 0 ? (
        <ul className="mt-2 list-disc pl-5 font-medium">
          {avisos.map((aviso) => (
            <li key={aviso}>{aviso}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function TablaPrecios({ listado, cargando }: { listado: ListadoPrecios; cargando: boolean }) {
  if (listado.precios.length === 0) {
    return <p className="text-suave">Aún no hay precios registrados.</p>;
  }
  return (
    <Tabla
      titulo="Precios en dólares por millón de tokens, del más reciente al más antiguo"
      ocupada={cargando}
      anchoMinimo={980}
    >
      <Encabezado>
        <th scope="col" className={`${TH} w-[18%]`}>
          Modelo
        </th>
        <th scope="col" className={`${TH} w-[11%]`}>
          Proveedor
        </th>
        <th scope="col" className={`${TH} w-[10%]`}>
          Estado
        </th>
        <th scope="col" className={`${TH_NUM} w-[10%]`}>
          Entrada
        </th>
        <th scope="col" className={`${TH_NUM} w-[10%]`}>
          Salida
        </th>
        <th scope="col" className={`${TH_NUM} w-[13%]`}>
          Lectura de caché
        </th>
        <th scope="col" className={`${TH_NUM} w-[13%]`}>
          Escritura en caché
        </th>
        <th scope="col" className={`${TH} w-[15%]`}>
          Rige desde
        </th>
      </Encabezado>
      <tbody>
        {listado.precios.map((fila) => (
          <tr key={fila.id} className={FILA}>
            <th
              scope="row"
              className={`${TD} text-left font-mono text-sm font-semibold whitespace-nowrap`}
            >
              {fila.modelo}
              <span className="sr-only">, {NOMBRE_PROVEEDOR[fila.proveedor]}</span>
            </th>
            <td className={TD}>{NOMBRE_PROVEEDOR[fila.proveedor]}</td>
            <td className={TD}>
              <Etiqueta tono={TONO_ESTADO[fila.estado]}>
                {NOMBRE_ESTADO_PRECIO[fila.estado]}
              </Etiqueta>
            </td>
            <td className={`${TD} ${NUM}`}>{cifraPrecio(fila.usdPorMTokIn)}</td>
            <td className={`${TD} ${NUM}`}>{cifraPrecio(fila.usdPorMTokOut)}</td>
            <td className={`${TD} ${NUM}`}>
              {fila.usdPorMTokCacheLectura === null ? (
                <SinCache />
              ) : (
                cifraPrecio(fila.usdPorMTokCacheLectura)
              )}
            </td>
            <td className={`${TD} ${NUM}`}>
              {fila.usdPorMTokCacheEscritura === null ? (
                <SinCache />
              ) : (
                cifraPrecio(fila.usdPorMTokCacheEscritura)
              )}
            </td>
            <td className={`${TD} whitespace-nowrap tabular-nums`}>
              {fechaHora24(fila.vigenteDesde)}
            </td>
          </tr>
        ))}
      </tbody>
    </Tabla>
  );
}

/** Sin precio propio de caché: se cobra como la entrada. Se ve «—», como el diseño. */
function SinCache() {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">igual que la entrada</span>
    </>
  );
}
