-- Un voto por mensaje (tarea 6.4): si hubiera repetidos, queda el más reciente.
DELETE FROM "Feedback" f
USING "Feedback" g
WHERE f."messageId" IS NOT NULL
  AND f."messageId" = g."messageId"
  AND (f."createdAt", f.id) < (g."createdAt", g.id);

DROP INDEX "Feedback_messageId_idx";

CREATE UNIQUE INDEX "Feedback_messageId_key" ON "Feedback"("messageId");
