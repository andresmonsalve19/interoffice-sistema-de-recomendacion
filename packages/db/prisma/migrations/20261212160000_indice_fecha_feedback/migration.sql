-- El listado de la retroalimentación del panel ordena y filtra por fecha (tarea 4.6).
CREATE INDEX "Feedback_createdAt_idx" ON "Feedback"("createdAt");
