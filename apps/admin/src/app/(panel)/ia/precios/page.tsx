'use client';

import Link from 'next/link';
import { type FormEvent, useRef, useState } from 'react';
import {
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
import {
  Aviso,
  Boton,
  Campo,
  Confirmacion,
  RegionMensaje,
  Selector,
  Tarjeta,
} from '../../../../componentes/ui';
import { fechaHora } from '../../../../lib/catalogo';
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

export default function PaginaPrecios() {
  const consulta = useConsulta<ListadoPrecios>('ia/precios');
  const { datos, error, recargar, cargando } = consulta;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-sm">
          <Link href="/ia" className={ENLACE_SUELTO}>
            Volver a inteligencia artificial
          </Link>
        </p>
        <h1 className="mt-2 text-[28px] leading-tight font-bold text-indigo">
          Precios de los modelos
        </h1>
        <p className="mt-1 max-w-3xl text-suave">
          Con estos precios se mide el gasto de cada llamada y se sabe cuándo se llega al tope del
          mes. Cópielos de la página de precios del proveedor, en dólares por millón de tokens. Un
          precio no se edita: para cambiarlo, registre otro con la fecha desde la que rige. El gasto
          ya medido no cambia.
        </p>
      </div>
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
        <>
          <SinPrecio listado={datos} />
          <Tarjeta>
            <h2 className="text-[19px] leading-snug font-bold text-tinta">Registrar un precio</h2>
            <FormularioPrecio listado={datos} alGuardar={recargar} />
          </Tarjeta>
          <TablaPrecios listado={datos} cargando={cargando} />
        </>
      )}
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

function FormularioPrecio({
  listado,
  alGuardar,
}: {
  listado: ListadoPrecios;
  alGuardar: () => void;
}) {
  const { pedir } = useSesion();
  const [guardados, setGuardados] = useState(0);
  const { valores, cambiar, marcarGuardado } = useValores(VACIO, String(guardados));
  const [errores, setErrores] = useState<Partial<Record<keyof ValoresPrecio, string>>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [porConfirmar, setPorConfirmar] = useState<DatosPrecio | null>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const { ocupado, ejecutar } = useEnvio();
  const limites = limitesVigencia(new Date());

  // Tras pintar el error: así el lector de pantalla lee el campo con su mensaje.
  function enfocar(campo: string | undefined) {
    if (campo) {
      requestAnimationFrame(() =>
        formulario.current?.querySelector<HTMLElement>(`[name="${campo}"]`)?.focus(),
      );
    }
  }
  function revisar(cuantos: number): Mensaje {
    return {
      texto: cuantos === 1 ? 'Revise el campo marcado.' : `Revise los ${cuantos} campos marcados.`,
      tono: 'error',
    };
  }

  /** Primero valida y muestra el resumen: un precio no se edita después. */
  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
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
  }

  function cancelar() {
    setPorConfirmar(null);
    requestAnimationFrame(() =>
      formulario.current?.querySelector<HTMLElement>('button[type="submit"]')?.focus(),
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
        marcarGuardado();
        setGuardados((n) => n + 1);
        setMensaje({
          texto: datos.vigenteDesde
            ? `Precio de ${datos.modelo} programado para el ${fechaHora(datos.vigenteDesde)}.`
            : `Precio de ${datos.modelo} registrado: rige desde ahora.`,
          tono: 'exito',
        });
        alGuardar();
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
    <form
      ref={formulario}
      onSubmit={enviar}
      noValidate
      className="mt-4 flex max-w-2xl flex-col gap-4"
    >
      <p className="text-sm text-suave">
        Registrar un precio pide confirmar su identidad: cambia cuánto se mide y cuándo se llega al
        tope.
      </p>
      <Selector
        etiqueta="Proveedor"
        name="proveedor"
        vacia="Elija un proveedor"
        opciones={PROVEEDORES.map((p) => [p, NOMBRE_PROVEEDOR[p]] as const)}
        value={valores.proveedor}
        onChange={(e) => cambiar('proveedor', e.target.value)}
        error={errores.proveedor ?? null}
        disabled={porConfirmar !== null}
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
        readOnly={porConfirmar !== null}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Campo
          etiqueta={`Entrada ${cajaUnidad})`}
          name="usdPorMTokIn"
          inputMode="decimal"
          autoComplete="off"
          value={valores.usdPorMTokIn}
          onChange={(e) => cambiar('usdPorMTokIn', e.target.value)}
          ayuda="Hasta 6 decimales. Ejemplo: 0,15"
          error={errores.usdPorMTokIn ?? null}
          readOnly={porConfirmar !== null}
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
          readOnly={porConfirmar !== null}
        />
        <Campo
          etiqueta={`Lectura de la caché ${cajaUnidad}, opcional)`}
          name="usdPorMTokCacheLectura"
          inputMode="decimal"
          autoComplete="off"
          value={valores.usdPorMTokCacheLectura}
          onChange={(e) => cambiar('usdPorMTokCacheLectura', e.target.value)}
          ayuda="Si lo deja vacío, se cobra al precio de entrada."
          error={errores.usdPorMTokCacheLectura ?? null}
          readOnly={porConfirmar !== null}
        />
        <Campo
          etiqueta={`Escritura en la caché ${cajaUnidad}, opcional)`}
          name="usdPorMTokCacheEscritura"
          inputMode="decimal"
          autoComplete="off"
          value={valores.usdPorMTokCacheEscritura}
          onChange={(e) => cambiar('usdPorMTokCacheEscritura', e.target.value)}
          ayuda="Si lo deja vacío, se cobra al precio de entrada."
          error={errores.usdPorMTokCacheEscritura ?? null}
          readOnly={porConfirmar !== null}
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
        readOnly={porConfirmar !== null}
      />
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      {porConfirmar ? (
        <Confirmacion
          titulo="¿Registrar este precio?"
          textoConfirmar="Registrar precio"
          textoOcupado="Registrando…"
          ocupado={ocupado}
          peligro={false}
          alConfirmar={() => registrar(porConfirmar)}
          alCancelar={cancelar}
        >
          <ResumenPrecio datos={porConfirmar} listado={listado} />
        </Confirmacion>
      ) : (
        <div>
          <Boton type="submit">Revisar y registrar</Boton>
        </div>
      )}
    </form>
  );
}

