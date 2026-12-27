import { beforeEach, expect, test } from 'vitest';
import { correccionesCobro, pagos } from '../src/worker/db/schema.ts';
import { cobro, enBar, limpiar, mesa, pedir, personal } from './ayuda.ts';

beforeEach(limpiar);

const losPagos = () => enBar((db) => db.select().from(pagos).all());

/** Un gin tonic (2500) en el Posto, entregado y cobrado en efectivo por el mozo. */
async function cobrada(posto = 1) {
  const m = await mesa(posto);
  await m.post(`/api/pedidos/${(await pedir(m, 2, 1)).cuerpo.id}/atender`);
  const id = (await m.get(`/api/postos/${posto}/cuenta`)).cuerpo.cuenta.id as number;
  expect((await m.post(`/api/cuentas/${id}/cobrar`, cobro(2500))).estado).toBe(200);
  return { m, id };
}

test('cambiar la forma de pago: corrige la caja, conserva quien cobro y deja registro', async () => {
  const { id } = await cobrada();
  const cajero = await personal('cajero');
  const [antes] = await losPagos();
  const lista = (await cajero.get('/api/caja/cobros')).cuerpo;
  expect(lista).toMatchObject([{ id, posto: 1, total: 2500, por: 'mozo' }]);
  expect(JSON.stringify(lista)).not.toMatch(/efectivo/); // el cierre sigue siendo ciego
  expect((await cajero.get(`/api/caja/cobros/${id}`)).cuerpo).toMatchObject({ total: 2500, pagos: [{ forma: 'efectivo', monto: 2500 }] });

  const cambiar = (d: object) => cajero.post(`/api/caja/cobros/${id}/forma`, d);
  expect((await cambiar({ pagos: [{ forma: 'debito', monto: 2500 }], motivo: '' })).estado).toBe(400);
  expect((await cambiar({ pagos: [{ forma: 'debito', monto: 2000 }], motivo: 'era tarjeta' })).cuerpo.error).toBe('pago_incompleto');
  expect(await losPagos()).toEqual([antes]);
  expect((await cambiar({ pagos: [{ forma: 'debito', monto: 1500 }, { forma: 'efectivo', monto: 1000 }], motivo: 'era tarjeta' })).estado).toBe(200);
  expect(await losPagos()).toMatchObject([
    { forma: 'debito', montoCentavos: 1500, usuarioId: antes!.usuarioId, turnoId: antes!.turnoId, creadoEn: antes!.creadoEn },
    { forma: 'efectivo', montoCentavos: 1000 }]);

  const cierre = (await cajero.post('/api/caja/cerrar', { contado: 1000 })).cuerpo;
  expect(cierre).toMatchObject({ esperado: 1000, diferencia: 0, totalCobrado: 2500, correcciones: [{
    tipo: 'forma', posto: 1, por: 'cajero', motivo: 'era tarjeta',
    antes: [{ forma: 'efectivo', monto: 2500 }], despues: [{ forma: 'debito', monto: 1500 }, { forma: 'efectivo', monto: 1000 }] }] });
});

test('reabrir: la cuenta vuelve a su Posto, sale de la caja y se puede cobrar de nuevo', async () => {
  const { m, id } = await cobrada();
  const admin = await personal('admin');
  const reabrir = () => admin.post(`/api/caja/cobros/${id}/reabrir`, { motivo: 'era otro Posto' });
  expect((await reabrir()).estado).toBe(200);
  expect((await reabrir()).cuerpo.error).toBe('no_cobrada');
  expect(await losPagos()).toEqual([]);
  expect((await admin.get('/api/cuentas')).cuerpo).toMatchObject([{ id, posto: 1, total: 2500, pendientes: 0 }]);
  expect((await admin.get('/api/caja')).cuerpo.abierto).toMatchObject({ cuentas: 0, correcciones: [{ tipo: 'reabrir', despues: [] }] });
  await pedir(m, 1, 1);
  const p = (await m.get('/api/postos/1/cuenta')).cuerpo.cuenta.pedidos[0].id;
  expect((await m.post(`/api/pedidos/${p}/cobrar`, cobro(3500))).cuerpo.repetido).toBe(false);
});

test('no se reabre si el Posto ya tiene otra cuenta; una reabierta se puede unir a otra', async () => {
  const { m, id } = await cobrada();
  const cajero = await personal('cajero');
  await pedir(m, 1, 1);
  const reabrir = () => cajero.post(`/api/caja/cobros/${id}/reabrir`, { motivo: 'cobro equivocado' });
  expect((await reabrir()).cuerpo.error).toBe('posto_ocupado');
  expect(await losPagos()).toHaveLength(1);
  await m.post('/api/postos/1/mover', { destino: 2 });
  expect((await reabrir()).estado).toBe(200);
  expect((await m.post('/api/postos/1/mover', { destino: 2 })).cuerpo).toEqual({ unida: true });
  expect((await m.get('/api/postos/2/cuenta')).cuerpo.cuenta.total).toBe(3500);
  expect(await enBar((db) => db.select().from(correccionesCobro).all())).toHaveLength(1);
});

test('solo cajero o encargado, y solo con la misma caja abierta', async () => {
  const { m, id } = await cobrada();
  const cajero = await personal('cajero');
  const datos = { pagos: [{ forma: 'qr', monto: 2500 }], motivo: 'era con QR' };
  for (const n of [m, await personal('gerencia'), await personal('barra')]) {
    expect((await n.get('/api/caja/cobros')).estado).toBe(403);
    expect((await n.get(`/api/caja/cobros/${id}`)).estado).toBe(403);
    expect((await n.post(`/api/caja/cobros/${id}/forma`, datos)).estado).toBe(403);
    expect((await n.post(`/api/caja/cobros/${id}/reabrir`, datos)).estado).toBe(403);
  }
  await cajero.post('/api/caja/cerrar', { contado: 2500 });
  expect((await cajero.post(`/api/caja/cobros/${id}/forma`, datos)).cuerpo.error).toBe('caja_cerrada');
  await cajero.post('/api/caja/abrir', { fondo: 0 });
  expect((await cajero.post(`/api/caja/cobros/${id}/forma`, datos)).cuerpo.error).toBe('otro_turno');
  expect((await cajero.post(`/api/caja/cobros/${id}/reabrir`, datos)).cuerpo.error).toBe('otro_turno');
  expect((await cajero.get('/api/caja/cobros')).cuerpo).toEqual([]);
  expect((await cajero.get('/api/caja/turnos')).cuerpo[0]).toMatchObject({ esperado: 2500, diferencia: 0, correcciones: [] });
});

test('si otro ya cobro la cuenta, se avisa quien y cuando', async () => {
  const { m, id } = await cobrada();
  const cajero = await personal('cajero');
  expect((await cajero.post(`/api/cuentas/${id}/cobrar`, cobro(2500))).cuerpo).toMatchObject({ repetido: true, cobrada: { por: 'mozo', en: expect.any(String) } });
  expect((await cajero.get(`/api/cuentas/${id}/cobro`)).cuerpo).toMatchObject({ por: 'mozo' });
  await pedir(m, 1, 1);
  const abierta = (await m.get('/api/postos/1/cuenta')).cuerpo.cuenta.id;
  expect((await cajero.get(`/api/cuentas/${abierta}/cobro`)).cuerpo).toBeNull();
  expect(await losPagos()).toHaveLength(1);
});
