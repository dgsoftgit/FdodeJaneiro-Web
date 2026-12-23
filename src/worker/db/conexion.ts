import { drizzle, type DrizzleSqliteDODatabase } from 'drizzle-orm/durable-sqlite';
import { MIGRACIONES } from './migraciones.ts';
import * as schema from './schema.ts';

export type Base = DrizzleSqliteDODatabase<typeof schema>;
/** Dentro de `db.transaction(...)`. Todo es sincronico: nada se intercala con otra operacion del bar. */
export type Tx = Parameters<Parameters<Base['transaction']>[0]>[0];
export type BaseOTx = Base | Tx;

export function abrirBase(storage: DurableObjectStorage): Base {
  return drizzle(storage, { schema });
}

/** Aplica las migraciones que falten, cada una entera o nada. */
export function migrar(storage: DurableObjectStorage) {
  const sql = storage.sql;
  sql.exec('create table if not exists _migraciones (nombre text primary key, aplicada_en integer not null)');
  const hechas = new Set(sql.exec<{ nombre: string }>('select nombre from _migraciones').toArray().map((f) => f.nombre));
  for (const m of MIGRACIONES) {
    if (hechas.has(m.nombre)) continue;
    storage.transactionSync(() => {
      for (const paso of m.pasos) sql.exec(paso);
      sql.exec('insert into _migraciones (nombre, aplicada_en) values (?, ?)', m.nombre, Date.now());
    });
  }
}
