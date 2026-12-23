import { beforeEach, expect, test } from 'vitest';
import { pagos } from '../src/worker/db/schema.ts';
import { periodo } from '../src/worker/metricas/rutas.ts';
import { cliente, enBar, limpiar, pedir, personal } from './ayuda.ts';

beforeEach(limpiar);

const losPagos = () => enBar((db) => db.select().from(pagos).all());

/** Posto 1 con 2 cervezas (2000) y 1 gin tonic (2500): total 4500, todo entregado. */
async function cuentaLista() {
  const c = await cliente(1);
  const mozo = await personal('mozo');
  for (const [p, n] of [[1, 2], [2, 1]] as const) await mozo.post(`/api/pedidos/${(await pedir(c, p, n)).cuerpo.id}/atender`);
  const cuenta = (await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta;
  return { mozo, id: cuenta.id as number, total: cuenta.total as number };
}

test('cobro dividido: efectivo con vuelto + tarjeta; queda registrado y suma en gerencia', async () => {
  const { mozo, id, total } = await cuentaLista();
  expect(total).toBe(4500);
  const r = await mozo.post(`/api/cuentas/${id}/cobrar`, {
    totalEsperado: 4500, pagos: [{ forma: 'efectivo', monto: 2000, recibido: 5000 }, { forma: 'credito', monto: 2500 }],
  });
  expect(r.estado).toBe(200);
  expect(await losPagos()).toMatchObject([
    { cuentaId: id, forma: 'efectivo', montoCentavos: 2000, recibidoCentavos: 5000 },
    { cuentaId: id, forma: 'credito', montoCentavos: 2500, recibidoCentavos: null }]);
  const hoy = new Date(Date.now() - 12 * 3600_000).toISOString().slice(0, 10);
  const v = await enBar((db) => periodo(db, hoy, new Date(Date.now() + 86400_000).toISOString().slice(0, 10), 0));
  expect(v.porFormaPago).toEqual(expect.arrayContaining([
    { clave: 'credito', cuentas: 1, monto: 2500 }, { clave: 'efectivo', cuentas: 1, monto: 2000 }]));
});

test('si las formas no suman el total, o falta la forma de pago, no se cobra', async () => {
  const { mozo, id } = await cuentaLista();
  const intento = (cuerpo: object) => mozo.post(`/api/cuentas/${id}/cobrar`, cuerpo);
  expect((await intento({ totalEsperado: 4500, pagos: [{ forma: 'debito', monto: 4000 }] })).cuerpo.error).toBe('pago_incompleto');
  expect((await intento({ totalEsperado: 4500, pagos: [{ forma: 'qr', monto: 4000 }, { forma: 'transferencia', monto: 1000 }] })).cuerpo.error).toBe('pago_incompleto');
  expect((await intento({ totalEsperado: 4500, pagos: [] })).cuerpo.error).toBe('pago_incompleto');
  expect((await intento({ totalEsperado: 4500 })).estado).toBe(400);
  // Recibido menor que el monto, o recibido en una tarjeta: datos invalidos.
  expect((await intento({ totalEsperado: 4500, pagos: [{ forma: 'efectivo', monto: 4500, recibido: 4000 }] })).estado).toBe(400);
  expect((await intento({ totalEsperado: 4500, pagos: [{ forma: 'debito', monto: 4500, recibido: 5000 }] })).estado).toBe(400);
  expect(await losPagos()).toEqual([]);
  expect((await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta).not.toBeNull();
  // Repetir el cobro ya hecho no duplica los pagos.
  const ok = { totalEsperado: 4500, pagos: [{ forma: 'transferencia', monto: 4500 }] };
  expect((await intento(ok)).cuerpo.repetido).toBe(false);
  expect((await intento(ok)).cuerpo.repetido).toBe(true);
  expect(await losPagos()).toHaveLength(1);
});
