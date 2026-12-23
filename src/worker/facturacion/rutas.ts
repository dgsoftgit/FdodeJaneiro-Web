import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { exigirRol } from '../auth/rutas.ts';
import { cuerpo, type App, type Bar } from '../contexto.ts';
import { categorias, datosFiscales } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import { idDe } from '../pedidos/rutas.ts';

/** Vacio ('') o con el formato pedido: los datos se cargan de a poco, a medida que llegan del contador. */
const opcional = (formato: RegExp, mensaje: string) => z.string().trim().default('').refine((v) => v === '' || formato.test(v), mensaje);
const libre = (max: number) => z.string().trim().max(max).default('');
const numero = z.int().min(1).max(9_999_999).nullable().default(null);
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida.').nullable().default(null);

const esquema = z.object({
  razonSocial: libre(150), nombreFantasia: libre(100), actividad: libre(200),
  ruc: opcional(/^\d{1,8}-\d$/, 'El RUC va con el dígito verificador, por ejemplo 80012345-6.'),
  direccion: libre(200), ciudad: libre(80), telefono: libre(40),
  timbrado: opcional(/^\d{8}$/, 'El timbrado tiene 8 números.'),
  timbradoDesde: fecha, timbradoHasta: fecha,
  establecimiento: opcional(/^\d{3}$/, 'El establecimiento tiene 3 números, por ejemplo 001.'),
  puntoExpedicion: opcional(/^\d{3}$/, 'El punto de expedición tiene 3 números, por ejemplo 001.'),
  numeroDesde: numero, numeroHasta: numero, proximoNumero: numero,
  leyenda: libre(500),
}).superRefine((d, ctx) => {
  const mal = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (d.timbradoDesde && d.timbradoHasta && d.timbradoHasta < d.timbradoDesde) mal('La vigencia del timbrado termina antes de empezar.');
  if (d.numeroDesde && d.numeroHasta && d.numeroHasta < d.numeroDesde) mal('El rango de numeración está al revés.');
  if (d.proximoNumero && ((d.numeroDesde && d.proximoNumero < d.numeroDesde) || (d.numeroHasta && d.proximoNumero > d.numeroHasta))) {
    mal('El próximo número tiene que estar dentro del rango autorizado.');
  }
});

/** Lo que falta para poder emitir el ticket fiscal. Vacio = completo. */
export function faltantes(d: typeof datosFiscales.$inferSelect) {
  const f: string[] = [];
  if (!d.razonSocial) f.push('Razón social');
  if (!d.ruc) f.push('RUC');
  if (!d.direccion) f.push('Dirección');
  if (!d.timbrado) f.push('Número de timbrado');
  if (!d.timbradoDesde || !d.timbradoHasta) f.push('Vigencia del timbrado');
  if (!d.establecimiento || !d.puntoExpedicion) f.push('Establecimiento y punto de expedición');
  if (!d.numeroDesde || !d.numeroHasta) f.push('Rango de numeración autorizado');
  if (!d.proximoNumero) f.push('Próximo número a emitir');
  return f;
}

export function rutasFacturacion(app: App, { db }: Bar) {
  const leer = () => db.select().from(datosFiscales).where(eq(datosFiscales.id, 1)).get()!;

  app.get('/api/admin/facturacion', (c) => {
    exigirRol(db, c, 'admin');
    const d = leer();
    const cats = db.select({ id: categorias.id, nombre: categorias.nombre, iva: categorias.iva }).from(categorias)
      .orderBy(asc(categorias.orden), asc(categorias.nombre)).all();
    const { id: _, ...datos } = d;
    return c.json({ datos, faltan: faltantes(d), categorias: cats });
  });

  app.put('/api/admin/facturacion', async (c) => {
    const body = await cuerpo(c);
    exigirRol(db, c, 'admin');
    const d = esquema.parse(body);
    db.update(datosFiscales).set({ ...d, actualizadoEn: new Date() }).where(eq(datosFiscales.id, 1)).run();
    return c.json({ faltan: faltantes(leer()) });
  });

  app.put('/api/admin/facturacion/iva/:id', async (c) => {
    const body = await cuerpo(c);
    exigirRol(db, c, 'admin');
    const { iva } = z.object({ iva: z.enum(['10', '5', 'exenta']) }).parse(body);
    const r = db.update(categorias).set({ iva }).where(eq(categorias.id, idDe(c.req.param('id')))).returning({ id: categorias.id }).all();
    if (!r.length) throw new ErrorNegocio(404, 'no_existe', 'Esa categoría no existe.');
    return c.json({ ok: true });
  });
}
