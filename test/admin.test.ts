import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { Imagenes } from '../src/worker/carta/imagenes.ts';
import { cuentas, insumos, movimientosStock, pedidoItems, pedidos, postos, usuarios } from '../src/worker/db/schema.ts';
import { periodo } from '../src/worker/metricas/rutas.ts';
import { cliente, enBar, limpiar, Navegador, pedir, personal, stock } from './ayuda.ts';

beforeEach(limpiar);

test('todo lo de administracion exige rol admin', async () => {
  const rutas = [['GET', 'carta'], ['POST', 'categorias'], ['PUT', 'categorias/1'], ['DELETE', 'categorias/1'], ['POST', 'productos'],
    ['PUT', 'productos/1'], ['GET', 'insumos'], ['POST', 'insumos'], ['PUT', 'insumos/1'], ['GET', 'insumos/1/movimientos'],
    ['POST', 'insumos/1/movimientos'], ['GET', 'usuarios'], ['POST', 'usuarios'], ['PUT', 'usuarios/1'], ['GET', 'postos'],
    ['PUT', 'postos/1'], ['POST', 'postos/regenerar'], ['GET', 'qr?desde=1&hasta=3'], ['PUT', 'config'],
    ['GET', 'respaldo'], ['POST', 'importar-carta'], ['GET', 'facturacion']] as const;
  const sinSesion = new Navegador();
  const otros = [await personal('mozo'), await personal('barra'), await personal('gerencia')];
  for (const [m, r] of rutas) {
    const cuerpo = m === 'GET' ? undefined : {};
    expect((await sinSesion.pedir(m, `/api/admin/${r}`, cuerpo)).estado, r).toBe(401);
    for (const n of otros) expect((await n.pedir(m, `/api/admin/${r}`, cuerpo)).estado, r).toBe(403);
  }
  const q = '/api/gerencia/periodo?desde=2026-01-01&hasta=2026-01-02';
  expect((await otros[0]!.get(q)).estado).toBe(403);
  expect((await otros[2]!.get(q)).estado).toBe(200);
});

test('producto simple crea su insumo; la receta es obligatoria; el precio viejo queda en lo ya pedido', async () => {
  const a = await personal('admin');
  const base = { categoriaId: 1, nombre: 'Agua', precioCentavos: 500 };
  expect((await a.post('/api/admin/productos', base)).cuerpo.error).toBe('sin_receta');
  expect((await a.post('/api/admin/productos', { ...base, precioCentavos: 550, simple: true })).estado).toBe(400);
  const p = await a.post('/api/admin/productos', { ...base, simple: true });
  expect(p.estado).toBe(200);
  const agua = (await a.get('/api/admin/insumos')).cuerpo.find((i: { nombre: string }) => i.nombre === 'Agua');
  const c = await cliente(1);
  expect((await pedir(c, p.cuerpo.id, 1)).cuerpo.error).toBe('sin_stock');
  await a.post(`/api/admin/insumos/${agua.id}/movimientos`, { tipo: 'ingreso', cantidad: 2 });
  expect((await pedir(c, p.cuerpo.id, 1)).estado).toBe(200);
  await a.put(`/api/admin/productos/${p.cuerpo.id}`, { ...base, precioCentavos: 900, receta: [{ insumoId: agua.id, cantidad: 1 }] });
  expect((await c.get('/api/cliente/cuenta')).cuerpo.cuenta.total).toBe(500);
  expect((await a.delete('/api/admin/categorias/1')).cuerpo.error).toBe('en_uso');
});

test('la carta del cliente se actualiza al cambiar un producto (no queda en la cache)', async () => {
  const a = await personal('admin');
  const c = await cliente(1);
  expect((await c.get('/api/cliente/carta')).cuerpo.categorias[0].productos.map((p: { nombre: string }) => p.nombre)).toEqual(['Cerveza', 'Gin tonic']);
  await a.put('/api/admin/productos/2', { categoriaId: 1, nombre: 'Gin tonic', precioCentavos: 2500, activo: false, receta: [{ insumoId: 2, cantidad: 60 }] });
  expect((await c.get('/api/cliente/carta')).cuerpo.categorias[0].productos.map((p: { nombre: string }) => p.nombre)).toEqual(['Cerveza']);
});

