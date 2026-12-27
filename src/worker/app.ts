import { Hono } from 'hono';
import { ZodError } from 'zod';
import { rutasAdmin } from './admin/rutas.ts';
import { rutasAuth } from './auth/rutas.ts';
import { rutasCaja } from './caja/rutas.ts';
import { Imagenes } from './carta/imagenes.ts';
import type { Bar } from './contexto.ts';
import { ErrorNegocio, errorDeBase } from './errores.ts';
import { rutasEventos } from './eventos/avisos.ts';
import { rutasFacturacion } from './facturacion/rutas.ts';
import { rutasImpresion } from './impresion/rutas.ts';
import { rutasMetricas } from './metricas/rutas.ts';
import { rutasPedidos } from './pedidos/rutas.ts';
import { rutasRespaldo } from './respaldo/rutas.ts';

/** La API del bar (la que corre dentro del Durable Object). Mismas rutas y respuestas que el sistema local. */
export function crearApp(bar: Bar, imagenes = new Imagenes()) {
  const app = new Hono();

  app.use('/api/*', async (c, next) => {
    // Cualquier escritura vacia la cache antes y despues: nunca se sirve un dato viejo.
    const escribe = c.req.method !== 'GET';
    if (escribe) bar.cache.invalidar();
    await next();
    if (escribe) bar.cache.invalidar();
    // Las pantallas corrigen su reloj con esta hora.
    c.header('x-ahora', String(Date.now()));
    c.header('cache-control', 'no-store');
  });

  app.onError((e, c) => {
    const x = e instanceof ErrorNegocio ? e : errorDeBase(e);
    if (x) return c.json({ error: x.codigo, mensaje: x.message, ...x.datos }, x.estado as 400);
    if (e instanceof ZodError) {
      const i = e.issues[0];
      return c.json({ error: 'datos', mensaje: `Dato inválido${i?.path.length ? ` (${i.path.join('.')})` : ''}: ${i?.message}` }, 400);
    }
    console.error(e);
    return c.json({ error: 'interno', mensaje: 'Error del servidor. Probá de nuevo.' }, 500);
  });

  rutasAuth(app, bar);
  rutasEventos(app, bar);
  rutasPedidos(app, { ...bar, imagenes });
  rutasAdmin(app, { ...bar, imagenes });
  rutasMetricas(app, bar);
  rutasCaja(app, bar);
  rutasImpresion(app, bar);
  rutasFacturacion(app, bar);
  rutasRespaldo(app, bar);

  app.notFound((c) => c.json({ error: 'no_existe', mensaje: 'No encontrado.' }, 404));
  return app;
}
