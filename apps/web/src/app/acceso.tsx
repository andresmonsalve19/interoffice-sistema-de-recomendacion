'use client';

import { DIGITOS_CODIGO, VIGENCIA_CODIGO_MS } from '@interoffice/shared';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Contacto } from '../componentes/contacto';
import { type EstadoTurnstile, Turnstile } from '../componentes/turnstile';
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
import { mensajeDe, pedirApi } from '../lib/api';
import {
  DOCUMENTOS_POR_TIPO,
  type Errores,
  esCodigoValido,
  LARGO_MAXIMO_NOMBRE,
  NOMBRES_DOCUMENTO,
  NOMBRES_TIPO,
  normalizarCodigo,
  revisarDocumento,
  revisarRegistro,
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
} from '../lib/pasos';
import { AVISO_FIN_SESION, olvidarFinSesion, tomarAvisoFinSesion } from '../lib/fin-sesion';
import { avisarCambioSesion, type EstadoIdentificacion, leerSesion, salir } from '../lib/sesion';
import { AUTORIZACION_DATOS } from '../lib/textos';

/** Adónde va quien ya tiene sesión con su lista. */
export const RUTA_ASESOR = '/asesor';

/**
 * La API limita a un código por minuto por cliente (docs/03 §15). Esperar aquí solo evita el
 * 429: la regla la aplica la API (context/12 B52).
 */
const ESPERA_REENVIO_S = 60;

/** Minutos que vale un código: los mismos con que la API arma el correo. */
const MINUTOS_CODIGO = Math.round(VIGENCIA_CODIGO_MS / 60_000);

/** Lo que se anuncia mientras se envía (el botón cambia de texto, pero eso no se lee solo). */
const TEXTO_ENVIANDO: Record<Envio | 'salir', string> = {
  identificar: 'Consultando su documento…',
  registro: 'Registrando sus datos…',
  codigo: 'Verificando el código…',
  reenvio: 'Pidiendo otro código…',
  salir: 'Volviendo al inicio…',
};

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

const TITULOS: Record<Exclude<Paso['tipo'], 'cargando'>, string> = {
  identificar: 'Identifíquese para ver sus precios',
  registro: 'Regístrese para continuar',
  codigo: 'Escriba el código que le enviamos',
};

const CORREGIR_DOCUMENTO = 'Use «Cambiar el documento» para corregirlo.';

const ORDEN_CAMPOS: readonly (keyof Errores)[] = [
  'documento',
  'dv',
  'nombre',
  'correo',
  'autorizaDatos',
  'codigo',
];

/** Valor de un campo del formulario enviado: cubre el autocompletado que no avisa a React. */
function valorDe(evento: FormEvent<HTMLFormElement>, nombre: string): string | null {
  const valor = new FormData(evento.currentTarget).get(nombre);
  return typeof valor === 'string' ? valor : null;
}

/**
 * Identificación del cliente (tarea 6.1, ADR-010, context/08): documento → lista 1 directo,
 * lista 2 con un código al correo registrado, o registro si no está. La lista la decide la API
 * y queda atada a la sesión en el servidor: la web nunca la conoce ni la envía.
 */
