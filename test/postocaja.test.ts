import { beforeEach, expect, test } from 'vitest';
import { sembrar } from '../src/worker/db/seed.ts';
import { nombrePosto, postoDeCaja } from '../src/compartido/postos.ts';
import { cobro, enBar, limpiar, personal } from './ayuda.ts';

beforeEach(async () => { await limpiar(); await enBar((db) => sembrar(db)); });

const cargar = (n: Awaited<ReturnType<typeof personal>>, posto: number) =>
  n.post(`/api/postos/${posto}/pedidos`, { clave: crypto.randomUUID(), items: [{ productoId: 1, cantidad: 2 }] });

test('el cajero carga, entrega y cobra en el Posto de cada caja, con cuentas separadas', async () => {
  const cajero = await personal('cajero');
  expect(nombrePosto(postoDeCaja(1))).toBe('Posto Caja 1');
  expect(nombrePosto(508)).toBe('Invitado Especial');
  expect((await cajero.get('/api/mozo/carta')).cuerpo.categorias[0].productos).toHaveLength(2);
  const uno = await cargar(cajero, postoDeCaja(1));
  expect((await cargar(cajero, postoDeCaja(2))).estado).toBe(200);
  expect((await (await personal('barra')).get('/api/tickets')).cuerpo.map((t: { posto: number }) => t.posto)).toEqual([509, 510]);
  expect((await cajero.post(`/api/pedidos/${uno.cuerpo.id}/cobrar`, { ...cobro(2000), cajaId: 1 })).estado).toBe(200);
  expect((await cajero.get('/api/cuentas')).cuerpo).toMatchObject([{ posto: 510, total: 2000 }]);
  expect((await cajero.get('/api/caja/cobros?caja=1')).cuerpo).toMatchObject([{ posto: 509, total: 2000 }]);
});

test('el cajero no carga pedidos en mesas, mostradores ni especiales', async () => {
  const cajero = await personal('cajero');
  for (const n of [1, 501, 506]) expect((await cargar(cajero, n)).estado).toBe(403);
  expect((await cajero.get('/api/cuentas')).cuerpo).toEqual([]);
});

test('una caja nueva recibe su Posto', async () => {
  const { cuerpo } = await (await personal('admin')).post('/api/admin/cajas', { nombre: 'Terraza' });
  expect((await cargar(await personal('cajero'), postoDeCaja(cuerpo.id))).estado).toBe(200);
});
