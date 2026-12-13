'use client';

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import {
  ENLACE,
  Encabezado,
  ErrorCarga,
  Etiqueta,
  FILA,
  SinDato,
  TD,
  TH,
  TH_NUM,
  Tabla,
} from '../../../../componentes/tabla';
import { Aviso, Boton, Campo, RegionMensaje, Selector, Tarjeta } from '../../../../componentes/ui';
import { fechaHora } from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { useValores } from '../../../../lib/formulario';
import { NOMBRE_PROVEEDOR, PROVEEDORES } from '../../../../lib/ia';
import {
  type EstadoPrecio,
  type ListadoPrecios,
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
        <p>
          <Link href="/ia" className={ENLACE}>
            Volver a Inteligencia artificial
          </Link>
        </p>
        <h1 className="mt-2 text-2xl font-semibold text-neutral-900">Precios de los modelos</h1>
        <p className="mt-1 max-w-3xl text-neutral-700">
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
          <p role="status" className="text-neutral-700">
            Cargando precios…
          </p>
        )
      ) : (
        <>
          <SinPrecio listado={datos} />
          <Tarjeta>
            <h2 className="text-lg font-semibold text-neutral-900">Registrar un precio</h2>
            <FormularioPrecio alGuardar={recargar} />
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
      <p>Su gasto se mide en cero y no cuenta para el tope del mes hasta que les ponga precio.</p>
      <ul className="mt-2 list-disc pl-5">
        {listado.sinPrecio.map((modelo) => (
          <li key={`${modelo.proveedor}|${modelo.modelo}`}>
            <span className="font-medium break-all">{modelo.modelo}</span> (
            {NOMBRE_PROVEEDOR[modelo.proveedor]}): {modelo.usos.map(nombreUso).join(', ')}
          </li>
        ))}
      </ul>
    </Aviso>
  );
}

function FormularioPrecio({ alGuardar }: { alGuardar: () => void }) {
  const { pedir } = useSesion();
  const [guardados, setGuardados] = useState(0);
  const { valores, cambiar, marcarGuardado } = useValores(VACIO, String(guardados));
  const [errores, setErrores] = useState<Partial<Record<keyof ValoresPrecio, string>>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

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
      const resultado = validarPrecio(valores);
      if ('errores' in resultado) {
        setErrores(resultado.errores);
        setMensaje(revisar(Object.keys(resultado.errores).length));
        enfocar(Object.keys(resultado.errores)[0]);
        return;
      }
      setErrores({});
      try {
        await pedir('ia/precios', {
          metodo: 'POST',
          cuerpo: resultado.datos,
          accion: 'registrar el precio de un modelo',
        });
        marcarGuardado();
        setGuardados((n) => n + 1);
        setMensaje({
          texto: `Precio de ${resultado.datos.modelo} registrado.`,
          tono: 'exito',
        });
        alGuardar();
      } catch (falla) {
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

  return (
    <form onSubmit={enviar} noValidate className="mt-4 flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-neutral-700">
        Registrar un precio pide confirmar su identidad: cambia cuánto se mide y cuándo se llega al
        tope.
      </p>
      <Selector
        etiqueta="Proveedor"
        name="proveedor"
        vacia="Elija el proveedor"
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
        ayuda="El nombre exacto, como en la configuración del agente."
        error={errores.modelo ?? null}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Campo
          etiqueta="Entrada (US$ por millón de tokens)"
          name="usdPorMTokIn"
          inputMode="decimal"
          autoComplete="off"
          value={valores.usdPorMTokIn}
          onChange={(e) => cambiar('usdPorMTokIn', e.target.value)}
          ayuda="Hasta 6 decimales. Ejemplo: 0,15"
          error={errores.usdPorMTokIn ?? null}
        />
        <Campo
          etiqueta="Salida (US$ por millón de tokens)"
          name="usdPorMTokOut"
          inputMode="decimal"
          autoComplete="off"
          value={valores.usdPorMTokOut}
          onChange={(e) => cambiar('usdPorMTokOut', e.target.value)}
          ayuda="Hasta 6 decimales. Ejemplo: 0,6"
          error={errores.usdPorMTokOut ?? null}
        />
        <Campo
          etiqueta="Lectura de la caché (opcional)"
          name="usdPorMTokCacheLectura"
          inputMode="decimal"
          autoComplete="off"
          value={valores.usdPorMTokCacheLectura}
          onChange={(e) => cambiar('usdPorMTokCacheLectura', e.target.value)}
          ayuda="Vacío: se cobra como entrada."
          error={errores.usdPorMTokCacheLectura ?? null}
        />
        <Campo
          etiqueta="Escritura en la caché (opcional)"
          name="usdPorMTokCacheEscritura"
          inputMode="decimal"
          autoComplete="off"
          value={valores.usdPorMTokCacheEscritura}
          onChange={(e) => cambiar('usdPorMTokCacheEscritura', e.target.value)}
          ayuda="Vacío: se cobra como entrada."
          error={errores.usdPorMTokCacheEscritura ?? null}
        />
      </div>
      <Campo
        etiqueta="Rige desde (opcional)"
        name="vigenteDesde"
        type="datetime-local"
        value={valores.vigenteDesde}
        onChange={(e) => cambiar('vigenteDesde', e.target.value)}
        ayuda="Hora de Colombia. Vacío: rige desde ya. No puede quedar en el pasado."
        error={errores.vigenteDesde ?? null}
      />
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
      <div>
        <Boton type="submit" ocupado={ocupado} textoOcupado="Registrando…">
          Registrar precio
        </Boton>
      </div>
    </form>
  );
}

function TablaPrecios({ listado, cargando }: { listado: ListadoPrecios; cargando: boolean }) {
  return (
    <section aria-labelledby="titulo-precios" className="flex flex-col gap-2">
      <h2 id="titulo-precios" className="text-lg font-semibold text-neutral-900">
        Precios registrados
      </h2>
      {listado.precios.length === 0 ? (
        <p className="text-neutral-700">Aún no hay precios registrados.</p>
      ) : (
        <Tabla
          titulo="Precios en dólares por millón de tokens, del más reciente al más antiguo"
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
                <th scope="row" className={`${TD} text-left font-medium break-all`}>
                  {fila.modelo}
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
                    <SinDato texto="Como entrada" />
                  ) : (
                    textoPrecio(fila.usdPorMTokCacheLectura)
                  )}
                </td>
                <td className={`${TD} ${NUM}`}>
                  {fila.usdPorMTokCacheEscritura === null ? (
                    <SinDato texto="Como entrada" />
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
