'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ENLACE, ENLACE_SUELTO, ErrorCarga, Etiqueta } from '../../../../componentes/tabla';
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
import { useValores } from '../../../../lib/formulario';
import { useSesion } from '../../../../lib/sesion';
import { useTitulo } from '../../../../lib/titulo';

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

export default function PaginaCliente() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const cliente = useConsulta<ClienteDetalle>(valido ? `clientes/${segmento(id)}` : null);
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  useTitulo(cliente.datos?.nombre ?? null, 'Clientes');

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
      {cliente.error && datos ? (
        <ErrorCarga mensaje={cliente.error} alReintentar={cliente.recargar} desactualizado />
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
            <p className="mt-2 flex flex-wrap gap-x-4 text-sm">
              <Link href={`/conversaciones?clienteId=${datos.id}`} className={ENLACE_SUELTO}>
                Sus conversaciones
              </Link>
              <Link href={`/cotizaciones?clienteId=${datos.id}`} className={ENLACE_SUELTO}>
                Sus cotizaciones
              </Link>
              <Link
                href={`/auditoria?entidad=Client&entidadId=${datos.id}`}
                className={ENLACE_SUELTO}
              >
                Historial de cambios
              </Link>
            </p>
          </div>
          <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'exito'} />
          {/* Siempre montada: los avisos del guardado se anuncian al llegar. */}
          <div role="status" aria-atomic="true">
            {avisos.length > 0 ? (
              <Aviso tono="advertencia" titulo="Guardado, con avisos">
                <ul className="list-disc pl-5">
                  {avisos.map((aviso) => (
                    <li key={aviso}>{aviso}</li>
                  ))}
                </ul>
              </Aviso>
            ) : null}
          </div>
          <DatosCliente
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
  const { valores, cambiar, marcarGuardado } = useValores(
    {
      tipo: cliente.tipo,
      tipoDoc: cliente.tipoDoc,
      documento: cliente.documento,
      dv: cliente.dv === null ? '' : String(cliente.dv),
      nombre: cliente.nombre,
      correo: cliente.correo,
      listaId: cliente.listaId,
      activo: cliente.activo,
    },
    cliente.updatedAt,
  );
  const { tipo, tipoDoc, documento, dv, nombre, correo, listaId, activo } = valores;
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  // Cambios que esperan confirmación (context/12 B33) antes de enviarse.
  const [pendientes, setPendientes] = useState<Record<string, unknown> | null>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const botonGuardar = useRef<HTMLButtonElement>(null);
  const { ocupado, ejecutar } = useEnvio();

  function enfocar(campo: string | undefined) {
    if (campo) formulario.current?.querySelector<HTMLElement>(`[name="${campo}"]`)?.focus();
  }

  function guardar(cambios: Record<string, unknown>) {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        const guardado = await pedir<ClienteGuardado>(`clientes/${segmento(cliente.id)}`, {
          metodo: 'PATCH',
          cuerpo: cambios,
        });
        setPendientes(null);
        marcarGuardado();
        alGuardar(guardado);
      } catch (error) {
        const porCampo = erroresPorCampo(error);
        setPendientes(null);
        setErrores(porCampo);
        setMensaje(
          Object.keys(porCampo).length > 0
            ? { texto: 'Revise los campos marcados.', tono: 'error' }
            : resultadoDeError(error),
        );
        enfocar(Object.keys(porCampo)[0]);
      }
    });
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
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
      enfocar(Object.keys(locales)[0]);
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
    // Quien se registró en el sitio no verificó su correo: los códigos de una lista con
    // verificación llegarían a un correo sin confirmar (context/12 B33).
    const nueva = listas?.find((lista) => lista.id === cambios['listaId']);
    if (nueva?.requiereOtp && cliente.origen === 'REGISTRO') {
      setPendientes(cambios);
      return;
    }
    guardar(cambios);
  }

  return (
    <Tarjeta>
      <h2 className="text-lg font-semibold text-neutral-900">Datos del cliente</h2>
      <p className="mt-1 text-sm text-neutral-700">
        Cambiar el documento, el correo o la lista, o desactivarlo, cierra las sesiones abiertas del
        cliente.
      </p>
      <form
        ref={formulario}
        onSubmit={enviar}
        noValidate
        className="mt-4 flex max-w-2xl flex-col gap-4"
      >
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        <Campo
          etiqueta="Nombre o razón social"
          name="nombre"
          maxLength={200}
          autoComplete="off"
          value={nombre}
          onChange={(e) => cambiar('nombre', e.target.value)}
          error={errores['nombre'] ?? null}
        />
        <Selector
          etiqueta="Tipo de cliente"
          name="tipo"
          value={tipo}
          onChange={(e) => cambiar('tipo', e.target.value as TipoCliente)}
          opciones={Object.entries(TIPOS_CLIENTE)}
          error={errores['tipo'] ?? null}
        />
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr_6rem]">
          <Selector
            etiqueta="Tipo de documento"
            name="tipoDoc"
            value={tipoDoc}
            onChange={(e) => cambiar('tipoDoc', e.target.value as TipoDocumento)}
            opciones={Object.entries(TIPOS_DOCUMENTO)}
            error={errores['tipoDoc'] ?? null}
          />
          <Campo
            etiqueta="Número de documento"
            name="documento"
            inputMode="numeric"
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            value={documento}
            onChange={(e) => cambiar('documento', e.target.value)}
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
              onChange={(e) => cambiar('dv', e.target.value)}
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
          onChange={(e) => cambiar('correo', e.target.value)}
          ayuda="Aquí llegan los códigos de su lista."
          error={errores['correo'] ?? null}
        />
        <Selector
          etiqueta="Lista de precios"
          name="listaId"
          value={listaId}
          onChange={(e) => cambiar('listaId', e.target.value)}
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
          onChange={(e) => cambiar('activo', e.target.checked)}
          ayuda="Inactivo, su documento ya no da su lista: ve la lista por defecto."
          error={errores['activo'] ?? null}
        />
        {pendientes ? (
          <Confirmacion
            titulo="¿Pasarlo a una lista con verificación?"
            textoConfirmar="Guardar de todos modos"
            textoOcupado="Guardando…"
            ocupado={ocupado}
            alConfirmar={() => guardar(pendientes)}
            alCancelar={() => {
              setPendientes(null);
              // El botón se desmonta mientras se confirma; se le devuelve el foco al volver.
              requestAnimationFrame(() => botonGuardar.current?.focus());
            }}
          >
            Este cliente se registró en el sitio y su correo no se verificó: los códigos de la lista
            llegarán a {correo.trim()}. Confírmelo con el cliente por otro medio.
          </Confirmacion>
        ) : (
          <div>
            <Boton ref={botonGuardar} type="submit" ocupado={ocupado} textoOcupado="Guardando…">
              Guardar cliente
            </Boton>
          </div>
        )}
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
  // Tras poner en cero, el botón desaparece: el foco pasa al estado nuevo.
  const textoEstado = useRef<HTMLParagraphElement>(null);
  const enfocarEstado = useRef(false);
  useEffect(() => {
    if (enfocarEstado.current) {
      enfocarEstado.current = false;
      textoEstado.current?.focus();
    }
  }, [datos]);

  function liberar() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        const nuevo = await pedir<EstadoCodigos>(
          `clientes/${segmento(idCliente)}/codigos/liberar`,
          { metodo: 'POST' },
        );
        enfocarEstado.current = true;
        estado.actualizar(() => nuevo);
        setMensaje({
          texto: 'Listo: el cliente puede pedir un código ya mismo, sin esperar.',
          tono: 'exito',
        });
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
        {estado.error ? (
          <ErrorCarga
            mensaje={estado.error}
            alReintentar={estado.recargar}
            desactualizado={datos !== null}
          />
        ) : null}
        {!datos ? (
          estado.error ? null : (
            <p role="status" className="text-neutral-700">
              Cargando…
            </p>
          )
        ) : (
          <>
            <p ref={textoEstado} tabIndex={-1} className="text-neutral-700 outline-none">
              {datos.bloqueado
                ? `Bloqueado: se escribieron ${numero(datos.fallidos)} códigos equivocados (el tope es ${numero(datos.maximo)}). No recibe códigos${datos.hasta ? ` hasta ${fechaHora(datos.hasta)}` : ''}.`
                : `${numero(datos.fallidos)} de ${numero(datos.maximo)} códigos equivocados. No está bloqueado.`}
            </p>
            {datos.fallidos > 0 ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-neutral-700">
                  Si no fue el cliente quien los escribió, poner en cero le da a esa persona otros{' '}
                  {numero(datos.maximo)} intentos. Confírmelo con el cliente antes.
                </p>
                <div>
                  <Boton
                    variante="secundario"
                    onClick={liberar}
                    ocupado={ocupado}
                    textoOcupado="Poniendo en cero…"
                  >
                    Poner en cero
                  </Boton>
                </div>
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
  // Al cancelar o fallar, el foco vuelve a «Suprimir datos…», que se desmontó al confirmar.
  const botonSuprimir = useRef<HTMLButtonElement>(null);
  const volverFoco = useRef(false);
  useEffect(() => {
    if (!confirmando && volverFoco.current) {
      volverFoco.current = false;
      botonSuprimir.current?.focus();
    }
  }, [confirmando]);

  function cerrar() {
    volverFoco.current = true;
    setConfirmando(false);
  }

  function suprimir() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`clientes/${segmento(cliente.id)}`, {
          metodo: 'DELETE',
          accion: 'suprimir los datos del cliente',
        });
        router.push('/clientes?suprimido=1');
      } catch (error) {
        setMensaje(resultadoDeError(error));
        cerrar();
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
            alCancelar={cerrar}
          >
            Se borran para siempre. Puede que le pidamos confirmar con su contraseña y un código.
          </Confirmacion>
        ) : (
          <div>
            <Boton ref={botonSuprimir} variante="peligro" onClick={() => setConfirmando(true)}>
              Suprimir datos…
            </Boton>
          </div>
        )}
      </div>
    </Tarjeta>
  );
}
