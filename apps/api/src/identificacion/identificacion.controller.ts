import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { MAX_CONTRASENA_CLIENTE, MIN_CONTRASENA_CLIENTE } from '@interoffice/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AjustesService } from '../ajustes/ajustes.service.js';
import { TextosLegalesService } from '../ajustes/textos-legales.service.js';
import { origenValido, sitioPermitido } from '../auth-admin/csrf.js';
import {
  GALLETA_CLIENTE,
  galletaBorrada,
  galletaDeSesion,
  leerToken,
} from '../auth-admin/galleta.js';
import { campos, problemasDeIdentidad } from '../clientes/clientes.esquemas.js';
import { ErrorApi } from '../comun/error-api.js';
import { conTiempoMinimo } from '../comun/tiempo-minimo.js';
import { ValidacionZod } from '../comun/validacion.js';
import { ENTORNO } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { type Contexto, type Galleta, IdentificacionService } from './identificacion.service.js';
import { agruparIp } from './ip.js';
import { Limitador, REGLAS } from './limitador.js';
import { TIEMPO_MINIMO } from './tokens.js';

/** El token del widget de Turnstile (hasta 2048 caracteres, según Cloudflare). */
const turnstile = z.string().min(1).max(2048);

/** La contraseña al entrar: no se revisa su forma, solo el tope (no se calcula argon2 sobre basura). */
const contrasena = z.string().min(1, 'Escriba su contraseña.').max(MAX_CONTRASENA_CLIENTE);

/** La contraseña nueva: entre 8 y 256 puntos de código (ADR-036). */
const contrasenaNueva = z
  .string()
  .max(MAX_CONTRASENA_CLIENTE)
  .refine((texto) => [...texto].length >= MIN_CONTRASENA_CLIENTE, {
    message: `Debe tener al menos ${MIN_CONTRASENA_CLIENTE} caracteres.`,
  });

const documento = {
  tipoDoc: campos.tipoDoc,
  documento: campos.documento,
  dv: campos.dv.default(null),
  turnstile,
};

/**
 * Las reglas del DV (context/08: el NIT se valida con su DV). El tipo no se pide aquí: con
 * PERSONA_NATURAL solo se revisa el DV.
 */
function revisarDocumento(
  valor: { tipoDoc: z.output<typeof campos.tipoDoc>; documento: string; dv: number | null },
  ctx: z.RefinementCtx,
) {
  for (const { campo, mensaje } of problemasDeIdentidad({ ...valor, tipo: 'PERSONA_NATURAL' })) {
    ctx.addIssue({ code: 'custom', path: [campo], message: mensaje });
  }
}

const esquemaIdentificar = z.strictObject(documento).superRefine(revisarDocumento);

const esquemaIngresar = z.strictObject({ ...documento, contrasena }).superRefine(revisarDocumento);

const esquemaCrearContrasena = z
  .strictObject({ ...documento, contrasena: contrasenaNueva })
  .superRefine(revisarDocumento);

/** Pedir el enlace para cambiar la contraseña: el documento, como al identificarse (ADR-038). */
const esquemaRecuperar = z.strictObject(documento).superRefine(revisarDocumento);

/** El token del enlace: 32 bytes en base64url, sin relleno (`nuevoToken`). */
const tokenEnlace = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'El enlace no es válido.');

const esquemaRevisarEnlace = z.strictObject({ token: tokenEnlace });

const esquemaRestablecer = z.strictObject({ token: tokenEnlace, contrasena: contrasenaNueva });

