'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Dialogo } from '../../../../componentes/dialogo';
import { Seccion } from '../../../../componentes/pagina';
import { EnlaceRegreso } from '../../../../componentes/regreso';
import { ENLACE_SUELTO, ErrorCarga, Etiqueta } from '../../../../componentes/tabla';
import {
  Aviso,
  AYUDA,
  Boton,
  Campo,
  Casilla,
  ERROR,
  FOCO,
  RegionMensaje,
  Selector,
} from '../../../../componentes/ui';
import { segmento } from '../../../../lib/api';
import {
  type ClienteDetalle,
  type ClienteGuardado,
  type EstadoContrasena,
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

const TITULO = 'text-[28px] leading-tight font-bold text-indigo';

/**
 * Ficha del cliente (diseño de PanelClientes): sus datos a la izquierda; a la derecha, el registro,
 * la contraseña y «Eliminar al cliente». Se conservan los enlaces a sus conversaciones, cotizaciones
 * e historial, y los avisos de hoy (docs/11 §5, etapa 3).
 */
export default function PaginaCliente() {
  const { id } = useParams<{ id: string }>();
  const valido = esUuid(id);
  const cliente = useConsulta<ClienteDetalle>(valido ? `clientes/${segmento(id)}` : null);
  const listas = useConsulta<{ filas: Lista[] }>('listas');
  useTitulo(cliente.datos?.nombre ?? null, 'Clientes');
  /** La sección queda con el aviso tras retirarlo, para que el foco no se pierda. */
  const [seguimientoRetirado, setSeguimientoRetirado] = useState(false);

  const volver = <EnlaceRegreso href="/clientes" destino="Clientes" />;
  if (!valido) {
    return (
      <div className="flex flex-col gap-[18px]">
        {volver}
        <h1 className={TITULO}>Cliente no encontrado</h1>
        <p className="text-suave">La dirección no corresponde a un cliente.</p>
      </div>
    );
  }
  const datos = cliente.datos;
  return (
    <div className="flex flex-col gap-[18px]">
      {volver}
      {cliente.error && !datos ? (
        <>
          <h1 className={TITULO}>Cliente</h1>
          <ErrorCarga mensaje={cliente.error} alReintentar={cliente.recargar} />
        </>
      ) : null}
      {cliente.error && datos ? (
        <ErrorCarga mensaje={cliente.error} alReintentar={cliente.recargar} desactualizado />
      ) : null}
      {!datos ? (
        cliente.error ? null : (
          <p role="status" className="text-suave">
            Cargando cliente…
          </p>
        )
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className={TITULO}>{datos.nombre}</h1>
              {datos.activo ? (
                <Etiqueta tono="bien">Activo</Etiqueta>
              ) : (
                <Etiqueta>Inactivo</Etiqueta>
              )}
              {datos.esPrueba ? <Etiqueta>Dato de prueba</Etiqueta> : null}
            </div>
            <p className="flex flex-wrap gap-x-4 text-sm">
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

          <div className="flex flex-wrap items-start gap-[18px]">
            <DatosCliente
              cliente={datos}
              listas={listas.datos?.filas ?? null}
              alGuardar={() => cliente.recargar()}
            />
            <div className="flex min-w-0 flex-[2_1_300px] flex-col gap-[18px]">
              <Registro cliente={datos} />
              {datos.seguimientoVersion || seguimientoRetirado ? (
                <RetirarSeguimiento
                  cliente={datos}
                  alRetirar={() => {
                    setSeguimientoRetirado(true);
                    cliente.recargar();
                  }}
                />
              ) : null}
              <Contrasena idCliente={datos.id} />
              <Eliminar cliente={datos} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Cierra una frase con punto, sin doblarlo tras «p. m.» o «a. m.». */
function conPunto(frase: string): string {
  return frase.endsWith('.') ? frase : `${frase}.`;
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
  // El resultado va junto a «Guardar», donde el admin mira (en el celular, lejos del título).
  const [resultado, setResultado] = useState<{ texto: string; avisos: string[] } | null>(null);
  const formulario = useRef<HTMLFormElement>(null);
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
        marcarGuardado();
        const cerradas = guardado.sesionesCerradas ?? 0;
        setResultado({
          texto:
            cerradas > 0
              ? `Cliente guardado. Se ${cerradas === 1 ? 'cerró 1 sesión' : `cerraron ${numero(cerradas)} sesiones`} del cliente.`
              : 'Cliente guardado.',
          avisos: guardado.avisos.map((aviso) => aviso.mensaje),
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
        enfocar(Object.keys(porCampo)[0]);
      }
    });
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setMensaje(null);
    // Se limpia antes: un «Cliente guardado.» igual al anterior también se anuncia.
    setResultado(null);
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
      // En el siguiente cuadro: si ya estaba, se vuelve a anunciar.
      requestAnimationFrame(() =>
        setResultado({ texto: 'No hay cambios que guardar.', avisos: [] }),
      );
      return;
    }
    guardar(cambios);
  }

  return (
    <form
      ref={formulario}
      onSubmit={enviar}
      noValidate
      aria-labelledby="titulo-datos-cliente"
      className="flex min-w-0 flex-[3_1_440px]"
    >
      <Seccion className="w-full">
        <h2 id="titulo-datos-cliente" className="text-[19px] leading-snug font-bold text-tinta">
          Datos del cliente
        </h2>
        <p className={AYUDA}>
          Cambiar el documento, el correo o la lista, o desactivarlo, cierra las sesiones abiertas
          del cliente. Su contraseña se maneja aparte, en «Contraseña».
        </p>
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
        {/* Dos columnas fijas: con «auto-fit» a veces quedaban tres y la lista se cortaba. */}
        <div className="grid items-start gap-3.5 min-[560px]:grid-cols-2">
          <div className="col-span-full">
            <Campo
              etiqueta="Nombre o razón social"
              name="nombre"
              maxLength={200}
              autoComplete="off"
              value={nombre}
              onChange={(e) => cambiar('nombre', e.target.value)}
              error={errores['nombre'] ?? null}
            />
          </div>
          <Selector
            etiqueta="Tipo de cliente"
            name="tipo"
            value={tipo}
            onChange={(e) => {
              const nuevo = e.target.value as TipoCliente;
              cambiar('tipo', nuevo);
              // Una empresa se identifica con NIT (la API lo exige), como en «Nuevo cliente».
              if (nuevo === 'EMPRESA') cambiar('tipoDoc', 'NIT');
            }}
            opciones={[
              ['EMPRESA', TIPOS_CLIENTE.EMPRESA],
              ['PERSONA_NATURAL', TIPOS_CLIENTE.PERSONA_NATURAL],
            ]}
            error={errores['tipo'] ?? null}
          />
          <Selector
            etiqueta="Tipo de documento"
            name="tipoDoc"
            value={tipoDoc}
            onChange={(e) => cambiar('tipoDoc', e.target.value as TipoDocumento)}
            opciones={[
              ['NIT', TIPOS_DOCUMENTO.NIT],
              ['CC', TIPOS_DOCUMENTO.CC],
              ['CE', TIPOS_DOCUMENTO.CE],
            ]}
            error={errores['tipoDoc'] ?? null}
          />
          {/*
            El número y su DV en una celda: la lista de precios queda al lado, como el diseño. La
            ayuda y los errores van debajo de los dos, a todo el ancho (en la columna del DV no caben).
          */}
          <div className="flex flex-col gap-1.5">
            <div
              className={`grid gap-3 ${tipoDoc === 'NIT' ? 'grid-cols-[minmax(0,1fr)_4.5rem]' : ''}`}
            >
              <Campo
                etiqueta="Número de documento"
                name="documento"
                inputMode="numeric"
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
                value={documento}
                onChange={(e) => cambiar('documento', e.target.value)}
                invalido={Boolean(errores['documento'])}
                aria-describedby={[
                  'ayuda-documento',
                  errores['documento'] ? 'error-documento' : null,
                ]
                  .filter(Boolean)
                  .join(' ')}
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
                  invalido={Boolean(errores['dv'])}
                  aria-describedby={[
                    'dv-que-es',
                    'ayuda-documento',
                    errores['dv'] ? 'error-dv' : null,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                />
              ) : null}
            </div>
            <span id="dv-que-es" className="sr-only">
              Dígito de verificación del NIT.
            </span>
            <p id="ayuda-documento" className={AYUDA}>
              {tipoDoc === 'NIT'
                ? 'Sin puntos ni DV. El DV se revisa contra el NIT al guardar.'
                : 'Sin puntos ni DV.'}
            </p>
            {errores['documento'] ? (
              <p id="error-documento" className={ERROR}>
                {errores['documento']}
              </p>
            ) : null}
            {errores['dv'] ? (
              <p id="error-dv" className={ERROR}>
                {errores['dv']}
              </p>
            ) : null}
          </div>
          <Selector
            etiqueta="Lista de precios"
            name="listaId"
            value={listaId}
            onChange={(e) => cambiar('listaId', e.target.value)}
            opciones={
              listas
                ? listas.map(
                    (lista) => [lista.id, `Lista ${lista.numero} · ${lista.nombre}`] as const,
                  )
                : [[cliente.listaId, `Lista ${cliente.lista.numero} · ${cliente.lista.nombre}`]]
            }
            error={errores['listaId'] ?? null}
          />
          <div className="col-span-full">
            <Campo
              etiqueta="Correo"
              name="correo"
              type="email"
              maxLength={274}
              autoComplete="off"
              spellCheck={false}
              value={correo}
              onChange={(e) => cambiar('correo', e.target.value)}
              ayuda="Aquí le llegan las cotizaciones y los avisos de su contraseña."
              error={errores['correo'] ?? null}
            />
          </div>
        </div>
        <Casilla
          etiqueta="Activo"
          name="activo"
          checked={activo}
          onChange={(e) => cambiar('activo', e.target.checked)}
          ayuda="Inactivo, no puede entrar ni ver precios; sus sesiones se cierran."
          error={errores['activo'] ?? null}
        />
        <RegionMensaje mensaje={resultado?.texto ?? null} tono="exito" />
        {/* Siempre montada: los avisos del guardado se anuncian al llegar. */}
        <div
          role="status"
          aria-atomic="true"
          className={resultado && resultado.avisos.length > 0 ? undefined : 'absolute'}
        >
          {resultado && resultado.avisos.length > 0 ? (
            <Aviso tono="advertencia" titulo="Guardado, con avisos">
              <ul className="list-disc pl-5">
                {resultado.avisos.map((aviso) => (
                  <li key={aviso}>{aviso}</li>
                ))}
              </ul>
            </Aviso>
          ) : null}
        </div>
        <div>
          <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
            Guardar
          </Boton>
        </div>
      </Seccion>
    </form>
  );
}

/** Lo que el panel no edita: de dónde vino, la autorización de datos y sus cotizaciones. */
function Registro({ cliente }: { cliente: ClienteDetalle }) {
  return (
    <Seccion titulo="Cliente">
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        <dt className="font-semibold">Origen</dt>
        <dd className="m-0 text-suave">{ORIGENES_CLIENTE[cliente.origen]}</dd>
        <dt className="font-semibold">Autorización de datos</dt>
        <dd className="m-0 text-suave">
          {cliente.habeasDataAt
            ? `Aceptada el ${fechaHora(cliente.habeasDataAt)}${cliente.habeasDataVersion ? ` (versión ${cliente.habeasDataVersion})` : ''}`
            : 'Sin registro'}
        </dd>
        <dt className="font-semibold">Seguimiento comercial</dt>
        <dd className="m-0 text-suave">
          {cliente.seguimientoAt
            ? `Aceptado el ${fechaHora(cliente.seguimientoAt)}${cliente.seguimientoVersion ? ` (versión ${cliente.seguimientoVersion})` : ''}`
            : 'No lo ha aceptado: no sale con nombre en el tablero'}
        </dd>
        <dt className="font-semibold">Cotizaciones</dt>
        <dd className="cifra m-0 text-suave">{numero(cliente.cotizaciones)}</dd>
        <dt className="font-semibold">Creado</dt>
        <dd className="cifra m-0 text-suave">{fechaHora(cliente.createdAt)}</dd>
        <dt className="font-semibold">Última modificación</dt>
        <dd className="cifra m-0 text-suave">{fechaHora(cliente.updatedAt)}</dd>
      </dl>
    </Seccion>
  );
}

/**
 * La contraseña del cliente (`GET/POST clientes/:id/contrasena`, ADR-036), con el estilo de la
 * tarjeta «Códigos equivocados» del diseño (decisión 1). El panel nunca la ve: solo si la tiene.
 * Borrarla cierra sus sesiones y la próxima vez que entra crea una nueva.
 */
function Contrasena({ idCliente }: { idCliente: string }) {
  const { pedir } = useSesion();
  const ruta = `clientes/${segmento(idCliente)}/contrasena`;
  const estado = useConsulta<EstadoContrasena>(ruta);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const { ocupado, ejecutar } = useEnvio();
  const datos = estado.datos;
  // Tras borrar o poner en cero, los botones cambian: el foco pasa al estado nuevo.
  const textoEstado = useRef<HTMLDivElement>(null);
  const enfocarEstado = useRef(false);
  useEffect(() => {
    if (enfocarEstado.current) {
      enfocarEstado.current = false;
      textoEstado.current?.focus();
    }
  }, [datos]);

  function cambiar(accion: 'borrar' | 'liberar') {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        const nuevo = await pedir<EstadoContrasena>(`${ruta}/${accion}`, {
          metodo: 'POST',
          ...(accion === 'borrar' ? { accion: 'borrar la contraseña del cliente' } : {}),
        });
        enfocarEstado.current = true;
        // «Poner en cero» no toca el diálogo de borrar (podría estar abierto por el admin).
        if (accion === 'borrar') setConfirmando(false);
        estado.actualizar(() => nuevo);
        setMensaje({
          texto:
            accion === 'borrar'
              ? 'Contraseña borrada y sesiones cerradas. La próxima vez que entre, el cliente crea una nueva.'
              : 'Listo: el cliente puede volver a intentar ya mismo, sin esperar.',
          tono: 'exito',
        });
      } catch (error) {
        if (accion === 'borrar') setConfirmando(false);
        setMensaje(resultadoDeError(error));
      }
    });
  }

  return (
    <Seccion titulo="Contraseña">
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
          <p role="status" className="text-suave">
            Cargando…
          </p>
        )
      ) : (
        <>
          {/* Como el diseño: primero el estado (un aviso si está bloqueado), luego qué hacer. */}
          <div ref={textoEstado} tabIndex={-1} className={`flex flex-col gap-2 rounded ${FOCO}`}>
            {datos.bloqueado ? (
              <Aviso tono="advertencia">
                {`Bloqueado: se escribieron ${numero(datos.fallidos)} contraseñas equivocadas en 24 horas (el tope es ${numero(datos.maximo)}). ${conPunto(`No puede entrar${datos.hasta ? ` hasta ${fechaHora(datos.hasta)}` : ''}`)}`}
              </Aviso>
            ) : null}
            <p className={AYUDA}>
              {datos.tiene
                ? datos.creadaAt
                  ? conPunto(`Tiene contraseña, creada el ${fechaHora(datos.creadaAt)}`)
                  : 'Tiene contraseña.'
                : 'No tiene contraseña: la crea la próxima vez que entre.'}
              {datos.bloqueado
                ? null
                : ` ${numero(datos.fallidos)} de ${numero(datos.maximo)} contraseñas equivocadas en 24 horas. No está bloqueado.`}
            </p>
          </div>
          <p className={AYUDA}>
            Si el cliente la olvidó, o dice que no fue él quien la creó, bórrela: la próxima vez que
            entre crea una nueva y le avisamos a su correo.
          </p>
          {datos.fallidos > 0 ? (
            <>
              <p id="explica-cero" className={AYUDA}>
                Si no fue el cliente quien las escribió, poner en cero le da a esa persona otros{' '}
                {numero(datos.maximo)} intentos. Confírmelo con el cliente antes.
              </p>
              <div>
                <Boton
                  variante="secundario"
                  aria-describedby="explica-cero"
                  onClick={() => cambiar('liberar')}
                  ocupado={ocupado && !confirmando}
                  textoOcupado="Poniendo en cero…"
                >
                  Poner en cero
                </Boton>
              </div>
            </>
          ) : null}
          {datos.tiene ? (
            <div>
              <Boton
                variante="peligro"
                onClick={() => {
                  if (!ocupado) setConfirmando(true);
                }}
                aria-disabled={ocupado || undefined}
              >
                Borrar contraseña…
              </Boton>
            </div>
          ) : null}
        </>
      )}
      <Dialogo
        abierto={confirmando}
        alCerrar={() => {
          if (!ocupado) setConfirmando(false);
        }}
        tamano="chico"
        peligro
        icono="alerta"
        titulo="¿Borrar la contraseña del cliente?"
        descripcion="Se cierran sus sesiones abiertas. Quien entre primero con su documento crea la nueva: avísele al cliente para que entre pronto."
        ocupado={ocupado}
        pie={
          <>
            <Boton
              variante="secundario"
              onClick={() => {
                if (!ocupado) setConfirmando(false);
              }}
              aria-disabled={ocupado || undefined}
            >
              Cancelar
            </Boton>
            <Boton
              variante="peligro"
              ocupado={ocupado}
              textoOcupado="Borrando…"
              onClick={() => cambiar('borrar')}
            >
              Borrar
            </Boton>
          </>
        }
      />
    </Seccion>
  );
}

