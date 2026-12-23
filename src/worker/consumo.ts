/**
 * Cuenta lo que mide el plan gratis de Cloudflare: pedidos al objeto y filas leidas/escritas de SQLite.
 * Es desde que el objeto arranco (si se duerme, vuelve a cero): sirve para ver el gasto de una noche o de una prueba.
 */
export class Consumo {
  readonly desde = Date.now();
  pedidos = 0;
  websockets = 0;
  private leidas = 0;
  private escritas = 0;
  private ultimo: { c: SqlStorageCursor<Record<string, SqlStorageValue>>; sql: string } | null = null;
  /** Por consulta: cuantas veces se hizo y cuantas filas leyo. Para encontrar las que mas gastan. */
  private porConsulta = new Map<string, { veces: number; leidas: number }>();

  /** Envuelve `sql.exec` para sumar las filas de cada consulta. */
  medir(sql: SqlStorage) {
    const exec = sql.exec.bind(sql);
    sql.exec = (<T extends Record<string, SqlStorageValue>>(q: string, ...p: unknown[]) => {
      this.cerrarUltimo();
      const c = exec<T>(q, ...p);
      this.ultimo = { c: c as unknown as SqlStorageCursor<Record<string, SqlStorageValue>>, sql: q };
      return c;
    }) as SqlStorage['exec'];
  }

  // Las filas de un cursor se conocen recien cuando se termino de leer: se suman al hacer la consulta siguiente.
  private cerrarUltimo() {
    if (!this.ultimo) return;
    const { c, sql } = this.ultimo;
    this.leidas += c.rowsRead;
    this.escritas += c.rowsWritten;
    const k = sql.slice(0, 160);
    const x = this.porConsulta.get(k) ?? { veces: 0, leidas: 0 };
    x.veces++;
    x.leidas += c.rowsRead;
    if (this.porConsulta.size < 500 || this.porConsulta.has(k)) this.porConsulta.set(k, x);
    this.ultimo = null;
  }

  resumen() {
    this.cerrarUltimo();
    return {
      desde: new Date(this.desde).toISOString(), pedidos: this.pedidos, websocketsAbiertos: this.websockets,
      filasLeidas: this.leidas, filasEscritas: this.escritas,
      // Limites diarios del plan gratis (Durable Objects con SQLite).
      limitesDiarios: { pedidos: 100_000, filasLeidas: 5_000_000, filasEscritas: 100_000 },
      masLeidas: [...this.porConsulta].sort((a, b) => b[1].leidas - a[1].leidas).slice(0, 8)
        .map(([sql, x]) => ({ ...x, sql })),
    };
  }
}
