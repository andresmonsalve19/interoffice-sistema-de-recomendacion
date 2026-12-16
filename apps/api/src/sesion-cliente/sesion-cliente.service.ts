import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientePrisma } from '@interoffice/db';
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

  private async revisar(
    donde: { tokenHash: string } | { id: string },
  ): Promise<SesionValidada | null> {
    const sesion = await this.bd.clientSession.findFirst({
      where: {
        ...donde,
        revokedAt: null,
        expiresAt: { gt: new Date(this.reloj()) },
      },
      select: {
        id: true,
        clientId: true,
        priceListId: true,
        otpVerificadoAt: true,
        client: { select: { activo: true, priceListId: true } },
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
    return { id: sesion.id, priceListId: sesion.priceListId, clienteVerificadoId: clientId };
  }
}
