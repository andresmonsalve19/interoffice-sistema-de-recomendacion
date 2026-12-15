import { encode } from 'uqr';

/**
 * QR del enrolamiento TOTP, dibujado en el navegador: el secreto no sale a ningún servicio de
 * terceros. Un solo `<path>` con un cuadrado por módulo y el margen de 4 módulos del estándar.
 */
export function CodigoQr({ texto, etiqueta }: { texto: string; etiqueta: string }) {
  const { data, size } = encode(texto, { ecc: 'M', border: 4 });
  let trazo = '';
  data.forEach((fila, y) =>
    fila.forEach((negro, x) => {
      if (negro) trazo += `M${x} ${y}h1v1h-1z`;
    }),
  );
  return (
    <svg
      role="img"
      aria-label={etiqueta}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="h-56 w-56 bg-white"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={trazo} fill="#000" />
    </svg>
  );
}
