'use client';

import { VIGENCIA_ENLACE_RECUPERACION_MIN } from '@interoffice/shared';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Contacto } from '../componentes/contacto';
import { type AccionTurnstile, type EstadoTurnstile, Turnstile } from '../componentes/turnstile';
import {
  Boton,
  Campo,
  Casilla,
  FOCO,
  Opciones,
  RegionMensaje,
  Selector,
  Tarjeta,
} from '../componentes/ui';
import { ErrorApi, esError, mensajeDe, pedirApi } from '../lib/api';
import {
  AYUDA_CONTRASENA_NUEVA,
  DOCUMENTOS_POR_TIPO,
  type Errores,
  LARGO_MAXIMO_NOMBRE,
  NOMBRES_DOCUMENTO,
  NOMBRES_TIPO,
  revisarContrasena,
  revisarContrasenaNueva,
  revisarDocumento,
  revisarRegistro,
  RUTA_ASESOR,
  separarNitConDv,
  type TipoCliente,
  type TipoDocumento,
} from '../lib/identificacion';
import {
  type Accion,
  accionAnteError,
  type Envio,
  type Mensaje,
  type Paso,
  pasoInicial,
  pasoSiguiente,
  pasoTrasRecuperar,
} from '../lib/pasos';
import { contarVisita } from '../lib/datos-tablero';
import { AVISO_FIN_SESION, olvidarFinSesion, tomarAvisoFinSesion } from '../lib/fin-sesion';
import { avisarCambioSesion, type EstadoIdentificacion, leerSesion } from '../lib/sesion';
import { TextoAutorizacion } from '../componentes/autorizacion';
import {
  AUTORIZACION_DATOS,
  resumenAutorizacion,
  SEGUIMIENTO_COMERCIAL,
  TEXTO_CAMBIO,
} from '../lib/textos';
import { useTextosLegales } from '../lib/textos-legales';

/** Lo que se anuncia mientras se envía (el botón cambia de texto, pero eso no se lee solo). */
const TEXTO_ENVIANDO: Record<Envio, string> = {
  identificar: 'Consultando su documento…',
  contrasena: 'Revisando la contraseña…',
  crear: 'Guardando su contraseña…',
  registro: 'Registrando sus datos…',
  recuperar: 'Enviando el enlace…',
};

/** Los pasos con formulario y verificación de Cloudflare. */
type PasoConFormulario = Exclude<Paso['tipo'], 'cargando' | 'enlaceEnviado'>;

/** La verificación de Cloudflare que pide cada paso: la API exige la acción que corresponde. */
const ACCION_TURNSTILE: Record<PasoConFormulario, AccionTurnstile> = {
  identificar: 'identificar',
  contrasena: 'contrasena',
  crear: 'contrasena',
  registro: 'registro',
  recuperar: 'recuperar',
};

/** Cuánto sirve el enlace del correo (ADR-038, context/12 B92): el mismo valor que usa la API. */
const MINUTOS_ENLACE = VIGENCIA_ENLACE_RECUPERACION_MIN;

/** Estados de la verificación que piden algo a la persona: solo estos se anuncian. */
const PROBLEMAS_TURNSTILE: ReadonlySet<EstadoTurnstile> = new Set([
  'vencido',
  'error',
  'sin_cargar',
]);

const TEXTO_TURNSTILE: Record<EstadoTurnstile, string> = {
  pendiente: 'Comprobando que no es un robot…',
  listo: 'Verificación lista.',
  vencido: 'La verificación venció y se está renovando. Si no se renueva, recargue la página.',
  error: 'La verificación falló. Recargue la página e intente de nuevo.',
  sin_cargar:
    'No cargó la verificación. Revise su conexión o desactive el bloqueador de contenido y recargue la página.',
};

/** El título de cada paso: también va en la pestaña (WCAG 2.4.2). */
function tituloDe(paso: Exclude<Paso, { tipo: 'cargando' }>): string {
  switch (paso.tipo) {
    case 'identificar':
      return 'Le damos la bienvenida';
    case 'contrasena':
      return 'Escriba su contraseña';
    case 'crear':
      return 'Cree su contraseña';
    case 'registro':
      return paso.origen === 'nuevo' ? 'Cree su cuenta' : 'Regístrese para continuar';
    case 'recuperar':
      return 'Recupere su contraseña';
    case 'enlaceEnviado':
      return 'Revise su correo';
  }
}

const CORREGIR_DOCUMENTO = 'Use «Cambiar el documento» para corregirlo.';

const ORDEN_CAMPOS: readonly (keyof Errores)[] = [
  'documento',
  'dv',
  'nombre',
  'correo',
  'contrasena',
  'confirmacion',
  'autorizaDatos',
];

