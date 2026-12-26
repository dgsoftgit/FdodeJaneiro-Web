import { beforeEach, expect, test } from 'vitest';
import { configuracion } from '../src/worker/db/schema.ts';
import { cuentaDe, enBar, limpiar, mesa, pedir, personal, stock } from './ayuda.ts';

beforeEach(limpiar);

const configurar = async (controlStock?: boolean) => (await personal('admin')).put('/api/admin/config',
  { nombreBar: 'Bar', moneda: 'Gs.', minutosAmarillo: 5, minutosRojo: 10, horaJornada: 6, ...(controlStock === undefined ? {} : { controlStock }) });

test('un bar nuevo arranca sin limitar los pedidos por stock', async () => {
  const v = await enBar((db) => { db.delete(configuracion).run(); return db.insert(configuracion).values({ id: 1 }).returning().get(); });
  expect(v.controlStock).toBe(false);
});

test('sin control de stock: el pedido se registra, el stock queda negativo y al cancelar vuelve', async () => {
  const m = await mesa(1);
  expect((await pedir(m, 1, 12)).cuerpo.error).toBe('sin_stock');
  expect((await configurar(false)).estado).toBe(200);
  const p = await pedir(m, 1, 12); // hay 10
  expect(p.estado).toBe(200);
  expect(await stock(1)).toBe(-2);
  expect((await cuentaDe(m)).total).toBe(12000);
  expect((await m.get('/api/mozo/carta')).cuerpo.categorias[0].productos).toMatchObject([{ agotado: false }, { agotado: false }]);
  expect((await pedir(m, 1, 1)).estado).toBe(200);
  expect(await stock(1)).toBe(-3);

  const admin = await personal('admin');
  await admin.post(`/api/pedidos/${p.cuerpo.id}/cancelar`, { motivo: 'error de carga' });
  expect(await stock(1)).toBe(9);
  await pedir(m, 1, 20);
  // El conteo real lo corrige.
  expect((await admin.post('/api/admin/insumos/1/movimientos', { tipo: 'ajuste', cantidad: 5 })).estado).toBe(200);
  expect(await stock(1)).toBe(5);

  // Guardar la configuracion desde una pantalla vieja no lo cambia; al prenderlo vuelve el limite.
  await configurar();
  expect((await pedir(m, 1, 6)).estado).toBe(200);
  await configurar(true);
  expect((await pedir(m, 1, 1)).cuerpo.error).toBe('sin_stock');
  expect((await m.get('/api/mozo/carta')).cuerpo.categorias[0].productos[0].agotado).toBe(true);
});
