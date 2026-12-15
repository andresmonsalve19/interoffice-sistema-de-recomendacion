import type { ClientePrisma } from '@interoffice/db';

/**
 * El cliente de la transacción de una prueba, con `$transaction` hecho de SAVEPOINT: el código
 * que abre su propia transacción corre dentro de la de la prueba, que al final se deshace. (Copia
 * de la de `apps/api/src/pruebas/app-bd.prueba.ts`.)
 */
export function conPuntosDeGuardado(tx: ClientePrisma): ClientePrisma {
  let siguiente = 0;
  const bd: ClientePrisma = new Proxy(tx, {
    get(objetivo, propiedad, receptor) {
      if (propiedad === '$transaction') {
        return async (operacion: unknown) => {
          if (typeof operacion !== 'function') {
            throw new Error('Use $transaction con una función (sin lotes).');
          }
          const nombre = `sp_${++siguiente}`;
          await tx.$executeRawUnsafe(`SAVEPOINT ${nombre}`);
          try {
            const resultado: unknown = await (operacion as (b: ClientePrisma) => unknown)(bd);
            await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${nombre}`);
            return resultado;
          } catch (error) {
            await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${nombre}`);
            throw error;
          }
        };
      }
      return Reflect.get(objetivo, propiedad, receptor) as unknown;
    },
  });
  return bd;
}
