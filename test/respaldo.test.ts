import { beforeEach, expect, test } from 'vitest';
import { cliente, enBar, limpiar, pedir, personal } from './ayuda.ts';

beforeEach(limpiar);

const cartaLocal = {
  categorias: [
    { id: 1, nombre: 'Cervezas', orden: 0, sector: 'barra', iva: '10' },
    { id: 4, nombre: 'Picadas, pizzas y más', orden: 3, sector: 'cocina', iva: '5' },
  ],
  productos: [
    { id: 10, categoriaId: 1, nombre: 'Munich Original 600', descripcion: '', precioCentavos: 2500000, activo: true },
    { id: 11, categoriaId: 4, nombre: 'Pizza muzarella', descripcion: 'Grande', precioCentavos: 7000000, activo: true },
  ],
  insumos: [
    { id: 20, nombre: 'Munich Original 600', unidad: 'unidad', cantidad: 33, minimo: 0 },
    { id: 21, nombre: 'Pizza muzarella', unidad: 'unidad', cantidad: 0.5, minimo: 0 },
  ],
  recetas: [{ productoId: 10, insumoId: 20, cantidad: 1 }, { productoId: 11, insumoId: 21, cantidad: 1 }],
  configuracion: { nombreBar: 'FdodeJaneiro', moneda: 'Gs.', minutosAmarillo: 5, minutosRojo: 10, horaJornada: 6 },
  datosFiscales: { id: 1, razonSocial: '', ruc: '', timbradoDesde: null, actualizadoEn: '2026-12-05T00:00:00Z', otraCosa: 'x' },
};

/** La base de prueba trae carta: se borra para poder importar. */
const sinCarta = () => enBar((db, bar) => {
  for (const t of ['recetas', 'movimientos_stock', 'productos', 'insumos']) bar.sqlCrudo.exec(`delete from ${t}`);
});

test('importar la carta del sistema local: una sola vez, con stock inicial registrado', async () => {
  const admin = await personal('admin');
  expect((await admin.post('/api/admin/importar-carta', cartaLocal)).cuerpo.error).toBe('ya_hay_carta');
  await sinCarta();
  expect((await admin.post('/api/admin/importar-carta', cartaLocal)).cuerpo).toEqual({ categorias: 2, productos: 2, insumos: 2 });
  expect((await admin.post('/api/admin/importar-carta', cartaLocal)).cuerpo.error).toBe('ya_hay_carta');

  const carta = (await (await cliente(1)).get('/api/cliente/carta')).cuerpo.categorias;
  expect(carta).toMatchObject([
    { nombre: 'Cervezas', productos: [{ id: 10, nombre: 'Munich Original 600', precioCentavos: 2500000, agotado: false }] },
    { nombre: 'Picadas, pizzas y más', productos: [{ id: 11, agotado: true }] },
  ]);
  const insumos = (await admin.get('/api/admin/insumos')).cuerpo;
  expect(insumos.map((i: { cantidad: number }) => i.cantidad)).toEqual([33, 0.5]);
  expect((await admin.get('/api/admin/insumos/20/movimientos')).cuerpo).toMatchObject([{ tipo: 'ingreso', cantidad: 33 }]);
  expect((await admin.get('/api/admin/facturacion')).cuerpo.categorias).toMatchObject([{ nombre: 'Cervezas', iva: '10' }, { iva: '5' }]);
  // Los ids nuevos siguen despues de los importados.
  const nuevo = await admin.post('/api/admin/productos', { categoriaId: 1, nombre: 'Otra', precioCentavos: 100, simple: true });
  expect(nuevo.cuerpo.id).toBe(12);
});

test('importar rechaza datos mal formados sin tocar nada', async () => {
  await sinCarta();
  const admin = await personal('admin');
  const malo = { ...cartaLocal, recetas: [{ productoId: 10, insumoId: 999, cantidad: 1 }] };
  expect((await admin.post('/api/admin/importar-carta', malo)).cuerpo.error).toBe('en_uso');
  expect((await admin.post('/api/admin/importar-carta', { ...cartaLocal, productos: 'x' })).estado).toBe(400);
  expect(await enBar((db, bar) => bar.sqlCrudo.exec('select count(*) as n from productos').one().n)).toBe(0);
});

test('respaldo: trae todas las tablas con los datos, sin sesiones', async () => {
  await pedir(await cliente(1), 1, 2);
  const r = await (await personal('admin')).get('/api/admin/respaldo');
  expect(r.estado).toBe(200);
  expect(r.headers.get('content-disposition')).toMatch(/attachment; filename="fdodejaneiro-web-\d{4}-\d{2}-\d{2}\.json"/);
  const t = r.cuerpo.tablas;
  expect(t.pedidos).toHaveLength(1);
  expect(t.pedido_items).toMatchObject([{ nombre: 'Cerveza', cantidad: 2 }]);
  expect(t.postos).toHaveLength(3);
  expect(t.usuarios).toHaveLength(5);
  expect(t.sesiones).toBeUndefined();
  expect(t.sesiones_cliente).toBeUndefined();
});

test('consumo: cuenta pedidos y filas; solo admin y gerencia', async () => {
  const admin = await personal('admin');
  const antes = (await admin.get('/api/admin/consumo')).cuerpo;
  await pedir(await cliente(1), 1, 1);
  const despues = (await admin.get('/api/admin/consumo')).cuerpo;
  expect(despues.pedidos).toBeGreaterThan(antes.pedidos);
  expect(despues.filasEscritas).toBeGreaterThan(antes.filasEscritas);
  expect(despues.filasLeidas).toBeGreaterThan(antes.filasLeidas);
  expect((await (await personal('gerencia')).get('/api/admin/consumo')).estado).toBe(200);
  expect((await (await personal('mozo')).get('/api/admin/consumo')).estado).toBe(403);
});
