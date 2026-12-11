import { crearApp } from './app.js';
import { leerEntorno } from './entorno.js';

const entorno = leerEntorno();
const app = await crearApp(entorno);
// Fastify registra en JSON la dirección en la que escucha.
await app.listen({ port: entorno.API_PUERTO, host: '0.0.0.0' });
