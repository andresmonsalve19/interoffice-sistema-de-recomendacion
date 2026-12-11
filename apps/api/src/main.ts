import { crearApp } from './app.js';
import { leerEntorno } from './entorno.js';

const entorno = leerEntorno();
const app = await crearApp(entorno);
await app.listen({ port: entorno.API_PUERTO, host: '0.0.0.0' });
console.info(`API escuchando en el puerto ${entorno.API_PUERTO}`);
