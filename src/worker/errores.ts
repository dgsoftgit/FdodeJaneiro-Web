/** Error esperable: se muestra tal cual a quien usa la app. */
export class ErrorNegocio extends Error {
  estado: number;
  codigo: string;
  datos: Record<string, unknown>;
  constructor(estado: number, codigo: string, mensaje: string, datos: Record<string, unknown> = {}) {
    super(mensaje);
    this.estado = estado;
    this.codigo = codigo;
    this.datos = datos;
  }
}

/** Errores de restricciones de SQLite, para responder igual que el sistema local. */
export function errorDeBase(e: unknown): ErrorNegocio | null {
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes('UNIQUE constraint failed')) return new ErrorNegocio(409, 'duplicado', 'Ya existe un registro con ese dato.');
  if (m.includes('FOREIGN KEY constraint failed')) return new ErrorNegocio(409, 'en_uso', 'Está en uso por otros datos o no existe.');
  if (m.includes('CHECK constraint failed')) return new ErrorNegocio(400, 'datos', 'Un valor está fuera de rango.');
  return null;
}
