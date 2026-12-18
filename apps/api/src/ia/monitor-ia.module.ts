import { Module } from '@nestjs/common';
import { MonitorIaService } from './monitor-ia.service.js';

/**
 * El monitor «Chat con la IA» de Uptime Kuma (ADR-049). Aparte de `IaModule`, que también usan
 * las consolas del set dorado y del evaluador: solo la API lo carga, y solo avisa con
 * `KUMA_PUSH_IA`. Usa el `GatewayIaService` global.
 */
@Module({ providers: [MonitorIaService] })
export class MonitorIaModule {}
