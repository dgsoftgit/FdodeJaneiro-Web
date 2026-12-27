import { z } from 'zod';
import type { Tx } from '../db/conexion.ts';
import { FORMAS_PAGO, pagos } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';

/** Montos en centavos, como los precios. */
export const esquemaPagos = z.array(z.object({
  forma: z.enum(FORMAS_PAGO),
  monto: z.int().positive(),
  recibido: z.int().positive().optional(),
}).refine((p) => p.recibido === undefined || (p.forma === 'efectivo' && p.recibido >= p.monto),
  'Lo recibido en efectivo no puede ser menos que el monto.')).max(10);
export type Pago = z.infer<typeof esquemaPagos>[number];

/** Las formas de pago tienen que sumar justo el total. */
export function controlarPagos(total: number, formas: Pago[]) {
  const pagado = formas.reduce((s, p) => s + p.monto, 0);
  if (pagado !== total) {
    throw new ErrorNegocio(400, 'pago_incompleto', pagado < total
      ? 'Las formas de pago no cubren el total de la cuenta.' : 'Las formas de pago suman más que el total de la cuenta.', { total, pagado });
  }
}

/** Hasta 10 formas de pago: entran en una sola consulta. */
export function insertarPagos(tx: Tx, datos: { cuentaId: number; turnoId: number; usuarioId: number; creadoEn?: Date }, formas: Pago[]) {
  if (!formas.length) return;
  tx.insert(pagos).values(formas.map((p) => ({
    ...datos, forma: p.forma, montoCentavos: p.monto, recibidoCentavos: p.recibido ?? null,
  }))).run();
}
