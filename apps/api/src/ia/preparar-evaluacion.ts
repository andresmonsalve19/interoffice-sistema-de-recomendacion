import { randomBytes, randomUUID } from 'node:crypto';
import { AGENTES_CONVERSACIONALES } from '@interoffice/ai';
import { type ClientePrisma, Prisma, type ProveedorIA } from '@interoffice/db';
import { hashContrasena } from '../auth-admin/contrasenas.js';
import { cifrar } from '../comun/cifrado.js';
import { contextoClave } from './claves.service.js';

/**
 * Deja una BD desechable lista para correr el set dorado (tarea 7.2, ADR-026): la clave del
 * proveedor cifrada con la MASTER_KEY, como la guarda el panel, y el modelo de cada agente del
 * chat atado a su prompt activo. Es para el flujo `evaluaciones.yml` de GitHub Actions, que
 * levanta su propia BD con el seed ficticio; nunca para una BD con datos o admins reales.
 *
 * La clave y el modelo los registra una cuenta de admin propia, inactiva y sin contraseña
 * conocida: no se puede entrar con ella al panel; solo firma la clave y la auditoría.
 *
 * El embedding de las búsquedas del asesor sale siempre con la clave de OpenAI (ADR-005). Si
 * los agentes usan otro proveedor, `claveEmbeddings` guarda también una de OpenAI para que la
 * búsqueda sea híbrida como en producción; sin ella, el asesor busca solo por palabras.
 */

export const CORREO_ADMIN_EVALUACION = 'evaluacion-ci@evaluacion.invalid';
const NOMBRE_ADMIN_EVALUACION = 'Evaluación automática (CI)';

export interface DatosPreparacion {
  proveedor: ProveedorIA;
  modelo: string;
  temperatura: number;
  maxTokens: number;
  clave: string;
  /** Clave de OpenAI para los embeddings; solo cuenta si `proveedor` no es OPENAI. */
  claveEmbeddings?: string | undefined;
  claveMaestra: Buffer;
  versionClaveMaestra: number;
}

export class PreparacionRechazada extends Error {
  override readonly name = 'PreparacionRechazada';
}

/** Lo que mira `exigirBdDesechable`: así se prueba sin una BD vacía de admins. */
export type BdRevisable = Pick<ClientePrisma, 'adminUser' | 'client'>;

export interface OpcionesPreparacion {
  /** Solo para las pruebas, que corren dentro de una BD con admins: por defecto, la guarda. */
  comprobarBd?: (bd: BdRevisable) => Promise<void>;
}

/**
 * La BD del flujo de CI sale del seed ficticio: no tiene cuentas de admin (salvo la de la
 * evaluación) ni clientes reales. Una BD con admins o clientes reales (la de desarrollo, la de
 * producción) no es de evaluación: no se le cambia la clave ni los modelos. La consola exige
 * además `NODE_ENV=test` y `EVALUACION_BD_DESECHABLE=si`; esta guarda corre otra vez dentro de
 * `prepararEvaluacion`, en la misma transacción que escribe.
 */
export async function exigirBdDesechable(bd: BdRevisable): Promise<void> {
  const admins = await bd.adminUser.count({ where: { email: { not: CORREO_ADMIN_EVALUACION } } });
  if (admins > 0) {
    throw new PreparacionRechazada('La BD tiene cuentas de admin: no es una BD de evaluación.');
  }
  const clientes = await bd.client.count({ where: { esPrueba: false } });
  if (clientes > 0) {
    throw new PreparacionRechazada('La BD tiene clientes reales: no es una BD de evaluación.');
  }
}

export async function prepararEvaluacion(
  bd: ClientePrisma,
  datos: DatosPreparacion,
  { comprobarBd = exigirBdDesechable }: OpcionesPreparacion = {},
): Promise<{ agentes: string[]; embeddings: boolean }> {
  await comprobarBd(bd);
  const activos = await bd.promptVersion.findMany({
    where: { agente: { in: [...AGENTES_CONVERSACIONALES] }, estado: 'ACTIVA' },
    select: { id: true, agente: true },
  });
  const faltan = AGENTES_CONVERSACIONALES.filter((a) => !activos.some((p) => p.agente === a));
  if (faltan.length > 0) {
    throw new PreparacionRechazada(
      `Sin prompt activo: ${faltan.join(', ')}. Corra antes «ia prompts-iniciales --activar».`,
    );
  }
  const passwordHash = await hashContrasena(randomBytes(32).toString('base64url'));
  const claves: { proveedor: ProveedorIA; clave: string }[] = [
    { proveedor: datos.proveedor, clave: datos.clave },
  ];
  if (datos.claveEmbeddings && datos.proveedor !== 'OPENAI') {
    claves.push({ proveedor: 'OPENAI', clave: datos.claveEmbeddings });
  }
  const cifradas = claves.map(({ proveedor, clave }) => {
    const id = randomUUID();
    const enClaro = Buffer.from(clave, 'utf8');
    const apiKeyEnc = new Uint8Array(cifrar(datos.claveMaestra, enClaro, contextoClave(id)));
    enClaro.fill(0);
    return { id, proveedor, apiKeyEnc, last4: clave.slice(-4) };
  });
  const temperatura = new Prisma.Decimal(datos.temperatura).toDecimalPlaces(2);

  await bd.$transaction(async (tx) => {
    // Otra vez, ya en la transacción: entre la primera revisión y esta pudo entrar un admin.
    await comprobarBd(tx);
    const admin = await tx.adminUser.upsert({
      where: { email: CORREO_ADMIN_EVALUACION },
      create: {
        email: CORREO_ADMIN_EVALUACION,
        nombre: NOMBRE_ADMIN_EVALUACION,
        passwordHash,
        recoveryCodesHash: [],
        activo: false,
      },
      update: { activo: false },
      select: { id: true },
    });
    for (const clave of cifradas) {
      await tx.aIProviderConfig.updateMany({
        where: { proveedor: clave.proveedor, activo: true },
        data: { activo: false, apiKeyEnc: new Uint8Array(0) },
      });
      await tx.aIProviderConfig.create({
        data: { ...clave, keyVersion: datos.versionClaveMaestra, createdById: admin.id },
      });
    }
    for (const prompt of activos) {
      const config = {
        proveedor: datos.proveedor,
        modelo: datos.modelo,
        temperatura,
        maxTokens: datos.maxTokens,
        proveedorRespaldo: null,
        modeloRespaldo: null,
        promptVersionId: prompt.id,
      };
      await tx.agentConfig.upsert({
        where: { agente: prompt.agente },
        create: { agente: prompt.agente, ...config },
        update: config,
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: admin.id,
        accion: 'evaluacion.preparada',
        entidad: 'AgentConfig',
        // Ni la clave ni sus últimos 4: solo qué se configuró.
        despues: {
          proveedor: datos.proveedor,
          modelo: datos.modelo,
          agentes: activos.map((p) => p.agente),
          claves: cifradas.map((c) => c.proveedor),
        },
      },
    });
  });
  const embeddings = cifradas.some((c) => c.proveedor === 'OPENAI');
  return { agentes: activos.map((p) => p.agente), embeddings };
}
