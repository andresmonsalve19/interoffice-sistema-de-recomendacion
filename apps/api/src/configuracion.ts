/** Tokens de inyección de lo que se arma una sola vez al arrancar (app.module.ts). */

/** Las variables de entorno ya validadas (`Entorno`). */
export const ENTORNO = Symbol('ENTORNO');

/** El cliente Prisma de la API (rol de la aplicación, solo DML). */
export const PRISMA = Symbol('PRISMA');

/** Reloj inyectable (ms) para probar vencimientos y cachés sin esperas reales. */
export const RELOJ = Symbol('RELOJ');
export type Reloj = () => number;
