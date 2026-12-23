import { z } from 'zod';
import { exigirCliente, exigirRol } from '../auth/rutas.ts';
import { Limite } from '../auth/limite.ts';
import { cuerpo, type App, type Bar } from '../contexto.ts';
import { ErrorNegocio } from '../errores.ts';
import { idDe } from '../pedidos/rutas.ts';
import { atenderLlamado, cancelarLlamado, llamadosAbiertos, llamadosDelPosto, llamar } from './llamados.ts';

const tipo = z.enum(['mozo', 'cuenta']);

export function rutasLlamados(app: App, { db, avisos }: Bar) {
  // Llamar y cancelar sin parar haria sonar el telefono del mozo a cada rato: se limitan las cancelaciones.
  const cancelaciones = new Limite(db, 'cancelar-llamado', 5, 10 * 60_000);

  app.get('/api/cliente/llamados', (c) => {
    const s = exigirCliente(db, c);
    return c.json(llamadosDelPosto(db, s.postoId));
  });

  app.post('/api/cliente/llamados', async (c) => {
    const datos = await cuerpo(c);
    const s = exigirCliente(db, c);
    const d = z.object({
      tipo, formaPago: z.enum(['efectivo', 'debito', 'credito', 'transferencia', 'qr']).nullable().default(null),
    }).parse(datos);
    const r = llamar(db, s.postoId, d.tipo, d.formaPago);
    if (r.cambio) avisos.emitir('llamados', s.postoId);
    return c.json({ nuevo: r.nuevo });
  });

  app.delete('/api/cliente/llamados/:tipo', (c) => {
    const s = exigirCliente(db, c);
    if (!cancelaciones.permitir(String(s.postoId))) {
      throw new ErrorNegocio(429, 'demasiados', 'Esperá un momento antes de volver a cancelar.');
    }
    if (cancelarLlamado(db, s.postoId, tipo.parse(c.req.param('tipo')))) avisos.emitir('llamados', s.postoId);
    return c.json({});
  });

  app.get('/api/llamados', (c) => {
    exigirRol(db, c, 'mozo', 'admin');
    return c.json(llamadosAbiertos(db));
  });

  app.post('/api/llamados/:id/atender', (c) => {
    const u = exigirRol(db, c, 'mozo', 'admin');
    const postoId = atenderLlamado(db, idDe(c.req.param('id')), u.id);
    if (postoId !== null) avisos.emitir('llamados', postoId);
    return c.json({ repetido: postoId === null });
  });
}
