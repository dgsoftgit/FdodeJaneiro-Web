import { useSyncExternalStore } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, enviar } from './api.ts';
import { Aviso } from './ui.tsx';

export type CajaResumen = { id: number; nombre: string; abierta: boolean; abiertaPor: string | null; imprime: boolean };

// La caja elegida queda guardada en este aparato (PC o celular), hasta que se elija otra.
const CLAVE = 'fdo-caja';
const oyentes = new Set<() => void>();
let guardada = Number(localStorage.getItem(CLAVE)) || null;
const elegir = (id: number) => {
  guardada = id;
  localStorage.setItem(CLAVE, String(id));
  oyentes.forEach((f) => f());
};

/** Cajas en uso y la elegida en este aparato. `caja` es null mientras no se elija (con una sola caja, es esa). */
export function useCajas() {
  const { data, error } = useQuery({ queryKey: ['cajas'], queryFn: () => api<CajaResumen[]>('/cajas') });
  const id = useSyncExternalStore((f) => { oyentes.add(f); return () => { oyentes.delete(f); }; }, () => guardada);
  const caja = data?.find((c) => c.id === id) ?? (data?.length === 1 ? data[0]! : null);
  return { cajas: data, error, caja, elegir };
}

export function ElegirCaja({ titulo = 'Caja' }: { titulo?: string }) {
  const { cajas, caja, error } = useCajas();
  if (!cajas) return <Aviso error={error} />;
  if (cajas.length === 1) return null;
  return (
    <div className="elegir-caja">
      <span className="tenue">{titulo}</span>
      <div className="formas" role="radiogroup" aria-label={titulo}>
        {cajas.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={c.id === caja?.id} className={c.id === caja?.id ? '' : 'suave'} onClick={() => elegir(c.id)}>
            {c.nombre}{!c.abierta && ' (cerrada)'}
          </button>
        ))}
      </div>
    </div>
  );
}

const SIN_RESPUESTA_MS = 20_000;

/** Como va un ticket mandado a la impresora: pregunta hasta que sale o falla. */
export function EstadoImpresion({ id, desde }: { id: number; desde: number }) {
  const { data, error } = useQuery({
    queryKey: ['impresion', id], queryFn: () => api<{ estado: 'pendiente' | 'tomada' | 'impresa' | 'error'; error: string }>(`/impresiones/${id}`),
    refetchInterval: (q) => (['impresa', 'error'].includes(q.state.data?.estado ?? '') || Date.now() - desde > SIN_RESPUESTA_MS ? false : 1000),
  });
  if (error) return <Aviso error={error} />;
  if (data?.estado === 'impresa') return <p className="tenue" role="status">Enviado a la impresora.</p>;
  if (data?.estado === 'error') return <p className="aviso" role="alert">No se pudo imprimir: {data.error}</p>;
  if (data && Date.now() - desde > SIN_RESPUESTA_MS) return <p className="aviso" role="alert">La PC de la caja no contestó. Fijate si salió el ticket antes de imprimirlo de nuevo.</p>;
  return <p className="tenue" role="status">Imprimiendo…</p>;
}

export function ImprimirCuenta({ cuentaId }: { cuentaId: number }) {
  const { caja } = useCajas();
  const m = useMutation({
    mutationFn: async (cajaId: number) => ({ ...(await enviar<{ id: number }>(`/cuentas/${cuentaId}/imprimir`, { cajaId })), desde: Date.now() }),
  });
  return (
    <>
      <button type="button" className="suave" disabled={!caja || m.isPending} onClick={() => m.mutate(caja!.id)}>
        Imprimir cuenta{caja ? ` en ${caja.nombre}` : ''}
      </button>
      <Aviso error={m.error} />
      {m.data && !m.isPending && <EstadoImpresion key={m.data.id} {...m.data} />}
    </>
  );
}
