'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Dialogo } from '../../../componentes/dialogo';
import { Pestanas } from '../../../componentes/pestanas';
import { CodigoQr } from '../../../componentes/qr';
import { Etiqueta } from '../../../componentes/tabla';
import { AYUDA, Boton, Campo, RegionMensaje } from '../../../componentes/ui';
import { esError, mensajeDe, REAUTENTICACION_CANCELADA } from '../../../lib/api';
import { fechaCorta, fechaHoraComa } from '../../../lib/catalogo';
import {
  type AppNueva,
  largoContrasena,
  MAX_CONTRASENA,
  MAX_NOMBRE_ADMIN,
  type MiCuenta,
  MIN_CONTRASENA,
  type RespuestaCodigos,
  type SesionAbierta,
} from '../../../lib/contrato';
import { useConsulta } from '../../../lib/datos';
import { useSesion } from '../../../lib/sesion';
import { describirNavegador } from '../../../lib/sesiones';

type Resultado = { texto: string; tono: 'error' | 'info' | 'exito' };
type Avisar = (texto: string) => void;

const PESTANAS = [
  ['datos', 'Mis datos'],
  ['clave', 'Contraseña'],
  ['dos', 'Verificación en dos pasos'],
  ['sesiones', 'Sesiones abiertas'],
] as const;
type Pestana = (typeof PESTANAS)[number][0];

const MENSAJE_ACTUAL_ERRADA =
  'La contraseña actual no es correcta. Si se equivoca varias veces, la sesión se cierra por seguridad.';

/** Diseño `.sec-c`, sin el fondo. */
const SECCION_BASE =
  'flex min-w-0 flex-col gap-3.5 rounded-tarjeta border border-filete p-4 sm:px-[22px] sm:py-5';
const SECCION = `${SECCION_BASE} bg-white`;
const TITULO = 'text-[19px] leading-snug font-bold text-tinta';

/** Mensaje de un error de la cuenta; la reautenticación cancelada no es una falla. */
function resultadoDe(error: unknown): Resultado {
  if (esError(error, REAUTENTICACION_CANCELADA)) return { texto: error.message, tono: 'info' };
  return { texto: mensajeDe(error), tono: 'error' };
}

/** Tras pintar los errores, el foco va al primer campo marcado del diálogo abierto (WCAG 3.3.1). */
function enfocarPrimerError() {
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>('dialog[open] [aria-invalid="true"]')?.focus(),
  );
}

/** Solo los 6 números: el campo del código acepta lo que pegue el teléfono con espacios. */
const soloDigitos = (valor: string) => valor.replace(/\D/g, '').slice(0, 6);

/** Diseño `.perfil`: inicial, nombre, correo y el estado de la verificación en dos pasos. */
function Perfil({ nombre, correo }: { nombre: string; correo: string }) {
  return (
    <div className="flex flex-wrap items-center gap-[18px] rounded-2xl border border-filete bg-white px-[22px] py-5">
      <span
        aria-hidden="true"
        className="grid size-16 flex-none place-items-center rounded-full bg-indigo font-titulo text-2xl font-bold text-white"
      >
        {(nombre.trim()[0] ?? 'A').toUpperCase()}
      </span>
      <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-1">
        <b className="font-titulo text-xl leading-tight font-bold text-tinta">{nombre}</b>
        <span className="text-[15px] text-suave [overflow-wrap:anywhere]">
          {correo} · Administrador
        </span>
      </div>
      <Etiqueta tono="bien">Verificación en dos pasos activa</Etiqueta>
    </div>
  );
}

