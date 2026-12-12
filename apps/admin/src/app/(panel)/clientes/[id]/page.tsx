'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ENLACE, ErrorCarga, Etiqueta } from '../../../../componentes/tabla';
import {
  Aviso,
  Boton,
  Campo,
  Casilla,
  Confirmacion,
  RegionMensaje,
  Selector,
  Tarjeta,
} from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import {
  type ClienteDetalle,
  type ClienteGuardado,
  documentoCompleto,
  type EstadoCodigos,
  fechaHora,
  type Lista,
  numero,
  ORIGENES_CLIENTE,
  TIPOS_CLIENTE,
  TIPOS_DOCUMENTO,
  type TipoCliente,
  type TipoDocumento,
} from '../../../../lib/catalogo';
import { useConsulta, useEnvio } from '../../../../lib/datos';
import { erroresPorCampo, resultadoDeError } from '../../../../lib/errores';
import { esUuid } from '../../../../lib/filtros';
import { useSesion } from '../../../../lib/sesion';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

export default function PaginaCliente() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const cliente = useConsulta<ClienteDetalle>(valido ? `clientes/${segmento(id)}` : null);
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);

  const volver = (
    <Link href="/clientes" className={`text-sm ${ENLACE}`}>
      Volver a clientes
    </Link>
  );
  if (!valido) {
    return (
      <div className="flex flex-col gap-4">
        {volver}
        <h1 className="text-2xl font-semibold text-neutral-900">Cliente no encontrado</h1>
        <p className="text-neutral-700">La dirección no corresponde a un cliente.</p>
      </div>
    );
  }
  const datos = cliente.datos;
  return (
    <div className="flex flex-col gap-6">
      {volver}
      {cliente.error && !datos ? (
        <>
          <h1 className="text-2xl font-semibold text-neutral-900">Cliente</h1>
          <ErrorCarga mensaje={cliente.error} alReintentar={cliente.recargar} />
        </>
      ) : null}
      {!datos ? (
        cliente.error ? null : (
          <p role="status" className="text-neutral-700">
            Cargando cliente…
          </p>
        )
      ) : (
        <>
          <div>
            <h1 className="text-2xl font-semibold text-neutral-900">{datos.nombre}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-neutral-700">
              <span className="tabular-nums">{documentoCompleto(datos)}</span>
              <span aria-hidden="true">·</span>
              <span>
                Lista {datos.lista.numero}: {datos.lista.nombre}
              </span>
              {datos.activo ? (
                <Etiqueta tono="bien">Activo</Etiqueta>
              ) : (
                <Etiqueta tono="apagado">Inactivo</Etiqueta>
              )}
              {datos.esPrueba ? <Etiqueta tono="apagado">Dato de prueba</Etiqueta> : null}
            </p>
          </div>
          <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
          {avisos.length > 0 ? (
            <Aviso tono="advertencia" titulo="Guardado, con avisos">
              <ul className="list-disc pl-5">
                {avisos.map((aviso) => (
                  <li key={aviso}>{aviso}</li>
                ))}
              </ul>
            </Aviso>
          ) : null}
          <DatosCliente
            key={datos.updatedAt}
            cliente={datos}
            listas={listas.datos?.filas ?? null}
            alGuardar={(guardado) => {
              const cerradas = guardado.sesionesCerradas ?? 0;
              setMensaje({
                texto:
                  cerradas > 0
                    ? `Cliente guardado. Se ${cerradas === 1 ? 'cerró 1 sesión' : `cerraron ${numero(cerradas)} sesiones`} del cliente.`
                    : 'Cliente guardado.',
                tono: 'exito',
              });
              setAvisos(guardado.avisos.map((aviso) => aviso.mensaje));
              cliente.recargar();
            }}
          />
          <Registro cliente={datos} />
          <Codigos idCliente={datos.id} />
          <Supresion cliente={datos} />
        </>
      )}
    </div>
  );
}

