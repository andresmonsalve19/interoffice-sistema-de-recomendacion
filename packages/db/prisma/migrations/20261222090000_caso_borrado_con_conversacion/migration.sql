-- Un caso de la memoria (7.5, ADR-029) se borra con la conversación de donde salió, no queda
-- huérfano: con SET NULL parecería escrito a mano y ya no lo alcanzaría la supresión del cliente.
-- La limpieza de las evaluaciones borra sus conversaciones; la API además no acepta casos de ellas.
ALTER TABLE "SuccessCase" DROP CONSTRAINT "SuccessCase_conversationId_fkey";

ALTER TABLE "SuccessCase" ADD CONSTRAINT "SuccessCase_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
