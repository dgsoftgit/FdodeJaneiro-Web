/**
 * SQLite de Cloudflare acepta como mucho 100 parametros por consulta:
 * los insert de muchas filas y los `in (...)` largos se hacen por partes.
 */
export const MAX_PARAMETROS = 100;

export function enLotes<T>(lista: T[], porLote: number): T[][] {
  const r: T[][] = [];
  for (let i = 0; i < lista.length; i += porLote) r.push(lista.slice(i, i + porLote));
  return r;
}

/** Filas por lote segun cuantas columnas lleva cada una. */
export const filasPorLote = (columnas: number) => Math.max(1, Math.floor(MAX_PARAMETROS / columnas) - 1);
