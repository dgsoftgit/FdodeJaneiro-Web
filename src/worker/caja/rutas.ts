import { z } from 'zod';
import { exigirRol } from '../auth/rutas.ts';
import { cuerpo, type App, type Bar } from '../contexto.ts';
import { idDe } from '../pedidos/rutas.ts';
import { abrirCaja, cerrarCaja, estadoCaja, retirar, turnosCerrados } from './caja.ts';

// Montos en centavos, como el resto del sistema.
const monto = z.int().min(0).max(2_000_000_000);

export function rutasCaja(app: App, { db, avisos }: Bar) {
  app.get('/api/caja', (c) => {
    exigirRol(db, c, 'cajero', 'admin', 'mozo');
    return c.json(estadoCaja(db));
  });

  app.post('/api/caja/abrir', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'cajero', 'admin');
    const { fondo } = z.object({ fondo: monto }).parse(datos);
    const id = abrirCaja(db, u.id, fondo);
    avisos.emitir('caja');
    return c.json({ id });
  });

  app.post('/api/caja/retiros', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'cajero', 'admin');
    const d = z.object({ monto: monto.min(1), motivo: z.string().trim().min(3, 'Escribí el motivo.').max(300) }).parse(datos);
    retirar(db, u.id, d.monto, d.motivo);
    avisos.emitir('caja');
    return c.json({ ok: true });
  });

  app.post('/api/caja/cerrar', async (c) => {
    const datos = await cuerpo(c);
    const u = exigirRol(db, c, 'cajero', 'admin');
    const d = z.object({ contado: monto, nota: z.string().trim().max(300).default('') }).parse(datos);
    const id = cerrarCaja(db, u.id, d.contado, d.nota);
    avisos.emitir('caja');
    return c.json(turnosCerrados(db, { id })[0]);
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
