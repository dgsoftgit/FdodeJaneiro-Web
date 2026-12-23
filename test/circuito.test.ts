import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { cuentas, insumos, movimientosStock, pedidos, recetas, sesionesCliente } from '../src/worker/db/schema.ts';
import { cliente, cobro, enBar, limpiar, Navegador, pedir, personal, stock } from './ayuda.ts';

beforeEach(limpiar);

test('circuito completo: pedir, atender, pedir, atender y cobrar, cuenta nueva', async () => {
  const c = await cliente(1);
  const mozo = await personal('mozo');
  const p1 = await pedir(c, 1, 2);
  const t = (await mozo.get('/api/tickets')).cuerpo;
  expect(t).toMatchObject([{ id: p1.cuerpo.id, posto: 1, items: [{ nombre: 'Cerveza', cantidad: 2, nota: 'sin hielo' }] }]);
  expect((await mozo.post(`/api/pedidos/${p1.cuerpo.id}/atender`)).cuerpo.repetido).toBe(false);
  expect((await mozo.get('/api/tickets')).cuerpo).toEqual([]);
  const p2 = await pedir(c, 2, 1);
  expect((await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta.total).toBe(4500);
  expect((await mozo.get('/api/cuentas')).cuerpo).toMatchObject([{ posto: 1, total: 4500, pendientes: 1 }]);
  expect((await mozo.post(`/api/pedidos/${p2.cuerpo.id}/cobrar`, cobro(4500))).estado).toBe(200);
  expect(await stock(1)).toBe(8);
  expect(await stock(2)).toBe(940);
  // El grupo anterior queda afuera; el que escanea arranca de cero.
  expect((await c.get('/api/cliente/cuenta')).cuerpo.error).toBe('reescanear');
  expect((await pedir(c, 1, 1)).estado).toBe(401);
  expect((await (await cliente(1)).get('/api/cliente/cuenta')).cuerpo.cuenta).toBeNull();
});

test('dos pedidos simultaneos por la ultima unidad: entra uno solo', async () => {
  await enBar((db) => db.update(insumos).set({ cantidad: 1 }).where(eq(insumos.id, 1)).run());
  const [a, b] = [await cliente(1), await cliente(2)];
  const r = await Promise.all([pedir(a, 1, 1), pedir(b, 1, 1)]);
  expect(r.map((x) => x.estado).sort()).toEqual([200, 409]);
  expect(r.find((x) => x.estado === 409)!.cuerpo).toMatchObject({ error: 'sin_stock', productos: [{ id: 1, nombre: 'Cerveza' }] });
  expect(await stock(1)).toBe(0);
  expect((await enBar((db) => db.select().from(cuentas).all())).length).toBe(1);
  expect((await a.get('/api/cliente/carta')).cuerpo.categorias[0].productos).toMatchObject([
    { nombre: 'Cerveza', agotado: true }, { nombre: 'Gin tonic', agotado: false }]);
});

test('recetas cruzadas simultaneas no se traban', async () => {
  await enBar((db) => db.insert(recetas).values([{ productoId: 1, insumoId: 2, cantidad: 1 }, { productoId: 2, insumoId: 1, cantidad: 1 }]).run());
  const cs = await Promise.all([1, 2, 3].map(cliente));
  const r = await Promise.all(cs.flatMap((c) => [pedir(c, 1, 1), pedir(c, 2, 1)]));
  expect(r.every((x) => x.estado === 200)).toBe(true);
  expect(await stock(1)).toBe(4);
  expect(await stock(2)).toBe(1000 - 3 - 180);
});

test('el mismo envio repetido, aun a la vez, crea un solo pedido', async () => {
  const c = await cliente(1);
  const clave = crypto.randomUUID();
  const r = await Promise.all([pedir(c, 1, 1, clave), pedir(c, 1, 1, clave), pedir(c, 1, 1, clave)]);
  expect(new Set(r.map((x) => x.cuerpo.id)).size).toBe(1);
  expect(await stock(1)).toBe(9);
  expect((await pedir(await cliente(2), 1, 1, clave)).estado).toBe(409);
  expect(await stock(1)).toBe(9);
});

const limpiarMinuto = () => enBar((db) => db.update(pedidos).set({ creadoEn: new Date(Date.now() - 3600_000) }).run());

test('pedido contra cobro a la vez: nunca queda un pedido en una cuenta cerrada ni sin cobrar', async () => {
  const mozo = await personal('mozo');
  for (let i = 0; i < 15; i++) {
    const c = await cliente(1);
    const p = await pedir(c, 2, 1);
    expect(p.estado).toBe(200);
    const [nuevo, cobrado] = await Promise.all([pedir(c, 1, 1), mozo.post(`/api/pedidos/${p.cuerpo.id}/cobrar`, cobro(2500))]);
    expect([[200, 409], [401, 200]]).toContainEqual([nuevo.estado, cobrado.estado]);
    if (cobrado.estado === 409) {
      await mozo.post(`/api/pedidos/${p.cuerpo.id}/atender`);
      expect((await mozo.post(`/api/pedidos/${nuevo.cuerpo.id}/cobrar`, cobro(3500))).estado).toBe(200);
    }
    expect((await enBar((db) => db.select().from(pedidos).all())).every((x) => x.estado === 'atendido')).toBe(true);
    await limpiarMinuto();
    await enBar((db) => db.update(insumos).set({ cantidad: 500 }).run());
  }
});

test('doble "Atendido" no cambia hora ni mozo', async () => {
  const p = await pedir(await cliente(1), 1, 1);
  const mozo = await personal('mozo');
  const r = await Promise.all([1, 2].map(() => mozo.post(`/api/pedidos/${p.cuerpo.id}/atender`)));
  expect(r.map((x) => x.cuerpo.repetido).sort()).toEqual([false, true]);
  const [antes] = await enBar((db) => db.select().from(pedidos).all());
  await mozo.post(`/api/pedidos/${p.cuerpo.id}/atender`);
  expect((await enBar((db) => db.select().from(pedidos).all()))[0]).toEqual(antes);
});

test('cobrar se rechaza con otros pendientes o total cambiado, sin tocar nada', async () => {
  const c = await cliente(1);
  const mozo = await personal('mozo');
  const p1 = await pedir(c, 1, 1);
  const p2 = await pedir(c, 1, 1);
  expect((await mozo.post(`/api/pedidos/${p1.cuerpo.id}/cobrar`, cobro(2000))).cuerpo)
    .toMatchObject({ error: 'pendientes', pedidos: [p2.cuerpo.id] });
  await mozo.post(`/api/pedidos/${p2.cuerpo.id}/atender`);
  expect((await mozo.post(`/api/pedidos/${p1.cuerpo.id}/cobrar`, cobro(1000))).cuerpo)
    .toMatchObject({ error: 'total_cambio', total: 2000 });
  expect((await mozo.get('/api/tickets')).cuerpo.length).toBe(1);
  const cuenta = (await mozo.get('/api/cuentas')).cuerpo[0].id;
  expect((await mozo.post(`/api/cuentas/${cuenta}/cobrar`, cobro(2000))).cuerpo.error).toBe('pendientes');
  await mozo.post(`/api/pedidos/${p1.cuerpo.id}/atender`);
  expect((await mozo.post(`/api/cuentas/${cuenta}/cobrar`, cobro(2000))).cuerpo.repetido).toBe(false);
  expect((await mozo.post(`/api/cuentas/${cuenta}/cobrar`, cobro(2000))).cuerpo.repetido).toBe(true);
  expect(await enBar((db) => db.select().from(sesionesCliente).all())).toEqual([]);
});

test('cancelar devuelve el stock una sola vez y no se cobra', async () => {
  const c = await cliente(1);
  const admin = await personal('admin');
  const p = await pedir(c, 1, 3);
  expect(await stock(1)).toBe(7);
  expect((await admin.post(`/api/pedidos/${p.cuerpo.id}/cancelar`, { motivo: ' ' })).estado).toBe(400);
  // Aunque la receta cambie en el medio, vuelve lo que se habia descontado.
  await enBar((db) => db.update(recetas).set({ cantidad: 5 }).where(eq(recetas.productoId, 1)).run());
  await Promise.all([1, 2].map(() => admin.post(`/api/pedidos/${p.cuerpo.id}/cancelar`, { motivo: 'error de carga' })));
  expect(await stock(1)).toBe(10);
  expect((await enBar((db) => db.select().from(movimientosStock).all())).map((m) => [m.tipo, m.cantidad])).toEqual([['venta', -3], ['devolucion', 3]]);
  expect((await c.get('/api/cliente/cuenta')).cuerpo.cuenta).toMatchObject({ total: 0, pedidos: [{ estado: 'cancelado' }] });
  expect((await (await personal('mozo')).post(`/api/pedidos/${p.cuerpo.id}/atender`)).cuerpo.error).toBe('cancelado');
});

test('maximo 5 pedidos por minuto por Posto, aun desde varios celulares', async () => {
  const [a, b] = [await cliente(1), await cliente(1)];
  const r = await Promise.all([a, b, a, b, a, b, a].map((n) => pedir(n, 2, 1)));
  expect(r.filter((x) => x.estado === 200).length).toBe(5);
  expect(r.filter((x) => x.estado === 429).length).toBe(2);
  expect((await pedir(await cliente(2), 2, 1)).estado).toBe(200);
});

test('rechaza cantidades invalidas y productos fuera de carta', async () => {
  const c = await cliente(1);
  for (const n of [0, -1, 1.5, 51]) expect((await pedir(c, 1, n)).estado).toBe(400);
  expect((await pedir(c, 999, 1)).cuerpo.error).toBe('no_disponible');
  expect(await enBar((db) => db.select().from(cuentas).all())).toEqual([]);
});

test('el resumen guardado de cada cuenta (total y pendientes) coincide siempre con sus pedidos', async () => {
  const [c1, c2] = [await cliente(1), await cliente(2)];
  const mozo = await personal('mozo');
  const admin = await personal('admin');
  const coincide = async () => {
    const lista = (await mozo.get('/api/cuentas')).cuerpo as { posto: number; total: number; pendientes: number }[];
    for (const x of lista) {
      const c = (await mozo.get(`/api/postos/${x.posto}/cuenta`)).cuerpo.cuenta;
      expect(x.total, `Posto ${x.posto}`).toBe(c.total);
      expect(x.pendientes).toBe(c.pedidos.filter((p: { estado: string }) => p.estado === 'pendiente').length);
    }
    return lista;
  };
  const a = await pedir(c1, 1, 3);
  const b = await pedir(c1, 2, 1);
  await pedir(c2, 2, 2);
  expect(await coincide()).toMatchObject([{ posto: 1, total: 5500, pendientes: 2 }, { posto: 2, total: 5000, pendientes: 1 }]);
  await mozo.post(`/api/pedidos/${a.cuerpo.id}/atender`);
  const item = (await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta.pedidos.find((p: { id: number }) => p.id === b.cuerpo.id).items[0].id;
  await mozo.post(`/api/pedidos/${b.cuerpo.id}/anular`, { itemId: item, unidades: 1, motivo: 'no quiso' });
  expect(await coincide()).toMatchObject([{ posto: 1, total: 3000, pendientes: 0 }, { posto: 2 }]);
  await admin.post(`/api/pedidos/${a.cuerpo.id}/cancelar`, { motivo: 'error' });
  expect(await coincide()).toMatchObject([{ posto: 1, total: 0 }, { posto: 2, total: 5000 }]);
  await pedir(c2, 1, 1);
  await mozo.post('/api/postos/1/mover', { destino: 2 });
  expect(await coincide()).toMatchObject([{ posto: 2, total: 6000, pendientes: 2 }]);
  await mozo.post('/api/postos/2/mover', { destino: 3 });
  expect(await coincide()).toMatchObject([{ posto: 3, total: 6000, pendientes: 2 }]);
});

/** Abre el WebSocket de avisos y junta lo que llega. */
async function oir(n: Navegador, ruta: string) {
  const r = await n.respuesta('GET', ruta, undefined, { upgrade: 'websocket' });
  expect(r.status).toBe(101);
  const ws = r.webSocket!;
  const llegó: string[] = [];
  ws.accept();
  ws.addEventListener('message', (e) => { llegó.push(String(e.data)); });
  return { ws, llegó };
}

test('avisos en vivo: el celular solo recibe lo de su Posto', async () => {
  const [c1, c2] = [await cliente(1), await cliente(2)];
  const mozo = await personal('mozo');
  const oidos = [await oir(c1, '/api/cliente/eventos'), await oir(c2, '/api/cliente/eventos'), await oir(mozo, '/api/eventos')];
  await pedir(c1, 1, 1);
  await new Promise((r) => setTimeout(r, 200));
  const [uno, dos, m] = oidos.map((o) => o.llegó);
  expect(uno).toContain('tickets');
  expect(dos).toEqual([]);
  expect(m).toContain('tickets');
  expect(m).not.toContain('carta');
  for (const o of oidos) o.ws.close();
});

test('avisos: sin sesion no conecta, y el latido se contesta', async () => {
  expect((await new Navegador().respuesta('GET', '/api/eventos', undefined, { upgrade: 'websocket' })).status).toBe(401);
  expect((await new Navegador().respuesta('GET', '/api/cliente/eventos', undefined, { upgrade: 'websocket' })).status).toBe(401);
  const o = await oir(await personal('barra'), '/api/eventos');
  o.ws.send('ping');
  await new Promise((r) => setTimeout(r, 100));
  expect(o.llegó).toEqual(['pong']);
  o.ws.close();
});
