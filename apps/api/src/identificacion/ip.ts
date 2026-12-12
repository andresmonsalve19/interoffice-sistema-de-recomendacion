import { isIPv4, isIPv6 } from 'node:net';

/**
 * La IP con la que cuentan los límites y la huella de la sesión. Una IPv4 queda tal cual (y la
 * IPv4 mapeada en IPv6, `::ffff:1.2.3.4` o `::ffff:102:304`, como IPv4). Una IPv6 se reduce a
 * su red /64, que es lo mínimo que recibe un hogar o un servidor: cambiar de dirección dentro
 * de ella no da intentos nuevos (ADR-010).
 */
export function agruparIp(ip: string): string {
  const sinZona = ip.split('%')[0] ?? ip;
  if (!isIPv6(sinZona)) return ip;
  const grupos = expandir(sinZona.toLowerCase());
  const [g0, g1, g2, g3, g4, g5, g6 = 0, g7 = 0] = grupos;
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff].join('.');
  }
  return `${grupos
    .slice(0, 4)
    .map((grupo) => grupo.toString(16).padStart(4, '0'))
    .join(':')}::/64`;
}

/** Los 8 grupos de 16 bits de una IPv6 válida (con `::` o una IPv4 al final). */
function expandir(ip: string): number[] {
  const partes = (texto: string): number[] =>
    texto === ''
      ? []
      : texto.split(':').flatMap((parte) => {
          if (!isIPv4(parte)) return [Number.parseInt(parte, 16)];
          const [a = 0, b = 0, c = 0, d = 0] = parte.split('.').map(Number);
          return [(a << 8) | b, (c << 8) | d];
        });
  const [cabeza = '', cola] = ip.split('::');
  if (cola === undefined) return partes(cabeza);
  const inicio = partes(cabeza);
  const fin = partes(cola);
  return [...inicio, ...Array<number>(8 - inicio.length - fin.length).fill(0), ...fin];
}