test('ingreso, merma y ajuste dejan historial que suma', async () => {
  const a = await personal('admin');
  const mov = (b: object) => a.post('/api/admin/insumos/2/movimientos', b);
  await mov({ tipo: 'ingreso', cantidad: 0.1 });
  await mov({ tipo: 'ingreso', cantidad: 0.2 });
  expect(await stock(2)).toBe(1000.3);
  expect((await mov({ tipo: 'merma', cantidad: 5000 })).cuerpo.error).toBe('sin_stock');
  await mov({ tipo: 'merma', cantidad: 100.3 });
  await mov({ tipo: 'ajuste', cantidad: 850, nota: 'conteo' });
  expect(await stock(2)).toBe(850);
  expect((await enBar((db) => db.select().from(movimientosStock).all())).map((m) => m.cantidad)).toEqual([0.1, 0.2, -100.3, -50]);
  expect((await mov({ tipo: 'ingreso', cantidad: -1 })).estado).toBe(400);
});

test('usuarios: alta, cambio de clave corta sesiones, admin no se bloquea solo', async () => {
  const a = await personal('admin');
  const nuevo = { usuario: 'Ana', nombre: 'Ana', rol: 'mozo', clave: 'segura-123' };
  expect((await a.post('/api/admin/usuarios', { ...nuevo, clave: 'corta' })).estado).toBe(400);
  const { id } = (await a.post('/api/admin/usuarios', nuevo)).cuerpo;
  expect((await a.post('/api/admin/usuarios', nuevo)).cuerpo.error).toBe('duplicado');
  const n = new Navegador();
  expect((await n.post('/api/login', { usuario: 'ana', clave: 'segura-123' })).estado).toBe(200);
  await a.put(`/api/admin/usuarios/${id}`, { nombre: 'Ana', rol: 'mozo', activo: true, clave: 'otra-clave-1' });
  expect((await n.get('/api/yo')).cuerpo.usuario).toBeNull();
  const yo = await enBar((db) => db.select().from(usuarios).where(eq(usuarios.usuario, 'admin')).get());
  expect((await a.put(`/api/admin/usuarios/${yo!.id}`, { nombre: 'x', rol: 'mozo', activo: true })).estado).toBe(409);
  expect(JSON.stringify((await a.get('/api/admin/usuarios')).cuerpo)).not.toContain('claveHash');
});

test('QR: regenerar corta sesiones y anula el viejo; desactivar impide entrar', async () => {
  const a = await personal('admin');
  const c = await cliente(1);
  const otro = await cliente(2);
  const viejo = (await a.get('/api/admin/qr?desde=1&hasta=2')).cuerpo;
  expect(viejo.map((q: { numero: number }) => q.numero)).toEqual([1, 2]);
  expect(viejo[0].svg).toContain('<svg');
  await a.post('/api/admin/postos/regenerar', { ids: [1] });
  expect((await c.get('/api/cliente/carta')).estado).toBe(401);
  expect((await otro.get('/api/cliente/carta')).estado).toBe(200);
  expect((await new Navegador().post('/api/cliente/entrar', { token: 'qr-1' })).estado).toBe(404);
  expect((await a.get('/api/admin/qr?desde=1&hasta=1')).cuerpo[0].svg).not.toBe(viejo[0].svg);
  await a.put('/api/admin/postos/2', { activo: false });
  expect((await otro.get('/api/cliente/carta')).estado).toBe(401);
  expect((await new Navegador().post('/api/cliente/entrar', { token: 'qr-2' })).estado).toBe(404);
  expect(await enBar((db) => db.select().from(postos).all().length)).toBe(3);
});