/** Valor de un campo del formulario enviado: cubre el autocompletado que no avisa a React. */
function valorDe(evento: FormEvent<HTMLFormElement>, nombre: string): string | null {
  const valor = new FormData(evento.currentTarget).get(nombre);
  return typeof valor === 'string' ? valor : null;
}

/**
 * Entrada del cliente (tarea 6.1, ADR-010; contraseña, ADR-036, context/12 B88): documento →
 * contraseña, o crearla la primera vez, o registro si no está. La lista la decide la API y queda
 * atada a la sesión en el servidor: la web nunca la conoce ni la envía.
 */
export function Acceso({ claveSitio }: { claveSitio: string }) {
  const router = useRouter();
  const titulo = useRef<HTMLHeadingElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const enviandoRef = useRef(false);
  /** Ya se entró: los botones quedan ocupados hasta que cargue el asesor. */
  const navegando = useRef(false);
  const idExplicacion = useId();
  const idMotivoRegistro = useId();

  const [paso, setPaso] = useState<Paso>({ tipo: 'cargando' });
  /** Qué se está enviando, o `null`. */
  const [envio, setEnvio] = useState<Envio | null>(null);
  const enviando = envio !== null;
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [errores, setErrores] = useState<Errores>({});

  const [tipo, setTipo] = useState<TipoCliente>('PERSONA_NATURAL');
  const [tipoDoc, setTipoDoc] = useState<TipoDocumento>('CC');
  const [documento, setDocumento] = useState('');
  const [dv, setDv] = useState('');
  const [nombre, setNombre] = useState('');
  const [correo, setCorreo] = useState('');
  const [autoriza, setAutoriza] = useState(false);
  const [seguimiento, setSeguimiento] = useState(false);
  const [contrasena, setContrasena] = useState('');
  const [confirmacion, setConfirmacion] = useState('');

  const [token, setToken] = useState<string | null>(null);
  const [estadoTurnstile, setEstadoTurnstile] = useState<EstadoTurnstile>('pendiente');
  const [reinicioTurnstile, setReinicioTurnstile] = useState(0);

  // Al cargar: quien ya tiene sesión sigue al asesor; los demás escriben su documento, o piden
  // el enlace si llegan con «#recuperar» (desde un enlace vencido, ADR-038).
  useEffect(() => {
    // Una visita a la entrada por pestaña, para el tablero (ADR-043): sin cookies ni datos.
    contarVisita();
    const control = new AbortController();
    leerSesion(control.signal)
      .then((sesion) => {
        const accion = pasoInicial(sesion);
        // Se lee siempre, aquí y si falla la lectura, para que no quede guardado y aparezca otro
        // día. No antes de leer la sesión: en desarrollo el efecto corre dos veces.
        const finSesion = tomarAvisoFinSesion();
        if (accion.tipo === 'entrar') {
          // La sesión no se creó en esta pestaña después del aviso (otra persona pudo
          // identificarse en otra): lo que se escribía antes no pasa a esta sesión.
          olvidarFinSesion();
          navegando.current = true;
          router.replace(RUTA_ASESOR);
        } else if (accion.tipo === 'ir') {
          const recuperar = window.location.hash === '#recuperar';
          if (recuperar) {
            window.history.replaceState(null, '', window.location.pathname);
          }
          setPaso(recuperar ? { tipo: 'recuperar' } : accion.paso);
          // La sesión terminó mientras usaba el asesor: se dice por qué volvió aquí (WCAG 2.2.1).
          if (finSesion) setMensaje({ texto: AVISO_FIN_SESION, tono: 'info' });
        } else {
          setPaso({ tipo: 'identificar' });
          if (accion.tipo === 'mensaje') setMensaje(accion.mensaje);
        }
      })
      .catch((error: unknown) => {
        if (control.signal.aborted) return;
        tomarAvisoFinSesion();
        // La región del mensaje ya está montada (también mientras carga): se anuncia.
        setPaso({ tipo: 'identificar' });
        setMensaje({ texto: mensajeDe(error), tono: 'error' });
      });
    return () => control.abort();
  }, [router]);

  // El título de la pestaña dice en qué paso va (WCAG 2.4.2).
  const textoTitulo = paso.tipo === 'cargando' ? null : tituloDe(paso);
  useEffect(() => {
    if (textoTitulo) document.title = `${textoTitulo} · Asesor Interoffice`;
  }, [textoTitulo]);

  // Al cambiar de paso, el foco va al título: el lector de pantalla anuncia dónde está.
  const tipoPaso = paso.tipo;
  // Los textos que se van a aceptar: los que rigen al abrir el registro (ADR-051).
  const { textos: textosLegales, recargar: recargarTextos } = useTextosLegales(
    tipoPaso === 'registro',
  );
  const legales = textosLegales.estado === 'listo' ? textosLegales.textos : null;
  const primerPaso = useRef(true);
  useEffect(() => {
    if (tipoPaso === 'cargando') return;
    if (primerPaso.current) {
      primerPaso.current = false;
      return;
    }
    titulo.current?.focus();
  }, [tipoPaso]);

  /** Evita el doble envío: la API cuenta cada intento, también el repetido. */
  async function conEnvio(que: Envio, tarea: () => Promise<void>) {
    if (enviandoRef.current || navegando.current) return;
    enviandoRef.current = true;
    setEnvio(que);
    setMensaje(null);
    try {
      await tarea();
    } finally {
      if (!navegando.current) {
        enviandoRef.current = false;
        setEnvio(null);
      }
    }
  }

  /**
   * Muestra los errores por campo y lleva el foco al primero (WCAG 3.3.1). Con varios, un
   * resumen arriba dice cuántos hay.
   */
  function marcarErrores(nuevos: Errores) {
    setErrores(nuevos);
    const conError = ORDEN_CAMPOS.filter((campo) => nuevos[campo]);
    if (conError.length > 1) {
      setMensaje({ texto: `Revise los ${conError.length} campos marcados.`, tono: 'error' });
    }
    if (conError.length === 0) return;
    // Después de pintar el error, para que el lector lo lea con el campo.
    requestAnimationFrame(() => {
      const campo = conError
        .map((nombre) => formulario.current?.querySelector<HTMLElement>(`[name="${nombre}"]`))
        .find((elemento) => elemento);
      if (campo) campo.focus();
      // El registro no muestra el documento: su error se anuncia arriba.
      else setMensaje({ texto: `${nuevos[conError[0]!]} ${CORREGIR_DOCUMENTO}`, tono: 'error' });
    });
  }

  /** Las contraseñas no pasan de un paso a otro. */
  function borrarContrasenas() {
    setContrasena('');
    setConfirmacion('');
  }

  function irA(siguiente: Paso, aviso: Mensaje | null = null) {
    borrarContrasenas();
    setErrores({});
    setMensaje(aviso);
    setPaso(siguiente);
  }

  /** Borra el error de un campo al corregirlo. */
  function limpiar(campo: keyof Errores) {
    setErrores((actuales) => {
      if (!actuales[campo]) return actuales;
      const resto = { ...actuales };
      delete resto[campo];
      return resto;
    });
  }

  /** Aplica lo que decidió `lib/pasos.ts` para una respuesta o un error. */
  function aplicar(accion: Accion) {
    switch (accion.tipo) {
      case 'entrar':
        navegando.current = true;
        // Se acaba de abrir otra sesión: las otras pestañas no deben quedar con la anterior.
        avisarCambioSesion();
        router.replace(RUTA_ASESOR);
        return;
      case 'ir':
        // Con NIT lo más común es una empresa; con cédula, siempre una persona.
        if (accion.paso.tipo === 'registro') tipoSegunDocumento(tipoDoc);
        irA(accion.paso, accion.aviso);
        return;
      case 'campos':
        if (accion.borrarContrasena) borrarContrasenas();
        marcarErrores(accion.errores);
        return;
      case 'mensaje':
        if (accion.borrarContrasena) borrarContrasenas();
        setMensaje(accion.mensaje);
    }
  }

  /** Envía a la API y sigue según la respuesta. */
  function enviar(
    que: Envio,
    pedido: () => Promise<EstadoIdentificacion>,
    alTerminar?: () => void,
  ) {
    void conEnvio(que, async () => {
      try {
        aplicar(pasoSiguiente(await pedido()));
      } catch (error) {
        aplicar(accionAnteError(error, que));
      } finally {
        alTerminar?.();
      }
    });
  }

  /**
   * Un token de Turnstile sirve una vez: se suelta al usarlo (un doble clic no lo reenvía) y
   * tras cada intento el widget pide otro.
   */
  function tokenParaEnviar(): string | null {
    if (token) {
      setToken(null);
      return token;
    }
    setMensaje({
      texto:
        estadoTurnstile === 'pendiente'
          ? 'Espere a que termine la verificación de seguridad y envíe de nuevo.'
          : TEXTO_TURNSTILE[estadoTurnstile],
      tono: 'error',
    });
    return null;
  }

  function enviarIdentificacion(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    // Para identificarse basta el documento: quién compra se pregunta solo al registrarse.
    const datos = {
      tipo: 'PERSONA_NATURAL' as const,
      tipoDoc,
      documento: valorDe(evento, 'documento') ?? documento,
      dv: valorDe(evento, 'dv') ?? dv,
    };
    const revisado = revisarDocumento(datos);
    if (!revisado.ok) {
      marcarErrores(revisado.errores);
      return;
    }
    setErrores({});
    const turnstile = tokenParaEnviar();
    if (!turnstile) return;
    enviar(
      'identificar',
      () => pedirApi('identificar', { cuerpo: { ...revisado.documento, turnstile } }),
      () => setReinicioTurnstile((n) => n + 1),
    );
  }

  function enviarRegistro(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const revisado = revisarRegistro(
      {
        tipo,
        tipoDoc,
        documento: valorDe(evento, 'documento') ?? documento,
        dv: valorDe(evento, 'dv') ?? dv,
        nombre: valorDe(evento, 'nombre') ?? nombre,
        correo: valorDe(evento, 'correo') ?? correo,
        contrasena: valorDe(evento, 'contrasena') ?? contrasena,
        confirmacion: valorDe(evento, 'confirmacion') ?? confirmacion,
        autorizaDatos: autoriza,
        aceptaSeguimiento: seguimiento,
      },
      legales && {
        autorizacion: legales.autorizacion.version,
        seguimiento: legales.seguimiento.version,
      },
    );
    if (!revisado.ok) {
      marcarErrores(revisado.errores);
      return;
    }
    setErrores({});
    const turnstile = tokenParaEnviar();
    if (!turnstile) return;
    enviar(
      'registro',
      async () => {
        try {
          return await pedirApi('registro', { cuerpo: { ...revisado.registro, turnstile } });
        } catch (fallo) {
          if (!esError(fallo, 'autorizacion_desactualizada')) throw fallo;
          // El panel publicó otro texto con la página abierta: se trae y se vuelve a aceptar.
          setAutoriza(false);
          setSeguimiento(false);
          recargarTextos();
          throw new ErrorApi(409, 'autorizacion_desactualizada', TEXTO_CAMBIO);
        }
      },
      () => setReinicioTurnstile((n) => n + 1),
    );
  }

  /**
   * El documento ya consultado, para entrar o crear la contraseña. Si cambió algo raro (no
   * debería), se vuelve a pedir.
   */
  function documentoConsultado() {
    const revisado = revisarDocumento({ tipo: 'PERSONA_NATURAL', tipoDoc, documento, dv });
    if (revisado.ok) return revisado.documento;
    irA({ tipo: 'identificar' });
    return null;
  }

  function enviarContrasena(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const escrita = valorDe(evento, 'contrasena') ?? contrasena;
    const problemas = revisarContrasena(escrita);
    if (Object.keys(problemas).length > 0) {
      marcarErrores(problemas);
      return;
    }
    setErrores({});
    const doc = documentoConsultado();
    if (!doc) return;
    const turnstile = tokenParaEnviar();
    if (!turnstile) return;
    enviar(
      'contrasena',
      () => pedirApi('ingresar', { cuerpo: { ...doc, contrasena: escrita, turnstile } }),
      () => setReinicioTurnstile((n) => n + 1),
    );
  }

  function enviarContrasenaNueva(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const nueva = {
      contrasena: valorDe(evento, 'contrasena') ?? contrasena,
      confirmacion: valorDe(evento, 'confirmacion') ?? confirmacion,
    };
    const problemas = revisarContrasenaNueva(nueva);
    if (Object.keys(problemas).length > 0) {
      marcarErrores(problemas);
      return;
    }
    setErrores({});
    const doc = documentoConsultado();
    if (!doc) return;
    const turnstile = tokenParaEnviar();
    if (!turnstile) return;
    enviar(
      'crear',
      () => pedirApi('contrasena', { cuerpo: { ...doc, contrasena: nueva.contrasena, turnstile } }),
      () => setReinicioTurnstile((n) => n + 1),
    );
  }

  /** Vuelve a empezar con otro documento. Aún no hay sesión: no hay nada que cerrar. */
  function usarOtroDocumento() {
    if (!enviando) irA({ tipo: 'identificar' });
  }

  /** Con NIT lo más común es una empresa; con cédula, siempre una persona. */
  function tipoSegunDocumento(doc: TipoDocumento) {
    setTipo(doc === 'NIT' ? 'EMPRESA' : 'PERSONA_NATURAL');
  }

  /** «Crear una cuenta»: el registro con el documento a la vista, con lo que ya escribió. */
  function crearCuenta() {
    if (enviando) return;
    tipoSegunDocumento(tipoDoc);
    irA({ tipo: 'registro', origen: 'nuevo' });
  }

  /** «¿Olvidó su contraseña?»: pide el enlace con el documento que ya escribió. */
  function irARecuperar() {
    if (!enviando) irA({ tipo: 'recuperar' });
  }

  function enviarRecuperacion(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const revisado = revisarDocumento({
      tipo: 'PERSONA_NATURAL',
      tipoDoc,
      documento: valorDe(evento, 'documento') ?? documento,
      dv: valorDe(evento, 'dv') ?? dv,
    });
    if (!revisado.ok) {
      marcarErrores(revisado.errores);
      return;
    }
    setErrores({});
    const turnstile = tokenParaEnviar();
    if (!turnstile) return;
    void conEnvio('recuperar', async () => {
      try {
        await pedirApi('recuperar', { cuerpo: { ...revisado.documento, turnstile } });
        aplicar(pasoTrasRecuperar());
      } catch (error) {
        aplicar(accionAnteError(error, 'recuperar'));
      } finally {
        setReinicioTurnstile((n) => n + 1);
      }
    });
  }

  function cambiarTipo(nuevo: TipoCliente) {
    setTipo(nuevo);
    const permitidos = DOCUMENTOS_POR_TIPO[nuevo];
    if (!permitidos.includes(tipoDoc)) setTipoDoc(permitidos[0] ?? 'NIT');
    setErrores({});
  }

  /** El documento como lo escribió, para nombrarlo en el registro. */
  const documentoEscrito =
    tipoDoc === 'NIT' && dv.trim() ? `${documento.trim()}-${dv.trim()}` : `${documento.trim()}`;

  const camposDocumento = (
    <>
      <Selector
        etiqueta="Tipo de documento"
        name="tipoDoc"
        valor={tipoDoc}
        opciones={DOCUMENTOS_POR_TIPO.PERSONA_NATURAL.map((t) => [t, NOMBRES_DOCUMENTO[t]])}
        alCambiar={(nuevo) => {
          setTipoDoc(nuevo);
          // En el registro, quién compra sigue al documento (una cédula nunca es una empresa).
          if (paso.tipo === 'registro') tipoSegunDocumento(nuevo);
          setErrores({});
        }}
        bloqueado={enviando}
      />
      {/* En pantallas angostas, el DV va debajo: así su ayuda y su error se leen enteros. */}
      <div className="flex flex-col gap-5 sm:flex-row sm:gap-3">
        <div className="min-w-0 flex-1">
          <Campo
            etiqueta={tipoDoc === 'NIT' ? 'NIT (sin el DV)' : 'Número de documento'}
            name="documento"
            inputMode="numeric"
            // El documento hace de usuario: así el gestor de contraseñas los guarda juntos.
            autoComplete="username"
            spellCheck={false}
            maxLength={40}
            aria-required
            value={documento}
            onChange={(e) => {
              // Un NIT pegado con su DV ("900.123.456-7") se reparte en los dos campos.
              const separado = tipoDoc === 'NIT' ? separarNitConDv(e.target.value) : null;
              if (separado) {
                setDocumento(separado.documento);
                setDv(separado.dv);
                limpiar('dv');
              } else setDocumento(e.target.value);
              limpiar('documento');
            }}
            readOnly={enviando}
            error={errores.documento ?? null}
            ayuda="Solo números, sin puntos ni guiones."
          />
        </div>
        {tipoDoc === 'NIT' ? (
          <div className="sm:w-32 sm:shrink-0">
            <Campo
              etiqueta="DV"
              name="dv"
              inputMode="numeric"
              autoComplete="off"
              maxLength={1}
              aria-required
              value={dv}
              onChange={(e) => {
                setDv(e.target.value);
                limpiar('dv');
              }}
              readOnly={enviando}
              error={errores.dv ?? null}
              ayuda="Dígito de verificación"
            />
          </div>
        ) : null}
      </div>
    </>
  );

  /** El documento escondido para el gestor de contraseñas, en los pasos que no lo muestran. */
  const usuarioOculto = (
    <input
      type="text"
      name="usuario"
      autoComplete="username"
      value={documentoEscrito}
      readOnly
      hidden
    />
  );

  const camposContrasenaNueva = (
    <>
      <Campo
        etiqueta="Contraseña"
        name="contrasena"
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        aria-required
        value={contrasena}
        onChange={(e) => {
          setContrasena(e.target.value);
          limpiar('contrasena');
        }}
        readOnly={enviando}
        error={errores.contrasena ?? null}
        ayuda={AYUDA_CONTRASENA_NUEVA}
      />
      <Campo
        etiqueta="Repita la contraseña"
        name="confirmacion"
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        aria-required
        value={confirmacion}
        onChange={(e) => {
          setConfirmacion(e.target.value);
          limpiar('confirmacion');
        }}
        readOnly={enviando}
        error={errores.confirmacion ?? null}
      />
    </>
  );

  const botonCambiarDocumento = (
    <Boton variante="suave" ancho aria-disabled={enviando || undefined} onClick={usarOtroDocumento}>
      Cambiar el documento
    </Boton>
  );

  const problemaTurnstile = PROBLEMAS_TURNSTILE.has(estadoTurnstile);
  const verificacion = (accion: AccionTurnstile) => (
    <div className="flex flex-col gap-2">
      <Turnstile
        // Una clave por acción: al pasar al registro se monta otro widget con su acción.
        key={accion}
        claveSitio={claveSitio}
        accion={accion}
        alCambiar={setToken}
        alEstado={setEstadoTurnstile}
        reinicio={reinicioTurnstile}
      />
      <div
        className={`flex items-center gap-2.5 rounded-boton border bg-[#fafaf7] px-3 py-2.5 text-sm ${
          problemaTurnstile ? 'border-error-borde' : 'border-filete'
        }`}
      >
        <IconoVerificacion estado={estadoTurnstile} />
        <div className="min-w-0 flex-1">
          {/* Solo se anuncian los problemas: «Comprobando…» y «lista» no interrumpen. */}
          <p className="text-tinta">
            {problemaTurnstile ? null : TEXTO_TURNSTILE[estadoTurnstile]}
          </p>
          <p className="font-medium text-error" role="status">
            {problemaTurnstile ? TEXTO_TURNSTILE[estadoTurnstile] : null}
          </p>
        </div>
        <span className="shrink-0 text-xs text-suave">Cloudflare</span>
      </div>
    </div>
  );

  return (
    // En el celular el formulario va directo sobre el fondo, sin tarjeta (diseño aprobado).
    <Tarjeta className="flex flex-col gap-5 max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none">
      <div>
        {paso.tipo === 'cargando' ? (
          <p className="text-suave">Cargando…</p>
        ) : (
          <h2
            ref={titulo}
            tabIndex={-1}
            // El foco va al título al cambiar de paso: el lector dice también de qué se trata.
            aria-describedby={
              paso.tipo === 'registro'
                ? idMotivoRegistro
                : paso.tipo === 'identificar'
                  ? undefined
                  : idExplicacion
            }
            className={`rounded-sm text-[1.3125rem] leading-tight font-bold text-indigo sm:text-[1.625rem] ${FOCO}`}
          >
            {textoTitulo}
          </h2>
        )}

        {/* Montada desde que carga: un error de la carga inicial también se anuncia. */}
        <RegionMensaje
          className="has-[>div>*]:mt-4"
          mensaje={mensaje?.texto ?? null}
          tono={mensaje?.tono ?? 'error'}
        />
        <p role="status" className="sr-only">
          {envio ? TEXTO_ENVIANDO[envio] : null}
        </p>
      </div>

      {paso.tipo === 'identificar' ? (
        <form
          ref={formulario}
          noValidate
          onSubmit={enviarIdentificacion}
          className="flex flex-col gap-5"
        >
          <p className="text-suave">
            Ingrese con su cédula o NIT para consultar el catálogo y hablar con Offi, su asesor
            virtual.
          </p>
          {camposDocumento}
          {verificacion(ACCION_TURNSTILE.identificar)}
          <Boton type="submit" ancho grande ocupado={enviando} textoOcupado="Consultando…">
            Iniciar sesión
          </Boton>
          {/* Crear una cuenta, a la vista junto a iniciar sesión (context/12 B92). */}
          <div className="flex flex-col gap-2 border-t border-filete pt-5">
            <p className="text-center text-sm text-suave">¿Aún no tiene cuenta?</p>
            <Boton
              variante="secundario"
              ancho
              aria-disabled={enviando || undefined}
              onClick={crearCuenta}
            >
              Crear una cuenta
            </Boton>
          </div>
          <AyudaEntrada alRecuperar={irARecuperar} />
        </form>
      ) : null}

      {paso.tipo === 'registro' ? (
        <form ref={formulario} noValidate onSubmit={enviarRegistro} className="flex flex-col gap-5">
          {paso.origen === 'nuevo' ? (
            <>
              <p id={idMotivoRegistro} className="text-suave">
                Con su cuenta consulta el catálogo, habla con Offi y recibe sus cotizaciones en su
                correo. Todos los campos son obligatorios.
              </p>
              {camposDocumento}
            </>
          ) : (
            <>
              <p id={idMotivoRegistro} className="text-suave">
                No encontramos el documento{' '}
                <strong className="font-semibold break-all text-tinta">{documentoEscrito}</strong>.
                Todos los campos son obligatorios.
              </p>
              {usuarioOculto}
            </>
          )}
          {/* Con cédula compra una persona; con NIT puede ser una empresa o una persona. */}
          {tipoDoc === 'NIT' ? (
            <Opciones
              leyenda="¿Quién compra?"
              nombre="tipo"
              valor={tipo}
              opciones={(['EMPRESA', 'PERSONA_NATURAL'] as const).map((t) => [t, NOMBRES_TIPO[t]])}
              alCambiar={cambiarTipo}
              bloqueado={enviando}
              segmentado
            />
          ) : null}
          <Campo
            etiqueta={tipo === 'EMPRESA' ? 'Razón social' : 'Nombre completo'}
            name="nombre"
            autoComplete={tipo === 'EMPRESA' ? 'organization' : 'name'}
            // Una razón social se escribe como está registrada (siglas, «S.A.S.»).
            autoCapitalize={tipo === 'EMPRESA' ? 'none' : 'words'}
            maxLength={LARGO_MAXIMO_NOMBRE}
            aria-required
            value={nombre}
            onChange={(e) => {
              setNombre(e.target.value);
              limpiar('nombre');
            }}
            readOnly={enviando}
            error={errores.nombre ?? null}
          />
          <Campo
            etiqueta="Correo electrónico"
            name="correo"
            type="email"
            autoComplete="email"
            spellCheck={false}
            aria-required
            value={correo}
            onChange={(e) => {
              setCorreo(e.target.value);
              limpiar('correo');
            }}
            readOnly={enviando}
            error={errores.correo ?? null}
            ayuda="Allí le llegarán las cotizaciones."
          />
          {camposContrasenaNueva}
          <Casilla
            name="autorizaDatos"
            aria-required
            checked={autoriza}
            onChange={(e) => {
              if (enviando) return;
              setAutoriza(e.target.checked);
              limpiar('autorizaDatos');
            }}
            error={errores.autorizaDatos ?? null}
            etiqueta={AUTORIZACION_DATOS.etiqueta}
            ayuda={resumenAutorizacion(legales?.autorizacion.version ?? null)}
          />
          <TextoAutorizacion textos={textosLegales} alReintentar={recargarTextos} />
          <Casilla
            name="aceptaSeguimiento"
            checked={seguimiento}
            onChange={(e) => {
              if (enviando) return;
              setSeguimiento(e.target.checked);
            }}
            etiqueta={SEGUIMIENTO_COMERCIAL.etiqueta}
            ayuda={legales?.seguimiento.texto ?? 'Cargando el texto…'}
          />
          {/* Errores del documento (la API lo revisa otra vez al registrar). */}
          {paso.origen === 'no_encontrado' && (errores.documento || errores.dv) ? (
            <p className="text-sm font-semibold text-error">
              {errores.documento ?? errores.dv} {CORREGIR_DOCUMENTO}
            </p>
          ) : null}
          {verificacion(ACCION_TURNSTILE.registro)}
          <div className="flex flex-col gap-2">
            <Boton type="submit" ancho grande ocupado={enviando} textoOcupado="Registrando…">
              {paso.origen === 'nuevo' ? 'Crear mi cuenta' : 'Continuar'}
            </Boton>
            {paso.origen === 'nuevo' ? null : botonCambiarDocumento}
          </div>
          {paso.origen === 'nuevo' ? (
            <div className="flex flex-col gap-2 border-t border-filete pt-5">
              <p className="text-center text-sm text-suave">¿Ya tiene cuenta?</p>
              <Boton
                variante="secundario"
                ancho
                aria-disabled={enviando || undefined}
                onClick={usarOtroDocumento}
              >
                Iniciar sesión
              </Boton>
            </div>
          ) : null}
        </form>
      ) : null}

      {paso.tipo === 'contrasena' ? (
        <form
          ref={formulario}
          noValidate
          onSubmit={enviarContrasena}
          className="flex flex-col gap-5"
        >
          <p id={idExplicacion} className="text-suave">
            Documento{' '}
            <strong className="font-semibold break-all text-tinta">{documentoEscrito}</strong>.
          </p>
          {usuarioOculto}
          <Campo
            etiqueta="Contraseña"
            name="contrasena"
            type="password"
            autoComplete="current-password"
            spellCheck={false}
            aria-required
            value={contrasena}
            onChange={(e) => {
              setContrasena(e.target.value);
              limpiar('contrasena');
            }}
            readOnly={enviando}
            error={errores.contrasena ?? null}
            describidoPor={idExplicacion}
          />
          {verificacion(ACCION_TURNSTILE.contrasena)}
          <div className="flex flex-col gap-2">
            <Boton type="submit" ancho grande ocupado={enviando} textoOcupado="Entrando…">
              Entrar
            </Boton>
            {botonCambiarDocumento}
          </div>
          <div className="flex justify-center">
            <Boton variante="enlace" aria-disabled={enviando || undefined} onClick={irARecuperar}>
              ¿Olvidó su contraseña?
            </Boton>
          </div>
        </form>
      ) : null}

      {paso.tipo === 'recuperar' ? (
        <form
          ref={formulario}
          noValidate
          onSubmit={enviarRecuperacion}
          className="flex flex-col gap-5"
        >
          <p id={idExplicacion} className="text-suave">
            Escriba su documento. Le enviaremos a su correo registrado un enlace para crear una
            contraseña nueva; sirve por {MINUTOS_ENLACE} minutos.
          </p>
          {camposDocumento}
          {verificacion(ACCION_TURNSTILE.recuperar)}
          <div className="flex flex-col gap-2">
            <Boton type="submit" ancho grande ocupado={enviando} textoOcupado="Enviando…">
              Enviarme el enlace
            </Boton>
            <Boton
              variante="suave"
              ancho
              aria-disabled={enviando || undefined}
              onClick={usarOtroDocumento}
            >
              Volver a iniciar sesión
            </Boton>
          </div>
          <div className="flex flex-col gap-1 text-sm text-suave">
            <p>¿Ya no usa el correo que registró? Pídale a Interoffice que lo actualice.</p>
            <Contacto />
          </div>
        </form>
      ) : null}

      {paso.tipo === 'enlaceEnviado' ? (
        <div className="flex flex-col gap-5">
          <p id={idExplicacion} className="text-suave">
            Si el documento{' '}
            <strong className="font-semibold break-all text-tinta">{documentoEscrito}</strong> tiene
            una cuenta, le enviamos a su correo registrado un enlace para crear una contraseña
            nueva. El enlace sirve por {MINUTOS_ENLACE} minutos y una sola vez.
          </p>
          <p className="text-suave">
            Si no le llega en unos minutos, revise la carpeta de correo no deseado (spam) o pida
            otro enlace.
          </p>
          <div className="flex flex-col gap-2">
            <Boton variante="secundario" ancho onClick={irARecuperar}>
              Pedir otro enlace
            </Boton>
            <Boton variante="suave" ancho onClick={usarOtroDocumento}>
              Volver a iniciar sesión
            </Boton>
          </div>
          <div className="flex flex-col gap-1 text-sm text-suave">
            <p>¿Ya no usa el correo que registró? Pídale a Interoffice que lo actualice.</p>
            <Contacto />
          </div>
        </div>
      ) : null}

      {paso.tipo === 'crear' ? (
        <form
          ref={formulario}
          noValidate
          onSubmit={enviarContrasenaNueva}
          className="flex flex-col gap-5"
        >
          <p id={idExplicacion} className="text-suave">
            Va a entrar con el documento{' '}
            <strong className="font-semibold break-all text-tinta">{documentoEscrito}</strong>. Cree
            una contraseña: se la pediremos cada vez que entre. Cuando la cree, le enviaremos un
            aviso a su correo registrado,{' '}
            <strong className="font-semibold break-all text-tinta">{paso.correo}</strong>.
          </p>
          {usuarioOculto}
          {camposContrasenaNueva}
          {verificacion(ACCION_TURNSTILE.crear)}
          <div className="flex flex-col gap-2">
            <Boton type="submit" ancho grande ocupado={enviando} textoOcupado="Guardando…">
              Crear y entrar
            </Boton>
            {botonCambiarDocumento}
          </div>
          <div className="flex flex-col gap-1 text-sm text-suave">
            <p>¿Ese correo no es suyo o ya no lo usa? Pídale a Interoffice que lo actualice.</p>
            <Contacto />
          </div>
        </form>
      ) : null}
    </Tarjeta>
  );
}

