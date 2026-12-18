/**
 * Arma el lector de cada proveedor con la credencial que pegó el admin (ADR-047), ya abierta. Una
 * credencial que no sirve lanza un error con nombre (sin su contenido): el panel lo muestra.
 */
import type { ProveedorIA } from '@interoffice/db';
import type { ArmarLector } from './costos-proveedores.js';
import {
  ErrorProveedor,
  leerCuentaServicio,
  lectorAnthropic,
  lectorGoogle,
  lectorOpenAI,
  TABLA_FACTURACION,
} from './lectores.js';

export function armadorDeLectores(pedir: typeof fetch = fetch): ArmarLector {
  return (proveedor: ProveedorIA, { texto, tabla }) => {
    switch (proveedor) {
      case 'OPENAI':
        return lectorOpenAI(texto, pedir);
      case 'ANTHROPIC':
        return lectorAnthropic(texto, pedir);
      case 'GOOGLE': {
        if (!tabla || !TABLA_FACTURACION.test(tabla)) {
          throw new ErrorProveedor('TablaInvalida', 'La tabla de la facturación no sirve.');
        }
        let cuenta;
        try {
          cuenta = leerCuentaServicio(texto);
        } catch {
          throw new ErrorProveedor('CuentaInvalida', 'La cuenta de servicio no sirve.');
        }
        return lectorGoogle(cuenta, tabla, pedir);
      }
    }
  };
}