/** Edición (`PATCH clientes/:id`): manda solo lo que cambió; la API revisa NIT, DV y tipo. */
function DatosCliente({
  cliente,
  listas,
  alGuardar,
}: {
  cliente: ClienteDetalle;
  listas: Lista[] | null;
  alGuardar: (guardado: ClienteGuardado) => void;
}) {
  const { pedir } = useSesion();
  const [tipo, setTipo] = useState<TipoCliente>(cliente.tipo);
  const [tipoDoc, setTipoDoc] = useState<TipoDocumento>(cliente.tipoDoc);
  const [documento, setDocumento] = useState(cliente.documento);
  const [dv, setDv] = useState(cliente.dv === null ? '' : String(cliente.dv));
  const [nombre, setNombre] = useState(cliente.nombre);
  const [correo, setCorreo] = useState(cliente.correo);
  const [listaId, setListaId] = useState(cliente.listaId);
  const [activo, setActivo] = useState(cliente.activo);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    void ejecutar(async () => {
      setMensaje(null);
      const locales: Record<string, string> = {};
      if (!nombre.trim()) locales['nombre'] = 'Escriba el nombre.';
      if (!documento.trim()) locales['documento'] = 'Escriba el número de documento.';
      if (!correo.trim()) locales['correo'] = 'Escriba el correo.';
      const dvNumero = tipoDoc === 'NIT' && dv.trim() !== '' ? Number(dv.trim()) : null;
      if (tipoDoc === 'NIT' && !/^\d$/.test(dv.trim())) locales['dv'] = 'El DV es un dígito.';
      if (Object.keys(locales).length > 0) {
        setErrores(locales);
        setMensaje({ texto: 'Revise los campos marcados.', tono: 'error' });
        const primero = Object.keys(locales)[0];
        formulario.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus();
        return;
      }
      setErrores({});
      const cambios: Record<string, string | number | boolean | null> = {};
      if (tipo !== cliente.tipo) cambios['tipo'] = tipo;
      if (tipoDoc !== cliente.tipoDoc) cambios['tipoDoc'] = tipoDoc;
      if (documento.trim() !== cliente.documento) cambios['documento'] = documento.trim();
      if (dvNumero !== cliente.dv) cambios['dv'] = dvNumero;
      if (nombre.trim() !== cliente.nombre) cambios['nombre'] = nombre.trim();
      if (correo.trim() !== cliente.correo) cambios['correo'] = correo.trim();
      if (listaId !== cliente.listaId) cambios['listaId'] = listaId;
      if (activo !== cliente.activo) cambios['activo'] = activo;
      if (Object.keys(cambios).length === 0) {
        setMensaje({ texto: 'No hay cambios que guardar.', tono: 'info' });
        return;
      }
      try {
        const guardado = await pedir<ClienteGuardado>(`clientes/${segmento(cliente.id)}`, {
          metodo: 'PATCH',
          cuerpo: cambios,
        });
        alGuardar(guardado);
      } catch (error) {
        const porCampo = erroresPorCampo(error);
        setErrores(porCampo);
        setMensaje(
          Object.keys(porCampo).length > 0
            ? { texto: 'Revise los campos marcados.', tono: 'error' }
            : resultadoDeError(error),
        );
      }
    });
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Datos del cliente</h2>
      <p className="mt-1 text-sm text-neutral-700">
        Cambiar el documento, el correo o la lista, o desactivarlo, cierra las sesiones abiertas del
        cliente.
      </p>
      <form onSubmit={enviar} noValidate className="mt-4 flex max-w-2xl flex-col gap-4">
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        <Campo
          etiqueta="Nombre o razón social"
          name="nombre"
          maxLength={200}
          autoComplete="off"
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          error={errores['nombre'] ?? null}
        />
        <Selector
          etiqueta="Tipo de cliente"
          name="tipo"
          value={tipo}
          onChange={(e) => setTipo(e.target.value as TipoCliente)}
          opciones={Object.entries(TIPOS_CLIENTE)}
          error={errores['tipo'] ?? null}
        />
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr_6rem]">
          <Selector
            etiqueta="Documento"
            name="tipoDoc"
            value={tipoDoc}
            onChange={(e) => setTipoDoc(e.target.value as TipoDocumento)}
            opciones={Object.entries(TIPOS_DOCUMENTO)}
            error={errores['tipoDoc'] ?? null}
          />
          <Campo
            etiqueta="Número"
            name="documento"
            inputMode="numeric"
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            value={documento}
            onChange={(e) => setDocumento(e.target.value)}
            ayuda="Sin puntos ni DV."
            error={errores['documento'] ?? null}
          />
          {tipoDoc === 'NIT' ? (
            <Campo
              etiqueta="DV"
              name="dv"
              inputMode="numeric"
              maxLength={1}
              autoComplete="off"
              value={dv}
              onChange={(e) => setDv(e.target.value)}
              error={errores['dv'] ?? null}
            />
          ) : null}
        </div>
        <Campo
          etiqueta="Correo"
          name="correo"
          type="email"
          maxLength={274}
          autoComplete="off"
          spellCheck={false}
          value={correo}
          onChange={(e) => setCorreo(e.target.value)}
          ayuda="Aquí llegan los códigos de su lista y sus cotizaciones."
          error={errores['correo'] ?? null}
        />
        <Selector
          etiqueta="Lista de precios"
          name="listaId"
          value={listaId}
          onChange={(e) => setListaId(e.target.value)}
          opciones={
            listas
              ? listas.map((lista) => [lista.id, `Lista ${lista.numero}: ${lista.nombre}`] as const)
              : [[cliente.listaId, `Lista ${cliente.lista.numero}: ${cliente.lista.nombre}`]]
          }
          error={errores['listaId'] ?? null}
        />
        <Casilla
          etiqueta="Activo"
          name="activo"
          checked={activo}
          onChange={(e) => setActivo(e.target.checked)}
          ayuda="Inactivo, su documento ya no da su lista: ve la lista por defecto."
          error={errores['activo'] ?? null}
        />
        <div>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar cliente
          </Boton>
        </div>
      </form>
    </Tarjeta>
  );
}

