import { crearGeneradorOpenAI, ErrorDeEmbeddings } from '@interoffice/ai';
import { crearClientePrisma } from '@interoffice/db';
import { leerEntornoEmbeddings } from '../entorno.js';
import { actualizarEmbeddings, buscarPorTexto } from './embeddings.js';

/**
 * Embeddings del catálogo (tarea 2.6, ADR-005), con DATABASE_URL y OPENAI_API_KEY del entorno:
 *
 *   pnpm --filter @interoffice/worker embeddings productos        calcula los que faltan
 *   pnpm --filter @interoffice/worker embeddings buscar "<texto>"  10 productos más cercanos
 *   pnpm --filter @interoffice/worker embeddings aceptacion        criterio de la tarea 2.6
 *
 * Solo envía a OpenAI el texto de los productos y la búsqueda: ningún dato de clientes.
 */

/** Criterio de aceptación de la tarea 2.6 (docs/01). */
const ACEPTACION = { consulta: 'silla para cajero con apoyo de pies', prefijo: 'DC-' };

const USO =
  'Uso: embeddings productos | embeddings buscar "<texto>" [límite] | embeddings aceptacion';

/** Textos de la BD a la terminal sin caracteres de control (como los CLI de la importación). */
const escribir = (texto: string) => texto.replace(/[\p{Cc}\p{Cf}]/gu, '�');

async function main(argumentos: string[]): Promise<number> {
  const [comando, ...resto] = argumentos;
  if (!comando || !['productos', 'buscar', 'aceptacion'].includes(comando)) {
    console.error(USO);
    return 2;
  }
  const entorno = leerEntornoEmbeddings();
  const prisma = crearClientePrisma(entorno.DATABASE_URL, { maxConexiones: 2 });
  const generador = crearGeneradorOpenAI({ clave: entorno.OPENAI_API_KEY });
  try {
    if (comando === 'productos') {
      const { actualizados } = await actualizarEmbeddings(prisma, generador);
      console.info(`${actualizados} embeddings calculados (${generador.modelo}).`);
      return 0;
    }
    const consulta = comando === 'buscar' ? (resto[0] ?? '') : ACEPTACION.consulta;
    const limite = comando === 'buscar' && resto[1] ? Number(resto[1]) : 10;
    const cercanos = await buscarPorTexto(prisma, generador, consulta, limite);
    if (cercanos.length === 0) {
      console.error('No hay embeddings: corra primero "embeddings productos".');
      return 1;
    }
    console.info(`Búsqueda: ${escribir(consulta)}`);
    for (const p of cercanos) {
      const codigo = p.codigo ? `${escribir(p.codigo)}  ` : '';
      console.info(`${p.distancia.toFixed(4)}  ${codigo}${escribir(p.referencia)}`);
    }
    if (comando === 'aceptacion') {
      const primero = cercanos[0]?.referencia ?? '';
      const pasa = primero.startsWith(ACEPTACION.prefijo);
      console.info(
        pasa
          ? `Pasa: el primer resultado es ${escribir(primero)}.`
          : `No pasa: el primer resultado debía empezar por ${ACEPTACION.prefijo}.`,
      );
      return pasa ? 0 : 1;
    }
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

main(process.argv.slice(2)).then(
  (codigo) => process.exit(codigo),
  (error: unknown) => {
    // Solo el mensaje: el error de la BD podría traer la URL, y el del proveedor, los textos.
    const estado = error instanceof ErrorDeEmbeddings && error.estadoHttp;
    const mensaje = error instanceof Error ? error.message : String(error);
    console.error(`[embeddings] ${escribir(mensaje)}${estado ? ` (HTTP ${estado})` : ''}`);
    process.exit(1);
  },
);
