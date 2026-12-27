import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, cajaDePosto, duracion, enviar, horaCorta, nombrePosto, semaforo, useAhora, useConfig, useDinero, type Config, type Cuenta, type Ticket } from './api.ts';
import { ElegirCaja, ImprimirCuenta, useCajas } from './Cajas.tsx';
import { NuevoPedido } from './NuevoPedido.tsx';
import { FormasDePago, usePagos } from './Pago.tsx';
import { Anular, Aviso, DetallePedido, Modal, MoverCuenta } from './ui.tsx';

export type Resumen = { id: number; posto: number; total: number; pendientes: number };
/** Cuenta que se esta por cobrar; con `pedidoId` es "Atendido y Cobrado" de ese pedido. */
export type Cobrando = { posto: number; pedidoId?: number };
export type Vista = 'pendientes' | 'cuentas';

export const useTickets = () => useQuery({ queryKey: ['tickets'], queryFn: () => api<Ticket[]>('/tickets') });
export const useCuentas = () => useQuery({ queryKey: ['cuentas'], queryFn: () => api<Resumen[]>('/cuentas') });

/** En la caja, el Posto de otra caja no se muestra. */
export const deOtraCaja = (posto: number, cajaId: number | undefined) => { const c = cajaDePosto(posto); return c !== null && c !== cajaId; };

/**
 * Pedidos pendientes y cuentas por cobrar, con "Atendido" y "Atendido y Cobrado". La usan el mozo y el cajero;
 * solo el mozo (`esMozo`) puede ademas anular productos y mover cuentas. `medio` va debajo del buscador.
 */
export function Atencion({ vista, esMozo, cobro, setCobro, medio }: {
  vista: Vista; esMozo: boolean; cobro: Cobrando | null; setCobro: (c: Cobrando | null) => void; medio?: (busca: string) => ReactNode;
}) {
  const dinero = useDinero();
  const config = useConfig();
  const t = useAhora();
  const tickets = useTickets();
  const cuentas = useCuentas();
  const { caja } = useCajas();
  const [busca, setBusca] = useState('');
  const [corregir, setCorregir] = useState<Ticket | null>(null);
  const atender = useAtender();
  const seVe = (posto: number) => esMozo || !deOtraCaja(posto, caja?.id);
  const coincide = (posto: number) => seVe(posto) && (!busca || String(posto) === busca);
  const pend = (tickets.data ?? []).filter((k) => coincide(k.posto));
  const abiertas = (cuentas.data ?? []).filter((c) => coincide(c.posto));
  // Cuentas con todo atendido y sin cobrar: una fila por Posto, debajo de los pendientes (los que tienen pendientes ya se ven arriba).
  const porCobrar = abiertas.filter((c) => c.pendientes === 0).sort((x, y) => x.posto - y.posto);
  // Posto escrito en el buscador, si tiene cuenta abierta.
  const buscada = busca ? (cuentas.data ?? []).find((c) => seVe(c.posto) && String(c.posto) === busca) : undefined;

  return (
    <>
      <input inputMode="numeric" placeholder="Buscar Posto" aria-label="Buscar Posto" value={busca}
        onChange={(e) => setBusca(e.target.value.replace(/\D/g, '').replace(/^0+/, ''))}
        onKeyDown={(e) => { if (e.key === 'Enter' && buscada) setCobro({ posto: buscada.posto }); }} />
      {busca && cuentas.data && (buscada
        ? (
          // Abre la cuenta del Posto: detalle de cada pedido, total y cobro.
          <button className="tarjeta fila abrir-posto" onClick={() => setCobro({ posto: buscada.posto })}>
            <b>Abrir {nombrePosto(buscada.posto)}</b>
            {buscada.pendientes > 0 && <span className="chip pendiente">{buscada.pendientes} pendiente{buscada.pendientes > 1 && 's'}</span>}
            <span className="llenar" /><b>{dinero(buscada.total)}</b>
          </button>
        )
        : <p className="tenue">El Posto {busca} no tiene cuenta abierta.</p>)}
      {medio?.(busca)}
      <Aviso error={tickets.error ?? cuentas.error ?? atender.error} />
      {vista === 'pendientes' && (
        <>
          {tickets.data && !pend.length && <p className="tenue">Sin pedidos pendientes{busca && ` en el Posto ${busca}`}.</p>}
          {pend.map((k) => (
            <Pendiente key={k.id} k={k} t={t} config={config} atender={atender} cobrar={setCobro}>
              {esMozo && <button className="suave chico" onClick={() => setCorregir(k)}>Anular productos…</button>}
            </Pendiente>
          ))}
          {porCobrar.length > 0 && (
            <section className="por-cobrar" aria-label="Atendidos, por cobrar">
              <h3>Por cobrar ({porCobrar.length})</h3>
              {porCobrar.map((c) => (
                <div className="tarjeta fila" key={c.id}>
                  <b>{nombrePosto(c.posto)}</b>
                  <span className="llenar" /><b>{dinero(c.total)}</b>
                  <button className="cobrar chico" onClick={() => setCobro({ posto: c.posto })}>Cobrar</button>
                </div>
              ))}
            </section>
          )}
        </>
      )}
      {vista === 'cuentas' && (
        <>
          {cuentas.data && !abiertas.length && <p className="tenue">Sin cuentas abiertas{busca && ` en el Posto ${busca}`}.</p>}
          {abiertas.map((c) => (
            <button className="tarjeta fila" key={c.id} onClick={() => setCobro({ posto: c.posto })}>
              <b>{nombrePosto(c.posto)}</b>
              {c.pendientes > 0 && <span className="chip pendiente">{c.pendientes} pendiente{c.pendientes > 1 && 's'}</span>}
              <span className="llenar" /><b>{dinero(c.total)}</b>
            </button>
          ))}
        </>
      )}
      {cobro && <Cobro {...cobro} esMozo={esMozo} cerrar={() => setCobro(null)} />}
      {corregir && (
        <Modal titulo={`Anular · ${nombrePosto(corregir.posto)}`} cerrar={() => setCorregir(null)}>
          <Anular p={corregir} listo={() => setCorregir(null)} />
        </Modal>
      )}
    </>
  );
}

