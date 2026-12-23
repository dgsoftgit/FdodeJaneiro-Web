import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { claveCorrecta, hashClave } from '../src/worker/auth/claves.ts';
import { crearAdminInicial, sembrar } from '../src/worker/db/seed.ts';
import { postos, usuarios } from '../src/worker/db/schema.ts';
import { cobro, enBar, limpiar, Navegador, personal } from './ayuda.ts';

beforeEach(limpiar);

test('seed repetible: no duplica ni cambia los QR; el admin inicial se crea una sola vez', async () => {
  await enBar((db, bar) => { bar.sqlCrudo.exec('delete from postos'); bar.sqlCrudo.exec('delete from turnos_caja'); });
  await enBar((db) => sembrar(db));
  const antes = await enBar((db) => db.select().from(postos).orderBy(postos.id).all());
  await enBar((db) => sembrar(db));
  expect(await enBar((db) => db.select().from(postos).orderBy(postos.id).all())).toEqual(antes);
  expect(antes.length).toBe(505); // 500 mesas + 5 de mostrador

  // Ya hay usuarios: no crea otro admin.
  expect(await enBar((db) => crearAdminInicial(db, 'clave-nueva-123'))).toBe(false);
  await enBar((db, bar) => { bar.sqlCrudo.exec('delete from sesiones'); bar.sqlCrudo.exec('delete from usuarios'); });
  expect(await enBar((db) => crearAdminInicial(db, undefined))).toBe(false);
  expect(await enBar((db) => crearAdminInicial(db, 'clave-nueva-123'))).toBe(true);
  expect((await new Navegador().post('/api/login', { usuario: 'admin', clave: 'clave-nueva-123' })).estado).toBe(200);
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
  expect((await anonimo.get('/api/cliente/carta')).cuerpo.error).toBe('reescanear');
  const barra = await personal('barra');
  expect((await barra.get('/api/tickets')).estado).toBe(200);
  expect((await barra.get('/api/cuentas')).estado).toBe(403);
  for (const rol of ['barra', 'admin'] as const) {
    const n = await personal(rol);
    expect((await n.post('/api/pedidos/1/atender')).estado).toBe(403);
    expect((await n.post('/api/cuentas/1/cobrar', cobro(0))).estado).toBe(403);
  }
  expect((await (await personal('mozo')).post('/api/pedidos/1/cancelar', { motivo: 'error' })).estado).toBe(403);
  expect((await anonimo.post('/api/cliente/entrar', { token: 'inventado' })).estado).toBe(404);
  expect((await anonimo.get('/api/no-existe')).estado).toBe(404);
});

test('cuerpo invalido o demasiado grande', async () => {
  const n = await personal('mozo');
  const r = await n.respuesta('POST', '/api/postos/1/pedidos', undefined, { 'content-type': 'application/json' });
  expect(r.status).toBe(400);
  const grande = await n.post('/api/postos/1/pedidos', { clave: crypto.randomUUID(), items: [], relleno: 'x'.repeat(70_000) });
  expect(grande.estado).toBe(413);
});
