import { z } from 'zod';
import { exigirRol } from '../auth/rutas.ts';
import { cuerpo, type App, type Bar } from '../contexto.ts';
import { idDe } from '../pedidos/rutas.ts';
import { abrirCaja, cerrarCaja, estadoCaja, listaCajas, retirar, turnosCerrados } from './caja.ts';
import { esquemaPagos } from '../cuentas/pagos.ts';
import { cambiarForma, cobrosDelTurno, detalleCobro, reabrirCuenta } from './correcciones.ts';

// Montos en centavos, como el resto del sistema.
const monto = z.int().min(0).max(2_000_000_000);
const motivo = z.string().trim().min(3, 'Escribí el motivo.').max(300);
/** Opcional: sin ella vale si hay una sola caja abierta (ver `turnoParaUsar`). */
const cajaId = z.int().positive().optional();
const cajaDe = (v: string | undefined) => (v === undefined ? undefined : idDe(v));

export function rutasCaja(app: App, { db, avisos }: Bar) {
  app.get('/api/cajas', (c) => {
    exigirRol(db, c, 'mozo', 'cajero', 'admin');
    return c.json(listaCajas(db));
  });

  app.get('/api/caja', (c) => {
    exigirRol(db, c, 'cajero', 'admin', 'mozo');
    return c.json(estadoCaja(db, cajaDe(c.req.query('caja')) ?? 1));
  });

  app.post('/api/caja/abrir', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'cajero', 'admin');
    const d = z.object({ cajaId, fondo: monto }).parse(datos);
    const id = abrirCaja(db, d.cajaId ?? 1, u.id, d.fondo);
    avisos.emitir('caja');
    return c.json({ id });
  });

  app.post('/api/caja/retiros', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'cajero', 'admin');
    const d = z.object({ cajaId, monto: monto.min(1), motivo }).parse(datos);
    retirar(db, d.cajaId, u.id, d.monto, d.motivo);
    avisos.emitir('caja');
    return c.json({ ok: true });
  });

  app.post('/api/caja/cerrar', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'cajero', 'admin');
    const d = z.object({ cajaId, contado: monto, nota: z.string().trim().max(300).default('') }).parse(datos);
    const id = cerrarCaja(db, d.cajaId, u.id, d.contado, d.nota);
    avisos.emitir('caja');
    return c.json(turnosCerrados(db, { id })[0]);
  });

  // ---- Corregir un cobro: cajero o encargado, solo mientras siga abierta la caja en que se cobro
  app.get('/api/caja/cobros', (c) => {
    exigirRol(db, c, 'cajero', 'admin');
    return c.json(cobrosDelTurno(db, cajaDe(c.req.query('caja'))));
  });

  app.get('/api/caja/cobros/:id', (c) => {
    exigirRol(db, c, 'cajero', 'admin');
    return c.json(detalleCobro(db, idDe(c.req.param('id'))));
  });

  app.post('/api/caja/cobros/:id/forma', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'cajero', 'admin');
    const d = z.object({ pagos: esquemaPagos, motivo }).parse(datos);
    cambiarForma(db, idDe(c.req.param('id')), u.id, d.pagos, d.motivo);
    avisos.emitir('caja');
    return c.json({ ok: true });
  });

  app.post('/api/caja/cobros/:id/reabrir', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'cajero', 'admin');
    const d = z.object({ motivo }).parse(datos);
    reabrirCuenta(db, idDe(c.req.param('id')), u.id, d.motivo);
    avisos.emitir('caja');
    avisos.emitir('tickets');
    return c.json({ ok: true });
  });

  app.get('/api/caja/turnos', (c) => {
    exigirRol(db, c, 'cajero', 'admin', 'gerencia');
    return c.json(turnosCerrados(db, { limite: 30 }));
  });

  app.get('/api/caja/turnos/:id', (c) => {
    exigirRol(db, c, 'cajero', 'admin', 'gerencia');
    return c.json(turnosCerrados(db, { id: idDe(c.req.param('id')) })[0] ?? null);
  });
}
