'use client';

import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AvisoSesion, type TipoAviso } from '../componentes/aviso-sesion';
import { DialogoReautenticacion } from '../componentes/dialogo-reautenticacion';
import { Boton, RegionMensaje } from '../componentes/ui';
import {
  ErrorPanel,
  mensajeDe,
  type OpcionesSesion,
  pedirApi,
  pedirConSesion,
  SIN_CONEXION,
  type SesionPedido,
  sesionPerdida,
} from './api';
import type { RespuestaReautenticar, RespuestaSesion } from './contrato';
import { INACTIVIDAD_MS, REVISION_MS, revisarVigencia } from './vigencia';

/** Motivos con que el panel manda a `/ingresar` (el login los explica). */
export type MotivoSalida = 'vencida' | 'cerrada' | 'todas';
const MOTIVOS: readonly MotivoSalida[] = ['vencida', 'cerrada', 'todas'];

interface ContextoSesion {
  nombre: string;
  /** El correo con que ingresó (el menú de la cuenta lo muestra). */
  correo: string;
  /**
   * Llama a la API con el token CSRF de la sesión. Si la API pide reautenticación, abre el
   * diálogo (con `accion` como explicación) y repite la acción una vez; si la sesión se perdió,
   * lleva al login.
   */
  pedir: <T>(ruta: string, opciones?: OpcionesSesion) => Promise<T>;
  /**
   * Termina en el login; `todas` cierra además las sesiones de otros equipos. Lanza un error si
   * no pudo cerrar (ni con la API ni con la salida de respaldo).
   */
  salir: (todas?: boolean) => Promise<void>;
  /** Tras guardar «Mis datos»: el menú de la cuenta muestra el nombre y el correo nuevos. */
  actualizarDatos: (datos: { nombre: string; correo: string }) => void;
}

const Contexto = createContext<ContextoSesion | null>(null);

export function useSesion(): ContextoSesion {
  const contexto = useContext(Contexto);
  if (!contexto) throw new Error('useSesion fuera de ProveedorSesion');
  return contexto;
}

type Estado =
  | { tipo: 'cargando' }
  | { tipo: 'sin_conexion'; mensaje: string; reintentando: boolean }
  | { tipo: 'lista'; nombre: string; correo: string };

/** Mensajes entre pestañas del panel. Nunca llevan tokens: solo horas y motivos. */
type MensajeCanal = { tipo: 'actividad'; en: number } | { tipo: 'salida'; motivo: MotivoSalida };
const CANAL = 'interoffice-admin-sesion';

/** Salida de respaldo: el servidor del panel borra la cookie (`app/salir/route.ts`). */
async function borrarCookieLocal(): Promise<void> {
  const respuesta = await fetch('/salir', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!respuesta.ok) throw new Error(`Salida de respaldo: ${respuesta.status}`);
}

/**
 * Sesión del panel en memoria (nunca en localStorage). Al montar pide `GET auth/sesion`, que
 * exige la sesión completa: sin ella, o a mitad del segundo paso, se vuelve al login. Avisa
 * antes de cerrar por inactividad o por el tope de 8 h (`lib/vigencia.ts`).
 */
