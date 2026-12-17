import { crearClientePrisma } from '@interoffice/db';

/**
 * Crea una cotización ficticia para las pruebas e2e del panel (etapa 6): un cliente de prueba
 * (`esPrueba`) de la lista 1 y una cotización suya con una línea, sin correo. Imprime el id de la
 * cotización. Solo para la base local de las e2e (`E2E_DATABASE_URL`).
 */
const url = process.env['DATABASE_URL'] ?? '';
const { hostname } = new URL(url);
if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
  throw new Error('DATABASE_URL debe ser una base de este equipo.');
}
const bd = crearClientePrisma(url, { maxConexiones: 1 });
try {
  const marca = Date.now();
  const lista = await bd.priceList.findFirstOrThrow({
    orderBy: { numero: 'asc' },
    select: { id: true, numero: true },
  });
  const cliente = await bd.client.create({
    data: {
      tipo: 'PERSONA_NATURAL',
      tipoDoc: 'CC',
      documento: `9${String(marca).slice(-9)}`,
      nombre: 'CLIENTE E2E SEGUIMIENTO',
      email: `seguimiento.e2e.${marca}@ejemplo.invalid`,
      priceListId: lista.id,
      origen: 'ADMIN',
      esPrueba: true,
    },
    select: { id: true },
  });
  const cotizacion = await bd.quote.create({
    data: {
      clientId: cliente.id,
      priceListNumero: lista.numero,
      ivaPorcentaje: 19,
      subtotal: 200_000n,
      iva: 38_000n,
      total: 238_000n,
      enviadaA: [],
      envioEstado: 'NO_ENVIADA',
      items: {
        create: {
          referencia: 'E2E-SEGUIMIENTO',
          descripcion: 'Silla de prueba e2e',
          cantidad: 2,
          precioUnit: 100_000,
        },
      },
    },
    select: { id: true },
  });
  process.stdout.write(`${cotizacion.id}\n`);
} finally {
  await bd.$disconnect();
}
