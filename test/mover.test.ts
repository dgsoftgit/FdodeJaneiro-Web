import { beforeEach, expect, test } from 'vitest';
import { cuentas } from '../src/worker/db/schema.ts';
import { cliente, cobro, enBar, limpiar, pedir, personal } from './ayuda.ts';

beforeEach(limpiar);

const nCuentas = () => enBar((db) => db.select().from(cuentas).all().length);

test('mover a un Posto libre: la cuenta se muda con sus pendientes; el origen vuelve a escanear', async () => {
  const c1 = await cliente(1);
  const p = await pedir(c1, 1, 2);
  const mozo = await personal('mozo');
  expect((await mozo.post('/api/postos/1/mover', { destino: 2 })).cuerpo).toEqual({ unida: false });
  expect((await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta).toBeNull();
  expect((await mozo.get('/api/postos/2/cuenta')).cuerpo.cuenta).toMatchObject({ total: 2000 });
  expect((await mozo.get('/api/tickets')).cuerpo).toMatchObject([{ id: p.cuerpo.id, posto: 2 }]);
  expect((await c1.get('/api/cliente/cuenta')).cuerpo.error).toBe('reescanear');
  // En el Posto 2 se sigue pidiendo y se cobra todo junto.
  const c2 = await cliente(2);
  await pedir(c2, 2, 1);
  expect((await c2.get('/api/cliente/cuenta')).cuerpo.cuenta.total).toBe(4500);
});

test('unir con un Posto que ya tiene cuenta: queda una sola, con todo', async () => {
  const [c1, c2] = [await cliente(1), await cliente(2)];
  await pedir(c1, 1, 1);
  await pedir(c2, 2, 1);
  const admin = await personal('admin');
  expect((await admin.post('/api/postos/1/mover', { destino: 2 })).cuerpo).toEqual({ unida: true });
  expect(await nCuentas()).toBe(1);
  const cuenta = (await admin.get('/api/postos/2/cuenta')).cuerpo.cuenta;
  expect(cuenta.total).toBe(3500);
  expect(cuenta.pedidos).toHaveLength(2);
  expect((await c2.get('/api/cliente/cuenta')).cuerpo.cuenta.total).toBe(3500);
  const mozo = await personal('mozo');
  for (const t of (await mozo.get('/api/tickets')).cuerpo) await mozo.post(`/api/pedidos/${t.id}/atender`);
  expect((await mozo.post(`/api/cuentas/${cuenta.id}/cobrar`, cobro(3500))).estado).toBe(200);
});

test('rechazos: mismo Posto, sin cuenta, destino inexistente, rol sin permiso', async () => {
  const mozo = await personal('mozo');
  expect((await mozo.post('/api/postos/1/mover', { destino: 2 })).cuerpo.error).toBe('sin_cuenta');
  await (await cliente(1)).post('/api/cliente/pedidos', { clave: crypto.randomUUID(), items: [{ productoId: 1, cantidad: 1 }] });
  expect((await mozo.post('/api/postos/1/mover', { destino: 1 })).cuerpo.error).toBe('mismo_posto');
  expect((await mozo.post('/api/postos/1/mover', { destino: 9 })).cuerpo.error).toBe('no_existe');
  expect((await (await personal('barra')).post('/api/postos/1/mover', { destino: 2 })).estado).toBe(403);
  expect((await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta.total).toBe(1000);
});

test('dos movimientos cruzados a la vez no se traban', async () => {
  const [c1, c2] = [await cliente(1), await cliente(2)];
  await pedir(c1, 1, 1);
  await pedir(c2, 1, 1);
  const [a, b] = [await personal('mozo'), await personal('admin')];
  const r = await Promise.all([a.post('/api/postos/1/mover', { destino: 2 }), b.post('/api/postos/2/mover', { destino: 1 })]);
  // Se ejecutan uno tras otro: el segundo encuentra la cuenta ya unida y la muda, o ya no hay nada que mover.
  for (const x of r) expect([200, 409]).toContain(x.estado);
  expect(await nCuentas()).toBe(1);
});
