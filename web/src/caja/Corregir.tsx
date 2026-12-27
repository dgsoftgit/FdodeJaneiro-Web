import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enviar, FORMAS_PAGO, horaCorta, nombrePosto, useDinero, type FormaPago, type Pedido } from '../compartido/api.ts';
import { FormasDePago, usePagos, type PagoHecho } from '../compartido/Pago.tsx';
import { Aviso, DetallePedido, Modal } from '../compartido/ui.tsx';

type Cobrada = { id: number; posto: number; cobradaEn: string; por: string | null; total: number };
type Detalle = { id: number; total: number; pagos: PagoHecho[]; pedidos: Pedido[] };
type Parte = { forma: FormaPago; monto: number };
export type Correccion = {
  id: number; tipo: 'forma' | 'reabrir'; posto: number; antes: Parte[]; despues: Parte[]; motivo: string; creadoEn: string; por: string;
};

/** Cobros de la caja abierta: se elige uno para cambiar la forma de pago o reabrir la cuenta. */
export function CorregirCobro({ cajaId, cerrar }: { cajaId: number; cerrar: () => void }) {
  const dinero = useDinero();
  const { data, error } = useQuery({ queryKey: ['caja', 'cobros', cajaId], queryFn: () => api<Cobrada[]>(`/caja/cobros?caja=${cajaId}`) });
  const [busca, setBusca] = useState('');
  const [elegida, setElegida] = useState<Cobrada | null>(null);
  if (elegida) return <Corregir c={elegida} volver={() => setElegida(null)} cerrar={cerrar} />;
  const lista = (data ?? []).filter((c) => !busca || String(c.posto) === busca);
  return (
    <Modal titulo="Corregir un cobro" cerrar={cerrar}>
      <p className="tenue">Solo los cobros hechos desde que se abrió esta caja, el último primero.</p>
      <Aviso error={error} />
      <input inputMode="numeric" placeholder="Buscar Posto" aria-label="Buscar Posto" value={busca}
        onChange={(e) => setBusca(e.target.value.replace(/\D/g, '').replace(/^0+/, ''))} />
      {data && !lista.length && <p className="tenue">Sin cobros{busca && ` del Posto ${busca}`} en esta caja.</p>}
      {lista.map((c) => (
        <button key={c.id} className="tarjeta fila" onClick={() => setElegida(c)}>
          <span><b>{nombrePosto(c.posto)}</b><br /><span className="tenue">{horaCorta(c.cobradaEn)} · cobró {c.por}</span></span>
          <span className="llenar" /><b>{dinero(c.total)}</b>
        </button>
      ))}
    </Modal>
  );
}

function Corregir({ c, volver, cerrar }: { c: Cobrada; volver: () => void; cerrar: () => void }) {
  // Los datos se piden de nuevo cada vez: otro pudo corregirlo recien. No se refrescan mientras se edita.
  const { data, error } = useQuery({ queryKey: ['cobro-a-corregir', c.id], queryFn: () => api<Detalle>(`/caja/cobros/${c.id}`), gcTime: 0, staleTime: Infinity });
  return (
    <Modal titulo={`Corregir · ${nombrePosto(c.posto)}`} cerrar={cerrar}>
      <button className="suave chico" onClick={volver}>Elegir otro cobro</button>
      <p className="tenue">Cobrado a las {horaCorta(c.cobradaEn)} por {c.por}</p>
      <Aviso error={error} />
      {data && <Formulario d={data} posto={c.posto} cerrar={cerrar} />}
    </Modal>
  );
}

function Formulario({ d, posto, cerrar }: { d: Detalle; posto: number; cerrar: () => void }) {
  const dinero = useDinero();
  const qc = useQueryClient();
  const [que, setQue] = useState<'forma' | 'reabrir'>('forma');
  const [motivo, setMotivo] = useState('');
  const p = usePagos(d.total, d.pagos);
  const guardar = useMutation({
    mutationFn: () => enviar(`/caja/cobros/${d.id}/${que}`, que === 'forma' ? { pagos: p.pagos, motivo } : { motivo }),
    onSuccess: cerrar,
    onSettled: () => qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'cobro-a-corregir' }),
  });
  const opcion = (v: typeof que, texto: string) =>
    <button type="button" role="radio" aria-checked={que === v} className={que === v ? '' : 'suave'} onClick={() => setQue(v)}>{texto}</button>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <p className="total">Total {dinero(d.total)}</p>
      <div className="acciones" role="radiogroup" aria-label="Qué corregir">
        {opcion('forma', 'Cambiar forma de pago')}
        {opcion('reabrir', 'Reabrir la cuenta')}
      </div>
      {que === 'forma' ? <FormasDePago {...p} />
        : <p className="aviso">Se borra este cobro y la cuenta vuelve a quedar abierta en {nombrePosto(posto)}. Si ya recibiste la plata, vas a tener que cobrarla de nuevo en el sistema.</p>}
      <label>Motivo (obligatorio)<input required minLength={3} maxLength={300} value={motivo}
        placeholder={que === 'forma' ? 'Ej.: pagó con débito, no en efectivo' : 'Ej.: se cobró el Posto equivocado'} onChange={(e) => setMotivo(e.target.value)} /></label>
      <Aviso error={guardar.error} />
      <button className={que === 'forma' ? 'grande' : 'grande peligro'} disabled={guardar.isPending || (que === 'forma' && !p.valido)}>
        {que === 'forma' ? 'Guardar forma de pago' : 'Reabrir la cuenta'}
      </button>
      <p className="tenue">Queda registrado quién lo corrigió y por qué.</p>
      {d.pedidos.map((x) => <DetallePedido key={x.id} p={x} />)}
    </form>
  );
}

/** Registro de correcciones de un turno. */
export function Correcciones({ lista }: { lista: Correccion[] }) {
  const dinero = useDinero();
  const partes = (ps: Parte[]) => ps.map((x) => `${FORMAS_PAGO[x.forma]} ${dinero(x.monto)}`).join(' + ');
  if (!lista.length) return null;
  return (
    <>
      <h3>Cobros corregidos ({lista.length})</h3>
      {lista.map((x) => (
        <p key={x.id}>
          {horaCorta(x.creadoEn)} · <b>{nombrePosto(x.posto)}</b> · {x.tipo === 'forma' ? `${partes(x.antes)} → ${partes(x.despues)}` : `cuenta reabierta (era ${partes(x.antes)})`}
          <br /><span className="tenue">{x.motivo} ({x.por})</span>
        </p>
      ))}
    </>
  );
}
