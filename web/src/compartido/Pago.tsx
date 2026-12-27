import { useState } from 'react';
import { FORMAS_PAGO, useDinero, type FormaPago } from './api.ts';

export const aCentavos = (gs: string) => Math.round(Number(gs.replace(/\D/g, '') || 0) * 100);
export const soloNumeros = (v: string) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 10);

type Linea = { forma: FormaPago; monto: string; recibido: string };
export type PagoHecho = { forma: FormaPago; monto: number; recibido: number | null };
const enGs = (centavos: number | null) => (centavos ? String(Math.round(centavos / 100)) : '');

/**
 * Formas de pago de una cuenta. Una sola forma cubre el total; al dividir, la ultima linea es siempre lo que falta,
 * asi la suma da exacto. Con `hechos` arranca con los pagos ya registrados (para corregirlos).
 */
export function usePagos(total: number, hechos?: PagoHecho[]) {
  const [lineas, setLineas] = useState<Linea[]>(hechos?.length
    ? hechos.map((p) => ({ forma: p.forma, monto: enGs(p.monto), recibido: enGs(p.recibido) }))
    : [{ forma: 'efectivo', monto: '', recibido: '' }]);
  // Montos en centavos; la ultima linea se calcula.
  const montos = lineas.map((l, i) => (i < lineas.length - 1 ? aCentavos(l.monto) : total - lineas.slice(0, -1).reduce((s, x) => s + aCentavos(x.monto), 0)));
  const valido = total === 0 || (montos.every((m) => m > 0) && lineas.every((l, i) => l.forma !== 'efectivo' || !l.recibido || aCentavos(l.recibido) >= montos[i]!));
  const pagos = total === 0 ? [] : lineas.map((l, i) => ({
    forma: l.forma, monto: montos[i]!, ...(l.forma === 'efectivo' && l.recibido ? { recibido: aCentavos(l.recibido) } : {}),
  }));
  return { lineas, setLineas, montos, valido, pagos };
}

/** En efectivo se puede anotar lo recibido y se muestra el vuelto. */
export function FormasDePago({ lineas, setLineas, montos }: ReturnType<typeof usePagos>) {
  const dinero = useDinero();
  const poner = (i: number, cambio: Partial<Linea>) => setLineas(lineas.map((l, k) => (k === i ? { ...l, ...cambio } : l)));
  return (
    <div className="tarjeta">
      {lineas.map((l, i) => {
        const ultima = i === lineas.length - 1;
        const vuelto = l.forma === 'efectivo' && l.recibido ? aCentavos(l.recibido) - montos[i]! : null;
        return (
          <div className="pago" key={i}>
            <div className="formas" role="radiogroup" aria-label={`Forma de pago ${i + 1}`}>
              {(Object.keys(FORMAS_PAGO) as FormaPago[]).map((f) => (
                <button key={f} type="button" role="radio" aria-checked={l.forma === f} className={l.forma === f ? '' : 'suave'}
                  onClick={() => poner(i, { forma: f, recibido: f === 'efectivo' ? l.recibido : '' })}>{FORMAS_PAGO[f]}</button>
              ))}
            </div>
            <div className="fila renglon">
              {lineas.length > 1 && !ultima
                ? <label className="llenar">Monto (Gs.)<input inputMode="numeric" value={l.monto} onChange={(e) => poner(i, { monto: soloNumeros(e.target.value) })} /></label>
                : <span className="llenar">{lineas.length > 1 ? 'Resto' : 'Monto'}: <b>{dinero(montos[i]!)}</b></span>}
              {lineas.length > 1 && <button type="button" className="suave chico" onClick={() => setLineas(lineas.filter((_, k) => k !== i))}>Quitar</button>}
            </div>
            {l.forma === 'efectivo' && (
              <div className="fila renglon">
                <label className="llenar">Recibido (Gs., opcional)<input inputMode="numeric" value={l.recibido} onChange={(e) => poner(i, { recibido: soloNumeros(e.target.value) })} /></label>
                {vuelto !== null && <b className={vuelto < 0 ? 'rojo-texto' : ''}>{vuelto < 0 ? `Faltan ${dinero(-vuelto)}` : `Vuelto ${dinero(vuelto)}`}</b>}
              </div>
            )}
          </div>
        );
      })}
      {lineas.length < 4 && (
        <button type="button" className="suave chico" onClick={() => setLineas([...lineas, { forma: 'debito', monto: '', recibido: '' }])}>
          + Pagar con otra forma más
        </button>
      )}
      {montos.some((m) => m <= 0) && <p className="aviso">Los montos superan el total: revisalos.</p>}
    </div>
  );
}