/**
 * Retira el seguimiento comercial cuando el cliente lo pide (Ley 1581, revocación; ADR-045):
 * deja de salir con nombre en el tablero y lo guardado con su nombre queda solo como cifras.
 */
function RetirarSeguimiento({
  cliente,
  alRetirar,
}: {
  cliente: ClienteDetalle;
  alRetirar: () => void;
}) {
  const { pedir } = useSesion();
  const [confirmando, setConfirmando] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();
  const aviso = useRef<HTMLDivElement>(null);
  const retirado = !cliente.seguimientoVersion;

  function retirar() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`clientes/${segmento(cliente.id)}/retirar-seguimiento`, {
          metodo: 'POST',
          accion: 'retirar el seguimiento comercial',
        });
        setConfirmando(false);
        setMensaje({ texto: 'Seguimiento comercial retirado.', tono: 'exito' });
        alRetirar();
        // El botón desaparece: el foco pasa al aviso.
        requestAnimationFrame(() => aviso.current?.focus());
      } catch (error) {
        setConfirmando(false);
        setMensaje(resultadoDeError(error));
      }
    });
  }

  return (
    <Seccion titulo="Seguimiento comercial">
      <p className={AYUDA}>
        {retirado ? 'Ya no tiene el seguimiento. ' : null}Si el cliente pide que no lo contacten
        más, retire aquí su permiso. Deja de salir con su nombre en el Inicio, y lo que hizo en el
        asesor queda solo en las cifras. Para volver a darlo, el cliente tendría que aceptarlo otra
        vez.
      </p>
      <div ref={aviso} tabIndex={-1} className="outline-none">
        <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      </div>
      {retirado ? null : (
        <div>
          <Boton variante="secundario" onClick={() => setConfirmando(true)}>
            Retirar el seguimiento…
          </Boton>
        </div>
      )}
      <Dialogo
        abierto={confirmando}
        alCerrar={() => {
          if (!ocupado) setConfirmando(false);
        }}
        tamano="chico"
        icono="alerta"
        titulo={`¿Retirar el seguimiento comercial de ${cliente.nombre}?`}
        descripcion="Lo que hizo en el asesor deja de verse con su nombre. No se puede deshacer desde el panel."
        ocupado={ocupado}
        pie={
          <>
            <Boton
              variante="secundario"
              onClick={() => {
                if (!ocupado) setConfirmando(false);
              }}
              aria-disabled={ocupado || undefined}
            >
              Cancelar
            </Boton>
            <Boton ocupado={ocupado} textoOcupado="Retirando…" onClick={retirar}>
              Retirar
            </Boton>
          </>
        }
      />
    </Seccion>
  );
}

