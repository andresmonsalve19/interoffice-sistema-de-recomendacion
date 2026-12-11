import { crearApp } from './app.js';
import { leerEntorno } from './entorno.js';

const entorno = leerEntorno();
// Validada y en memoria: fuera del entorno del proceso no la heredan procesos hijos ni la lee
// una dependencia que recorra process.env (auditoría de la 3.2).
delete process.env['MASTER_KEY'];
const app = await crearApp(entorno);
// Fastify registra en JSON la dirección en la que escucha.
await app.listen({ port: entorno.API_PUERTO, host: '0.0.0.0' });
