'use client';

import { DIGITOS_CODIGO } from '@interoffice/shared';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { type EstadoTurnstile, Turnstile } from '../componentes/turnstile';
import { Aviso, Boton, Campo, Casilla, Opciones, RegionMensaje, Tarjeta } from '../componentes/ui';
import { ErrorApi, esError, mensajeDe, pedirApi } from '../lib/api';
import {
  DOCUMENTOS_POR_TIPO,
  type Errores,
  erroresDeDetalles,
  esCodigoValido,
  LARGO_MAXIMO_NOMBRE,
  NOMBRES_DOCUMENTO,
  NOMBRES_TIPO,
  normalizarCodigo,
  revisarDocumento,
  revisarRegistro,
  type TipoCliente,
  type TipoDocumento,
} from '../lib/identificacion';
import { type EstadoIdentificacion, leerSesion, salir } from '../lib/sesion';
import { AUTORIZACION_DATOS } from '../lib/textos';

/** Adónde va quien ya tiene sesión con su lista. */
export const RUTA_ASESOR = '/asesor';

type Paso =
  | { tipo: 'cargando' }
  | { tipo: 'identificar' }
  | { tipo: 'registro' }
  /** `correo` enmascarado; `null` si se recargó la página con el código pendiente. */
  | { tipo: 'codigo'; correo: string | null };

type Mensaje = { texto: string; tono: 'error' | 'info' | 'exito' };