function ResumenPrecio({ datos, listado }: { datos: DatosPrecio; listado: ListadoPrecios }) {
  const avisos = avisosDePrecio(datos, listado.precios);
  const cache = (valor: number | null) =>
    valor === null ? 'igual que la entrada' : textoPrecio(String(valor));
  return (
    <>
      <p>Un precio no se puede editar ni borrar. Revise las cifras, en US$ por millón de tokens:</p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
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
  return (
    <section aria-labelledby="titulo-precios" className="flex flex-col gap-2">
      <h2 id="titulo-precios" className="text-[19px] leading-snug font-bold text-tinta">
        Precios registrados
      </h2>
      {listado.precios.length === 0 ? (
        <p className="text-suave">Aún no hay precios registrados.</p>
      ) : (
        <Tabla
          titulo="Precios en dólares por millón de tokens, del más reciente al más antiguo"
          tituloVisible
          ocupada={cargando}
        >
          <Encabezado>
            <th scope="col" className={TH}>
              Modelo
            </th>
            <th scope="col" className={TH}>
              Proveedor
            </th>
            <th scope="col" className={TH}>
              Estado
            </th>
            <th scope="col" className={TH_NUM}>
              Entrada
            </th>
            <th scope="col" className={TH_NUM}>
              Salida
            </th>
            <th scope="col" className={TH_NUM}>
              Lectura de caché
            </th>
            <th scope="col" className={TH_NUM}>
              Escritura en caché
            </th>
            <th scope="col" className={TH}>
              Rige desde
            </th>
          </Encabezado>
          <tbody>
            {listado.precios.map((fila) => (
              <tr key={fila.id} className={FILA}>
                <th scope="row" className={`${TD} text-left font-mono font-medium break-all`}>
                  {fila.modelo}
                  <span className="sr-only">, {NOMBRE_PROVEEDOR[fila.proveedor]}</span>
                </th>
                <td className={TD}>{NOMBRE_PROVEEDOR[fila.proveedor]}</td>
                <td className={TD}>
                  <Etiqueta tono={TONO_ESTADO[fila.estado]}>
                    {NOMBRE_ESTADO_PRECIO[fila.estado]}
                  </Etiqueta>
                </td>
                <td className={`${TD} ${NUM}`}>{textoPrecio(fila.usdPorMTokIn)}</td>
                <td className={`${TD} ${NUM}`}>{textoPrecio(fila.usdPorMTokOut)}</td>
                <td className={`${TD} ${NUM}`}>
                  {fila.usdPorMTokCacheLectura === null ? (
                    <span className="text-suave">Igual que la entrada</span>
                  ) : (
                    textoPrecio(fila.usdPorMTokCacheLectura)
                  )}
                </td>
                <td className={`${TD} ${NUM}`}>
                  {fila.usdPorMTokCacheEscritura === null ? (
                    <span className="text-suave">Igual que la entrada</span>
                  ) : (
                    textoPrecio(fila.usdPorMTokCacheEscritura)
                  )}
                </td>
                <td className={`${TD} whitespace-nowrap`}>{fechaHora(fila.vigenteDesde)}</td>
              </tr>
            ))}
          </tbody>
        </Tabla>
      )}
    </section>
  );
}