const esquemaRegistro = z
  .strictObject({
    tipo: campos.tipo,
    tipoDoc: campos.tipoDoc,
    documento: campos.documento,
    dv: campos.dv.default(null),
    nombre: campos.nombre,
    correo: campos.correo,
    contrasena: contrasenaNueva,
    /** Autorización de tratamiento de datos (Ley 1581): sin ella no hay registro. */
    autorizaDatos: z.literal(true, { error: 'Debe autorizar el tratamiento de sus datos.' }),
    /** Versión del texto que vio la persona: debe ser la vigente (docs/03 §28). */
    versionAutorizacion: z.string().min(1).max(64),
    /** La casilla aparte y opcional del seguimiento comercial, con la versión que se vio. */
    aceptaSeguimiento: z.boolean().default(false),
    versionSeguimiento: z.string().min(1).max(64).optional(),
    turnstile,
  })
  .superRefine((valor, ctx) => {
    for (const { campo, mensaje } of problemasDeIdentidad(valor)) {
      ctx.addIssue({ code: 'custom', path: [campo], message: mensaje });
    }
  });

const esquemaAutorizacion = z.strictObject({
  autorizaDatos: z.literal(true, { error: 'Debe autorizar el tratamiento de sus datos.' }),
  versionAutorizacion: z.string().min(1).max(64),
  aceptaSeguimiento: z.boolean(),
  versionSeguimiento: z.string().min(1).max(64).optional(),
});

/** Las versiones que acepta el cliente: las que rigen y que la web le mostró (ADR-051). */
interface VersionesAceptadas {
  autorizacion: string;
  /** `null` si no marcó la casilla. */
  seguimiento: string | null;
}

/**
 * Quien acepta debe haber visto el texto que rige: una web desfasada (otro despliegue, o un texto
 * publicado con la página abierta) mostró otro.
 */
async function versionesAceptadas(
  textos: TextosLegalesService,
  cuerpo: {
    versionAutorizacion: string;
    aceptaSeguimiento: boolean;
    versionSeguimiento?: string | undefined;
  },
): Promise<VersionesAceptadas> {
  const { AUTORIZACION, SEGUIMIENTO } = await textos.vigentes();
  if (cuerpo.versionAutorizacion !== AUTORIZACION.version) {
    throw new ErrorApi(
      409,
      'autorizacion_desactualizada',
      'El texto de la autorización de datos cambió. Recargue la página, léalo y acéptelo de nuevo.',
    );
  }
  if (cuerpo.aceptaSeguimiento && cuerpo.versionSeguimiento !== SEGUIMIENTO.version) {
    throw new ErrorApi(
      409,
      'autorizacion_desactualizada',
      'El texto del seguimiento comercial cambió. Recargue la página, léalo y acéptelo de nuevo.',
    );
  }
  return {
    autorizacion: AUTORIZACION.version,
    seguimiento: cuerpo.aceptaSeguimiento ? SEGUIMIENTO.version : null,
  };
}

/**
 * Identificación del cliente (tarea 3.6, ADR-010; contraseña, ADR-036). Públicas, desde la web: cada cambio exige
 * el `Origin` exacto de la web (WEB_ORIGEN) y ninguna solicitud de otro sitio, además de la
 * cookie `__Host-` con SameSite=Strict y de aceptar solo JSON.
 */
@Controller('api/cliente')
export class IdentificacionController {
  constructor(
    @Inject(IdentificacionService) private readonly servicio: IdentificacionService,
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(TIEMPO_MINIMO) private readonly tiempoMinimo: number,
    @Inject(AjustesService) private readonly ajustes: AjustesService,
    @Inject(Limitador) private readonly limitador: Limitador,
    @Inject(TextosLegalesService) private readonly textos: TextosLegalesService,
  ) {}

  /**
   * Lo que la web muestra de Configuración (ADR-042), también antes de identificarse: el contacto
   * de comercial y los límites del chat. Datos públicos de la empresa, sin nada del cliente.
   */
  @Get('configuracion')
  async configuracion(@Req() peticion: FastifyRequest) {
    if (!sitioPermitido(peticion)) {
      throw new ErrorApi(403, 'origen_invalido', 'Solicitud rechazada.');
    }
    await this.limitador.consumir([
      { regla: REGLAS.configuracionIp, valor: agruparIp(peticion.ip) },
    ]);
    const [empresa, clientes, cotizacion] = await Promise.all([
      this.ajustes.leer('empresa'),
      this.ajustes.leer('clientes'),
      this.ajustes.leer('cotizacion'),
    ]);
    return {
      contacto: {
        asesores: empresa.asesores,
        correo: empresa.correoComercial,
        direccionBodega: empresa.direccionBodega,
        textoWhatsapp: empresa.textoWhatsapp,
      },
      limites: clientes,
      cotizacion,
    };
  }

