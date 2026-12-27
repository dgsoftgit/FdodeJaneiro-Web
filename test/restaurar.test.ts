import { beforeEach, expect, test } from 'vitest';
import { escrituras, MAX_ESCRITURAS, recortar, type Respaldo } from '../src/compartido/respaldo.ts';
import { cuentas, pagos, turnosCaja } from '../src/worker/db/schema.ts';
import { sembrar } from '../src/worker/db/seed.ts';
import { TABLAS_RESPALDO } from '../src/worker/respaldo/rutas.ts';
import { cobro, enBar, limpiar, mesa, pedir, personal } from './ayuda.ts';

beforeEach(limpiar);

const bajar = async () => (await (await personal('admin')).get('/api/admin/respaldo')).cuerpo as Respaldo;
const contenido = () => enBar((_db, bar) => Object.fromEntries(TABLAS_RESPALDO.map((t) => [t, bar.sqlCrudo.exec(`select * from ${t}`).toArray()])));
const escritas = async () => (await (await personal('admin')).get('/api/admin/consumo')).cuerpo.filasEscritas as number;

/** Una noche con de todo: cobro corregido, anulacion, retiro, una cuenta abierta. */
async function noche() {
  const m = await mesa(1);
  const cajero = await personal('cajero');
  await m.post(`/api/pedidos/${(await pedir(m, 2, 2)).cuerpo.id}/atender`);
  const c = (await m.get('/api/postos/1/cuenta')).cuerpo.cuenta;
  await m.post(`/api/cuentas/${c.id}/cobrar`, cobro(5000));
  await cajero.post(`/api/caja/cobros/${c.id}/forma`, { pagos: [{ forma: 'debito', monto: 5000 }], motivo: 'era débito «ñ»' });
  await cajero.post('/api/caja/retiros', { monto: 100, motivo: 'hielo' });
  const p = (await pedir(m, 1, 3)).cuerpo.id;
  const item = (await m.get('/api/postos/1/cuenta')).cuerpo.cuenta.pedidos[0].items[0].id;
  await m.post(`/api/pedidos/${p}/anular`, { itemId: item, unidades: 1, motivo: 'de más' });
}

test('ida y vuelta: queda todo igual al respaldo, y hay que volver a entrar', async () => {
  await enBar((db) => sembrar(db)); // todos los Postos, como en la base real
  await noche();
  const r = await bajar();
  const admin = await personal('admin');
  // Despues del respaldo pasan cosas que se tienen que perder.
  await pedir(await mesa(2), 1, 1);
  await admin.post('/api/admin/pcs', { nombre: 'PC nueva' });
  await admin.get('/api/tickets'); // deja items en memoria
  const costo = (await admin.get('/api/admin/restaurar/costo')).cuerpo;
  const antes = await escritas();
  expect((await admin.post('/api/admin/restaurar', r)).estado).toBe(200);
  const esperado = costo.borrar + escrituras(r.tablas, costo.pesos);
  expect((await admin.get('/api/tickets')).estado).toBe(401);
  const gasto = await escritas() - antes;
  expect(gasto).toBeGreaterThan(esperado * 0.7);
  expect(gasto).toBeLessThan(esperado + 60); // lo que calcula la pantalla alcanza
  const ahora = await contenido();
  ahora.configuracion![0]!.ultimo_respaldo = r.tablas.configuracion![0]!.ultimo_respaldo!;
  for (const t of TABLAS_RESPALDO) expect(ahora[t], t).toEqual(r.tablas[t]);
  // Se sigue trabajando normalmente.
  const m = await mesa(1);
  expect((await m.get('/api/tickets')).cuerpo).toMatchObject([{ posto: 1, items: [{ cantidad: 2 }] }]);
  expect((await pedir(m, 1, 1)).estado).toBe(200);
});

