/**
 * El `ipHash` de las sesiones de las evaluaciones (`evaluacion.service`): no es una conexión real.
 * Vive en `@interoffice/shared` para que el worker no borre la marca (ADR-045).
 */
export { IP_EVALUACION } from '@interoffice/shared';