  /** Los textos legales que rigen (ADR-051): públicos, los ve quien aún no se ha registrado. */
  @Get('textos-legales')
  async textosLegales(@Req() peticion: FastifyRequest) {
    if (!sitioPermitido(peticion)) {
      throw new ErrorApi(403, 'origen_invalido', 'Solicitud rechazada.');
    }
    await this.limitador.consumir([
      { regla: REGLAS.textosLegalesIp, valor: agruparIp(peticion.ip) },
    ]);
    const { AUTORIZACION, SEGUIMIENTO, POLITICA } = await this.textos.vigentes();
    return { autorizacion: AUTORIZACION, seguimiento: SEGUIMIENTO, politica: POLITICA };
  }

  @Post('identificar')
  @HttpCode(200)
  identificar(
    @Body(new ValidacionZod(esquemaIdentificar)) cuerpo: z.output<typeof esquemaIdentificar>,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    return this.responder(peticion, respuesta, (contexto) =>
      this.servicio.identificar(
        { tipoDoc: cuerpo.tipoDoc, documento: cuerpo.documento },
        cuerpo.turnstile,
        contexto,
      ),
    );
  }

  @Post('registro')
  @HttpCode(200)
  async registro(
    @Body(new ValidacionZod(esquemaRegistro)) cuerpo: z.output<typeof esquemaRegistro>,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    this.exigirOrigen(peticion);
    // Se revisa antes de Turnstile y de los límites: no gasta intentos.
    const versiones = await versionesAceptadas(this.textos, cuerpo);
    // `autorizaDatos` ya es `true` (lo exige el esquema): queda en habeasDataAt y la versión.
    const datos = {
      versiones,
      tipo: cuerpo.tipo,
      tipoDoc: cuerpo.tipoDoc,
      documento: cuerpo.documento,
      dv: cuerpo.dv,
      nombre: cuerpo.nombre,
      correo: cuerpo.correo,
      contrasena: cuerpo.contrasena,
    };
    return this.responder(peticion, respuesta, (contexto) =>
      this.servicio.registrar(datos, cuerpo.turnstile, contexto),
    );
  }

  /**
   * El cliente que entró sin haber aceptado ninguna (lo cargó el admin) o con el borrador viejo
   * acepta la vigente y decide la casilla del seguimiento comercial (B94 punto 20). Exige su
   * sesión, el origen de la web y la versión que se vio; queda en la auditoría.
   */
  @Post('autorizacion')
  @HttpCode(200)
  async autorizacion(
    @Body(new ValidacionZod(esquemaAutorizacion)) cuerpo: z.output<typeof esquemaAutorizacion>,
    @Req() peticion: FastifyRequest,
  ) {
    this.exigirOrigen(peticion);
    return this.servicio.aceptarAutorizacion(
      leerToken(peticion.headers.cookie, GALLETA_CLIENTE),
      await versionesAceptadas(this.textos, cuerpo),
    );
  }

  @Post('ingresar')
  @HttpCode(200)
  ingresar(
    @Body(new ValidacionZod(esquemaIngresar)) cuerpo: z.output<typeof esquemaIngresar>,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    return this.responder(peticion, respuesta, (contexto) =>
      this.servicio.ingresar(
        { tipoDoc: cuerpo.tipoDoc, documento: cuerpo.documento },
        cuerpo.contrasena,
        cuerpo.turnstile,
        contexto,
      ),
    );
  }

  @Post('contrasena')
  @HttpCode(200)
  crearContrasena(
    @Body(new ValidacionZod(esquemaCrearContrasena))
    cuerpo: z.output<typeof esquemaCrearContrasena>,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    return this.responder(peticion, respuesta, (contexto) =>
      this.servicio.crearContrasena(
        { tipoDoc: cuerpo.tipoDoc, documento: cuerpo.documento },
        cuerpo.contrasena,
        cuerpo.turnstile,
        contexto,
      ),
    );
  }

