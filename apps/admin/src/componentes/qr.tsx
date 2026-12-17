import { encode } from 'uqr';

/**
 * QR del enrolamiento TOTP, dibujado en el navegador: el secreto no sale a ningún servicio de
 * terceros. Un solo `<path>` con un cuadrado por módulo y el margen de 4 módulos del estándar.
 */
export function CodigoQr({
  texto,
  etiqueta,
  className = 'h-56 w-56 bg-white',
}: {
  texto: string;
  etiqueta: string;
  /** Tamaño y marco; por defecto, el del ingreso (224 px). */
  className?: string;
}) {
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
      className={className}
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={trazo} fill="#000" />
    </svg>
  );
}