/** Lo que el panel no edita: de dónde vino, la autorización de datos y sus cotizaciones. */
function Registro({ cliente }: { cliente: ClienteDetalle }) {
  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Registro</h2>
      <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]">
        <dt className="font-medium text-neutral-900">Origen</dt>
        <dd className="text-neutral-700">{ORIGENES_CLIENTE[cliente.origen]}</dd>
        <dt className="font-medium text-neutral-900">Autorización de datos</dt>
        <dd className="text-neutral-700">
          {cliente.habeasDataAt
            ? `${fechaHora(cliente.habeasDataAt)}${cliente.habeasDataVersion ? ` (versión ${cliente.habeasDataVersion})` : ''}`
            : 'Sin registro'}
        </dd>
        <dt className="font-medium text-neutral-900">Cotizaciones</dt>
        <dd className="text-neutral-700">{numero(cliente.cotizaciones)}</dd>
        <dt className="font-medium text-neutral-900">Creado</dt>
        <dd className="text-neutral-700">{fechaHora(cliente.createdAt)}</dd>
        <dt className="font-medium text-neutral-900">Última modificación</dt>
        <dd className="text-neutral-700">{fechaHora(cliente.updatedAt)}</dd>
      </dl>
    </Tarjeta>
  );
}

/** Tope de códigos equivocados (`GET/POST clientes/:id/codigos`). */
function Codigos({ idCliente }: { idCliente: string }) {
  const { pedir } = useSesion();
  const estado = useConsulta<EstadoCodigos>(`clientes/${segmento(idCliente)}/codigos`);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const datos = estado.datos;

  function liberar() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        const nuevo = await pedir<EstadoCodigos>(
          `clientes/${segmento(idCliente)}/codigos/liberar`,
          { metodo: 'POST' },
        );
        estado.actualizar(() => nuevo);
        setMensaje({ texto: 'Listo: el cliente puede pedir un código otra vez.', tono: 'exito' });
      } catch (error) {
        setMensaje(resultadoDeError(error));
      }
    });
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Códigos equivocados</h2>
      <div className="mt-4 flex flex-col gap-4">
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
        {estado.error ? <ErrorCarga mensaje={estado.error} alReintentar={estado.recargar} /> : null}
        {!datos ? (
          estado.error ? null : (
            <p role="status" className="text-neutral-700">
              Cargando…
            </p>
          )
        ) : (
          <>
            <p className="text-neutral-700">
              {datos.bloqueado
                ? `Bloqueado: escribió ${numero(datos.fallidos)} códigos equivocados (el tope es ${numero(datos.maximo)}). No recibe códigos${datos.hasta ? ` hasta ${fechaHora(datos.hasta)}` : ''}.`
                : `${numero(datos.fallidos)} de ${numero(datos.maximo)} códigos equivocados. No está bloqueado.`}
            </p>
            {datos.fallidos > 0 ? (
              <div>
                <Boton
                  variante="secundario"
                  onClick={liberar}
                  ocupado={ocupado}
                  textoOcupado="Liberando…"
                >
                  Poner en cero
                </Boton>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Tarjeta>
  );
}

/** Supresión (Ley 1581, context/12 B22): borra los datos; pide reautenticación. */
function Supresion({ cliente }: { cliente: ClienteDetalle }) {
  const { pedir } = useSesion();
  const router = useRouter();
  const [confirmando, setConfirmando] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  function suprimir() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`clientes/${segmento(cliente.id)}`, {
          metodo: 'DELETE',
          accion: 'suprimir los datos del cliente',
        });
        router.push('/clientes');
      } catch (error) {
        setMensaje(resultadoDeError(error));
        setConfirmando(false);
      }
    });
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Suprimir los datos</h2>
      <p className="mt-1 text-sm text-neutral-700">
        Para atender una solicitud de supresión. Borra al cliente, sus códigos y sus sesiones; sus
        cotizaciones quedan sin cliente. No se puede deshacer. Para que solo deje de ver su lista,
        desactívelo.
      </p>
      <div className="mt-4 flex flex-col gap-4">
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        {confirmando ? (
          <Confirmacion
            titulo={`¿Suprimir los datos de ${cliente.nombre}?`}
            textoConfirmar="Suprimir"
            textoOcupado="Suprimiendo…"
            ocupado={ocupado}
            peligro
            alConfirmar={suprimir}
            alCancelar={() => setConfirmando(false)}
          >
            Se borran para siempre. Puede que le pidamos confirmar con su contraseña y un código.
          </Confirmacion>
        ) : (
          <div>
            <Boton variante="peligro" onClick={() => setConfirmando(true)}>
              Suprimir datos…
            </Boton>
          </div>
        )}
      </div>
    </Tarjeta>
  );
}
