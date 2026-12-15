import type { ClientePrisma } from '@interoffice/db';
import { numerosLargos, ocultarDatosPersonales } from '@interoffice/shared';

/** Los números de los textos que se consultan como posibles códigos de producto. */
export const CANDIDATOS_A_CODIGO = 20;

/**
 * Una función que oculta los datos personales de los textos dados (ADR-019), conservando los
 * números que son códigos de producto activos del catálogo. La usan el chat (5.4) y el
 * evaluador (7.1): al proveedor nunca va un correo ni un número largo del cliente.
 */
export async function crearOcultador(
  bd: Pick<ClientePrisma, 'product'>,
  textos: readonly string[],
): Promise<(texto: string) => string> {
  // Con tope: el primer texto va primero, y un historial lleno de números no agranda la
  // consulta. Un candidato que no alcanza a consultarse se oculta (es lo seguro).
  const candidatos = [...new Set(textos.flatMap(numerosLargos))].slice(0, CANDIDATOS_A_CODIGO);
  const codigos =
    candidatos.length === 0
      ? []
      : await bd.product.findMany({
          where: { codigo: { in: candidatos }, activo: true },
          select: { codigo: true },
        });
  const conservar = new Set(codigos.map((p) => p.codigo).filter((c) => c !== null));
  return (texto) => ocultarDatosPersonales(texto, conservar);
}
