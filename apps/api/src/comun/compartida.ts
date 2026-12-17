/**
 * Una consulta que comparten quienes la piden (los flujos del tablero, el tope del gateway):
 * mientras siga vigente para la misma llave, quien la pida recibe la misma promesa (también la
 * que aún está en curso). Un error no se guarda.
 *
 * Guarda hasta `maxLlaves` llaves a la vez (por defecto una): con más, sale la menos usada. Así
 * dos flujos del gasto con periodos distintos no se quitan la entrada el uno al otro, y la
 * memoria no crece sin límite.
 */
export class Compartida<T> {
  private readonly entradas = new Map<string, { promesa: Promise<T>; desde: number }>();

  constructor(
    private readonly vigenciaMs: number,
    private readonly maxLlaves = 1,
  ) {}

  obtener(llave: string, calcular: () => Promise<T>): Promise<T> {
    const ahora = Date.now();
    const previa = this.entradas.get(llave);
    if (previa && ahora - previa.desde < this.vigenciaMs) {
      // Al final del Map: es la más usada hace poco.
      this.entradas.delete(llave);
      this.entradas.set(llave, previa);
      return previa.promesa;
    }
    const nueva = { promesa: calcular(), desde: ahora };
    this.entradas.delete(llave);
    this.entradas.set(llave, nueva);
    while (this.entradas.size > this.maxLlaves) {
      const masVieja = this.entradas.keys().next().value;
      if (masVieja === undefined) break;
      this.entradas.delete(masVieja);
    }
    nueva.promesa.catch(() => {
      if (this.entradas.get(llave) === nueva) this.entradas.delete(llave);
    });
    return nueva.promesa;
  }
}
