import { isIPv6 } from 'node:net';

/**
 * La IP con la que cuentan los límites y la huella de la sesión. Una IPv4 queda tal cual (y la
 * IPv4 mapeada en IPv6, `::ffff:1.2.3.4`, como IPv4). Una IPv6 se reduce a su red /64, que es
 * lo mínimo que recibe un hogar o un servidor: cambiar de dirección dentro de ella no da
 * intentos nuevos (ADR-010).
 */
export function agruparIp(ip: string): string {
  const sinZona = ip.split('%')[0] ?? ip;
  const mapeada = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(sinZona);
  if (mapeada?.[1]) return mapeada[1];
  if (!isIPv6(sinZona)) return ip;
  const [cabeza = '', cola] = sinZona.toLowerCase().split('::');
  const grupos = (texto: string) => (texto === '' ? [] : texto.split(':'));
  let todos = grupos(cabeza);
  if (cola !== undefined) {
    const fin = grupos(cola);
    todos = [
      ...todos,
      ...Array<string>(Math.max(0, 8 - todos.length - fin.length)).fill('0'),
      ...fin,
    ];
  }
  return `${todos
    .slice(0, 4)
    .map((grupo) => grupo.padStart(4, '0'))
    .join(':')}::/64`;
}
