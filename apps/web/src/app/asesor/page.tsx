import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Asesor } from './asesor';
import { COOKIE_RIEL } from './preferencias';

// Mismo formato que los pasos del inicio: «qué es · Asesor Interoffice» (WCAG 2.4.2).
export const metadata: Metadata = { title: 'Offi, tu asesor virtual · Asesor Interoffice' };

/** La página de Offi: el menú, la conversación y la cotización los arma `Asesor`. */
export default async function PaginaAsesor() {
  const rielAbierto = (await cookies()).get(COOKIE_RIEL)?.value === 'abierto';
  return <Asesor rielAbierto={rielAbierto} />;
}
