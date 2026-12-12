import type { ReactNode } from 'react';
import { MarcoPanel } from '../../componentes/marco-panel';
import { ProveedorSesion } from '../../lib/sesion';

/** Todo lo que está detrás del login: la sesión se revisa al abrir (GET auth/sesion). */
export default function LayoutPanel({ children }: { children: ReactNode }) {
  return (
    <ProveedorSesion>
      <MarcoPanel>{children}</MarcoPanel>
    </ProveedorSesion>
  );
}