/** Pestaña «Mis datos»: la ficha, «Editar mis datos» y el código del correo nuevo. */
function MisDatos({
  cuenta,
  alCambiar,
  avisar,
}: {
  cuenta: MiCuenta;
  alCambiar: (cuenta: MiCuenta) => void;
  avisar: Avisar;
}) {
  const { pedir, actualizarDatos } = useSesion();
  const [editando, setEditando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [nombre, setNombre] = useState(cuenta.nombre);
  const [correo, setCorreo] = useState(cuenta.correo);
  const [codigo, setCodigo] = useState('');
  // Al cerrar las ventanas, el foco vuelve aquí: el botón que abrió la confirmación puede no estar.
  const botonEditar = useRef<HTMLButtonElement>(null);
  const enfocarEditar = () => requestAnimationFrame(() => botonEditar.current?.focus());
  const [errores, setErrores] = useState<{ nombre?: string; correo?: string; codigo?: string }>({});
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);

  function abrir() {
    setNombre(cuenta.nombre);
    setCorreo(cuenta.correo);
    setErrores({});
    setResultado(null);
    setEditando(true);
  }

  function aplicar(nueva: MiCuenta) {
    alCambiar(nueva);
    actualizarDatos({ nombre: nueva.nombre, correo: nueva.correo });
  }

  async function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enCurso.current) return;
    const limpio = { nombre: nombre.trim(), correo: correo.trim().toLowerCase() };
    const nuevos: typeof errores = {};
    if (!limpio.nombre) nuevos.nombre = 'Escriba su nombre.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpio.correo)) {
      nuevos.correo = 'Escriba un correo válido, como nombre@empresa.com.';
    }
    setErrores(nuevos);
    if (nuevos.nombre || nuevos.correo) {
      enfocarPrimerError();
      return;
    }
    enCurso.current = true;
    setOcupado(true);
    setResultado(null);
    try {
      const nueva = await pedir<MiCuenta>('cuenta/datos', {
        metodo: 'PUT',
        cuerpo: limpio,
        accion: 'guardar sus datos',
      });
      aplicar(nueva);
      setEditando(false);
      if (nueva.correoPendiente) {
        setCodigo('');
        setConfirmando(true);
      } else {
        avisar('Datos guardados.');
      }
    } catch (error) {
      if (esError(error, 'correo_en_uso')) {
        setErrores({ correo: error.message });
        enfocarPrimerError();
      } else setResultado(resultadoDe(error));
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  }

  async function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enCurso.current) return;
    if (codigo.length !== 6) {
      setErrores({ codigo: 'Escriba los 6 dígitos del código.' });
      enfocarPrimerError();
      return;
    }
    enCurso.current = true;
    setOcupado(true);
    setErrores({});
    setResultado(null);
    try {
      const nueva = await pedir<MiCuenta>('cuenta/correo/confirmar', {
        metodo: 'POST',
        cuerpo: { codigo },
      });
      aplicar(nueva);
      setConfirmando(false);
      enfocarEditar();
      avisar(
        `Datos guardados. Desde ahora entra con ${nueva.correo}. Se cerraron sus otras sesiones abiertas.`,
      );
    } catch (error) {
      if (esError(error, 'codigo_incorrecto')) {
        setErrores({ codigo: error.message });
        enfocarPrimerError();
      } else if (esError(error, 'codigo_agotado') || esError(error, 'codigo_vencido')) {
        setConfirmando(false);
        enfocarEditar();
        alCambiar({ ...cuenta, correoPendiente: null });
        setResultado({ texto: error.message, tono: 'error' });
      } else {
        setResultado(resultadoDe(error));
      }
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  }

  async function cancelarCambio() {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    try {
      const nueva = await pedir<MiCuenta>('cuenta/correo/cancelar', { metodo: 'POST' });
      alCambiar(nueva);
      setConfirmando(false);
      enfocarEditar();
      avisar('Se canceló el cambio de correo. Sigue entrando con el de antes.');
    } catch (error) {
      setResultado(resultadoDe(error));
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  }

  return (
    <section aria-labelledby="t-datos" className={SECCION}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="t-datos" className={TITULO}>
            Mis datos
          </h2>
          <p className={AYUDA}>
            Con este correo entra al panel, y a él le llegan las alertas del gasto de la IA.
          </p>
        </div>
        <Boton ref={botonEditar} onClick={abrir}>
          Editar mis datos
        </Boton>
      </div>
      {/* Siempre montada (WCAG 4.1.3); mientras hay una ventana abierta, el mensaje va en ella. */}
      <RegionMensaje
        mensaje={editando || confirmando ? null : (resultado?.texto ?? null)}
        tono={resultado?.tono ?? 'error'}
      />
      {cuenta.correoPendiente ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-aviso-borde bg-aviso-fondo px-4 py-3 text-sm text-aviso-texto">
          <p className="min-w-0 flex-[1_1_280px] [overflow-wrap:anywhere]">
            Falta confirmar el correo nuevo, {cuenta.correoPendiente}: escriba el código que le
            enviamos. Mientras tanto, sigue entrando con {cuenta.correo}.
          </p>
          <Boton
            tamano="chico"
            onClick={() => {
              setCodigo('');
              setErrores({});
              setResultado(null);
              setConfirmando(true);
            }}
          >
            Escribir el código
          </Boton>
        </div>
      ) : null}
      <dl className="m-0 grid grid-cols-[minmax(150px,220px)_1fr] max-[520px]:grid-cols-1 max-[520px]:[&>dd]:border-t-0 max-[520px]:[&>dd]:pt-1 max-[520px]:[&>dt]:pb-0 [&>dd]:m-0 [&>dd]:border-t [&>dd]:border-arena [&>dd]:py-[13px] [&>dd]:text-[15px] [&>dd]:[overflow-wrap:anywhere] [&>dt]:border-t [&>dt]:border-arena [&>dt]:py-[13px] [&>dt]:text-sm [&>dt]:font-semibold [&>dt]:text-suave [&>:nth-child(-n+2)]:border-t-0 [&>:nth-child(-n+2)]:pt-0">
        <dt>Nombre</dt>
        <dd>{cuenta.nombre}</dd>
        <dt>Correo</dt>
        <dd>{cuenta.correo}</dd>
        <dt>Rol</dt>
        <dd>Administrador (el panel tiene un solo rol)</dd>
        <dt>Último ingreso</dt>
        <dd className="tabular-nums">
          {cuenta.ultimoIngreso ? fechaHoraComa(cuenta.ultimoIngreso) : 'Nunca'}
        </dd>
        <dt>Cuenta creada</dt>
        <dd className="tabular-nums">{fechaCorta(cuenta.creada)}</dd>
      </dl>

      <Dialogo
        abierto={editando}
        alCerrar={() => setEditando(false)}
        titulo="Editar mis datos"
        descripcion="Para guardar se le pedirá confirmar su identidad."
        icono="persona"
        alEnviar={(e) => void guardar(e)}
        ocupado={ocupado}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setEditando(false)}>
              Cancelar
            </Boton>
            <Boton type="submit" ocupado={ocupado} textoOcupado="Guardando…">
              Guardar mis datos
            </Boton>
          </>
        }
      >
        <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
        <Campo
          etiqueta="Nombre"
          name="nombre"
          autoComplete="name"
          required
          maxLength={MAX_NOMBRE_ADMIN}
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          error={errores.nombre ?? null}
          readOnly={ocupado}
        />
        <Campo
          etiqueta="Correo"
          name="correo"
          type="email"
          autoComplete="email"
          required
          maxLength={200}
          value={correo}
          onChange={(e) => setCorreo(e.target.value)}
          ayuda="Si lo cambia, le enviaremos un código a ese correo. Desde que lo confirme, entra al panel con el correo nuevo."
          error={errores.correo ?? null}
          readOnly={ocupado}
        />
      </Dialogo>

      <Dialogo
        abierto={confirmando}
        alCerrar={() => {
          setConfirmando(false);
          enfocarEditar();
        }}
        titulo="Confirme el correo nuevo"
        descripcion={
          <>
            Le enviamos un código de 6 dígitos a {cuenta.correoPendiente ?? 'su correo nuevo'}.
            Sirve 15 minutos.
          </>
        }
        icono="persona"
        alEnviar={(e) => void confirmar(e)}
        ocupado={ocupado}
        pie={
          <>
            <Boton variante="secundario" onClick={() => void cancelarCambio()}>
              No cambiar el correo
            </Boton>
            <Boton type="submit" ocupado={ocupado} textoOcupado="Confirmando…">
              Confirmar el correo
            </Boton>
          </>
        }
      >
        <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
        <Campo
          etiqueta="Código que llegó al correo nuevo"
          name="codigo"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          digitos
          value={codigo}
          onChange={(e) => setCodigo(soloDigitos(e.target.value))}
          error={errores.codigo ?? null}
          readOnly={ocupado}
        />
      </Dialogo>
    </section>
  );
}