const useAtender = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: number) => enviar(`/pedidos/${id}/atender`), onSettled: () => qc.invalidateQueries() });
};

/** Un pedido sin entregar, con sus botones. */
function Pendiente({ k, t, config, atender, cobrar, children }: {
  k: Ticket; t: number; config: Config; atender: ReturnType<typeof useAtender>; cobrar: (c: Cobrando) => void; children?: ReactNode;
}) {
  const ms = t - Date.parse(k.creadoEn);
  return (
    <article className={`ticket ${semaforo(ms, config)}`}>
      <header><b>{nombrePosto(k.posto)}</b><b className="crono">{duracion(ms)}</b></header>
      <p className="tenue">#{k.id}</p>
      {k.items.map((i, n) => <div className="item" key={n}><b>{i.cantidad}</b> {i.nombre}{i.nota && <em>{i.nota}</em>}</div>)}
      <div className="acciones">
        <button disabled={atender.isPending && atender.variables === k.id} onClick={() => atender.mutate(k.id)}>Atendido</button>
        <button className="cobrar" onClick={() => cobrar({ posto: k.posto, pedidoId: k.id })}>Atendido y Cobrado</button>
        {children}
      </div>
    </article>
  );
}

/** El Posto propio de una caja: cargar pedidos de clientes que compran ahi, entregarlos y cobrarlos. */
export function PostoCaja({ posto, abierta }: { posto: number; abierta: boolean }) {
  const dinero = useDinero();
  const config = useConfig();
  const t = useAhora();
  const tickets = useTickets();
  const cuentas = useCuentas();
  const atender = useAtender();
  const [nuevo, setNuevo] = useState(false);
  const [cobro, setCobro] = useState<Cobrando | null>(null);
  const cuenta = cuentas.data?.find((c) => c.posto === posto);
  return (
    <section className="tarjeta" aria-label={nombrePosto(posto)}>
      <header><h2>{nombrePosto(posto)}</h2>{cuenta ? <b>{dinero(cuenta.total)}</b> : <span className="tenue">Sin cuenta abierta</span>}</header>
      <Aviso error={tickets.error ?? cuentas.error ?? atender.error} />
      <div className="acciones">
        <button disabled={!abierta} onClick={() => setNuevo(true)}>+ Nuevo pedido</button>
        {cuenta && <button className={cuenta.pendientes ? 'suave' : 'cobrar'} onClick={() => setCobro({ posto })}>{cuenta.pendientes ? 'Ver cuenta' : 'Cobrar'}</button>}
      </div>
      {!abierta && <p className="tenue">Abrí la caja para cargar pedidos.</p>}
      {(tickets.data ?? []).filter((k) => k.posto === posto).map((k) => <Pendiente key={k.id} k={k} t={t} config={config} atender={atender} cobrar={setCobro} />)}
      {nuevo && <NuevoPedido fijo inicial={posto} cerrar={() => setNuevo(false)} verCuenta={() => { setNuevo(false); setCobro({ posto }); }} />}
      {cobro && <Cobro {...cobro} esMozo={false} cerrar={() => setCobro(null)} />}
    </section>
  );
}

