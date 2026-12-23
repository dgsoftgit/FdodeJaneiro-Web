import { beforeEach, expect, test } from 'vitest';
import { turnosCaja } from '../src/worker/db/schema.ts';
import { cliente, enBar, limpiar, pedir, personal } from './ayuda.ts';

beforeEach(async () => {
  await limpiar();
  await enBar((db) => db.delete(turnosCaja).run()); // estas pruebas abren su propia caja
});

/** Cuenta del Posto 1 con 1 gin tonic (2500), ya entregado. */
async function cuentaLista(posto = 1) {
  const c = await cliente(posto);
  const mozo = await personal('mozo');
  await mozo.post(`/api/pedidos/${(await pedir(c, 2, 1)).cuerpo.id}/atender`);
  return { mozo, id: (await mozo.get(`/api/postos/${posto}/cuenta`)).cuerpo.cuenta.id as number };
}

test('con la caja cerrada no se cobra; al abrirla si', async () => {
  const { mozo, id } = await cuentaLista();
  const cobrar = () => mozo.post(`/api/cuentas/${id}/cobrar`, { totalEsperado: 2500, pagos: [{ forma: 'debito', monto: 2500 }] });
  expect((await cobrar()).cuerpo.error).toBe('caja_cerrada');
  expect((await mozo.get('/api/postos/1/cuenta')).cuerpo.cuenta).not.toBeNull();
  expect((await (await personal('cajero')).post('/api/caja/abrir', { fondo: 100000 })).estado).toBe(200);
  expect((await cobrar()).estado).toBe(200);
});

test('turno completo: fondo, cobros, retiro, cierre ciego y diferencia', async () => {
  const cajero = await personal('cajero');
  expect((await cajero.get('/api/caja')).cuerpo).toEqual({ abierto: null });
  await cajero.post('/api/caja/abrir', { fondo: 100000 });
  // Solo una caja abierta, aunque se intente dos veces (y a la vez).
  const dobles = await Promise.all([cajero.post('/api/caja/abrir', { fondo: 5 }), cajero.post('/api/caja/abrir', { fondo: 5 })]);
  expect(dobles.map((d) => d.cuerpo.error)).toEqual(['caja_abierta', 'caja_abierta']);

  const a = await cuentaLista(1);
  await a.mozo.post(`/api/cuentas/${a.id}/cobrar`, { totalEsperado: 2500, pagos: [{ forma: 'efectivo', monto: 2500, recibido: 5000 }] });
  const b = await cuentaLista(2);
  await b.mozo.post(`/api/cuentas/${b.id}/cobrar`, { totalEsperado: 2500, pagos: [{ forma: 'efectivo', monto: 1000 }, { forma: 'qr', monto: 1500 }] });
  expect((await cajero.post('/api/caja/retiros', { monto: 30000, motivo: 'hielo' })).estado).toBe(200);
  expect((await cajero.post('/api/caja/retiros', { monto: 100, motivo: '' })).estado).toBe(400);

  // Abierta: no muestra el efectivo (cierre ciego), si lo demas.
  const abierta = (await cajero.get('/api/caja')).cuerpo.abierto;
  expect(abierta).toMatchObject({ fondo: 100000, totalRetiros: 30000, cuentas: 2, otrasFormas: [{ forma: 'qr', monto: 1500 }] });
  expect(JSON.stringify(abierta)).not.toMatch(/esperado|efectivo/);

  // Esperado: 100000 + 3500 en efectivo - 30000 = 73500. Cuenta 73000: faltan 500.
  const cierre = (await cajero.post('/api/caja/cerrar', { contado: 73000, nota: 'faltó cambio' })).cuerpo;
  expect(cierre).toMatchObject({ fondo: 100000, efectivoCobrado: 3500, totalRetiros: 30000, esperado: 73500, contado: 73000, diferencia: -500, totalCobrado: 5000 });
  expect((await cajero.post('/api/caja/cerrar', { contado: 1 })).cuerpo.error).toBe('caja_cerrada');
  expect((await cajero.get('/api/caja/turnos')).cuerpo).toMatchObject([{ id: cierre.id, diferencia: -500, nota: 'faltó cambio' }]);
  expect((await (await personal('gerencia')).get(`/api/caja/turnos/${cierre.id}`)).cuerpo).toMatchObject({ esperado: 73500 });
});

test('cobro y cierre de caja a la vez: el cobro entra en el turno o se rechaza, nunca queda afuera', async () => {
  const cajero = await personal('cajero');
  await cajero.post('/api/caja/abrir', { fondo: 0 });
  const a = await cuentaLista(1);
  const [cobro, cierre] = await Promise.all([
    a.mozo.post(`/api/cuentas/${a.id}/cobrar`, { totalEsperado: 2500, pagos: [{ forma: 'efectivo', monto: 2500 }] }),
    cajero.post('/api/caja/cerrar', { contado: 2500 }),
  ]);
  expect(cierre.estado).toBe(200);
  if (cobro.estado === 200) expect(cierre.cuerpo).toMatchObject({ efectivoCobrado: 2500, diferencia: 0 });
  else expect(cobro.cuerpo.error).toBe('caja_cerrada');
});

test('permisos: el mozo no abre ni cierra la caja; la barra no ve nada', async () => {
  const mozo = await personal('mozo');
  expect((await mozo.post('/api/caja/abrir', { fondo: 0 })).estado).toBe(403);
  expect((await mozo.post('/api/caja/cerrar', { contado: 0 })).estado).toBe(403);
  expect((await (await personal('barra')).get('/api/caja')).estado).toBe(403);
  expect((await (await personal('cajero')).post('/api/pedidos/1/atender')).estado).toBe(403);
});