/**
 * «¿Olvidó su contraseña o no puede entrar?» desde el primer paso: el enlace al correo
 * (ADR-038) y qué hacer si cambió de correo.
 */
function AyudaEntrada({ alRecuperar }: { alRecuperar: () => void }) {
  return (
    <details className="group text-sm text-suave">
      <summary
        className={`flex cursor-pointer list-none min-h-11 items-center justify-center gap-1.5 rounded-sm py-1 font-semibold text-marino underline-offset-2 hover:underline [&::-webkit-details-marker]:hidden ${FOCO}`}
      >
        ¿Olvidó su contraseña o no puede entrar?
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </summary>
      <div className="mt-3 flex flex-col gap-3 rounded-tarjeta border border-filete bg-white/70 p-4">
        <p>
          <strong className="font-semibold text-tinta">Olvidé mi contraseña.</strong> Le enviamos a
          su correo registrado un enlace para crear una nueva.
        </p>
        <div>
          <Boton variante="secundario" onClick={alRecuperar}>
            Recuperar mi contraseña
          </Boton>
        </div>
        <p>
          <strong className="font-semibold text-tinta">Cambié de correo.</strong> Pídale a
          Interoffice que lo actualice: allí le llegan el enlace y las cotizaciones.
        </p>
        <Contacto />
      </div>
    </details>
  );
}

/** El ícono del recuadro de la verificación: el estado no se dice solo con el color. */
function IconoVerificacion({ estado }: { estado: EstadoTurnstile }) {
  if (estado === 'pendiente') {
    return (
      <span
        aria-hidden="true"
        className="size-5 shrink-0 rounded-full border-2 border-filete border-t-indigo motion-safe:animate-spin"
      />
    );
  }
  const listo = estado === 'listo';
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`size-5 shrink-0 ${listo ? 'text-accion' : 'text-error'}`}
    >
      <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />
      <path d={listo ? 'M8 12.5l2.7 2.7L16 9.8' : 'M12 8v5M12 16.5v.01'} />
    </svg>
  );
}
