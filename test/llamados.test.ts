import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { llamados } from '../src/worker/db/schema.ts';
import { cliente, cobro, enBar, limpiar, pedir, personal } from './ayuda.ts';

beforeEach(limpiar);

const cierres = () => enBar((db) => db.select({ tipo: llamados.tipo, cierre: llamados.cierre }).from(llamados).orderBy(llamados.id).all());

test('el cliente llama al mozo: apretar de nuevo no duplica, el mozo lo ve y lo atiende', async () => {
  const c = await cliente(1);
  expect((await c.post('/api/cliente/llamados', { tipo: 'mozo' })).cuerpo).toEqual({ nuevo: true });
  expect((await c.post('/api/cliente/llamados', { tipo: 'mozo' })).cuerpo).toEqual({ nuevo: false });
  expect((await c.get('/api/cliente/llamados')).cuerpo).toMatchObject([{ tipo: 'mozo', formaPago: null }]);

  const mozo = await personal('mozo');
  const lista = (await mozo.get('/api/llamados')).cuerpo;
  expect(lista).toMatchObject([{ posto: 1, tipo: 'mozo' }]);
  expect((await mozo.post(`/api/llamados/${lista[0].id}/atender`)).cuerpo).toEqual({ repetido: false });
  expect((await mozo.post(`/api/llamados/${lista[0].id}/atender`)).cuerpo).toEqual({ repetido: true });
  expect((await mozo.get('/api/llamados')).cuerpo).toEqual([]);
  expect((await c.get('/api/cliente/llamados')).cuerpo).toEqual([]);
  // Atendido, puede volver a llamar.
  expect((await c.post('/api/cliente/llamados', { tipo: 'mozo' })).cuerpo).toEqual({ nuevo: true });
  expect(await cierres()).toEqual([{ tipo: 'mozo', cierre: 'atendido' }, { tipo: 'mozo', cierre: null }]);
});

test('pedir la cuenta exige algo para cobrar; la forma de pago se puede cambiar; al cobrar se cierra', async () => {
  const c = await cliente(2);
  expect((await c.post('/api/cliente/llamados', { tipo: 'cuenta', formaPago: 'debito' })).cuerpo.error).toBe('sin_cuenta');
  await pedir(c, 1, 2);
  expect((await c.post('/api/cliente/llamados', { tipo: 'cuenta', formaPago: 'debito' })).cuerpo).toEqual({ nuevo: true });
  expect((await c.post('/api/cliente/llamados', { tipo: 'cuenta', formaPago: 'qr' })).cuerpo).toEqual({ nuevo: false });
  await c.post('/api/cliente/llamados', { tipo: 'mozo' });

  const mozo = await personal('mozo');
  expect((await mozo.get('/api/llamados')).cuerpo).toMatchObject([
    { posto: 2, tipo: 'cuenta', formaPago: 'qr' }, { posto: 2, tipo: 'mozo', formaPago: null }]);
  const [t] = (await mozo.get('/api/tickets')).cuerpo;
  await mozo.post(`/api/pedidos/${t.id}/atender`);
  const cuenta = (await mozo.get('/api/postos/2/cuenta')).cuerpo.cuenta;
  expect((await mozo.post(`/api/cuentas/${cuenta.id}/cobrar`, cobro(2000))).estado).toBe(200);
  expect((await mozo.get('/api/llamados')).cuerpo).toEqual([]);
  expect(await cierres()).toEqual([{ tipo: 'cuenta', cierre: 'cobrado' }, { tipo: 'mozo', cierre: 'cobrado' }]);
});

test('el cliente cancela; los demás Postos no se tocan; cambiar de mesa cierra los del origen', async () => {
  const [c1, c3] = [await cliente(1), await cliente(3)];
  await c1.post('/api/cliente/llamados', { tipo: 'mozo' });
  await c3.post('/api/cliente/llamados', { tipo: 'mozo' });
  expect((await c1.delete('/api/cliente/llamados/mozo')).estado).toBe(200);
  // Cancelar lo que ya no existe no falla.
  expect((await c1.delete('/api/cliente/llamados/cuenta')).estado).toBe(200);
  const mozo = await personal('mozo');
  expect((await mozo.get('/api/llamados')).cuerpo).toMatchObject([{ posto: 3 }]);

  await pedir(c1, 1, 1);
  await c1.post('/api/cliente/llamados', { tipo: 'cuenta', formaPago: 'efectivo' });
  await mozo.post('/api/postos/1/mover', { destino: 2 });
  expect((await mozo.get('/api/llamados')).cuerpo).toMatchObject([{ posto: 3 }]);
  const filas = await enBar((db) => db.select({ cierre: llamados.cierre }).from(llamados).where(eq(llamados.formaPago, 'efectivo')).all());
  expect(filas).toEqual([{ cierre: 'movido' }]);
});

test('cancelar sin parar tiene limite', async () => {
  const c = await cliente(1);
  for (let i = 0; i < 5; i++) expect((await c.delete('/api/cliente/llamados/mozo')).estado).toBe(200);
  expect((await c.delete('/api/cliente/llamados/mozo')).estado).toBe(429);
});

test('solo el personal ve y atiende llamados; el cliente sin sesión no llama', async () => {
  expect((await (await personal('barra')).get('/api/llamados')).estado).toBe(403);
  expect((await (await personal('admin')).get('/api/llamados')).estado).toBe(200);
  const c = await cliente(1);
  c.cookies = {};
  expect((await c.post('/api/cliente/llamados', { tipo: 'mozo' })).cuerpo.error).toBe('reescanear');
  expect((await (await cliente(1)).post('/api/cliente/llamados', { tipo: 'otro' })).estado).toBe(400);
});
