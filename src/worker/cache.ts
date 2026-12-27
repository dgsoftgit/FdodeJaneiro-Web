/**
 * Respuestas ya calculadas (carta, tickets, configuracion) en la memoria del objeto.
 * Cuando avisa un cambio, todas las pantallas piden lo mismo a la vez: se calcula una sola vez.
 * Se vacia entera ante cualquier escritura (todo POST/PUT/DELETE): asi nunca queda un dato viejo.
 */
export class Cache {
  private datos = new Map<string, unknown>();

  obtener<T>(clave: string, calcular: () => T): T {
    if (this.datos.has(clave)) return this.datos.get(clave) as T;
    const v = calcular();
    this.datos.set(clave, v);
    return v;
  }

  invalidar(_tema?: string) {
    this.datos.clear();
  }

  /**
   * Items de cada pedido ya leidos: un pedido no cambia despues de creado salvo al anular unidades
   * (que lo olvida con `olvidarItems`). Asi refrescar las pantallas en hora pico no vuelve a leer
   * los items de todos los tickets pendientes. No se vacia con `invalidar`.
   */
  readonly items = new Map<number, unknown[]>();
  olvidarItems(pedidoId: number) { this.items.delete(pedidoId); }

  /** Despues de restaurar un respaldo, y en las pruebas que cambian la base por fuera de la API. */
  vaciarTodo() { this.datos.clear(); this.items.clear(); }
}
