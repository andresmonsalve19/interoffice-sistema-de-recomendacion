/**
 * Una consulta que comparten quienes la piden (los flujos del tablero, el tope del gateway):
 * mientras siga vigente para la misma llave, quien la pida recibe la misma promesa (también la
 * que aún está en curso). Un error no se guarda.
 */
export class Compartida<T> {
  private actual: { promesa: Promise<T>; desde: number; llave: string } | null = null;

  constructor(private readonly vigenciaMs: number) {}

  obtener(llave: string, calcular: () => Promise<T>): Promise<T> {
    const ahora = Date.now();
    const previa = this.actual;
    if (previa && previa.llave === llave && ahora - previa.desde < this.vigenciaMs) {
      return previa.promesa;
    }
    const nueva = { promesa: calcular(), desde: ahora, llave };
    this.actual = nueva;
    nueva.promesa.catch(() => {
      if (this.actual === nueva) this.actual = null;
    });
    return nueva.promesa;
  }
}
