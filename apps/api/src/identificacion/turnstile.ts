import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENTORNO } from '../configuracion.js';
import { type Entorno, esSecretoTurnstileDePrueba } from '../entorno.js';

/**
 * Acción declarada en el widget: un token de un formulario no sirve en otro. `admin-login` es
 * del panel; las demás, de la web.
 */
export type AccionTurnstile =
  'identificar' | 'contrasena' | 'registro' | 'recuperar' | 'admin-login';

export interface VerificadorTurnstile {
  /** ¿El token es válido, de esta web y de esta acción? Ante cualquier falla, `false`. */
  verificar(token: string, ip: string, accion: AccionTurnstile): Promise<boolean>;
}

const URL_VERIFICACION = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Cloudflare documenta tokens de hasta 2048 caracteres. */
const LARGO_MAXIMO_TOKEN = 2048;

const TOPE_MS = 5_000;

interface RespuestaSiteverify {
  success?: unknown;
  hostname?: unknown;
  action?: unknown;
}

/**
 * Verifica el token de Turnstile con Cloudflare (docs/03 §2). Falla cerrado: si Cloudflare no
 * responde en 5 s, no hay identificación ni login. El token debe venir del host de la web o,
 * en el login del admin, del host del panel. Con la clave de prueba (solo con la web y el panel
 * locales) no se revisan el host ni la acción, que Cloudflare responde fijos.
 */
@Injectable()
export class TurnstileCloudflare implements VerificadorTurnstile {
  private readonly registro = new Logger(TurnstileCloudflare.name);
  private readonly hostWeb: string;
  private readonly hostAdmin: string;

  constructor(@Inject(ENTORNO) private readonly entorno: Entorno) {
    this.hostWeb = new URL(entorno.WEB_ORIGEN).hostname;
    this.hostAdmin = new URL(entorno.ADMIN_ORIGEN).hostname;
  }

  async verificar(token: string, ip: string, accion: AccionTurnstile): Promise<boolean> {
    if (token.length === 0 || token.length > LARGO_MAXIMO_TOKEN) return false;
    const cuerpo = new URLSearchParams({
      secret: this.entorno.TURNSTILE_SECRET,
      response: token,
      remoteip: ip,
    });
    let datos: RespuestaSiteverify;
    try {
      const respuesta = await fetch(URL_VERIFICACION, {
        method: 'POST',
        body: cuerpo,
        // Una redirección llevaría la clave secreta a otra URL (ASVS 15.3.2): falla cerrado.
        redirect: 'error',
        signal: AbortSignal.timeout(TOPE_MS),
      });
      if (!respuesta.ok) {
        this.registro.warn(`Turnstile respondió ${respuesta.status}`);
        return false;
      }
      datos = (await respuesta.json()) as RespuestaSiteverify;
    } catch (error) {
      // Sin el token ni la clave: solo el tipo de falla.
      this.registro.warn(`Turnstile no respondió: ${(error as Error).name}`);
      return false;
    }
    if (datos.success !== true) return false;
    if (esSecretoTurnstileDePrueba(this.entorno.TURNSTILE_SECRET)) return true;
    const host = accion === 'admin-login' ? this.hostAdmin : this.hostWeb;
    return datos.hostname === host && datos.action === accion;
  }
}