export function ProveedorSesion({ children }: { children: ReactNode }) {
  const router = useRouter();
  const rutaActual = usePathname();
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [intento, setIntento] = useState(0);
  const csrf = useRef<string | null>(null);
  const venceAt = useRef<number>(Number.POSITIVE_INFINITY);
  const inactividad = useRef<number>(INACTIVIDAD_MS);
  const ultimaRespuesta = useRef<number>(0);
  const topeAvisado = useRef(false);
  const saliendo = useRef(false);
  const canal = useRef<BroadcastChannel | null>(null);
  const refresco = useRef<Promise<void> | null>(null);
  const [aviso, setAviso] = useState<{ tipo: TipoAviso; hasta: number } | null>(null);
  const [dialogo, setDialogo] = useState<{ accion: string | null } | null>(null);
  const reautenticacion = useRef<{
    promesa: Promise<boolean>;
    resolver: (confirmada: boolean) => void;
  } | null>(null);

  const irAlLogin = useCallback(
    (motivo: MotivoSalida) => {
      if (saliendo.current) return;
      saliendo.current = true;
      csrf.current = null;
      router.replace(`/ingresar?motivo=${motivo}`);
    },
    [router],
  );

  const avisarPestanas = useCallback((mensaje: MensajeCanal) => {
    canal.current?.postMessage(mensaje);
  }, []);

  /** La API respondió con éxito a esta pestaña: la sesión renovó su inactividad. */
  const alResponder = useCallback(() => {
    const ahora = Date.now();
    ultimaRespuesta.current = ahora;
    avisarPestanas({ tipo: 'actividad', en: ahora });
  }, [avisarPestanas]);

  const aplicarSesion = useCallback(
    (sesion: RespuestaSesion) => {
      csrf.current = sesion.csrf;
      venceAt.current = Date.parse(sesion.venceAt);
      if (sesion.inactividadMs) inactividad.current = sesion.inactividadMs;
      alResponder();
    },
    [alResponder],
  );

  useEffect(() => {
    const control = new AbortController();
    pedirApi<RespuestaSesion>('auth/sesion', { senal: control.signal })
      .then((sesion) => {
        aplicarSesion(sesion);
        setEstado({ tipo: 'lista', nombre: sesion.nombre, correo: sesion.correo });
      })
      .catch((error: unknown) => {
        if (control.signal.aborted) return;
        if (error instanceof ErrorPanel && error.estado === 401) {
          // Sin sesión al abrir el panel no es un vencimiento: el login no muestra aviso.
          saliendo.current = true;
          router.replace('/ingresar');
          return;
        }
        setEstado({ tipo: 'sin_conexion', mensaje: mensajeDe(error), reintentando: false });
      });
    return () => control.abort();
  }, [router, intento, aplicarSesion]);

  /** Pide el token otra vez (una sola petición aunque varias lo pidan a la vez). */
  const refrescar = useCallback((): Promise<void> => {
    refresco.current ??= pedirApi<RespuestaSesion>('auth/sesion')
      .then(aplicarSesion)
      .finally(() => {
        refresco.current = null;
      });
    return refresco.current;
  }, [aplicarSesion]);

  /** Abre el diálogo (uno solo aunque varias acciones lo pidan a la vez). */
  const reautenticar = useCallback((accion?: string): Promise<boolean> => {
    if (reautenticacion.current) return reautenticacion.current.promesa;
    let resolver: (confirmada: boolean) => void = () => undefined;
    const promesa = new Promise<boolean>((resolve) => {
      resolver = resolve;
    });
    reautenticacion.current = { promesa, resolver };
    setDialogo({ accion: accion ?? null });
    return promesa;
  }, []);

  const terminarReautenticacion = useCallback((confirmada: boolean) => {
    setDialogo(null);
    const pendiente = reautenticacion.current;
    reautenticacion.current = null;
    pendiente?.resolver(confirmada);
  }, []);

  // Una reautenticación pendiente no sobrevive a un cambio de página ni al desmontaje: la acción
  // que la pidió ya no está en pantalla y no debe repetirse a ciegas.
  useEffect(() => () => terminarReautenticacion(false), [rutaActual, terminarReautenticacion]);

  const confirmar = useCallback(
    (respuesta: RespuestaReautenticar) => {
      // Primero el token nuevo (la sesión rotó); después se repite la acción.
      csrf.current = respuesta.csrf;
      alResponder();
      terminarReautenticacion(true);
    },
    [alResponder, terminarReautenticacion],
  );

  const sesionPedido = useMemo<SesionPedido>(
    () => ({ csrf: () => csrf.current, refrescar, reautenticar, alResponder }),
    [refrescar, reautenticar, alResponder],
  );

  const pedir = useCallback(
    async <T,>(ruta: string, opciones: OpcionesSesion = {}): Promise<T> => {
      try {
        return await pedirConSesion<T>(ruta, opciones, sesionPedido);
      } catch (error) {
        // Solo la sesión perdida; un 401 `credenciales_invalidas` (contraseña actual errada al
        // cambiarla) se muestra en el formulario.
        if (sesionPerdida(error)) irAlLogin('vencida');
        throw error;
      }
    },
    [sesionPedido, irAlLogin],
  );

  const salir = useCallback(
    async (todas = false) => {
      if (todas) {
        // Cerrar todas debe confirmarse: si falla, el error llega a quien lo pidió.
        await pedir<void>('auth/logout-todas', {
          metodo: 'POST',
          accion: 'cerrar la sesión en todos los equipos',
        });
      } else {
        try {
          await pedirConSesion<void>('auth/logout', { metodo: 'POST' }, sesionPedido);
        } catch (error) {
          // Si la API ya no reconoce la sesión, ya está cerrada. Si no responde, el servidor
          // del panel borra la cookie; si tampoco, la persona debe saber que sigue adentro.
          if (!sesionPerdida(error)) {
            try {
              await borrarCookieLocal();
            } catch {
              throw new ErrorPanel(
                0,
                SIN_CONEXION,
                'No se pudo cerrar la sesión. Revise la conexión e intente de nuevo.',
              );
            }
          }
        }
      }
      const motivo = todas ? 'todas' : 'cerrada';
      avisarPestanas({ tipo: 'salida', motivo });
      irAlLogin(motivo);
    },
    [pedir, sesionPedido, avisarPestanas, irAlLogin],
  );

  const lista = estado.tipo === 'lista';

  // Otras pestañas del panel: su actividad también renueva la sesión, y si una sale, esta
  // también (la cookie es la misma).
  useEffect(() => {
    if (!lista || typeof BroadcastChannel === 'undefined') return;
    const nuevo = new BroadcastChannel(CANAL);
    canal.current = nuevo;
    nuevo.onmessage = (evento: MessageEvent<MensajeCanal>) => {
      const mensaje = evento.data;
      if (mensaje.tipo === 'actividad' && typeof mensaje.en === 'number') {
        ultimaRespuesta.current = Math.max(
          ultimaRespuesta.current,
          Math.min(mensaje.en, Date.now()),
        );
      } else if (mensaje.tipo === 'salida' && MOTIVOS.includes(mensaje.motivo)) {
        irAlLogin(mensaje.motivo);
      }
    };
    return () => {
      canal.current = null;
      nuevo.close();
    };
  }, [lista, irAlLogin]);

  // Revisión periódica de la vigencia, y al volver a la pestaña (los temporizadores de una
  // pestaña en segundo plano se atrasan).
  useEffect(() => {
    if (!lista) return;
    const revisar = () => {
      if (saliendo.current) return;
      const vigencia = revisarVigencia({
        ahora: Date.now(),
        ultimaRespuesta: ultimaRespuesta.current,
        venceAt: venceAt.current,
        topeAvisado: topeAvisado.current,
        inactividadMs: inactividad.current,
      });
      switch (vigencia.tipo) {
        case 'vencida':
          irAlLogin('vencida');
          return;
        case 'inactiva':
          // Por si la API aún la tiene viva (el reloj del equipo puede ir atrasado).
          void pedirApi<void>('auth/logout', { metodo: 'POST', csrf: csrf.current }).catch(
            () => undefined,
          );
          avisarPestanas({ tipo: 'salida', motivo: 'vencida' });
          irAlLogin('vencida');
          return;
        case 'aviso_inactividad':
        case 'aviso_tope': {
          const tipo = vigencia.tipo === 'aviso_tope' ? 'tope' : 'inactividad';
          setAviso((anterior) =>
            anterior?.tipo === tipo && anterior.hasta === vigencia.hasta
              ? anterior
              : { tipo, hasta: vigencia.hasta },
          );
          return;
        }
        default:
          setAviso(null);
      }
    };
    const alCambiarVisibilidad = () => {
      if (document.visibilityState === 'visible') revisar();
    };
    const intervalo = window.setInterval(revisar, REVISION_MS);
    document.addEventListener('visibilitychange', alCambiarVisibilidad);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', alCambiarVisibilidad);
    };
  }, [lista, irAlLogin, avisarPestanas]);

  const seguirEnElPanel = useCallback(async () => {
    try {
      await refrescar();
      setAviso(null);
    } catch (error) {
      if (sesionPerdida(error)) {
        irAlLogin('vencida');
        return;
      }
      throw error;
    }
  }, [refrescar, irAlLogin]);

  const salirDesdeAviso = useCallback(() => {
    setAviso(null);
    // Si ni la API ni la salida de respaldo responden, igual se deja el panel: la sesión vence
    // sola en dos minutos.
    void salir().catch(() => irAlLogin('vencida'));
  }, [salir, irAlLogin]);

  const leerCsrf = useCallback(() => csrf.current, []);
  const nombre = lista ? estado.nombre : '';
  const correo = lista ? estado.correo : '';
  const actualizarDatos = useCallback((datos: { nombre: string; correo: string }) => {
    setEstado((previo) => (previo.tipo === 'lista' ? { ...previo, ...datos } : previo));
  }, []);
  const valor = useMemo<ContextoSesion>(
    () => ({ nombre, correo, pedir, salir, actualizarDatos }),
    [nombre, correo, pedir, salir, actualizarDatos],
  );

  if (estado.tipo !== 'lista') {
    const sinConexion = estado.tipo === 'sin_conexion';
    return (
      <main
        id="contenido"
        className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6"
      >
        <h1 className="sr-only">Panel de Interoffice</h1>
        <RegionMensaje
          mensaje={sinConexion ? estado.mensaje : 'Cargando el panel…'}
          tono={sinConexion ? 'error' : 'info'}
        />
        {sinConexion ? (
          <Boton
            ocupado={estado.reintentando}
            textoOcupado="Reintentando…"
            onClick={() => {
              setEstado({ ...estado, reintentando: true });
              setIntento((n) => n + 1);
            }}
          >
            Reintentar
          </Boton>
        ) : null}
      </main>
    );
  }

  return (
    <Contexto value={valor}>
      {children}
      <DialogoReautenticacion
        abierto={dialogo !== null}
        accion={dialogo?.accion ?? null}
        csrf={leerCsrf}
        correo={correo}
        alConfirmar={confirmar}
        alCancelar={() => terminarReautenticacion(false)}
        alPerderSesion={() => {
          terminarReautenticacion(false);
          irAlLogin('vencida');
        }}
      />
      <AvisoSesion
        aviso={aviso}
        alSeguir={seguirEnElPanel}
        alSalir={salirDesdeAviso}
        alEnterarse={() => {
          topeAvisado.current = true;
          setAviso(null);
        }}
      />
    </Contexto>
  );
}
