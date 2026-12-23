import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { anulaciones, movimientosStock, pedidos } from '../src/worker/db/schema.ts';
import { periodo } from '../src/worker/metricas/rutas.ts';
import { cliente, cobro, enBar, limpiar, personal, stock } from './ayuda.ts';

beforeEach(limpiar);

/** Cliente del Posto 1 pide 3 cervezas y 2 gin tonic. */
async function pedidoMixto() {
  const c = await cliente(1);
  const r = await c.post('/api/cliente/pedidos', { clave: crypto.randomUUID(), items: [{ productoId: 1, cantidad: 3 }, { productoId: 2, cantidad: 2 }] });
  const mozo = await personal('mozo');
  const cuenta = (await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta;
  const items = cuenta.pedidos[0].items as { id: number; nombre: string }[];
  return { c, mozo, id: r.cuerpo.id as number, cerveza: items.find((i) => i.nombre === 'Cerveza')!.id, gin: items.find((i) => i.nombre === 'Gin tonic')!.id };
}

test('el mozo anula una unidad de un pedido pendiente: baja la cuenta, vuelve el stock, queda registrado', async () => {
  const { c, mozo, id, cerveza } = await pedidoMixto();
  expect(await stock(1)).toBe(7);
  // La lista ya leida (queda en memoria) tiene que reflejar la anulacion.
  expect((await mozo.get('/api/tickets')).cuerpo[0].items).toMatchObject([{ cantidad: 3 }, { cantidad: 2 }]);
  const r = await mozo.post(`/api/pedidos/${id}/anular`, { itemId: cerveza, unidades: 1, motivo: 'se cargó de más' });
  expect(r.cuerpo).toEqual({ cancelado: false });
  expect(await stock(1)).toBe(8);
  const cuenta = (await c.get('/api/cliente/cuenta')).cuerpo.cuenta;
  expect(cuenta.total).toBe(2 * 1000 + 2 * 2500);
  expect(cuenta.pedidos[0].items).toMatchObject([{ nombre: 'Cerveza', cantidad: 2, anuladas: 1 }, { nombre: 'Gin tonic', cantidad: 2, anuladas: 0 }]);
  expect((await mozo.get('/api/tickets')).cuerpo[0].items).toMatchObject([{ cantidad: 2 }, { cantidad: 2 }]);
  expect(await enBar((db) => db.select().from(anulaciones).all())).toMatchObject([{ pedidoItemId: cerveza, cantidad: 1, motivo: 'se cargó de más' }]);
  // No se puede anular mas de lo que queda.
  expect((await mozo.post(`/api/pedidos/${id}/anular`, { itemId: cerveza, unidades: 3, motivo: 'error' })).cuerpo.error).toBe('mas_de_lo_pedido');
});

test('anular todo cancela el pedido; cancelarlo despues no devuelve el stock dos veces', async () => {
  const { mozo, id, cerveza } = await pedidoMixto();
  await mozo.post(`/api/pedidos/${id}/anular`, { itemId: cerveza, unidades: 1, motivo: 'error de carga' });
  expect(await stock(2)).toBe(1000 - 120);
  // El encargado cancela lo que queda: vuelve el resto, ni mas ni menos.
  expect((await (await personal('admin')).post(`/api/pedidos/${id}/cancelar`, { motivo: 'se fueron' })).estado).toBe(200);
  expect(await stock(1)).toBe(10);
  expect(await stock(2)).toBe(1000);

  const otro = await pedidoMixto();
  await mozo.post(`/api/pedidos/${otro.id}/anular`, { itemId: otro.cerveza, unidades: 3, motivo: 'no quiere' });
  const r = await mozo.post(`/api/pedidos/${otro.id}/anular`, { itemId: otro.gin, unidades: 2, motivo: 'no quiere' });
  expect(r.cuerpo).toEqual({ cancelado: true });
  expect(await enBar((db) => db.select().from(pedidos).where(eq(pedidos.id, otro.id)).get())).toMatchObject({ estado: 'cancelado' });
  expect(await stock(1)).toBe(10);
  expect(await stock(2)).toBe(1000);
  expect((await mozo.get('/api/tickets')).cuerpo).toEqual([]);
});

test('ya entregado: el mozo no puede, el encargado si; con la cuenta cobrada nadie', async () => {
  const { mozo, id, cerveza } = await pedidoMixto();
  await mozo.post(`/api/pedidos/${id}/atender`);
  expect((await mozo.post(`/api/pedidos/${id}/anular`, { itemId: cerveza, unidades: 1, motivo: 'no llegó' })).cuerpo.error).toBe('ya_entregado');
  const admin = await personal('admin');
  expect((await admin.post(`/api/pedidos/${id}/anular`, { itemId: cerveza, unidades: 1, motivo: 'vino caliente' })).estado).toBe(200);
  const total = (await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta.total;
  expect(total).toBe(2000 + 5000);
  // Ventas de gerencia: sin lo anulado.
  await mozo.post(`/api/cuentas/${(await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta.id}/cobrar`, cobro(total));
  expect((await admin.post(`/api/pedidos/${id}/anular`, { itemId: cerveza, unidades: 1, motivo: 'tarde' })).cuerpo.error).toBe('cuenta_cerrada');
  expect((await (await personal('barra')).post(`/api/pedidos/${id}/anular`, { itemId: cerveza, unidades: 1, motivo: 'x y z' })).estado).toBe(403);
  const hoy = new Date(Date.now() - 12 * 3600_000).toISOString().slice(0, 10);
  const v = await enBar((db) => periodo(db, hoy, new Date(Date.now() + 86400_000).toISOString().slice(0, 10), 0));
  expect(v).toMatchObject({ ventas: 7000 });
  expect(v.productos).toEqual(expect.arrayContaining([{ clave: 'Cerveza', unidades: 2, ventas: 2000 }]));
  const devueltos = await enBar((db) => db.select().from(movimientosStock).where(eq(movimientosStock.tipo, 'devolucion')).all());
  expect(devueltos).toMatchObject([{ insumoId: 1, cantidad: 1, nota: 'Unidades anuladas' }]);
});
