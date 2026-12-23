import type { Env } from './contexto.ts';
import { barDe } from './ubicacion.ts';

// El modulo principal solo puede exportar el handler y las clases de Durable Objects.
export { BarDO } from './bar.ts';

// La web y las fotos salen de los assets (gratis); el Worker solo recibe /api/* y se lo pasa al bar.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('No encontrado.', { status: 404 });
    }
    return barDe(env).fetch(request);
  },
} satisfies ExportedHandler<Env>;
