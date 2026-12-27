import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { claveCorrecta, hashClave } from '../src/worker/auth/claves.ts';
import { crearAdminInicial, sembrar } from '../src/worker/db/seed.ts';
import { MIGRACIONES } from '../src/worker/db/migraciones.ts';
import { cuentas, postos, usuarios } from '../src/worker/db/schema.ts';
import { cobro, enBar, limpiar, Navegador, personal } from './ayuda.ts';

beforeEach(limpiar);

test('seed repetible: no duplica Postos; el admin inicial se crea una sola vez', async () => {
  await enBar((db, bar) => { bar.sqlCrudo.exec('delete from postos'); bar.sqlCrudo.exec('delete from turnos_caja'); });
  await enBar((db) => sembrar(db));
  const antes = await enBar((db) => db.select().from(postos).orderBy(postos.id).all());
  await enBar((db) => sembrar(db));
  expect(await enBar((db) => db.select().from(postos).orderBy(postos.id).all())).toEqual(antes);
  expect(antes.length).toBe(210); // 200 mesas + 5 de mostrador + 3 especiales + 2 cajas
  // Los especiales (Mateo, Grupo, Invitado Especial) aceptan pedidos.
  await enBar((db) => sembrar(db));
  const m = await personal('mozo');
  for (const n of [506, 507, 508]) {
    expect((await m.post(`/api/postos/${n}/pedidos`, { clave: crypto.randomUUID(), items: [{ productoId: 1, cantidad: 1 }] })).estado).toBe(200);
  }
  await enBar((db, bar) => { for (const t of ['movimientos_stock', 'pedido_items', 'pedidos', 'cuentas', 'mozo_postos']) bar.sqlCrudo.exec(`delete from ${t}`); });

  // Ya hay usuarios: no crea otro admin.
  expect(await enBar((db) => crearAdminInicial(db, 'clave-nueva-123'))).toBe(false);
  await enBar((db, bar) => { bar.sqlCrudo.exec('delete from sesiones'); bar.sqlCrudo.exec('delete from usuarios'); });
  expect(await enBar((db) => crearAdminInicial(db, undefined))).toBe(false);
  expect(await enBar((db) => crearAdminInicial(db, 'clave-nueva-123'))).toBe(true);
  expect((await new Navegador().post('/api/login', { usuario: 'admin', clave: 'clave-nueva-123' })).estado).toBe(200);
});

test('al pasar de 500 a 200 Postos: 201 a 500 quedan de baja sin perder lo que tenian', async () => {
  await enBar((db, bar) => {
    db.insert(postos).values([200, 201, 300, 500, 501].map((n) => ({ numero: n, token: `qr-${n}` }))).run();
    // Un Posto dado de baja con una cuenta sin cobrar.
    db.insert(cuentas).values({ postoId: db.select().from(postos).where(eq(postos.numero, 300)).get()!.id }).run();
    for (const paso of MIGRACIONES.find((m) => m.nombre === '0001_200_postos_sin_qr')!.pasos) bar.sqlCrudo.exec(paso);
  });
  const estado = await enBar((db) => db.select().from(postos).orderBy(postos.numero).all());
  expect(estado.map((p) => [p.numero, p.activo])).toEqual(
    [[1, true], [2, true], [3, true], [200, true], [201, false], [300, false], [500, false], [501, true]]);

  // El mapa solo muestra los de baja que todavia tienen algo por cobrar; no se pueden reactivar ni cargarles pedidos.
  const admin = await personal('admin');
  const mapa = (await admin.get('/api/admin/postos')).cuerpo as { id: number; numero: number }[];
  expect(mapa.map((p) => p.numero)).toEqual([1, 2, 3, 200, 300, 501]);
  const id = mapa.find((p) => p.numero === 300)!.id;
  expect((await admin.put(`/api/admin/postos/${id}`, { activo: true })).cuerpo.error).toBe('posto_de_baja');
  const mozo = await personal('mozo');
  const pedido = () => ({ clave: crypto.randomUUID(), items: [{ productoId: 1, cantidad: 1 }] });
  expect((await mozo.post('/api/postos/300/pedidos', pedido())).cuerpo.error).toBe('posto_inactivo');
  expect((await mozo.post('/api/postos/200/pedidos', pedido())).estado).toBe(200);
  // Lo que quedo abierto se cobra igual.
  const cuenta = (await mozo.get('/api/postos/300/cuenta')).cuerpo.cuenta;
  expect((await mozo.post(`/api/cuentas/${cuenta.id}/cobrar`, cobro(0))).estado).toBe(200);
});