test('fotos: se vinculan por nombre, sin importar mayusculas ni espacios', () => {
  const img = new Imagenes([{ nombre: 'CERVEZA', url: '/productos-img/a1.jpg' }, { nombre: 'Munich Ultra 600 ML', url: '/productos-img/b2.jpg' }]);
  const foto = img.porNombre();
  expect(foto('Cerveza')).toBe('/productos-img/a1.jpg');
  expect(foto(' cerveza ')).toBe('/productos-img/a1.jpg');
  expect(foto('Gin tonic')).toBeNull();
  expect(img.sinProducto(['Cerveza', 'Gin tonic'])).toEqual(['Munich Ultra 600 ML']);
});

test('configuracion: el rojo debe superar al amarillo', async () => {
  const a = await personal('admin');
  const c = { nombreBar: 'Mi bar', moneda: 'Gs.', minutosAmarillo: 5, minutosRojo: 5, horaJornada: 6 };
  expect((await a.put('/api/admin/config', c)).estado).toBe(400);
  expect((await a.put('/api/admin/config', { ...c, minutosRojo: 12 })).estado).toBe(200);
  expect((await new Navegador().get('/api/config')).cuerpo).toMatchObject({ nombreBar: 'Mi bar', minutosRojo: 12 });
});

test('metricas: resultado conocido, madrugada en la jornada anterior, cancelados afuera de los tiempos', async () => {
  const huso = -3;
  await enBar((db) => {
    db.insert(cuentas).values({ postoId: 1 }).run();
    // [hora local, minutos hasta atendido (null = cancelado)]
    const casos: [string, number | null][] = [
      ['2026-03-10T05:59:00', 50], // jornada del 9
      ['2026-03-10T06:00:00', 2], ['2026-03-10T23:30:00', 4], ['2026-03-11T01:00:00', 6],
      ['2026-03-11T01:30:00', 20], ['2026-03-11T02:00:00', null],
      ['2026-03-11T06:00:00', 50], // jornada del 11
    ];
    for (const [h, min] of casos) {
      const creadoEn = new Date(`${h}-03:00`);
      const p = db.insert(pedidos).values({
        cuentaId: 1, clave: crypto.randomUUID(), creadoEn, estado: min === null ? 'cancelado' : 'atendido',
        ...(min === null ? {} : { atendidoEn: new Date(+creadoEn + min * 60_000), atendidoPor: 3 }),
      }).returning().get();
      db.insert(pedidoItems).values({ pedidoId: p.id, productoId: 1, nombre: 'Cerveza', precioCentavos: 1000, cantidad: 2 }).run();
    }
  });
  const r = await enBar((db) => periodo(db, '2026-03-10', '2026-03-10', huso));
  expect(r.tiempos).toEqual({ n: 4, promedio: 480, mediana: 300, p90: expect.closeTo(948, 6), dentro: 75 });
  expect(r).toMatchObject({ ventas: 8000, pedidos: 4, cancelados: 1, objetivoMinutos: 10 });
  expect(r.porHora.map((x) => [x.clave, x.n])).toEqual([[6, 1], [23, 1], [1, 2]]);
  expect(r.porMozo).toMatchObject([{ clave: 'mozo', n: 4 }]);
  expect(r.porPosto).toMatchObject([{ clave: 1, n: 4 }]);
  expect(r.porJornada).toEqual([{ clave: '2026-03-10', n: 4, ventas: 8000 }]);
  expect(r.productos).toEqual([{ clave: 'Cerveza', unidades: 8, ventas: 8000 }]);
  expect((await enBar((db) => periodo(db, '2026-03-09', '2026-03-11', huso))).porJornada.map((j) => [j.clave, j.n]))
    .toEqual([['2026-03-09', 1], ['2026-03-10', 4], ['2026-03-11', 1]]);
  expect((await enBar((db) => periodo(db, '2025-01-01', '2025-01-01', huso))).tiempos).toMatchObject({ n: 0, promedio: null });
  // Sin huso, usa el de la configuracion (Paraguay, -3): mismo resultado.
  expect((await enBar((db) => periodo(db, '2026-03-10', '2026-03-10'))).tiempos.n).toBe(4);
  expect(await enBar((db) => db.select().from(insumos).all().length)).toBe(2);
});
