import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { pedidos, postos, usuarios } from '../src/worker/db/schema.ts';
import { cliente, cobro, enBar, limpiar, pedir, personal, stock } from './ayuda.ts';

beforeEach(async () => {
  await limpiar();
  await enBar((db) => db.insert(postos).values({ numero: 501, token: 'qr-501' }).run());
});

const cargar = (n: Awaited<ReturnType<typeof personal>>, posto: number, productoId = 1, cantidad = 1) =>
  n.post(`/api/postos/${posto}/pedidos`, { clave: crypto.randomUUID(), items: [{ productoId, cantidad, nota: 'sin vaso' }] });

test('el mozo carga un pedido para una mesa: llega a la barra, descuenta stock y suma a la cuenta del cliente', async () => {
  const mozo = await personal('mozo');
  const c = await cliente(2);
  await pedir(c, 2, 1);
  const r = await cargar(mozo, 2, 1, 3);
  expect(r.estado).toBe(200);
  expect((await (await personal('barra')).get('/api/tickets')).cuerpo).toMatchObject([
    { posto: 2 }, { id: r.cuerpo.id, posto: 2, items: [{ nombre: 'Cerveza', cantidad: 3, nota: 'sin vaso' }] }]);
  expect(await stock(1)).toBe(7);
  expect((await c.get('/api/cliente/cuenta')).cuerpo.cuenta.total).toBe(2500 + 3000);
  const p = await enBar((db) => db.select({ por: usuarios.usuario }).from(pedidos).innerJoin(usuarios, eq(usuarios.id, pedidos.cargadoPor))
    .where(eq(pedidos.id, r.cuerpo.id)).get());
  expect(p!.por).toBe('mozo');
});

test('venta en un Posto de mostrador, sin limite por minuto, y se cobra', async () => {
  const mozo = await personal('mozo');
  for (let i = 0; i < 7; i++) expect((await cargar(mozo, 501)).estado).toBe(200);
  const ids = (await mozo.get('/api/tickets')).cuerpo.map((t: { id: number }) => t.id);
  for (const id of ids) await mozo.post(`/api/pedidos/${id}/atender`);
  const cuenta = (await mozo.get('/api/postos/501/cuenta')).cuerpo.cuenta;
  expect(cuenta.total).toBe(7000);
  expect((await mozo.post(`/api/cuentas/${cuenta.id}/cobrar`, cobro(7000))).estado).toBe(200);
  expect(await stock(1)).toBe(3);
});

test('el reenvio con la misma clave no duplica', async () => {
  const mozo = await personal('mozo');
  const cuerpo = { clave: crypto.randomUUID(), items: [{ productoId: 1, cantidad: 1 }] };
  const [a, b] = await Promise.all([mozo.post('/api/postos/1/pedidos', cuerpo), mozo.post('/api/postos/1/pedidos', cuerpo)]);
  expect(a.cuerpo.id).toBe(b.cuerpo.id);
  expect(await stock(1)).toBe(9);
});

test('un pedido con 30 productos distintos entra entero (lotes de SQLite)', async () => {
  const mozo = await personal('mozo');
  const items = Array.from({ length: 30 }, (_, i) => ({ productoId: 1 + (i % 2), cantidad: 1, nota: `item ${i}` }));
  await enBar((db, bar) => bar.sqlCrudo.exec('update insumos set cantidad = 100000000'));
  const r = await mozo.post('/api/postos/1/pedidos', { clave: crypto.randomUUID(), items });
  expect(r.estado).toBe(200);
  expect((await mozo.get('/api/tickets')).cuerpo[0].items).toHaveLength(30);
});

test('solo el mozo carga pedidos; Posto inexistente o desactivado se rechaza', async () => {
  expect((await cargar(await personal('barra'), 1)).estado).toBe(403);
  expect((await cargar(await cliente(1), 1)).estado).toBe(401);
  const mozo = await personal('mozo');
  expect((await cargar(mozo, 77)).estado).toBe(404);
  await enBar((db) => db.update(postos).set({ activo: false }).where(eq(postos.numero, 3)).run());
  expect((await cargar(mozo, 3)).cuerpo.error).toBe('posto_inactivo');
  expect(await stock(1)).toBe(10);
  expect((await mozo.get('/api/mozo/carta')).cuerpo.categorias[0].productos).toHaveLength(2);
});
