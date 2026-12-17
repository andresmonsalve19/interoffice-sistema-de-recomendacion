import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
import { ANOTAR_USO_SESION_MS, VERSION_HABEAS_DATA } from '@interoffice/shared';
import { AjustesService } from '../ajustes/ajustes.service.js';
import { sha256 } from '../auth-admin/codigos.js';
import { PRISMA, RELOJ, type Reloj } from '../configuracion.js';

/**
 * Una sesión viva y coherente, para las rutas del cliente que usan su lista (tarea 3.7). Se
 * obtiene solo con `sesionValidada`; la lista sale de aquí y de ningún otro lado.
 */
export interface SesionValidada {
  id: string;
  /** La lista de precios atada a la sesión en el servidor. */
  priceListId: string;
  /**
   * El cliente de la sesión. Toda sesión es de un cliente que entró con su documento y su
   * contraseña (ADR-036): no hay visitantes ni sesiones a medias.
   */
  clienteVerificadoId: string;
  /**
   * El cliente no ha aceptado la autorización de datos vigente (`VERSION_HABEAS_DATA`): la web
   * se la muestra y `GuardiaCliente` no deja usar el asesor hasta que la acepte (B94 punto 20).
   */
  autorizacionPendiente?: boolean;
}

/**
 * La sesión del cliente al usarla (tarea 3.7, ADR-011). Sin Turnstile ni correo: lo pueden
 * importar los módulos que usan la lista del cliente sin arrastrar la identificación.
 */
@Injectable()
export class SesionClienteService {
  private readonly registro = new Logger(SesionClienteService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(AjustesService) private readonly ajustes: Pick<AjustesService, 'leer'>,
  ) {}

  /**
   * La sesión del token para usar su lista (tarea 3.7), o `null`. Además de viva, la revisa
   * contra la BD en cada uso: que sea de un cliente, que entró con su contraseña (ADR-036), que
   * siga activo y que su lista sea la de la sesión. El CRUD y la importación ya cierran las
   * sesiones al cambiar esas cosas; esto cubre un cambio por otro camino (la BD a mano, una ruta
   * futura) y las sesiones de antes de la contraseña. Una sesión incoherente se cierra.
   */
  async sesionValidada(token: string | null): Promise<SesionValidada | null> {
    if (!token) return null;
    return this.revisar({ tokenHash: sha256(token) });
  }

  /**
   * Vuelve a revisar una sesión ya validada antes de usar su lista o escribir en ella: las
   * herramientas del asesor la reciben al empezar la respuesta, y una respuesta de varios pasos
   * puede durar más que un cambio del admin (ADR-011, ADR-017). `null` si se cerró, venció,
   * quedó incoherente o cambió de lista.
   */
  async sigueVigente(sesion: SesionValidada): Promise<SesionValidada | null> {
    const actual = await this.revisar({ id: sesion.id });
    return actual?.priceListId === sesion.priceListId ? actual : null;
  }

  /**
   * Una sesión sin uso por los minutos de Configuración (30 como máximo) ya no sirve (context/12 B91), aunque
   * no haya vencido: no se cierra, simplemente no se encuentra. Cada uso válido la anota, a lo
   * sumo una vez por `ANOTAR_USO_SESION_MS`.
   */
  private async revisar(
    donde: { tokenHash: string } | { id: string },
  ): Promise<SesionValidada | null> {
    const ahora = this.reloj();
    // Configuración puede bajar los 30 min (ADR-042).
    const { minutosSinUso } = await this.ajustes.leer('clientes');
    const sesion = await this.bd.clientSession.findFirst({
      where: {
        ...donde,
        revokedAt: null,
        expiresAt: { gt: new Date(ahora) },
        ultimoUsoAt: { gt: new Date(ahora - minutosSinUso * 60_000) },
      },
      select: {
        id: true,
        clientId: true,
        priceListId: true,
        otpVerificadoAt: true,
        ultimoUsoAt: true,
        client: { select: { activo: true, priceListId: true, habeasDataVersion: true } },
      },
    });
    if (!sesion) return null;
    const { client: cliente } = sesion;
    // `otpVerificadoAt` es, desde la 0.12.0, cuándo entró con su contraseña (ADR-036).
    const { clientId } = sesion;
    const coherente =
      cliente !== null &&
      sesion.otpVerificadoAt !== null &&
      cliente.activo &&
      cliente.priceListId === sesion.priceListId;
    if (clientId === null || !coherente) {
      // Sin datos del cliente: solo el id interno de la sesión.
      this.registro.warn(`Sesión del cliente incoherente con la BD, se cierra: ${sesion.id}`);
      await this.bd.clientSession.updateMany({
        where: { id: sesion.id, revokedAt: null },
        data: { revokedAt: new Date(this.reloj()) },
      });
      return null;
    }
    if (ahora - sesion.ultimoUsoAt.getTime() >= ANOTAR_USO_SESION_MS) {
      // Con la condición, dos pedidos a la vez no escriben dos veces; si otro la cerró en el
      // medio, no la revive (la cerrada ya no se encuentra).
      await this.bd.clientSession.updateMany({
        where: { id: sesion.id, revokedAt: null, ultimoUsoAt: sesion.ultimoUsoAt },
        data: { ultimoUsoAt: new Date(ahora) },
      });
    }
    return {
      id: sesion.id,
      priceListId: sesion.priceListId,
      clienteVerificadoId: clientId,
      autorizacionPendiente: cliente.habeasDataVersion !== VERSION_HABEAS_DATA,
    };
  }
}
