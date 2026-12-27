import { beforeEach, expect, test } from 'vitest';
import { impresiones } from '../src/worker/db/schema.ts';
import { renglones, Ticket } from '../src/worker/impresion/ticket.ts';
import { cobro, enBar, limpiar, mesa, Navegador, pedir, personal, stub } from './ayuda.ts';

beforeEach(limpiar);

/** Simula el programa instalado en una PC. */
async function instalarPc(admin: Navegador, nombre: string, impresoras: string[]) {
  const id = (await admin.post('/api/admin/pcs', { nombre })).cuerpo.id as number;
  const { programa } = (await admin.post(`/api/admin/pcs/${id}/programa`)).cuerpo as { programa: string };
  const token = programa.match(/\$Token = '([^']+)'/)![1]!;
  const llamar = async (ruta: string, body: unknown = {}) => {
    const r = await stub().fetch(new Request(`http://bar.test/api/impresion/${ruta}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    return { estado: r.status, cuerpo: await r.json() as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const r = await stub().fetch(new Request('http://bar.test/api/impresion/conectar', { headers: { authorization: `Bearer ${token}`, upgrade: 'websocket' } }));
  expect(r.status).toBe(101);
  const ws = r.webSocket!;
  const mensajes: string[] = [];
  ws.accept();
  ws.addEventListener('message', (e) => { mensajes.push(String(e.data)); });
  expect((await llamar('impresoras', { impresoras })).estado).toBe(200);
  return { id, programa, llamar, ws, mensajes };
}
const texto = (b64: string) => Buffer.from(b64, 'base64').toString('latin1');
const asignar = (admin: Navegador, caja: number, pcId: number, impresora: string) =>
  admin.put(`/api/admin/cajas/${caja}`, { nombre: `Caja ${caja}`, activa: true, pcId, impresora, tildes: true });

test('cada caja imprime en su impresora; el ticket sale una sola vez y se sabe si fallo', async () => {
  const admin = await personal('admin');
  const uno = await instalarPc(admin, 'PC uno', ['STARINK', 'PDF']);
  const dos = await instalarPc(admin, 'PC dos', ['AIMO']);
  expect((await admin.get('/api/admin/impresoras')).cuerpo.pcs).toMatchObject([
    { nombre: 'PC uno', impresoras: ['STARINK', 'PDF'], conectada: true }, { nombre: 'PC dos', impresoras: ['AIMO'], conectada: true }]);
  const m = await mesa(1);
  await pedir(m, 1, 2); await pedir(m, 1, 1); await pedir(m, 2, 1);
  const cuenta = (await m.get('/api/postos/1/cuenta')).cuerpo.cuenta.id;
  const imprimir = (cajaId: number) => m.post(`/api/cuentas/${cuenta}/imprimir`, { cajaId });
  expect((await imprimir(2)).cuerpo.error).toBe('sin_impresora');
  await asignar(admin, 1, uno.id, 'STARINK');
  await asignar(admin, 2, dos.id, 'AIMO');
  expect((await m.get('/api/cajas')).cuerpo).toMatchObject([{ id: 1, abierta: true, imprime: true }, { id: 2, abierta: false, imprime: true }]);

  const { id } = (await imprimir(2)).cuerpo;
  expect((await uno.llamar('pendientes')).cuerpo.tickets).toEqual([]);
  const [t] = (await dos.llamar('pendientes')).cuerpo.tickets;
  expect(t).toMatchObject({ id, impresora: 'AIMO' });
  expect(texto(t.contenido)).toMatch(/Posto 1[\s\S]*3 x Cerveza +30\n[\s\S]*1 x Gin tonic +25\n[\s\S]*TOTAL +Gs\. 55\n/);
  expect(dos.mensajes).toEqual(['imprimir']);
  expect(uno.mensajes).toEqual([]);
  expect((await dos.llamar('pendientes')).cuerpo.tickets).toEqual([]);
  expect((await m.get(`/api/impresiones/${id}`)).cuerpo.estado).toBe('tomada');
  await uno.llamar(`${id}/resultado`, { error: 'no es mio' }); // otra PC no puede tocarlo
  await dos.llamar(`${id}/resultado`, { error: 'Sin papel' });
  expect((await m.get(`/api/impresiones/${id}`)).cuerpo).toEqual({ estado: 'error', error: 'Sin papel' });

  // Uno viejo ya no se imprime.
  await admin.post('/api/admin/cajas/1/prueba');
  await enBar((db) => db.update(impresiones).set({ creadoEn: new Date(Date.now() - 5 * 60_000) }).run());
  expect((await uno.llamar('pendientes')).cuerpo.tickets).toEqual([]);
});

test('PC apagada, clave anulada y PC quitada', async () => {
  const admin = await personal('admin');
  const pc = await instalarPc(admin, 'PC uno', ['STARINK']);
  await asignar(admin, 1, pc.id, 'STARINK');
  expect((await admin.post('/api/admin/cajas/1/prueba')).estado).toBe(200);
  expect(pc.programa).toMatch(/^<# :\r\n@echo off\r\n/);
  expect(pc.programa).toMatch(/^[\x00-\x7f]+$/); // eslint-disable-line no-control-regex
  expect(pc.programa).not.toContain('@@');
  await admin.post(`/api/admin/pcs/${pc.id}/programa`); // bajarlo de nuevo anula el anterior
  expect((await pc.llamar('pendientes')).estado).toBe(401);
  expect((await admin.post('/api/admin/cajas/1/prueba')).cuerpo.error).toBe('pc_apagada');
  expect((await admin.delete(`/api/admin/pcs/${pc.id}`)).estado).toBe(200);
  expect((await admin.get('/api/admin/impresoras')).cuerpo).toMatchObject({ pcs: [], cajas: [{ pcId: null, impresora: '' }, {}] });
});

test('permisos: solo el encargado configura; sin clave la PC no entra', async () => {
  for (const rol of ['mozo', 'cajero', 'gerencia'] as const) {
    const n = await personal(rol);
    expect((await n.get('/api/admin/impresoras')).estado).toBe(403);
    expect((await n.post('/api/admin/pcs', { nombre: 'x' })).estado).toBe(403);
    expect((await n.post('/api/admin/cajas', { nombre: 'x' })).estado).toBe(403);
    expect((await n.post('/api/admin/cajas/1/prueba')).estado).toBe(403);
  }
  expect((await new Navegador().post('/api/impresion/pendientes')).estado).toBe(401);
  expect((await new Navegador().get('/api/impresion/conectar')).estado).toBe(401);
  expect((await (await personal('barra')).get('/api/cajas')).estado).toBe(403);
});

test('dos cajas: cada una con su fondo, sus cobros y su cierre', async () => {
  const cajero = await personal('cajero');
  const admin = await personal('admin');
  expect((await cajero.post('/api/caja/abrir', { cajaId: 2, fondo: 1000 })).estado).toBe(200);
  expect((await cajero.post('/api/caja/abrir', { cajaId: 2, fondo: 1000 })).cuerpo.error).toBe('caja_abierta');
  expect((await cajero.post('/api/caja/abrir', { cajaId: 9, fondo: 0 })).estado).toBe(404);
  const cuentas: number[] = [];
  for (const posto of [1, 2]) {
    const m = await mesa(posto);
    await m.post(`/api/pedidos/${(await pedir(m, 2, 1)).cuerpo.id}/atender`);
    cuentas.push((await m.get(`/api/postos/${posto}/cuenta`)).cuerpo.cuenta.id);
  }
  const mozo = await personal('mozo');
  const cobrar = (i: number, cajaId?: number) => mozo.post(`/api/cuentas/${cuentas[i]}/cobrar`, { ...cobro(2500), cajaId });
  expect((await cobrar(0)).cuerpo.error).toBe('elegir_caja'); // con dos abiertas no se adivina
  expect((await cobrar(0, 1)).estado).toBe(200);
  expect((await cobrar(1, 2)).estado).toBe(200);
  expect((await cajero.get('/api/caja/cobros?caja=2')).cuerpo).toMatchObject([{ id: cuentas[1] }]);
  expect((await cajero.get('/api/caja?caja=1')).cuerpo.abierto).toMatchObject({ fondo: 0, cuentas: 1 });
  expect((await admin.put('/api/admin/cajas/2', { nombre: 'Caja 2', activa: false, pcId: null, impresora: '', tildes: true })).cuerpo.error).toBe('caja_abierta');
  expect((await cajero.post('/api/caja/cerrar', { cajaId: 2, contado: 3500 })).cuerpo).toMatchObject({ caja: 'Caja 2', esperado: 3500, diferencia: 0 });
  // La otra sigue abierta, y sus cobros se pueden corregir; los de la cerrada no.
  expect((await cajero.post(`/api/caja/cobros/${cuentas[1]}/reabrir`, { motivo: 'prueba' })).cuerpo.error).toBe('otro_turno');
  expect((await cajero.post(`/api/caja/cobros/${cuentas[0]}/reabrir`, { motivo: 'prueba' })).estado).toBe(200);
  expect((await cobrar(0, 2)).cuerpo.error).toBe('caja_cerrada');
  expect((await cajero.post('/api/caja/cerrar', { cajaId: 1, contado: 0 })).cuerpo).toMatchObject({ caja: 'Caja 1', diferencia: 0 });
});

test('ticket: renglones, importes y letras con tilde', () => {
  expect(renglones('uno dos tres', 7)).toEqual(['uno dos', 'tres']);
  expect(renglones('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
  const lineas = (t: Ticket) => texto(t.cortar());
  expect(lineas(new Ticket().importe('Ñandú', '100'))).toContain(`\xa5and\xa3${' '.repeat(40)}100\n`);
  expect(lineas(new Ticket(false).texto('Ñandú 漢'))).toContain('Nandu ?\n');
});