test('claves: PBKDF2 con sal, distinta cada vez', async () => {
  const a = await hashClave('secreta');
  const b = await hashClave('secreta');
  expect(a).not.toBe(b);
  expect(a).toMatch(/^pbkdf2\$100000\$/);
  expect(await claveCorrecta('secreta', a)).toBe(true);
  expect(await claveCorrecta('Secreta', a)).toBe(false);
  expect(await claveCorrecta('secreta', 'basura')).toBe(false);
});

test('login correcto, incorrecto y usuario inexistente', async () => {
  const n = new Navegador();
  expect((await n.post('/api/login', { usuario: 'mozo', clave: 'mala' })).estado).toBe(401);
  expect((await n.post('/api/login', { usuario: 'nadie', clave: 'mala' })).estado).toBe(401);
  const ok = await n.respuesta('POST', '/api/login', { usuario: 'mozo', clave: 'clave-de-prueba' });
  expect(ok.status).toBe(200);
  // En internet la cookie va solo por HTTPS y no la lee JavaScript.
  expect(ok.headers.getSetCookie()[0]).toMatch(/HttpOnly.*Secure|Secure.*HttpOnly/);
  expect((await n.get('/api/yo')).cuerpo.usuario.rol).toBe('mozo');
  const viejas = { ...n.cookies };
  await n.post('/api/logout');
  n.cookies = viejas;
  expect((await n.get('/api/yo')).cuerpo.usuario).toBeNull();
});

test('bloquea tras 5 intentos fallidos, aun con la clave correcta, sin afectar a otros', async () => {
  const n = new Navegador();
  for (let i = 0; i < 5; i++) expect((await n.post('/api/login', { usuario: 'gerencia', clave: 'x' })).estado).toBe(401);
  expect((await n.post('/api/login', { usuario: 'gerencia', clave: 'clave-de-prueba' })).estado).toBe(429);
  expect((await n.post('/api/login', { usuario: 'mozo', clave: 'clave-de-prueba' })).estado).toBe(200);
});

test('en internet: 10 fallos de un usuario desde distintas IP lo frenan 15 minutos', async () => {
  for (let i = 0; i < 10; i++) expect((await new Navegador().post('/api/login', { usuario: 'cajero', clave: 'x' })).estado).toBe(401);
  expect((await new Navegador().post('/api/login', { usuario: 'cajero', clave: 'clave-de-prueba' })).estado).toBe(429);
  expect((await new Navegador().post('/api/login', { usuario: 'mozo', clave: 'clave-de-prueba' })).estado).toBe(200);
});

test('desactivar un usuario corta su sesion', async () => {
  const n = await personal('barra');
  expect((await n.get('/api/tickets')).estado).toBe(200);
  await enBar((db) => db.update(usuarios).set({ activo: false }).where(eq(usuarios.usuario, 'barra')).run());
  expect((await n.get('/api/tickets')).estado).toBe(401);
});

test('permisos por rol', async () => {
  const anonimo = new Navegador();
  for (const r of ['/api/tickets', '/api/cuentas', '/api/postos/1/cuenta']) expect((await anonimo.get(r)).estado).toBe(401);
  // El pedido por QR se dio de baja: esas rutas ya no existen.
  expect((await anonimo.get('/api/cliente/carta')).estado).toBe(404);
  const barra = await personal('barra');
  expect((await barra.get('/api/tickets')).estado).toBe(200);
  expect((await barra.get('/api/cuentas')).estado).toBe(403);
  for (const rol of ['barra', 'admin'] as const) {
    const n = await personal(rol);
    expect((await n.post('/api/pedidos/1/atender')).estado).toBe(403);
    expect((await n.post('/api/cuentas/1/cobrar', cobro(0))).estado).toBe(403);
  }
  expect((await (await personal('mozo')).post('/api/pedidos/1/cancelar', { motivo: 'error' })).estado).toBe(403);
  expect((await anonimo.post('/api/cliente/entrar', { token: 'qr-1' })).estado).toBe(404);
  expect((await anonimo.get('/api/no-existe')).estado).toBe(404);
});

test('cuerpo invalido o demasiado grande', async () => {
  const n = await personal('mozo');
  const r = await n.respuesta('POST', '/api/postos/1/pedidos', undefined, { 'content-type': 'application/json' });
  expect(r.status).toBe(400);
  const grande = await n.post('/api/postos/1/pedidos', { clave: crypto.randomUUID(), items: [], relleno: 'x'.repeat(70_000) });
  expect(grande.estado).toBe(413);
});
