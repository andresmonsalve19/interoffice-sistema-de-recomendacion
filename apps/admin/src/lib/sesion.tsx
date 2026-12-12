'use client';

import { useRouter } from 'next/navigation';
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
import { DialogoReautenticacion } from '../componentes/dialogo-reautenticacion';
import { Boton, RegionMensaje } from '../componentes/ui';
import { conReautenticacion, ErrorPanel, mensajeDe, type OpcionesPedido, pedirApi } from './api';
import type { RespuestaReautenticar, RespuestaSesion } from './contrato';

/** Motivos con que el panel manda a `/ingresar` (el login los explica). */
export type MotivoSalida = 'vencida' | 'cerrada' | 'todas';

interface ContextoSesion {
  nombre: string;
  /** Hasta cuándo vale la reautenticación; `null` si no hay una vigente. */
  reautenticacionHasta: Date | null;
  /**
   * Llama a la API con el token CSRF de la sesión. Si la API pide reautenticación, abre el
   * diálogo y repite la acción una vez; si la sesión venció, lleva al login.
   */
  pedir: <T>(ruta: string, opciones?: Omit<OpcionesPedido, 'csrf'>) => Promise<T>;
  /** Termina en el login; `todas` cierra además las sesiones de otros equipos. */
  salir: (todas?: boolean) => Promise<void>;
}

const Contexto = createContext<ContextoSesion | null>(null);

export function useSesion(): ContextoSesion {
  const contexto = useContext(Contexto);
  if (!contexto) throw new Error('useSesion fuera de ProveedorSesion');
  return contexto;
}

type Estado =
  | { tipo: 'cargando' }
  | { tipo: 'sin_conexion'; mensaje: string }
  | { tipo: 'lista'; nombre: string; reautenticacionHasta: Date | null };

/** La API ya no reconoce la sesión (venció, se cerró o quedó a mitad del segundo paso). */
export function sesionPerdida(error: unknown): boolean {
  return (
    error instanceof ErrorPanel &&
    (error.codigo === 'no_autenticado' || error.codigo === 'segundo_factor_pendiente')
  );
}

function fecha(iso: string | null): Date | null {
  return iso === null ? null : new Date(iso);
}

/**
 * Sesión del panel en memoria (nunca en localStorage). Al montar pide `GET auth/sesion`, que
 * exige la sesión completa: sin ella, o a mitad del segundo paso, se vuelve al login.
 */
export function ProveedorSesion({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [intento, setIntento] = useState(0);
  const csrf = useRef<string | null>(null);
  const saliendo = useRef(false);
  const [dialogoAbierto, setDialogoAbierto] = useState(false);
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

  useEffect(() => {
    const control = new AbortController();
    pedirApi<RespuestaSesion>('auth/sesion', { senal: control.signal })
      .then((sesion) => {
        csrf.current = sesion.csrf;
        setEstado({
          tipo: 'lista',
          nombre: sesion.nombre,
          reautenticacionHasta: fecha(sesion.reautenticacionHasta),
        });
      })
      .catch((error: unknown) => {
        if (control.signal.aborted) return;
        if (error instanceof ErrorPanel && error.estado === 401) {
          // Sin sesión al abrir el panel no es un vencimiento: el login no muestra aviso.
          saliendo.current = true;
          router.replace('/ingresar');
          return;
        }
        setEstado({ tipo: 'sin_conexion', mensaje: mensajeDe(error) });
      });
    return () => control.abort();
  }, [router, intento]);

  /** Abre el diálogo (uno solo aunque varias acciones lo pidan a la vez). */
  const reautenticar = useCallback((): Promise<boolean> => {
    if (reautenticacion.current) return reautenticacion.current.promesa;
    let resolver: (confirmada: boolean) => void = () => undefined;
    const promesa = new Promise<boolean>((resolve) => {
      resolver = resolve;
    });
    reautenticacion.current = { promesa, resolver };
    setDialogoAbierto(true);
    return promesa;
  }, []);

  const terminarReautenticacion = useCallback((confirmada: boolean) => {
    setDialogoAbierto(false);
    const pendiente = reautenticacion.current;
    reautenticacion.current = null;
    pendiente?.resolver(confirmada);
  }, []);

  const confirmar = useCallback(
    (respuesta: RespuestaReautenticar) => {
      // Primero el token nuevo (la sesión rotó); después se repite la acción.
      csrf.current = respuesta.csrf;
      setEstado((anterior) =>
        anterior.tipo === 'lista'
          ? { ...anterior, reautenticacionHasta: fecha(respuesta.reautenticacionHasta) }
          : anterior,
      );
      terminarReautenticacion(true);
    },
    [terminarReautenticacion],
  );

  const pedir = useCallback(
    async <T,>(ruta: string, opciones: Omit<OpcionesPedido, 'csrf'> = {}): Promise<T> => {
      try {
        return await conReautenticacion(
          () => pedirApi<T>(ruta, { ...opciones, csrf: csrf.current }),
          reautenticar,
        );
      } catch (error) {
        // Solo la sesión perdida; un 401 `credenciales_invalidas` (contraseña actual errada al
        // cambiarla) se muestra en el formulario.
        if (sesionPerdida(error)) irAlLogin('vencida');
        throw error;
      }
    },
    [reautenticar, irAlLogin],
  );

  const salir = useCallback(
    async (todas = false) => {
      try {
        if (todas) {
          await pedir<void>('auth/logout-todas', { metodo: 'POST' });
        } else {
          await pedirApi<void>('auth/logout', { metodo: 'POST', csrf: csrf.current });
        }
      } catch (error) {
        // Cerrar todas debe confirmarse: si falló, la persona tiene que saberlo.
        if (todas) throw error;
        // Salir de este equipo: aunque la API no responda, se sale del panel.
      }
      irAlLogin(todas ? 'todas' : 'cerrada');
    },
    [pedir, irAlLogin],
  );

  const leerCsrf = useCallback(() => csrf.current, []);
  const nombre = estado.tipo === 'lista' ? estado.nombre : '';
  const reautenticacionHasta = estado.tipo === 'lista' ? estado.reautenticacionHasta : null;
  const valor = useMemo<ContextoSesion>(
    () => ({ nombre, reautenticacionHasta, pedir, salir }),
    [nombre, reautenticacionHasta, pedir, salir],
  );

  if (estado.tipo !== 'lista') {
    return (
      <main
        id="contenido"
        className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6"
      >
        {estado.tipo === 'sin_conexion' ? (
          <>
            <RegionMensaje mensaje={estado.mensaje} />
            <Boton
              onClick={() => {
                setEstado({ tipo: 'cargando' });
                setIntento((n) => n + 1);
              }}
            >
              Reintentar
            </Boton>
          </>
        ) : (
          <p role="status" className="text-center text-neutral-700">
            Cargando el panel…
          </p>
        )}
      </main>
    );
  }

  return (
    <Contexto value={valor}>
      {children}
      <DialogoReautenticacion
        abierto={dialogoAbierto}
        csrf={leerCsrf}
        alConfirmar={confirmar}
        alCancelar={() => terminarReautenticacion(false)}
        alPerderSesion={() => {
          terminarReautenticacion(false);
          irAlLogin('vencida');
        }}
      />
    </Contexto>
  );
}
