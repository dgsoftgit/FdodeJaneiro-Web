/**
 * Lee la carta y la configuracion de la base del sistema local (PostgreSQL `bar`) en SOLO LECTURA
 * y las guarda en datos/carta-local.json para importarlas en la version web.
 *
 * Uso: node scripts/exportar-carta-local.ts
 * Toma DATABASE_URL del .env del sistema local (no la muestra).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const CARPETA_LOCAL = 'C:/Users/enriq/app desde cero';
const url = process.env.DATABASE_URL
  ?? readFileSync(`${CARPETA_LOCAL}/.env`, 'utf8').match(/^DATABASE_URL=(.+)$/m)?.[1]?.trim();
if (!url) throw new Error('No encontré DATABASE_URL del sistema local.');

// Se usa el driver de PostgreSQL ya instalado en el sistema local: este proyecto no lo necesita.
const pg = createRequire(`${CARPETA_LOCAL}/package.json`)('pg') as typeof import('pg');
const cliente = new pg.Client({ connectionString: url });
await cliente.connect();
try {
  // Toda la sesion en solo lectura: aunque hubiera un error en este script, la base no se puede modificar.
  await cliente.query('set session characteristics as transaction read only');
  await cliente.query('begin read only');
  const q = async <T>(sql: string) => (await cliente.query(sql)).rows as T[];
  const categorias = await q('select id, nombre, orden, sector::text as sector, iva::text as iva from categorias order by id');
  const productos = await q(`select id, categoria_id as "categoriaId", nombre, descripcion, precio_centavos as "precioCentavos", activo
    from productos order by id`);
  const insumos = (await q<{ id: number; nombre: string; unidad: string; cantidad: string; minimo: string }>(
    'select id, nombre, unidad, cantidad, minimo from insumos order by id'))
    .map((i) => ({ ...i, cantidad: Number(i.cantidad), minimo: Number(i.minimo) }));
  const recetas = (await q<{ productoId: number; insumoId: number; cantidad: string }>(
    'select producto_id as "productoId", insumo_id as "insumoId", cantidad from recetas order by producto_id, insumo_id'))
    .map((r) => ({ ...r, cantidad: Number(r.cantidad) }));
  const [configuracion] = await q(`select nombre_bar as "nombreBar", moneda, minutos_amarillo as "minutosAmarillo",
    minutos_rojo as "minutosRojo", hora_jornada as "horaJornada" from configuracion where id = 1`);
  const [datosFiscales] = await q(`select razon_social as "razonSocial", ruc, nombre_fantasia as "nombreFantasia", actividad, direccion,
    ciudad, telefono, timbrado, to_char(timbrado_desde, 'YYYY-MM-DD') as "timbradoDesde", to_char(timbrado_hasta, 'YYYY-MM-DD') as "timbradoHasta",
    establecimiento, punto_expedicion as "puntoExpedicion", numero_desde as "numeroDesde", numero_hasta as "numeroHasta",
    proximo_numero as "proximoNumero", leyenda from datos_fiscales where id = 1`);
  await cliente.query('rollback');

  const datos = { categorias, productos, insumos, recetas, configuracion, datosFiscales: datosFiscales ?? {} };
  mkdirSync(new URL('../datos/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../datos/carta-local.json', import.meta.url), `${JSON.stringify(datos, null, 1)}\n`);
  console.log(`Exportado a datos/carta-local.json: ${categorias.length} categorías, ${productos.length} productos, ${insumos.length} insumos, ${recetas.length} recetas.`);
} finally {
  await cliente.end();
}