/** «Eliminar al cliente» (supresión, Ley 1581, context/12 B22): borra sus datos; pide reautenticación. */
function Eliminar({ cliente }: { cliente: ClienteDetalle }) {
  const { pedir } = useSesion();
  const router = useRouter();
  const [confirmando, setConfirmando] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const { ocupado, ejecutar } = useEnvio();

  function eliminar() {
    void ejecutar(async () => {
      setMensaje(null);
      try {
        await pedir(`clientes/${segmento(cliente.id)}`, {
          metodo: 'DELETE',
          accion: 'eliminar al cliente y sus datos',
        });
        router.replace('/clientes?suprimido=1');
      } catch (error) {
        setConfirmando(false);
        setMensaje(resultadoDeError(error));
      }
    });
  }

  return (
    <Seccion titulo="Eliminar al cliente">
      <p className={AYUDA}>
        También sirve para atender una solicitud de supresión de datos. Borra al cliente, su
        contraseña y sus sesiones; sus cotizaciones quedan sin cliente. No se puede deshacer. Para
        que solo deje de ver su lista, desactívelo.
      </p>
      <RegionMensaje mensaje={mensaje?.texto ?? null} tono={mensaje?.tono ?? 'error'} />
      <div>
        <Boton variante="peligro" onClick={() => setConfirmando(true)}>
          Eliminar cliente…
        </Boton>
      </div>
      <Dialogo
        abierto={confirmando}
        alCerrar={() => {
          if (!ocupado) setConfirmando(false);
        }}
        tamano="chico"
        peligro
        icono="alerta"
        titulo={`¿Eliminar a ${cliente.nombre} y sus datos?`}
        descripcion="Se borran para siempre. Puede que le pidamos confirmar con su contraseña y un código."
        ocupado={ocupado}
        pie={
          <>
            <Boton
              variante="secundario"
              onClick={() => {
                if (!ocupado) setConfirmando(false);
              }}
              aria-disabled={ocupado || undefined}
            >
              Cancelar
            </Boton>
            <Boton
              variante="peligro"
              ocupado={ocupado}
              textoOcupado="Eliminando…"
              onClick={eliminar}
            >
              Eliminar
            </Boton>
          </>
        }
      />
    </Seccion>
  );
}