export function Acceso({ claveSitio }: { claveSitio: string }) {
  const router = useRouter();
  const titulo = useRef<HTMLHeadingElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const enviandoRef = useRef(false);
  /** Ya se entró: los botones quedan ocupados hasta que cargue el asesor. */
  const navegando = useRef(false);
  const idExplicacionCodigo = useId();
  const idEsperaReenvio = useId();
  const idMotivoRegistro = useId();

  const [paso, setPaso] = useState<Paso>({ tipo: 'cargando' });
  /** Qué se está enviando, o `null`. */
  const [envio, setEnvio] = useState<Envio | 'salir' | null>(null);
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
  const [codigo, setCodigo] = useState('');

  const [token, setToken] = useState<string | null>(null);
  const [estadoTurnstile, setEstadoTurnstile] = useState<EstadoTurnstile>('pendiente');
  const [reinicioTurnstile, setReinicioTurnstile] = useState(0);
  /** Hora (ms) desde la que se puede pedir otro código. */
  const [reenvioDesde, setReenvioDesde] = useState(0);
  const [ahora, setAhora] = useState(() => Date.now());

  // Al cargar: quien ya tiene sesión sigue al asesor; quien espera un código, a escribirlo.
  useEffect(() => {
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
          setPaso(accion.paso);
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
  useEffect(() => {
    if (paso.tipo !== 'cargando') document.title = `${TITULOS[paso.tipo]} · Asesor Interoffice`;
  }, [paso.tipo]);

  // Al cambiar de paso, el foco va al título: el lector de pantalla anuncia dónde está.
  const tipoPaso = paso.tipo;
  const primerPaso = useRef(true);
  useEffect(() => {
    if (tipoPaso === 'cargando') return;
    if (primerPaso.current) {
      primerPaso.current = false;
      return;
    }
    titulo.current?.focus();
  }, [tipoPaso]);

  // Cuenta regresiva para pedir otro código; solo corre mientras hay que esperar.
  const esperaReenvio = Math.max(0, Math.ceil((reenvioDesde - ahora) / 1000));
  useEffect(() => {
    if (reenvioDesde <= Date.now()) return;
    const intervalo = setInterval(() => {
      const hora = Date.now();
      setAhora(hora);
      if (hora >= reenvioDesde) clearInterval(intervalo);
    }, 1000);
    return () => clearInterval(intervalo);
  }, [reenvioDesde]);

  /** Evita el doble envío: la API cuenta cada intento, también el repetido. */
  async function conEnvio(que: Envio | 'salir', tarea: () => Promise<void>) {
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

  function irA(siguiente: Paso, aviso: Mensaje | null = null) {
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
        if (accion.codigoNuevo) {
          setCodigo('');
          setReenvioDesde(Date.now() + ESPERA_REENVIO_S * 1000);
          setAhora(Date.now());
        }
        // Con NIT lo más común es una empresa; con cédula, siempre una persona.
        if (accion.paso.tipo === 'registro')
          setTipo(tipoDoc === 'NIT' ? 'EMPRESA' : 'PERSONA_NATURAL');
        irA(accion.paso, accion.aviso);
        return;
      case 'campos':
        if (accion.borrarCodigo) setCodigo('');
        marcarErrores(accion.errores);
        return;
      case 'mensaje':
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
        aplicar(pasoSiguiente(await pedido(), que));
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
    const revisado = revisarRegistro({
      tipo,
      tipoDoc,
      documento: valorDe(evento, 'documento') ?? documento,
      dv: valorDe(evento, 'dv') ?? dv,
      nombre: valorDe(evento, 'nombre') ?? nombre,
      correo: valorDe(evento, 'correo') ?? correo,
      autorizaDatos: autoriza,
    });
    if (!revisado.ok) {
      marcarErrores(revisado.errores);
      return;
    }
    setErrores({});
    const turnstile = tokenParaEnviar();
    if (!turnstile) return;
    enviar(
      'registro',
      () => pedirApi('registro', { cuerpo: { ...revisado.registro, turnstile } }),
      () => setReinicioTurnstile((n) => n + 1),
    );
  }

  function enviarCodigo(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const escrito = normalizarCodigo(valorDe(evento, 'codigo') ?? codigo);
    if (!esCodigoValido(escrito)) {
      marcarErrores({ codigo: `Escriba los ${DIGITOS_CODIGO} dígitos del código.` });
      return;
    }
    setErrores({});
    enviar('codigo', () => pedirApi('codigo/verificar', { cuerpo: { codigo: escrito } }));
  }

  function pedirOtroCodigo() {
    if (esperaReenvio > 0) return;
    enviar('reenvio', () => pedirApi('codigo/reenviar', { metodo: 'POST' }));
  }

  /**
   * Vuelve a empezar con otro documento: la sesión que espera el código se cierra. Si no se
   * pudo cerrar, identificarse de nuevo la reemplaza igual.
   */
  function usarOtroDocumento() {
    void conEnvio('salir', async () => {
      // Quien sigue con otro documento puede ser otra persona: no le queda nada de antes.
      olvidarFinSesion();
      await salir();
      setCodigo('');
      irA({ tipo: 'identificar' });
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
            autoComplete="off"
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

  const problemaTurnstile = PROBLEMAS_TURNSTILE.has(estadoTurnstile);
  const verificacion = (accion: 'identificar' | 'registro') => (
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
            // Al llegar al registro el foco va al título: el lector dice también por qué.
            aria-describedby={paso.tipo === 'registro' ? idMotivoRegistro : undefined}
            className={`rounded-sm text-[1.3125rem] leading-tight font-bold text-indigo sm:text-[1.625rem] ${FOCO}`}
          >
            {TITULOS[paso.tipo]}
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
            Con su cédula o NIT le mostramos sus precios. Si es su primera vez, le pediremos unos
            datos para registrarse.
          </p>
          {camposDocumento}
          {verificacion('identificar')}
          {/* Antes del botón, para leerlo antes de actuar. Aviso provisional: la política de
              tratamiento de datos la redacta Interoffice (context/12 B57). */}
          <p className="text-sm text-suave">
            Usamos su documento para identificarlo y mostrarle los precios que le corresponden.
          </p>
          <Boton type="submit" ancho grande ocupado={enviando} textoOcupado="Consultando…">
            Continuar
          </Boton>
        </form>
      ) : null}

      {paso.tipo === 'registro' ? (
        <form ref={formulario} noValidate onSubmit={enviarRegistro} className="flex flex-col gap-5">
          <p id={idMotivoRegistro} className="text-suave">
            No encontramos el documento{' '}
            <strong className="font-semibold break-all text-tinta">{documentoEscrito}</strong>.
            Todos los campos son obligatorios.
          </p>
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
            ayuda={AUTORIZACION_DATOS.texto}
          />
          {/* Errores del documento (la API lo revisa otra vez al registrar). */}
          {errores.documento || errores.dv ? (
            <p className="text-sm font-semibold text-error">
              {errores.documento ?? errores.dv} {CORREGIR_DOCUMENTO}
            </p>
          ) : null}
          {verificacion('registro')}
          <div className="flex flex-col gap-2">
            <Boton type="submit" ancho grande ocupado={enviando} textoOcupado="Registrando…">
              Continuar
            </Boton>
            <Boton
              variante="suave"
              ancho
              aria-disabled={enviando || undefined}
              onClick={() => {
                if (!enviando) irA({ tipo: 'identificar' });
              }}
            >
              Cambiar el documento
            </Boton>
          </div>
        </form>
      ) : null}

      {paso.tipo === 'codigo' ? (
        <form ref={formulario} noValidate onSubmit={enviarCodigo} className="flex flex-col gap-5">
          <p id={idExplicacionCodigo} className="text-suave">
            Por seguridad, confirmamos que es usted.{' '}
            {paso.correo ? (
              <>
                Lo enviamos a su correo registrado,{' '}
                <strong className="font-semibold break-all text-tinta">{paso.correo}</strong>. Vence
                en {MINUTOS_CODIGO} minutos.
              </>
            ) : (
              <>
                Le enviamos un código de {DIGITOS_CODIGO} dígitos a su correo registrado. Vence{' '}
                {MINUTOS_CODIGO} minutos después de enviado.
              </>
            )}
          </p>
          <Campo
            etiqueta={`Código de ${DIGITOS_CODIGO} dígitos`}
            name="codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            spellCheck={false}
            maxLength={DIGITOS_CODIGO + 2}
            aria-required
            value={codigo}
            onChange={(e) => {
              setCodigo(e.target.value);
              limpiar('codigo');
            }}
            readOnly={enviando}
            error={errores.codigo ?? null}
            ayuda="Si no le llega, revise la carpeta de correo no deseado."
            describidoPor={idExplicacionCodigo}
            claseCampo="text-2xl font-semibold tracking-[.4em] tabular-nums"
          />
          <Boton type="submit" ancho grande ocupado={enviando} textoOcupado="Verificando…">
            Continuar
          </Boton>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <Boton
              variante="suave"
              aria-disabled={enviando || undefined}
              onClick={usarOtroDocumento}
            >
              Cambiar el documento
            </Boton>
            {/* El nombre del botón no cambia cada segundo (el lector lo repetiría): la cuenta va
                aparte, como descripción. */}
            <span className="flex flex-wrap items-center gap-x-1">
              <Boton
                variante="suave"
                aria-disabled={enviando || esperaReenvio > 0 || undefined}
                aria-describedby={esperaReenvio > 0 ? idEsperaReenvio : undefined}
                onClick={pedirOtroCodigo}
              >
                Pedir otro código
              </Boton>
              {esperaReenvio > 0 ? (
                <span id={idEsperaReenvio} className="text-sm text-suave tabular-nums">
                  Disponible en {esperaReenvio} s
                </span>
              ) : null}
            </span>
          </div>
          <div className="flex flex-col gap-1 text-sm text-suave">
            <p>¿No tiene acceso a ese correo? Pídale a Interoffice que lo actualice.</p>
            <Contacto />
          </div>
        </form>
      ) : null}
    </Tarjeta>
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
