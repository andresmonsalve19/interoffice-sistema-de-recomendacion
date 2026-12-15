-- Revisión de la 7.1 (ADR-025): los reintentos del evaluador tienen fecha propia y la
-- supresión del cliente queda marcada en la conversación, no solo en su texto.

ALTER TABLE "ConversationEval" ADD COLUMN "proximoIntentoAt" TIMESTAMP(3);
ALTER TABLE "Conversation" ADD COLUMN "suprimidaAt" TIMESTAMP(3);

-- Las fallidas que aún tenían intentos se pueden reintentar ya.
UPDATE "ConversationEval" SET "proximoIntentoAt" = "updatedAt"
WHERE estado = 'FALLIDA' AND intentos < 3;

-- Las conversaciones ya suprimidas (su texto se reemplazó por la marca de clientes.service).
UPDATE "Conversation" c SET "suprimidaAt" = c."updatedAt"
WHERE EXISTS (
  SELECT 1 FROM "Message" m
  WHERE m."conversationId" = c.id AND m.contenido = '[Suprimido a solicitud del titular]'
);