type Cobrada = { por: string | null; en: string };

/** Cobro de la cuenta de un Posto. Si mientras tanto la cobro otro, lo avisa en vez de cerrarse: la plata no se recibe dos veces. */
function Cobro({ posto, pedidoId, esMozo, cerrar }: Cobrando & { esMozo: boolean; cerrar: () => void }) {
  const dinero = useDinero();
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['cuenta', posto], queryFn: () => api<{ cuenta: Cuenta | null }>(`/postos/${posto}/cuenta`), gcTime: 0 });
  // La cuenta con que se abrio esta ventana: si despues desaparece, es que otro la cobro o la movio.
  const [primera, setPrimera] = useState<Cuenta | null>(null);
  if (data?.cuenta && !primera) setPrimera(data.cuenta);
  const cambio = !!data && !!primera && data.cuenta?.id !== primera.id;
  const c = cambio ? null : data?.cuenta;
  const pago = usePagos(c?.total ?? 0);
  const { caja } = useCajas();
  const cobrar = useMutation({
    mutationFn: (cu: Cuenta) => enviar<{ repetido: boolean; cobrada: Cobrada | null }>(
      pedidoId ? `/pedidos/${pedidoId}/cobrar` : `/cuentas/${cu.id}/cobrar`, { totalEsperado: cu.total, pagos: pago.pagos, cajaId: caja?.id }),
    onSuccess: (r) => { if (!r.repetido) cerrar(); },
    onSettled: () => qc.invalidateQueries(),
  });
  const ya = useQuery({
    queryKey: ['cobro', primera?.id], queryFn: () => api<Cobrada | null>(`/cuentas/${primera!.id}/cobro`),
    enabled: cambio && !cobrar.isPending, gcTime: 0,
  });
  const cobrada = cobrar.data?.cobrada ?? ya.data;
  if (cobrada || (cambio && !cobrar.isPending)) {
    return (
      <Modal titulo={`Cuenta · ${nombrePosto(posto)}`} cerrar={cerrar}>
        <Aviso error={ya.error} />
        {cobrada && (
          <p className="aviso" role="alert">
            <b>Esta cuenta ya está cobrada.</b> La cobró {cobrada.por} a las {horaCorta(cobrada.en)}. No vuelvas a recibir la plata.
          </p>
        )}
        {!cobrada && ya.data === null && <p className="aviso" role="alert">Esta cuenta se movió a otro Posto. Buscala en «Cuentas».</p>}
      </Modal>
    );
  }
  const otros = c?.pedidos.filter((p) => p.estado === 'pendiente' && p.id !== pedidoId) ?? [];
  return (
    <Modal titulo={`Cuenta · ${nombrePosto(posto)}`} cerrar={cerrar}>
      <Aviso error={error ?? cobrar.error} />
      {data && !c && <p>Este Posto no tiene cuenta abierta.</p>}
      {c && (
        <>
          <p className="total">Total {dinero(c.total)}</p>
          {/* En la caja, su Posto propio se cobra ahi mismo: no se elige otra. */}
          {(esMozo || !cajaDePosto(posto)) && <ElegirCaja titulo="Caja para imprimir y cobrar" />}
          <div className="acciones izquierda"><ImprimirCuenta cuentaId={c.id} /></div>
          {esMozo && <MoverCuenta posto={posto} listo={cerrar} />}
          {otros.length > 0 && <p className="aviso">Para cobrar, primero marcá como atendidos: {otros.map((p) => `#${p.id}`).join(', ')}.</p>}
          {otros.length === 0 && c.total > 0 && (
            <FormasDePago {...pago} />
          )}
          {otros.length === 0 && (
            <>
            {!caja && <p className="aviso">Elegí arriba en qué caja entra la plata.</p>}
            {caja && !caja.abierta && <p className="aviso">{caja.nombre} está cerrada: abrila o elegí otra para cobrar.</p>}
            <button className="grande cobrar" disabled={cobrar.isPending || !pago.valido || !caja?.abierta} onClick={() => cobrar.mutate(c)}>
              {pedidoId ? 'Atendido y Cobrado' : 'Cobrado'} · {dinero(c.total)}{caja && ` en ${caja.nombre}`}
            </button>
            </>
          )}
          {c.pedidos.map((p) => <DetallePedido key={p.id} p={p} />)}
        </>
      )}
    </Modal>
  );
}
