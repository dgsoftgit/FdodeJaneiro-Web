// Lo usan la web (elegir cuanto historial cargar) y el servidor (controlar que entre en el dia).
export const SISTEMA = 'FdodeJaneiro Web';
export type Fila = Record<string, string | number | null>;
export type Tablas = Record<string, Fila[]>;
export type Respaldo = { sistema: string; creado: string; tablas: Tablas };

/** El plan gratis deja escribir 100.000 filas por dia y al pasarse el sistema se para: se deja lugar para trabajar esa noche. */
export const MAX_ESCRITURAS = 80_000;

/** Filas que se escriben al cargar las tablas. `pesos`: 1 por fila + 1 por cada indice de la tabla. */
export const escrituras = (tablas: Tablas, pesos: Record<string, number>) =>
  Object.entries(tablas).reduce((s, [t, filas]) => s + filas.length * (pesos[t] ?? 1), 0);

/**
 * Deja solo el historial desde esa fecha. Carta, stock, usuarios y configuracion van siempre enteros, y tambien lo que
 * quedo abierto. Los turnos de caja van completos o no van, asi los arqueos siguen dando lo mismo.
 */
export function recortar(tablas: Tablas, desde: number): Tablas {
  const t = (nombre: string) => tablas[nombre] ?? [];
  const ids = (filas: Fila[]) => new Set(filas.map((f) => f.id));
  const reciente = (v: Fila[string] | undefined) => v === null || v === undefined || Number(v) >= desde;
  const turnos = t('turnos_caja').filter((f) => reciente(f.cerrado_en));
  const deTurno = ids(turnos);
  const cobradas = new Set(t('pagos').filter((p) => deTurno.has(p.turno_id!)).map((p) => p.cuenta_id));
  const cuentas = t('cuentas').filter((c) => reciente(c.cerrada_en) || cobradas.has(c.id!));
  const deCuenta = ids(cuentas);
  const pagos = t('pagos').filter((p) => deCuenta.has(p.cuenta_id!));
  const correcciones = t('correcciones_cobro').filter((x) => deCuenta.has(x.cuenta_id!) && deTurno.has(x.turno_id!));
  const pedidos = t('pedidos').filter((p) => deCuenta.has(p.cuenta_id!));
  const dePedido = ids(pedidos);
  const items = t('pedido_items').filter((i) => dePedido.has(i.pedido_id!));
  const deItem = ids(items);
  const usados = new Set([...turnos.map((f) => f.id), ...pagos.map((p) => p.turno_id)]);
  const partes: Tablas = {
    turnos_caja: t('turnos_caja').filter((f) => usados.has(f.id!)),
    retiros_caja: t('retiros_caja').filter((r) => usados.has(r.turno_id!)),
    cuentas, pagos, correcciones_cobro: correcciones, pedidos, pedido_items: items,
    anulaciones: t('anulaciones').filter((a) => deItem.has(a.pedido_item_id!)),
    llamados: t('llamados').filter((l) => reciente(l.creado_en)),
    movimientos_stock: t('movimientos_stock').filter((m) => (m.pedido_id === null ? reciente(m.creado_en) : dePedido.has(m.pedido_id!))),
  };
  return Object.fromEntries(Object.entries(tablas).map(([n, filas]) => [n, partes[n] ?? filas]));
}
