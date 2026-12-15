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
   * El cliente, solo si verificó el código del correo en esta sesión. En la lista sin código
   * basta el documento, que no prueba quién es: esa sesión no expone el cliente, así que ninguna
   * ruta puede mostrar sus datos (nombre, correo, cotizaciones o conversaciones; ADR-010) sin
   * el código.
   */
  clienteVerificadoId: string | null;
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
   * contra la BD en cada uso: sin cliente, solo la lista por defecto; con cliente, que siga
   * activo, que su lista sea la de la sesión y, si la lista exige código, que lo haya verificado.
   * El CRUD y la importación ya cierran las sesiones al cambiar esas cosas; esto cubre un cambio
   * por otro camino (la BD a mano, una ruta futura). Una sesión incoherente se cierra.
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
        priceList: { select: { esDefault: true, requiereOtp: true } },
        client: { select: { activo: true, priceListId: true } },
      },
    });
    if (!sesion) return null;
    const { client: cliente, priceList: lista } = sesion;
    const coherente =
      cliente === null
        ? sesion.clientId === null && lista.esDefault
        : cliente.activo &&
          cliente.priceListId === sesion.priceListId &&
          (!lista.requiereOtp || sesion.otpVerificadoAt !== null);
    if (!coherente) {
      // Sin datos del cliente: solo el id interno de la sesión.
      this.registro.warn(`Sesión del cliente incoherente con la BD, se cierra: ${sesion.id}`);
      await this.bd.clientSession.updateMany({
        where: { id: sesion.id, revokedAt: null },
        data: { revokedAt: new Date(this.reloj()) },
      });
      return null;
    }
    return {
      id: sesion.id,
      priceListId: sesion.priceListId,
      clienteVerificadoId: sesion.otpVerificadoAt === null ? null : sesion.clientId,
    };
  }
}