/** La API limita a un código por minuto por cliente (docs/03 §15). */
const ESPERA_REENVIO_S = 60;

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

  const [paso, setPaso] = useState<Paso>({ tipo: 'cargando' });
  const [enviando, setEnviando] = useState(false);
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
        if (sesion.estado === 'ACCESO') {
          navegando.current = true;
          router.replace(RUTA_ASESOR);
        } else if (sesion.estado === 'CODIGO_PENDIENTE') {
          setPaso({ tipo: 'codigo', correo: null });
        } else {
          setPaso({ tipo: 'identificar' });
        }
      })
      .catch((error: unknown) => {
        if (control.signal.aborted) return;
        setPaso({ tipo: 'identificar' });
        setMensaje({ texto: mensajeDe(error), tono: 'error' });
      });
    return () => control.abort();
  }, [router]);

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
  async function conEnvio(tarea: () => Promise<void>) {
    if (enviandoRef.current || navegando.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setMensaje(null);
    try {
      await tarea();
    } finally {
      if (!navegando.current) {
        enviandoRef.current = false;
        setEnviando(false);
      }
    }
  }

  /** Muestra los errores por campo y lleva el foco al primero (WCAG 3.3.1). */
  function marcarErrores(nuevos: Errores) {
    setErrores(nuevos);
    const primero = ORDEN_CAMPOS.find((campo) => nuevos[campo]);
    if (!primero) return;
    // Después de pintar el error, para que el lector lo lea con el campo.
    requestAnimationFrame(() => {
      formulario.current?.querySelector<HTMLElement>(`[name="${primero}"]`)?.focus();
    });
  }

  function irA(siguiente: Paso, aviso: Mensaje | null = null) {
    setErrores({});
    setMensaje(aviso);
    setPaso(siguiente);
  }

  function entrar() {
    navegando.current = true;
    router.replace(RUTA_ASESOR);
  }

  /** Lo que sigue según la respuesta de identificar, registrarse o verificar. */
  function seguir(estado: EstadoIdentificacion) {
    if (estado.estado === 'ACCESO') entrar();
    else if (estado.estado === 'CODIGO_ENVIADO') {
      setCodigo('');
      setReenvioDesde(Date.now() + ESPERA_REENVIO_S * 1000);
      setAhora(Date.now());
      irA({ tipo: 'codigo', correo: estado.correo });
    } else {
      irA(
        { tipo: 'registro' },
        {
          texto: 'No encontramos ese documento. Regístrese para ver los precios.',
          tono: 'info',
        },
      );
    }
  }

  /** Errores comunes: por campo (400), o el mensaje de la API (403, 429, 503, sin red). */
  function mostrarError(error: unknown) {
    if (error instanceof ErrorApi && error.detalles.length > 0) {
      const porCampo = erroresDeDetalles(error.detalles);
      if (Object.keys(porCampo).length > 0) {
        marcarErrores(porCampo);
        return;
      }
    }
    setMensaje({ texto: mensajeDe(error), tono: 'error' });
  }

  /** Un token de Turnstile sirve una vez: tras cada intento se pide otro. */
  function tokenParaEnviar(): string | null {
    if (token) return token;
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
    const datos = {
      tipo,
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
    void conEnvio(async () => {
      try {
        seguir(
          await pedirApi<EstadoIdentificacion>('identificar', {
            cuerpo: { ...revisado.documento, turnstile },
          }),
        );
      } catch (error) {
        mostrarError(error);
      } finally {
        setReinicioTurnstile((n) => n + 1);
      }
    });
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
    void conEnvio(async () => {
      try {
        seguir(
          await pedirApi<EstadoIdentificacion>('registro', {
            cuerpo: { ...revisado.registro, turnstile },
          }),
        );
      } catch (error) {
        if (esError(error, 'ya_registrado')) {
          // Otra pestaña o persona lo registró mientras tanto: basta identificarse.
          irA({ tipo: 'identificar' }, { texto: error.message, tono: 'info' });
        } else mostrarError(error);
      } finally {
        setReinicioTurnstile((n) => n + 1);
      }
    });
  }

  function enviarCodigo(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const escrito = normalizarCodigo(valorDe(evento, 'codigo') ?? codigo);
    if (!esCodigoValido(escrito)) {
      marcarErrores({ codigo: `Escriba los ${DIGITOS_CODIGO} dígitos del código.` });
      return;
    }
    setErrores({});
    void conEnvio(async () => {
      try {
        seguir(
          await pedirApi<EstadoIdentificacion>('codigo/verificar', { cuerpo: { codigo: escrito } }),
        );
      } catch (error) {
        if (esError(error, 'sin_codigo_pendiente')) {
          irA({ tipo: 'identificar' }, { texto: error.message, tono: 'error' });
        } else if (esError(error, 'codigo_incorrecto') || esError(error, 'codigo_vencido')) {
          setCodigo('');
          marcarErrores({ codigo: error.message });
        } else mostrarError(error);
      }
    });
  }

  function pedirOtroCodigo() {
    if (esperaReenvio > 0) return;
    void conEnvio(async () => {
      try {
        const estado = await pedirApi<EstadoIdentificacion>('codigo/reenviar', { metodo: 'POST' });
        if (estado.estado === 'CODIGO_ENVIADO') {
          setCodigo('');
          setErrores({});
          setReenvioDesde(Date.now() + ESPERA_REENVIO_S * 1000);
          setAhora(Date.now());
          setPaso({ tipo: 'codigo', correo: estado.correo });
          setMensaje({ texto: `Le enviamos un código nuevo a ${estado.correo}.`, tono: 'exito' });
        } else seguir(estado);
      } catch (error) {
        if (esError(error, 'sin_codigo_pendiente')) {
          irA({ tipo: 'identificar' }, { texto: error.message, tono: 'error' });
        } else mostrarError(error);
      }
    });
  }

  /** Vuelve a empezar con otro documento: la sesión que espera el código se cierra. */
  function usarOtroDocumento() {
    void conEnvio(async () => {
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

  if (paso.tipo === 'cargando') {
    return (
      <Tarjeta>
        <p role="status" className="text-neutral-700">
          Cargando…
        </p>
      </Tarjeta>
    );
  }

  const camposDocumento = (
    <>
      <Opciones
        leyenda="¿Quién compra?"
        nombre="tipo"
        valor={tipo}
        opciones={(['PERSONA_NATURAL', 'EMPRESA'] as const).map((t) => [t, NOMBRES_TIPO[t]])}
        alCambiar={cambiarTipo}
        bloqueado={enviando}
      />
      {DOCUMENTOS_POR_TIPO[tipo].length > 1 ? (
        <Opciones
          leyenda="Tipo de documento"
          nombre="tipoDoc"
          valor={tipoDoc}
          opciones={DOCUMENTOS_POR_TIPO[tipo].map((t) => [t, NOMBRES_DOCUMENTO[t]])}
          alCambiar={(nuevo) => {
            setTipoDoc(nuevo);
            setErrores({});
          }}
          bloqueado={enviando}
        />
      ) : null}
      <div className="flex gap-3">
        <div className="min-w-0 flex-1">
          <Campo
            etiqueta={
              tipoDoc === 'NIT'
                ? 'NIT (sin el DV)'
                : `Número de ${NOMBRES_DOCUMENTO[tipoDoc].toLowerCase()}`
            }
            name="documento"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            maxLength={40}
            value={documento}
            onChange={(e) => setDocumento(e.target.value)}
            readOnly={enviando}
            error={errores.documento ?? null}
            ayuda="Solo números, sin puntos ni guiones."
          />
        </div>
        {tipoDoc === 'NIT' ? (
          <div className="w-20 shrink-0">
            <Campo
              etiqueta="DV"
              name="dv"
              inputMode="numeric"
              autoComplete="off"
              maxLength={1}
              value={dv}
              onChange={(e) => setDv(e.target.value)}
              readOnly={enviando}
              error={errores.dv ?? null}
            />
          </div>
        ) : null}
      </div>
    </>
  );

  const verificacion = (accion: 'identificar' | 'registro') => (
    <div className="flex flex-col gap-1.5">
      <Turnstile
        // Una clave por acción: al pasar al registro se monta otro widget con su acción.
        key={accion}
        claveSitio={claveSitio}
        accion={accion}
        alCambiar={setToken}
        alEstado={setEstadoTurnstile}
        reinicio={reinicioTurnstile}
      />
      <p className="text-sm text-neutral-700" aria-live="polite">
        {TEXTO_TURNSTILE[estadoTurnstile]}
      </p>
    </div>
  );

  return (
    <Tarjeta className="flex flex-col gap-5">
      <div>
        <h2
          ref={titulo}
          tabIndex={-1}
          className="text-xl font-semibold text-neutral-900 focus:outline-none"
        >
          {TITULOS[paso.tipo]}
        </h2>

        <RegionMensaje
          className="has-[>div>*]:mt-4"
          mensaje={mensaje?.texto ?? null}
          tono={mensaje?.tono ?? 'error'}
        />
      </div>

      {paso.tipo === 'identificar' ? (
        <form
          ref={formulario}
          noValidate
          onSubmit={enviarIdentificacion}
          className="flex flex-col gap-5"
        >
          <p className="text-neutral-700">
            Con su cédula o NIT le mostramos los precios de su lista. Si es su primera vez, le
            pediremos unos datos para registrarlo.
          </p>
          {camposDocumento}
          {verificacion('identificar')}
          <Boton type="submit" ancho ocupado={enviando} textoOcupado="Consultando…">
            Continuar
          </Boton>
        </form>
      ) : null}

      {paso.tipo === 'registro' ? (
        <form ref={formulario} noValidate onSubmit={enviarRegistro} className="flex flex-col gap-5">
          {camposDocumento}
          <Campo
            etiqueta={tipo === 'EMPRESA' ? 'Razón social' : 'Nombre completo'}
            name="nombre"
            autoComplete={tipo === 'EMPRESA' ? 'organization' : 'name'}
            maxLength={LARGO_MAXIMO_NOMBRE}
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            readOnly={enviando}
            error={errores.nombre ?? null}
          />
          <Campo
            etiqueta="Correo"
            name="correo"
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
            readOnly={enviando}
            error={errores.correo ?? null}
            ayuda="Allí le llegarán las cotizaciones."
          />
          <Casilla
            name="autorizaDatos"
            checked={autoriza}
            onChange={(e) => {
              if (!enviando) setAutoriza(e.target.checked);
            }}
            error={errores.autorizaDatos ?? null}
            etiqueta={AUTORIZACION_DATOS.texto}
          />
          {verificacion('registro')}
          <div className="flex flex-col gap-3 sm:flex-row-reverse">
            <Boton type="submit" ancho ocupado={enviando} textoOcupado="Registrando…">
              Registrarme
            </Boton>
            <Boton
              variante="secundario"
              ancho
              aria-disabled={enviando || undefined}
              onClick={() => {
                if (!enviando) irA({ tipo: 'identificar' });
              }}
            >
              Volver
            </Boton>
          </div>
        </form>
      ) : null}

      {paso.tipo === 'codigo' ? (
        <form ref={formulario} noValidate onSubmit={enviarCodigo} className="flex flex-col gap-5">
          <p className="text-neutral-700">
            Su lista de precios pide confirmar que es usted. Enviamos un código de {DIGITOS_CODIGO}{' '}
            dígitos{' '}
            {paso.correo ? (
              <>
                a <strong>{paso.correo}</strong>
              </>
            ) : (
              'a su correo registrado'
            )}
            . Vence en 10 minutos.
          </p>
          <Campo
            etiqueta="Código"
            name="codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            spellCheck={false}
            maxLength={DIGITOS_CODIGO + 2}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            readOnly={enviando}
            error={errores.codigo ?? null}
            ayuda="Si no le llega, revise la carpeta de correo no deseado."
          />
          <Boton type="submit" ancho ocupado={enviando} textoOcupado="Verificando…">
            Verificar
          </Boton>
          <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <Boton
              variante="enlace"
              aria-disabled={enviando || esperaReenvio > 0 || undefined}
              onClick={pedirOtroCodigo}
            >
              {esperaReenvio > 0
                ? `Pedir otro código (en ${esperaReenvio} s)`
                : 'Pedir otro código'}
            </Boton>
            <Boton
              variante="enlace"
              aria-disabled={enviando || undefined}
              onClick={usarOtroDocumento}
            >
              Usar otro documento
            </Boton>
          </div>
          <Aviso tono="info">
            ¿No tiene acceso a ese correo? Pídale a Interoffice que lo actualice.
          </Aviso>
        </form>
      ) : null}
    </Tarjeta>
  );
}
