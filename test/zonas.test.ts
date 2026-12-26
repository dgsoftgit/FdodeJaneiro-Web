import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { MIGRACIONES } from '../src/worker/db/migraciones.ts';
import { mozoPostos, pedidos, postos, usuarios } from '../src/worker/db/schema.ts';
import { aprender, misPostos } from '../src/worker/pedidos/zonas.ts';
import { cobro, cuentaDe, enBar, limpiar, mesa, Navegador, pedir, personal } from './ayuda.ts';

beforeEach(limpiar);

const HORA = 3600_000;

test('cargar, entregar y cobrar enseñan el Posto a ese mozo y a ningun otro', async () => {
  await enBar((db) => {
    const { claveHash } = db.select().from(usuarios).where(eq(usuarios.usuario, 'mozo')).get()!;
    db.insert(usuarios).values({ usuario: 'mozo2', nombre: 'mozo2', rol: 'mozo', claveHash }).run();
  });
  const uno = await mesa(3);
  expect((await uno.get('/api/mozo/postos')).cuerpo).toEqual([]);
  const clave = crypto.randomUUID();
  const p = await pedir(uno, 1, 1, clave);
  await pedir(uno, 1, 1, clave); // reenvio: no suma dos veces
  expect((await uno.get('/api/mozo/postos')).cuerpo).toEqual([3]);
  const puntos = () => enBar((db) => db.select().from(mozoPostos).all().map((x) => Math.round(x.puntos)));
  expect(await puntos()).toEqual([1]);

  const dos = new Navegador();
  await dos.post('/api/login', { usuario: 'mozo2', clave: 'clave-de-prueba' });
  expect((await dos.get('/api/mozo/postos')).cuerpo).toEqual([]);
  await dos.post(`/api/pedidos/${p.cuerpo.id}/atender`);
  await dos.post(`/api/pedidos/${p.cuerpo.id}/atender`); // repetido: tampoco
  expect((await dos.get('/api/mozo/postos')).cuerpo).toEqual([3]);
  expect(await puntos()).toEqual([1, 1]);
  await uno.post(`/api/cuentas/${(await cuentaDe(uno)).id}/cobrar`, cobro(1000));
  expect(await puntos()).toEqual([2, 1]);
});

test('si cambia la zona, lo de esta noche pasa adelante; hasta 12, por numero y sin mostradores ni desactivados', async () => {
  const r = await enBar((db) => {
    db.insert(postos).values([...Array.from({ length: 27 }, (_, i) => i + 4), 501].map((numero) => ({ numero, token: `t${numero}` }))).run();
    const id = new Map(db.select().from(postos).all().map((p) => [p.numero, p.id]));
    const ahora = Date.now();
    // Hace 3 noches: Postos 1 a 12, muchas veces. Hoy: 20 a 30, una sola vez cada uno.
    for (let n = 1; n <= 12; n++) for (let k = 0; k < (n === 7 ? 15 : 10); k++) aprender(db, 3, id.get(n)!, new Date(ahora - 72 * HORA));
    const antes = misPostos(db, 3, ahora);
    for (let n = 20; n <= 30; n++) aprender(db, 3, id.get(n)!, new Date(ahora));
    for (let k = 0; k < 5; k++) aprender(db, 3, id.get(501)!, new Date(ahora));
    const despues = misPostos(db, 3, ahora);
    db.update(postos).set({ activo: false }).where(eq(postos.numero, 25)).run();
    return { antes, despues, sin25: misPostos(db, 3, ahora), olvidado: misPostos(db, 3, ahora + 31 * 24 * HORA) };
  });
  expect(r.antes).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(r.despues).toEqual([7, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
  expect(r.sin25).not.toContain(25);
  expect(r.olvidado).toEqual([]);
});

test('arranca con lo ya trabajado: la migracion aprende de los pedidos entregados', async () => {
  const m = await mesa(2);
  const p = await pedir(m, 1, 1);
  await m.post(`/api/pedidos/${p.cuerpo.id}/atender`);
  await enBar((db, bar) => {
    db.delete(mozoPostos).run();
    db.update(pedidos).set({ cargadoPor: null }).run(); // como los viejos, hechos por QR
    bar.sqlCrudo.exec(MIGRACIONES.find((x) => x.nombre === '0002_mis_postos')!.pasos.find((s) => /INSERT INTO `mozo_postos`/.test(s))!);
  });
  expect((await m.get('/api/mozo/postos')).cuerpo).toEqual([2]);
});

test('solo el mozo pide sus Postos', async () => {
  expect((await new Navegador().get('/api/mozo/postos')).estado).toBe(401);
  expect((await (await personal('barra')).get('/api/mozo/postos')).estado).toBe(403);
});
