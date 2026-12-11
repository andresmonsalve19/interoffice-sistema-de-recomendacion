import { Inject, Injectable } from '@nestjs/common';
import { comprobarBaseDeDatos, type EstadoBaseDeDatos } from '@interoffice/db';

export const URL_BASE_DE_DATOS = Symbol('URL_BASE_DE_DATOS');

export interface ReporteSalud {
  estado: 'ok' | 'degradado';
  baseDeDatos: EstadoBaseDeDatos;
}

@Injectable()
export class SaludService {
  constructor(@Inject(URL_BASE_DE_DATOS) private readonly urlBaseDeDatos: string) {}

  async revisar(): Promise<ReporteSalud> {
    const baseDeDatos = await comprobarBaseDeDatos(this.urlBaseDeDatos);
    return { estado: baseDeDatos === 'ok' ? 'ok' : 'degradado', baseDeDatos };
  }
}