/** Pestaña «Contraseña»: el formulario y «Una buena contraseña». */
function Contrasena({ avisar }: { avisar: Avisar }) {
  const { pedir } = useSesion();
  const campoActual = useRef<HTMLInputElement>(null);
  const campoNueva = useRef<HTMLInputElement>(null);
  const campoConfirmacion = useRef<HTMLInputElement>(null);
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [errores, setErrores] = useState<{
    actual?: string;
    nueva?: string;
    confirmacion?: string;
  }>({});
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    const nuevosErrores: typeof errores = {};
    if (actual.length === 0) nuevosErrores.actual = 'Escriba su contraseña actual.';
    if (largoContrasena(nueva) < MIN_CONTRASENA) {
      nuevosErrores.nueva = `Debe tener al menos ${MIN_CONTRASENA} caracteres.`;
    } else if (nueva === actual) {
      nuevosErrores.nueva = 'Debe ser distinta de la actual.';
    }
    if (confirmacion !== nueva) nuevosErrores.confirmacion = 'No coincide con la contraseña nueva.';
    setErrores(nuevosErrores);
    if (nuevosErrores.actual || nuevosErrores.nueva || nuevosErrores.confirmacion) {
      // El foco va al primer campo con error (WCAG 3.3.1).
      (nuevosErrores.actual
        ? campoActual
        : nuevosErrores.nueva
          ? campoNueva
          : campoConfirmacion
      ).current?.focus();
      return;
    }

    enviandoRef.current = true;
    setEnviando(true);
    setResultado(null);
    try {
      await pedir<void>('cuenta/contrasena', {
        cuerpo: { actual, nueva },
        accion: 'cambiar la contraseña',
      });
      setActual('');
      setNueva('');
      setConfirmacion('');
      avisar('Contraseña cambiada. Se cerraron sus sesiones en los demás equipos.');
    } catch (error) {
      if (esError(error, 'credenciales_invalidas')) {
        // Tras la reautenticación, la única causa es la contraseña actual errada. El mensaje
        // genérico de la API habla de correo y código, que aquí no se piden.
        setActual('');
        setErrores({ actual: MENSAJE_ACTUAL_ERRADA });
        campoActual.current?.focus();
      } else if (
        esError(error, 'contrasena_adivinable') ||
        esError(error, 'contrasena_filtrada') ||
        esError(error, 'contrasena_repetida')
      ) {
        // El problema es la contraseña nueva: el mensaje de la API va junto a ese campo.
        setErrores({ nueva: error.message });
        campoNueva.current?.focus();
      } else {
        setResultado(resultadoDe(error));
      }
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  return (
    <div className="flex flex-wrap items-start gap-[18px]">
      <form
        method="post"
        onSubmit={(e) => void enviar(e)}
        noValidate
        aria-labelledby="t-clave"
        className={`${SECCION} flex-[1_1_400px]`}
      >
        <h2 id="t-clave" className={TITULO}>
          Cambiar la contraseña
        </h2>
        <p className={AYUDA}>
          Al guardarla se le pedirá confirmar su identidad, y se cerrarán sus sesiones en los demás
          equipos. Si escribe mal la contraseña actual varias veces, la sesión se cierra por
          seguridad.
        </p>
        <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
        <Campo
          ref={campoActual}
          etiqueta="Contraseña actual"
          type="password"
          name="actual"
          autoComplete="current-password"
          required
          maxLength={MAX_CONTRASENA}
          error={errores.actual ?? null}
          value={actual}
          onChange={(e) => setActual(e.target.value)}
          readOnly={enviando}
        />
        <Campo
          ref={campoNueva}
          etiqueta="Contraseña nueva"
          type="password"
          name="nueva"
          autoComplete="new-password"
          required
          maxLength={MAX_CONTRASENA}
          ayuda={`De ${MIN_CONTRASENA} caracteres o más.`}
          error={errores.nueva ?? null}
          value={nueva}
          onChange={(e) => setNueva(e.target.value)}
          readOnly={enviando}
        />
        <Campo
          ref={campoConfirmacion}
          etiqueta="Repita la contraseña nueva"
          type="password"
          name="confirmacion"
          autoComplete="new-password"
          required
          maxLength={MAX_CONTRASENA}
          error={errores.confirmacion ?? null}
          value={confirmacion}
          onChange={(e) => setConfirmacion(e.target.value)}
          readOnly={enviando}
        />
        <div>
          <Boton type="submit" ocupado={enviando} textoOcupado="Guardando…">
            Cambiar la contraseña
          </Boton>
        </div>
      </form>
      <section
        aria-labelledby="t-buena"
        className={`${SECCION_BASE} flex-[1_1_280px] bg-arena-media`}
      >
        <h2 id="t-buena" className="text-[17px] leading-snug font-bold text-tinta">
          Una buena contraseña
        </h2>
        <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
          {[
            `Tiene ${MIN_CONTRASENA} caracteres o más. Una frase corta sirve.`,
            'No se apoya en su nombre ni en su correo.',
            'No aparece en filtraciones conocidas: el panel lo revisa al guardarla.',
            'No la usa en otro sitio.',
          ].map((regla) => (
            <li key={regla} className="flex items-start gap-2.5">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="mt-0.5 flex-none text-accion"
              >
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
              {regla}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Agrupa la clave de 4 en 4 para escribirla a mano sin perderse. */
const agrupar = (secreto: string) => (secreto.match(/.{1,4}/g) ?? []).join(' ');

/** «App autenticadora» y su ventana «Cambiar de app autenticadora». */
function AppAutenticadora({
  cuenta,
  alCambiar,
  avisar,
}: {
  cuenta: MiCuenta;
  alCambiar: (cuenta: MiCuenta) => void;
  avisar: Avisar;
}) {
  const { pedir } = useSesion();
  /** `sin-app`: pide la contraseña y un código de recuperación antes del QR. */
  const [abierta, setAbierta] = useState<null | 'con-app' | 'sin-app'>(null);
  const [nueva, setNueva] = useState<AppNueva | null>(null);
  const [codigo, setCodigo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [recuperacion, setRecuperacion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);

  async function ejecutar(accion: () => Promise<void>) {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    try {
      await accion();
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  }

  function cerrar() {
    setAbierta(null);
    setNueva(null);
    setCodigo('');
    setContrasena('');
    setRecuperacion('');
    setError(null);
  }

  function abrirConApp() {
    setResultado(null);
    void ejecutar(async () => {
      try {
        const datos = await pedir<AppNueva>('cuenta/app/nueva', {
          metodo: 'POST',
          accion: 'cambiar de app autenticadora',
        });
        setNueva(datos);
        setCodigo('');
        setError(null);
        setAbierta('con-app');
      } catch (e) {
        setResultado(resultadoDe(e));
      }
    });
  }

  function abrirSinApp() {
    setResultado(null);
    setNueva(null);
    setError(null);
    setAbierta('sin-app');
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void ejecutar(async () => {
      setError(null);
      try {
        if (!nueva) {
          // Sin la app: primero la contraseña y un código de recuperación.
          if (!contrasena || !recuperacion.trim()) {
            setError('Escriba su contraseña y uno de sus códigos de recuperación.');
            return;
          }
          const datos = await pedir<AppNueva>('cuenta/app/nueva-sin-app', {
            metodo: 'POST',
            cuerpo: { contrasena, codigo: recuperacion },
          });
          setContrasena('');
          setRecuperacion('');
          setNueva(datos);
          alCambiar({ ...cuenta, codigosRestantes: datos.codigosRestantes ?? 0 });
          // El campo enfocado desaparece con el paso nuevo: el foco va al código de la app nueva.
          requestAnimationFrame(() =>
            document.querySelector<HTMLElement>('dialog[open] input[name="codigo"]')?.focus(),
          );
          return;
        }
        if (codigo.length !== 6) {
          setError('Escriba los 6 dígitos que muestra la app nueva.');
          return;
        }
        const actualizada = await pedir<MiCuenta>('cuenta/app/activar', {
          metodo: 'POST',
          cuerpo: { codigo },
        });
        alCambiar(actualizada);
        cerrar();
        avisar(
          'La app nueva quedó activa. La anterior ya no sirve y se cerraron sus otras sesiones abiertas.',
        );
      } catch (e) {
        if (esError(e, 'credenciales_invalidas')) {
          setError(
            nueva
              ? 'El código no es correcto. Escriba el que muestra ahora la app nueva.'
              : 'La contraseña o el código de recuperación no son correctos. Si se equivoca varias veces, la sesión se cierra por seguridad.',
          );
        } else if (esError(e, 'sin_cambio_pendiente')) {
          setError('Pasaron más de 10 minutos. Cierre esta ventana y empiece de nuevo.');
        } else {
          setError(resultadoDe(e).texto);
        }
      }
    });
  }

  return (
    <section aria-labelledby="t-app" className={`${SECCION} flex-[1_1_400px]`}>
      <h2 id="t-app" className={TITULO}>
        App autenticadora
      </h2>
      <div className="flex items-center gap-3.5 rounded-xl border border-ok-borde bg-[#eaf6ef] px-4 py-3.5">
        <span
          aria-hidden="true"
          className="grid size-11 flex-none place-items-center rounded-full bg-accion text-white"
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3l7 3v6c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6l7-3z" />
            <path d="M8.5 12l2.5 2.5 4.5-5" />
          </svg>
        </span>
        <div className="flex flex-col gap-0.5">
          <b>Activa</b>
          <span className={`${AYUDA} tabular-nums`}>
            {cuenta.appConfigurada ? `Configurada el ${fechaCorta(cuenta.appConfigurada)}. ` : null}
            Cada ingreso le pide el código de 6 dígitos.
          </span>
        </div>
      </div>
      <p className={AYUDA}>
        Si cambió de celular o perdió la app, configure la app nueva aquí. La anterior deja de
        servir en cuanto confirme.
      </p>
      <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Boton
          variante="secundario"
          onClick={abrirConApp}
          ocupado={ocupado && abierta === null}
          textoOcupado="Preparando…"
        >
          Cambiar de app autenticadora
        </Boton>
        <Boton variante="enlace" onClick={abrirSinApp}>
          ¿Perdió la app? Use un código de recuperación
        </Boton>
      </div>

      <Dialogo
        abierto={abierta !== null}
        alCerrar={cerrar}
        titulo="Cambiar de app autenticadora"
        descripcion="La app anterior deja de servir cuando confirme el código."
        icono="celular"
        alEnviar={enviar}
        ocupado={ocupado}
        pie={
          <>
            <Boton variante="secundario" onClick={cerrar}>
              Cancelar
            </Boton>
            <Boton
              type="submit"
              ocupado={ocupado}
              textoOcupado={nueva ? 'Activando…' : 'Confirmando…'}
            >
              {nueva ? 'Activar la app nueva' : 'Continuar'}
            </Boton>
          </>
        }
      >
        <RegionMensaje mensaje={error} />
        {nueva ? (
          <ol className="m-0 flex list-none flex-col gap-3.5 p-0">
            <li className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="grid size-7 flex-none place-items-center rounded-full bg-lila font-bold text-indigo"
              >
                1
              </span>
              <div className="flex flex-wrap items-start gap-4">
                <div className="flex-[1_1_200px]">
                  <p>Abra la app autenticadora en el celular nuevo y escanee este código.</p>
                  <details className="mt-2 text-sm text-suave">
                    <summary className="cursor-pointer font-semibold text-marino">
                      ¿No puede escanearlo?
                    </summary>
                    <p className="mt-1">Escriba esta clave en la app (tipo «basada en tiempo»):</p>
                    <p className="mt-1 rounded-boton bg-arena-media px-3 py-2 font-mono text-[15px] break-all text-tinta">
                      {agrupar(nueva.secreto)}
                    </p>
                  </details>
                </div>
                <CodigoQr
                  texto={nueva.uri}
                  etiqueta="Código QR para la app autenticadora nueva"
                  className="size-[150px] rounded-[10px] border border-[#d9d0bc] bg-white p-2"
                />
              </div>
            </li>
            <li className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="grid size-7 flex-none place-items-center rounded-full bg-lila font-bold text-indigo"
              >
                2
              </span>
              <div className="flex-1">
                <Campo
                  etiqueta="Código de 6 dígitos que muestra la app nueva"
                  name="codigo"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  digitos
                  value={codigo}
                  onChange={(e) => setCodigo(soloDigitos(e.target.value))}
                  readOnly={ocupado}
                />
              </div>
            </li>
          </ol>
        ) : (
          <>
            <p className="text-sm text-suave">
              Sin la app, confirme su identidad con su contraseña y uno de sus códigos de
              recuperación. El código se gasta.
            </p>
            <Campo
              etiqueta="Contraseña"
              type="password"
              name="contrasena"
              autoComplete="current-password"
              maxLength={MAX_CONTRASENA}
              value={contrasena}
              onChange={(e) => setContrasena(e.target.value)}
              readOnly={ocupado}
            />
            <Campo
              etiqueta="Código de recuperación"
              name="recuperacion"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              centrado
              value={recuperacion}
              onChange={(e) => setRecuperacion(e.target.value)}
              readOnly={ocupado}
            />
          </>
        )}
      </Dialogo>
    </section>
  );
}

/** «Códigos de recuperación»: genera 10 nuevos y los muestra una sola vez. */
function CodigosNuevos({ avisar }: { avisar: Avisar }) {
  const { pedir } = useSesion();
  const [preguntando, setPreguntando] = useState(false);
  const [codigos, setCodigos] = useState<string[] | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [mensajeCopia, setMensajeCopia] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);

  // Mientras los códigos están en pantalla, salir de la página pide confirmación: no se
  // vuelven a mostrar.
  useEffect(() => {
    if (!codigos) return;
    const alSalir = (evento: BeforeUnloadEvent) => evento.preventDefault();
    window.addEventListener('beforeunload', alSalir);
    return () => window.removeEventListener('beforeunload', alSalir);
  }, [codigos]);

  async function generar() {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    setResultado(null);
    try {
      const respuesta = await pedir<RespuestaCodigos>('cuenta/codigos-recuperacion', {
        metodo: 'POST',
        accion: 'generar códigos de recuperación nuevos',
      });
      setPreguntando(false);
      setMensajeCopia(null);
      setCodigos(respuesta.codigosRecuperacion);
      avisar('Códigos nuevos guardados.');
    } catch (error) {
      setPreguntando(false);
      setResultado(resultadoDe(error));
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  }

  async function copiar() {
    if (!codigos) return;
    try {
      await navigator.clipboard.writeText(codigos.join('\n'));
      setMensajeCopia(
        'Códigos copiados. Péguelos en su gestor de contraseñas. Si usa el historial del portapapeles (Windows + V), bórrelos de ahí.',
      );
    } catch {
      setMensajeCopia('No se pudieron copiar. Escríbalos a mano.');
    }
  }

  return (
    <section aria-labelledby="t-codigos" className={`${SECCION} flex-[1_1_400px]`}>
      <h2 id="t-codigos" className={TITULO}>
        Códigos de recuperación
      </h2>
      <p className={AYUDA}>
        Sirven para entrar si no tiene la app autenticadora. Cada código sirve una sola vez. Al
        generar códigos nuevos, los anteriores dejan de servir. Se le pedirá confirmar su identidad.
      </p>
      <RegionMensaje mensaje={resultado?.texto ?? null} tono={resultado?.tono ?? 'error'} />
      {codigos ? (
        <>
          {/* role="list": Safari quita la semántica de lista cuando el estilo quita las viñetas. */}
          <ol
            role="list"
            aria-label="Códigos de recuperación nuevos"
            className="m-0 grid list-none grid-cols-1 gap-2 rounded-[10px] border border-dashed border-[#c9bfa6] bg-sol p-3.5 font-mono text-[15px] sm:grid-cols-2"
          >
            {codigos.map((codigo) => (
              <li key={codigo} className="[overflow-wrap:anywhere]">
                {codigo}
              </li>
            ))}
          </ol>
          <p className={AYUDA}>Guárdelos en un lugar seguro: no se vuelven a mostrar.</p>
          <div className="flex flex-wrap gap-2">
            <Boton variante="secundario" tamano="chico" onClick={() => void copiar()}>
              Copiar los códigos
            </Boton>
          </div>
          <RegionMensaje mensaje={mensajeCopia} tono="info" />
        </>
      ) : null}
      <div>
        <Boton
          variante="secundario"
          onClick={() => {
            setResultado(null);
            setPreguntando(true);
          }}
        >
          Generar 10 códigos nuevos
        </Boton>
      </div>
      <Dialogo
        abierto={preguntando}
        alCerrar={() => setPreguntando(false)}
        titulo="¿Generar códigos nuevos?"
        descripcion="Los códigos anteriores dejan de servir en cuanto se generen los nuevos."
        icono="llave"
        tamano="chico"
        ocupado={ocupado}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setPreguntando(false)}>
              Cancelar
            </Boton>
            <Boton onClick={() => void generar()} ocupado={ocupado} textoOcupado="Generando…">
              Sí, generar códigos nuevos
            </Boton>
          </>
        }
      />
    </section>
  );
}

/** Pestaña «Sesiones abiertas»: la lista, «Cerrar» por sesión y «Cerrar en todos los equipos». */
function SesionesAbiertas({ avisar }: { avisar: Avisar }) {
  const { pedir, salir } = useSesion();
  const consulta = useConsulta<{ sesiones: SesionAbierta[] }>('cuenta/sesiones');
  const sesiones = consulta.datos?.sesiones ?? null;
  const { recargar } = consulta;
  const titulo = useRef<HTMLHeadingElement>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [cerrando, setCerrando] = useState<string | null>(null);
  const [preguntando, setPreguntando] = useState(false);
  const [cerrandoTodas, setCerrandoTodas] = useState(false);
  const enCurso = useRef(false);

  async function cerrar(sesion: SesionAbierta) {
    if (enCurso.current) return;
    enCurso.current = true;
    setCerrando(sesion.id);
    setResultado(null);
    let cerrada = false;
    try {
      await pedir<void>(`cuenta/sesiones/${encodeURIComponent(sesion.id)}/cerrar`, {
        metodo: 'POST',
        accion: 'cerrar la sesión de otro equipo',
      });
      cerrada = true;
      avisar('Sesión cerrada.');
    } catch (error) {
      setResultado(resultadoDe(error));
    } finally {
      enCurso.current = false;
      setCerrando(null);
      // El botón desaparece con la fila: el foco vuelve al título de la sección. Si la sesión
      // sigue (canceló la confirmación o hubo un error), el foco se queda en su botón.
      if (cerrada) titulo.current?.focus();
      // La reautenticación rota la sesión actual: la lista se pide de nuevo.
      recargar();
    }
  }

  async function cerrarTodas() {
    if (enCurso.current) return;
    enCurso.current = true;
    setCerrandoTodas(true);
    try {
      await salir(true);
      // Sale del panel: el botón queda ocupado hasta que cargue el ingreso.
    } catch (error) {
      setPreguntando(false);
      setResultado(resultadoDe(error));
      enCurso.current = false;
      setCerrandoTodas(false);
    }
  }

  return (
    <section aria-labelledby="t-sesiones" className={SECCION}>
      <h2
        ref={titulo}
        id="t-sesiones"
        tabIndex={-1}
        className={`${TITULO} rounded-sm focus:outline-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-indigo`}
      >
        Sesiones abiertas
      </h2>
      <p className={AYUDA}>
        Equipos donde entró a su cuenta y que siguen activos. Una sesión se cierra sola tras un rato
        sin uso o al llegar a su duración máxima (se fijan en Configuración, Seguridad del panel).
        Si no reconoce una, ciérrela y cambie la contraseña. Se le pedirá confirmar su identidad.
      </p>
      <RegionMensaje
        mensaje={resultado?.texto ?? consulta.error}
        tono={resultado?.tono ?? 'error'}
      />
      {sesiones === null ? (
        consulta.error ? null : (
          <p role="status" className={AYUDA}>
            Cargando las sesiones…
          </p>
        )
      ) : (
        <ul className="m-0 list-none p-0">
          {sesiones.map((sesion) => {
            const navegador = describirNavegador(sesion.navegador);
            return (
              <li
                key={sesion.id}
                className="flex flex-wrap items-start justify-between gap-3 border-t border-filete py-3.5 first:border-t-0 first:pt-0"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <b>
                    {navegador}
                    {sesion.actual ? (
                      <span className="ml-1.5 align-middle">
                        <Etiqueta tono="bien">Este equipo</Etiqueta>
                      </span>
                    ) : null}
                    {sesion.segundoFactor ? null : (
                      <span className="ml-1.5 align-middle">
                        <Etiqueta tono="alerta">Sin el código de la app</Etiqueta>
                      </span>
                    )}
                  </b>
                  <span className={`${AYUDA} tabular-nums`}>
                    IP {sesion.ip} · entró el {fechaHoraComa(sesion.inicio)} · último uso el{' '}
                    {fechaHoraComa(sesion.ultimoUso)}
                  </span>
                  {sesion.segundoFactor ? null : (
                    <span className="text-sm">
                      Alguien escribió su contraseña y no ha puesto el código. Si no fue usted,
                      ciérrela y cambie la contraseña.
                    </span>
                  )}
                </div>
                {sesion.actual ? null : (
                  <Boton
                    variante="secundario"
                    tamano="chico"
                    onClick={() => void cerrar(sesion)}
                    ocupado={cerrando === sesion.id}
                    // Mientras se cierra una, las demás no responden (el clic se ignora en cerrar()).
                    aria-disabled={cerrando !== null || undefined}
                    textoOcupado="Cerrando…"
                    aria-label={`Cerrar la sesión de ${navegador}, IP ${sesion.ip}`}
                  >
                    Cerrar
                  </Boton>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div>
        <Boton
          variante="secundario"
          onClick={() => {
            setResultado(null);
            setPreguntando(true);
          }}
        >
          Cerrar la sesión en todos los equipos
        </Boton>
      </div>
      <Dialogo
        abierto={preguntando}
        alCerrar={() => setPreguntando(false)}
        titulo="¿Cerrar la sesión en todos los equipos?"
        descripcion="Tendrá que volver a entrar aquí también."
        icono="alerta"
        peligro
        tamano="chico"
        ocupado={cerrandoTodas}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setPreguntando(false)}>
              Cancelar
            </Boton>
            <Boton
              variante="peligro"
              onClick={() => void cerrarTodas()}
              ocupado={cerrandoTodas}
              textoOcupado="Cerrando…"
            >
              Sí, cerrar todas
            </Boton>
          </>
        }
      />
    </section>
  );
}

export default function PaginaCuenta() {
  const sesion = useSesion();
  const consulta = useConsulta<MiCuenta>('cuenta');
  const cuenta = consulta.datos;
  const { actualizar } = consulta;
  const [pestana, setPestana] = useState<Pestana>('datos');
  const [mensaje, setMensaje] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-[18px]">
      <h1 className="text-[28px] leading-tight font-bold text-indigo">Mi cuenta</h1>
      <Perfil nombre={cuenta?.nombre ?? sesion.nombre} correo={cuenta?.correo ?? sesion.correo} />
      <RegionMensaje mensaje={mensaje} tono="exito" />
      <Pestanas
        etiqueta="Secciones de mi cuenta"
        pestanas={PESTANAS}
        actual={pestana}
        alCambiar={(clave) => {
          setPestana(clave);
          setMensaje(null);
        }}
      >
        {/* Las cuatro quedan montadas: cambiar de pestaña no borra lo escrito ni los códigos nuevos. */}
        <div hidden={pestana !== 'datos'}>
          {cuenta ? (
            <MisDatos cuenta={cuenta} alCambiar={(c) => actualizar(() => c)} avisar={setMensaje} />
          ) : (
            <>
              <RegionMensaje mensaje={consulta.error} />
              {consulta.error ? null : <p className={AYUDA}>Cargando sus datos…</p>}
            </>
          )}
        </div>
        <div hidden={pestana !== 'clave'}>
          <Contrasena avisar={setMensaje} />
        </div>
        <div hidden={pestana !== 'dos'}>
          <div className="flex flex-wrap items-start gap-[18px]">
            {cuenta ? (
              <AppAutenticadora
                cuenta={cuenta}
                alCambiar={(c) => actualizar(() => c)}
                avisar={setMensaje}
              />
            ) : null}
            <CodigosNuevos avisar={setMensaje} />
          </div>
        </div>
        <div hidden={pestana !== 'sesiones'}>
          <SesionesAbiertas avisar={setMensaje} />
        </div>
      </Pestanas>
    </div>
  );
}
