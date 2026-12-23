import { beforeEach, expect, test } from 'vitest';
import { hashClave } from '../src/worker/auth/claves.ts';
import { categorias, insumos, productos, recetas, usuarios } from '../src/worker/db/schema.ts';
import { cliente, enBar, limpiar, personal } from './ayuda.ts';

let hash: string;
beforeEach(async () => {
  await limpiar();
  hash ??= await hashClave('clave-de-prueba');
  await enBar((db) => {
    db.insert(categorias).values({ nombre: 'Comidas', sector: 'cocina' }).run();
    db.insert(productos).values({ categoriaId: 2, nombre: 'Pizza', precioCentavos: 5000 }).run();
    db.insert(insumos).values({ nombre: 'Masa', unidad: 'unidad', cantidad: 10 }).run();
    db.insert(recetas).values({ productoId: 3, insumoId: 3, cantidad: 1 }).run();
    db.insert(usuarios).values({ usuario: 'cocina', nombre: 'cocina', rol: 'cocina', claveHash: hash }).run();
  });
});

const pedido = (items: [number, number][]) => ({ clave: crypto.randomUUID(), items: items.map(([productoId, cantidad]) => ({ productoId, cantidad })) });

test('un pedido mixto sale en la barra con la bebida y en la cocina con la comida; el mozo ve todo', async () => {
  const c = await cliente(1);
  const mixto = (await c.post('/api/cliente/pedidos', pedido([[1, 2], [3, 1]]))).cuerpo.id;
  const soloComida = (await c.post('/api/cliente/pedidos', pedido([[3, 2]]))).cuerpo.id;
  const soloBebida = (await c.post('/api/cliente/pedidos', pedido([[2, 1]]))).cuerpo.id;

  const cocina = await personal('cocina');
  expect((await cocina.get('/api/tickets?sector=cocina')).cuerpo).toMatchObject([
    { id: mixto, items: [{ nombre: 'Pizza', cantidad: 1, sector: 'cocina' }] }, { id: soloComida, items: [{ nombre: 'Pizza', cantidad: 2 }] }]);
  const barra = await personal('barra');
  const enBarra = (await barra.get('/api/tickets?sector=barra')).cuerpo;
  expect(enBarra.map((t: { id: number }) => t.id)).toEqual([mixto, soloBebida]);
  expect(enBarra[0].items).toMatchObject([{ nombre: 'Cerveza', cantidad: 2 }]);
  expect(enBarra[0].items).toHaveLength(1);
  const mozo = await personal('mozo');
  expect((await mozo.get('/api/tickets')).cuerpo.map((t: { items: unknown[] }) => t.items.length)).toEqual([2, 1, 1]);

  // Al entregarlo, desaparece de las dos pantallas.
  await mozo.post(`/api/pedidos/${mixto}/atender`);
  expect((await cocina.get('/api/tickets?sector=cocina')).cuerpo.map((t: { id: number }) => t.id)).toEqual([soloComida]);
  expect((await barra.get('/api/tickets?sector=barra')).cuerpo.map((t: { id: number }) => t.id)).toEqual([soloBebida]);
});

test('la cocina solo mira: no atiende ni cobra; el admin elige el sector de cada categoria', async () => {
  const c = await cliente(1);
  const id = (await c.post('/api/cliente/pedidos', pedido([[3, 1]]))).cuerpo.id;
  const cocina = await personal('cocina');
  expect((await cocina.post(`/api/pedidos/${id}/atender`)).estado).toBe(403);
  expect((await cocina.get('/api/cuentas')).estado).toBe(403);
  expect((await cocina.get('/api/tickets?sector=otro')).estado).toBe(400);

  const admin = await personal('admin');
  await cocina.get('/api/tickets?sector=cocina'); // deja los items en memoria antes de cambiar el sector
  expect((await admin.put('/api/admin/categorias/1', { nombre: 'Bebidas', orden: 0, sector: 'cocina' })).estado).toBe(200);
  expect((await cocina.get('/api/tickets?sector=cocina')).cuerpo).toHaveLength(1);
  await admin.put('/api/admin/categorias/2', { nombre: 'Comidas', orden: 1, sector: 'barra' });
  expect((await (await personal('barra')).get('/api/tickets?sector=barra')).cuerpo).toHaveLength(1);
  expect((await cocina.get('/api/tickets?sector=cocina')).cuerpo).toHaveLength(0);
});