  /** Pide el enlace al correo registrado. Responde lo mismo esté o no el documento (ADR-038). */
  @Post('recuperar')
  @HttpCode(200)
  recuperar(
    @Body(new ValidacionZod(esquemaRecuperar)) cuerpo: z.output<typeof esquemaRecuperar>,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    return this.responder(peticion, respuesta, (contexto) =>
      this.servicio.solicitarRecuperacion(
        { tipoDoc: cuerpo.tipoDoc, documento: cuerpo.documento },
        cuerpo.turnstile,
        contexto,
      ),
    );
  }

  /** ¿El enlace todavía sirve? El token va en el cuerpo, no en la URL. */
  @Post('restablecer/revisar')
  @HttpCode(200)
  revisarEnlace(
    @Body(new ValidacionZod(esquemaRevisarEnlace)) cuerpo: z.output<typeof esquemaRevisarEnlace>,
    @Req() peticion: FastifyRequest,
  ) {
    this.exigirOrigen(peticion);
    return this.servicio.revisarEnlace(cuerpo.token, contextoDe(peticion));
  }

  /** Cambia la contraseña con el enlace y entra. */
  @Post('restablecer')
  @HttpCode(200)
  restablecer(
    @Body(new ValidacionZod(esquemaRestablecer)) cuerpo: z.output<typeof esquemaRestablecer>,
    @Req() peticion: FastifyRequest,
    @Res({ passthrough: true }) respuesta: FastifyReply,
  ) {
    return this.responder(peticion, respuesta, (contexto) =>
      this.servicio.restablecer(cuerpo.token, cuerpo.contrasena, contexto),
    );
  }

  @Post('salir')
  @HttpCode(200)
  salir(@Req() peticion: FastifyRequest, @Res({ passthrough: true }) respuesta: FastifyReply) {
    this.exigirOrigen(peticion);
    return this.servicio
      .salir(contextoDe(peticion))
      .then((resultado) => aplicar(respuesta, resultado.galleta, resultado.respuesta));
  }

  @Get('sesion')
  sesion(@Req() peticion: FastifyRequest) {
    if (!sitioPermitido(peticion)) {
      throw new ErrorApi(403, 'origen_invalido', 'Solicitud rechazada.');
    }
    return this.servicio.estado(leerToken(peticion.headers.cookie, GALLETA_CLIENTE));
  }

  /**
   * Revisa el origen, corre la operación con un tiempo mínimo de respuesta (docs/03 §2: que
   * la demora no delate si el documento existe) y pone o borra la cookie.
   */
  private async responder<T>(
    peticion: FastifyRequest,
    respuesta: FastifyReply,
    operacion: (contexto: Contexto) => Promise<{ respuesta: T; galleta: Galleta }>,
  ): Promise<T> {
    this.exigirOrigen(peticion);
    const resultado = await conTiempoMinimo(this.tiempoMinimo, () =>
      operacion(contextoDe(peticion)),
    );
    return aplicar(respuesta, resultado.galleta, resultado.respuesta);
  }

  private exigirOrigen(peticion: FastifyRequest) {
    if (!origenValido(peticion, this.entorno.WEB_ORIGEN)) {
      throw new ErrorApi(403, 'origen_invalido', 'Solicitud rechazada.');
    }
  }
}

function contextoDe(peticion: FastifyRequest): Contexto {
  return { ip: peticion.ip, token: leerToken(peticion.headers.cookie, GALLETA_CLIENTE) };
}

function aplicar<T>(respuesta: FastifyReply, galleta: Galleta, cuerpo: T): T {
  if (galleta === 'borrar') respuesta.header('set-cookie', galletaBorrada(GALLETA_CLIENTE));
  else if (galleta) {
    respuesta.header(
      'set-cookie',
      galletaDeSesion(galleta.token, galleta.segundos, GALLETA_CLIENTE),
    );
  }
  return cuerpo;
}