test('un archivo malo no cambia nada', async () => {
  await noche();
  const r = await bajar();
  const admin = await personal('admin');
  const antes = await contenido();
  const con = (tablas: object) => ({ ...r, tablas: { ...r.tablas, ...tablas } });
  const u = r.tablas.usuarios!;
  for (const [nombre, malo] of Object.entries({
    vacio: {}, texto: 'x', otro: { ...r, sistema: 'Otro' }, tablaRara: con({ sesiones: [] }), columnaRara: con({ categorias: [{ id: 1, nombre: 'x', 'x) --': 1 }] }),
    sinAdmin: con({ usuarios: u.map((x) => ({ ...x, activo: 0 })) }), sinProducto: con({ productos: [] }), sinNombre: con({ insumos: [{ id: 1 }] }),
    repetido: con({ categorias: [...r.tablas.categorias!, ...r.tablas.categorias!] }), anidado: con({ categorias: [{ id: 1, nombre: {} }] }),
  })) {
    const x = await admin.post('/api/admin/restaurar', malo);
    expect([x.estado, x.cuerpo.error], nombre).toEqual([400, 'respaldo_invalido']);
    expect(await contenido(), nombre).toEqual(antes);
  }
  for (const rol of ['cajero', 'mozo', 'gerencia'] as const) {
    expect((await (await personal(rol)).post('/api/admin/restaurar', r)).estado).toBe(403);
    expect((await (await personal(rol)).get('/api/admin/restaurar/costo')).estado).toBe(403);
  }
});

test('respaldo de una version anterior: sin cajas, PCs ni columnas nuevas', async () => {
  await noche();
  const r = await bajar();
  for (const t of ['cajas', 'pcs', 'correcciones_cobro']) delete r.tablas[t];
  for (const f of r.tablas.turnos_caja!) delete f.caja_id;
  for (const f of r.tablas.configuracion!) delete f.ultimo_respaldo;
  expect((await (await personal('admin')).post('/api/admin/restaurar', r)).estado).toBe(200);
  const cajero = await personal('cajero');
  expect((await cajero.get('/api/cajas')).cuerpo).toMatchObject([{ nombre: 'Caja 1', abierta: true }, { nombre: 'Caja 2', abierta: false }]);
});

test('recortar el historial: turnos completos, lo abierto y la carta siempre; se puede cargar', async () => {
  await noche();
  const cajero = await personal('cajero');
  await cajero.post('/api/caja/cerrar', { contado: 0 });
  await enBar((db) => { // la primera noche fue hace 40 dias
    const viejo = new Date(Date.now() - 40 * 86_400_000);
    db.update(turnosCaja).set({ cerradoEn: viejo }).run();
    db.update(pagos).set({ creadoEn: viejo }).run();
    db.run(`update cuentas set cerrada_en = ${viejo.getTime()} where cerrada_en is not null`);
  });
  const r = await bajar();
  const t = recortar(r.tablas, Date.now() - 30 * 86_400_000);
  expect([t.turnos_caja, t.pagos, t.retiros_caja, t.correcciones_cobro].map((x) => x!.length)).toEqual([0, 0, 0, 0]);
  expect(t.cuentas).toHaveLength(1);
  expect(t.pedidos).toHaveLength(1);
  expect(t.anulaciones).toHaveLength(1);
  expect(t.productos).toEqual(r.tablas.productos);
  expect(recortar(r.tablas, Date.now() - 50 * 86_400_000)).toEqual(r.tablas);
  expect((await (await personal('admin')).post('/api/admin/restaurar', { ...r, tablas: t })).estado).toBe(200);
  expect(await enBar((db) => db.select().from(cuentas).all())).toHaveLength(1);
});

test('uno que no entra en el dia se rechaza; uno de miles de filas entra', async () => {
  const r = await bajar();
  const admin = await personal('admin');
  const mov = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, insumo_id: 1, tipo: 'venta', cantidad: -1000, nota: 'venta de prueba', usuario_id: null, pedido_id: null, creado_en: 5 }));
  const grande = await admin.post('/api/admin/restaurar', { ...r, tablas: { ...r.tablas, movimientos_stock: mov(MAX_ESCRITURAS / 3) } });
  expect(grande.cuerpo.error).toBe('respaldo_grande');
  expect((await admin.post('/api/admin/restaurar', { ...r, tablas: { ...r.tablas, movimientos_stock: mov(12_000) } })).estado).toBe(200);
  expect((await contenido()).movimientos_stock).toHaveLength(12_000);
});

test('se sabe cuando se descargo el ultimo respaldo, y no se publica en la configuracion', async () => {
  const cajero = await personal('cajero');
  expect((await cajero.get('/api/respaldo/ultimo')).cuerpo).toEqual({ ultimo: null });
  await bajar();
  expect(Date.now() - Date.parse((await cajero.get('/api/respaldo/ultimo')).cuerpo.ultimo)).toBeLessThan(10_000);
  expect((await cajero.get('/api/config')).cuerpo).not.toHaveProperty('ultimoRespaldo');
  expect((await (await personal('mozo')).get('/api/respaldo/ultimo')).estado).toBe(403);
});
