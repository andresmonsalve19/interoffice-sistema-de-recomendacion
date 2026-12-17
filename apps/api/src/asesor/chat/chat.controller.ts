import { ErrorApi } from '../../comun/error-api.js';
import { AjustesService } from '../../ajustes/ajustes.service.js';
import { Body, Controller, Inject, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import { CONTACTO_COMERCIAL } from '@interoffice/ai';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { uuid } from '../../comun/esquemas.js';
import { registrarSolicitud } from '../../comun/registro-solicitud.js';
import { ValidacionZod } from '../../comun/validacion.js';
import { agruparIp } from '../../identificacion/ip.js';
import { Limitador, type Regla } from '../../identificacion/limitador.js';
import { GuardiaCliente, SesionDelCliente } from '../../sesion-cliente/guardia-cliente.js';
import type { SesionValidada } from '../../sesion-cliente/sesion-cliente.service.js';
import { ChatService, LIMITES_CHAT } from './chat.service.js';

const MINUTO = 60_000;

/** Límites del chat (docs/03 §25). Valores provisionales (context/12 B46). */
export const REGLAS_CHAT = {
  sesion: {
    nombre: 'chat-sesion',
    max: 30,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Ha enviado muchos mensajes seguidos. Espere unos minutos.',
  },
  /** IPv6 agrupada por /64. Más alto: una oficina comparte la conexión. */
  ip: {
    nombre: 'chat-ip',
    max: 120,
    ventanaMs: 10 * MINUTO,
    mensaje: 'Demasiados mensajes desde esta conexión. Espere unos minutos.',
  },
} as const satisfies Record<string, Regla>;

/** El texto que ve el cliente si la respuesta falla a mitad del flujo. */
export function mensajeFallaChat(contacto: string = CONTACTO_COMERCIAL): string {
  return (
    `El asesor no pudo terminar la respuesta. Intente de nuevo en un momento. ` +
    `Si prefiere, contacte a comercial. ${contacto}`
  );
}
export const MENSAJE_FALLA_CHAT = mensajeFallaChat();

const esquemaChat = z.strictObject({
  conversacionId: uuid().optional(),
  mensaje: z.string().trim().min(1).max(LIMITES_CHAT.largoMensaje),
});

/**
 * El chat del cliente (tarea 5.3, ADR-018). Responde con el flujo de mensajes de UI del AI SDK
 * (SSE): texto, llamadas y resultados de herramientas (sin precios: la web los pide a
 * `/api/cliente/precios`) y, al empezar, el id de la conversación y el de la respuesta en la
 * metadata (este último, para calificarla: 6.4).
 */
@Controller('api/cliente/chat')
@UseGuards(GuardiaCliente)
export class ChatController {
  private readonly registro = new Logger(ChatController.name);

  constructor(
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(Limitador) private readonly limitador: Limitador,
    @Inject(AjustesService) private readonly ajustes: AjustesService,
  ) {}

  @Post()
  async conversar(
    @Body(new ValidacionZod(esquemaChat)) cuerpo: z.output<typeof esquemaChat>,
    @SesionDelCliente() sesion: SesionValidada,
    @Req() peticion: FastifyRequest,
    @Res() respuesta: FastifyReply,
  ): Promise<void> {
    const { largoMensaje } = await this.ajustes.leer('clientes');
    if (cuerpo.mensaje.length > largoMensaje) {
      throw new ErrorApi(
        400,
        'mensaje_largo',
        `El mensaje puede tener hasta ${largoMensaje} caracteres.`,
      );
    }
    await this.limitador.consumir([
      { regla: REGLAS_CHAT.sesion, valor: sesion.id },
      { regla: REGLAS_CHAT.ip, valor: agruparIp(peticion.ip) },
    ]);

    // Si el cliente cierra, se cancela el turno (y los subagentes) para no pagar lo que nadie lee.
    // No sirve `peticion.raw.destroyed`: Node destruye la petición al terminar de leer el cuerpo,
    // y Fastify ya lo leyó (con `inject` no pasa, por eso hay una prueba sobre HTTP real).
    const control = new AbortController();
    const salida = respuesta.raw;
    let secuestrada = false;
    salida.on('close', () => {
      if (!salida.writableFinished) control.abort();
      // Con `hijack` no corre el hook `onResponse`: la línea del log se escribe aquí. Si
      // `iniciar` falla, Fastify responde y la escribe él.
      if (secuestrada) registrarSolicitud(peticion, respuesta);
    });
    if (salida.destroyed || peticion.raw.socket?.destroyed) control.abort();

    const turno = await this.chat.iniciar(sesion, cuerpo, control.signal);
    const inicio = Date.now();

    respuesta.hijack();
    secuestrada = true;
    // Las cabeceras de seguridad (y la cookie renovada) que ya puso la API, tal cual.
    for (const [nombre, valor] of Object.entries(respuesta.getHeaders())) {
      if (valor !== undefined) salida.setHeader(nombre, valor);
    }
    turno.ia
      .responder(salida, {
        metadataInicial: { conversacionId: turno.conversacionId, mensajeId: turno.mensajeId },
        mensajeDeFalla: mensajeFallaChat(await this.chat.contacto()),
        keepAliveMs: 15_000,
      })
      .catch(() => control.abort());

    void turno.fin.then((resumen) => {
      // Sin el texto: solo ids y conteos.
      this.registro.log({
        evento: 'chat.turno',
        sesion: sesion.id,
        conversacion: turno.conversacionId,
        interrumpido: resumen.interrumpido,
        herramientas: resumen.llamadas.length,
        subagentes: resumen.subagentes.length,
        ms: Date.now() - inicio,
      });
    });
  }
}
