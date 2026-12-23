import { beforeEach, expect, test } from 'vitest';
import { limpiar, personal } from './ayuda.ts';

beforeEach(limpiar);

const completos = {
  razonSocial: 'Fdo de Janeiro S.A.', ruc: '80012345-6', nombreFantasia: 'FdodeJaneiro', actividad: 'Bar',
  direccion: 'Av. Siempre Viva 123', ciudad: 'Asunción', telefono: '021 000 000',
  timbrado: '12345678', timbradoDesde: '2026-12-01', timbradoHasta: '2027-11-30',
  establecimiento: '001', puntoExpedicion: '001', numeroDesde: 1, numeroHasta: 5000, proximoNumero: 1, leyenda: 'Original: cliente',
};

test('se cargan de a poco: vacío se acepta y dice qué falta; completo no falta nada', async () => {
  const admin = await personal('admin');
  const inicio = (await admin.get('/api/admin/facturacion')).cuerpo;
  expect(inicio.faltan).toContain('RUC');
  expect(inicio.categorias.length).toBeGreaterThan(0);
  expect(inicio.categorias[0].iva).toBe('10');

  expect((await admin.put('/api/admin/facturacion', { razonSocial: 'Fdo de Janeiro S.A.' })).cuerpo.faltan).not.toContain('Razón social');
  expect((await admin.put('/api/admin/facturacion', completos)).cuerpo.faltan).toEqual([]);
  expect((await admin.get('/api/admin/facturacion')).cuerpo.datos).toMatchObject(completos);
});

test('formatos y rangos inválidos se rechazan', async () => {
  const admin = await personal('admin');
  for (const malo of [{ ruc: '800123456' }, { timbrado: '123' }, { establecimiento: '1' },
    { timbradoDesde: '2027-01-01', timbradoHasta: '2026-01-01' }, { numeroDesde: 10, numeroHasta: 5 }, { numeroDesde: 1, numeroHasta: 50, proximoNumero: 51 }]) {
    expect((await admin.put('/api/admin/facturacion', { ...completos, ...malo })).estado).toBe(400);
  }
});

test('IVA por categoría y permisos', async () => {
  const admin = await personal('admin');
  const cat = (await admin.get('/api/admin/facturacion')).cuerpo.categorias[0];
  expect((await admin.put(`/api/admin/facturacion/iva/${cat.id}`, { iva: '5' })).estado).toBe(200);
  expect((await admin.get('/api/admin/facturacion')).cuerpo.categorias[0].iva).toBe('5');
  expect((await admin.put(`/api/admin/facturacion/iva/${cat.id}`, { iva: '7' })).estado).toBe(400);
  for (const rol of ['mozo', 'cajero', 'gerencia'] as const) {
    expect((await (await personal(rol)).get('/api/admin/facturacion')).estado).toBe(403);
  }
});
