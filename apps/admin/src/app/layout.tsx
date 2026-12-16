import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import './globals.css';

// Las mismas fuentes de la web, servidas desde el panel (fuentes/LEEME.md): nada sale a Google.
const texto = localFont({
  src: './fuentes/figtree-latin.woff2',
  weight: '400 700',
  display: 'swap',
  variable: '--fuente-texto',
});
const titulo = localFont({
  src: [
    { path: './fuentes/poppins-600-latin.woff2', weight: '600' },
    { path: './fuentes/poppins-700-latin.woff2', weight: '700' },
  ],
  display: 'swap',
  variable: '--fuente-titulo',
});

export const metadata: Metadata = {
  title: 'Admin · Interoffice',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#2d318c' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Cada página se genera en la solicitud: la CSP lleva un nonce nuevo cada vez (src/proxy.ts).
  await connection();
  return (
    <html lang="es-CO" className={`${texto.variable} ${titulo.variable}`}>
      <body className="min-h-dvh bg-sol font-sans text-tinta antialiased">{children}</body>
    </html>
  );
}
