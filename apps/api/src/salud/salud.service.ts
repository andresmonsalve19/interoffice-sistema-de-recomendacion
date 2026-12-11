import { Inject, Injectable } from '@nestjs/common';
import type { EstadoBaseDeDatos } from '@interoffice/db';

/** Función que comprueba la base de datos (inyectable para pruebas). */
export const COMPROBAR_BASE_DE_DATOS = Symbol('COMPROBAR_BASE_DE_DATOS');
export type ComprobarBaseDeDatos = () => Promise<EstadoBaseDeDatos>;

/** Reloj inyectable (ms) para probar la caché sin esperas reales. */
export const RELOJ = Symbol('RELOJ');
export type Reloj = () => number;

/** Vigencia del último resultado: limita a 1 conexión a la BD cada 5 s, sin importar el tráfico. */
export const VIGENCIA_CACHE_MS = 5_000;

export interface ReporteSalud {
  estado: 'ok' | 'degradado';
  baseDeDatos: EstadoBaseDeDatos;
}

@Injectable()
export class SaludService {
  private ultimo: { reporte: ReporteSalud; en: number } | undefined;
  private enCurso: Promise<ReporteSalud> | undefined;

  constructor(
    @Inject(COMPROBAR_BASE_DE_DATOS) private readonly comprobar: ComprobarBaseDeDatos,
    @Inject(RELOJ) private readonly ahora: Reloj,
  ) {}

  /**
   * Devuelve el estado con caché corta y una sola comprobación compartida entre
   * peticiones simultáneas: el endpoint es público y no debe poder agotar las
   * conexiones de PostgreSQL.
   */
  revisar(): Promise<ReporteSalud> {
    if (this.ultimo && this.ahora() - this.ultimo.en < VIGENCIA_CACHE_MS) {
      return Promise.resolve(this.ultimo.reporte);
    }
    this.enCurso ??= this.comprobar()
      .then((baseDeDatos): ReporteSalud => {
        const reporte: ReporteSalud = {
          estado: baseDeDatos === 'ok' ? 'ok' : 'degradado',
          baseDeDatos,
        };
        this.ultimo = { reporte, en: this.ahora() };
        return reporte;
      })
      .finally(() => {
        this.enCurso = undefined;
      });
    return this.enCurso;
  }
}
