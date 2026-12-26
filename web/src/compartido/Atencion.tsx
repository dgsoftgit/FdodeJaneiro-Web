import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, duracion, enviar, FORMAS_PAGO, type FormaPago, nombrePosto, semaforo, useAhora, useConfig, useDinero, type Cuenta, type Ticket } from './api.ts';
import { Anular, Aviso, DetallePedido, Modal, MoverCuenta } from './ui.tsx';

export type Resumen = { id: number; posto: number; total: number; pendientes: number };
/** Cuenta que se esta por cobrar; con `pedidoId` es "Atendido y Cobrado" de ese pedido. */
export type Cobrando = { posto: number; pedidoId?: number };
export type Vista = 'pendientes' | 'cuentas';

export const useTickets = () => useQuery({ queryKey: ['tickets'], queryFn: () => api<Ticket[]>('/tickets') });
export const useCuentas = () => useQuery({ queryKey: ['cuentas'], queryFn: () => api<Resumen[]>('/cuentas') });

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
  const qc = useQueryClient();
  const tickets = useTickets();
  const cuentas = useCuentas();
  const [busca, setBusca] = useState('');
  const [corregir, setCorregir] = useState<Ticket | null>(null);
  const atender = useMutation({ mutationFn: (id: number) => enviar(`/pedidos/${id}/atender`), onSettled: () => qc.invalidateQueries() });
  const coincide = (posto: number) => !busca || String(posto) === busca;
  const pend = (tickets.data ?? []).filter((k) => coincide(k.posto));
  const abiertas = (cuentas.data ?? []).filter((c) => coincide(c.posto));
  // Cuentas con todo atendido y sin cobrar: una fila por Posto, debajo de los pendientes (los que tienen pendientes ya se ven arriba).
  const porCobrar = abiertas.filter((c) => c.pendientes === 0).sort((x, y) => x.posto - y.posto);
  // Posto escrito en el buscador, si tiene cuenta abierta.
  const buscada = busca ? (cuentas.data ?? []).find((c) => String(c.posto) === busca) : undefined;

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
          {pend.map((k) => {
            const ms = t - Date.parse(k.creadoEn);
            return (
              <article className={`ticket ${semaforo(ms, config)}`} key={k.id}>
                <header><b>{nombrePosto(k.posto)}</b><b className="crono">{duracion(ms)}</b></header>
                <p className="tenue">#{k.id}</p>
                {k.items.map((i, n) => <div className="item" key={n}><b>{i.cantidad}</b> {i.nombre}{i.nota && <em>{i.nota}</em>}</div>)}
                <div className="acciones">
                  <button disabled={atender.isPending && atender.variables === k.id} onClick={() => atender.mutate(k.id)}>Atendido</button>
                  <button className="cobrar" onClick={() => setCobro({ posto: k.posto, pedidoId: k.id })}>Atendido y Cobrado</button>
                  {esMozo && <button className="suave chico" onClick={() => setCorregir(k)}>Anular productos…</button>}
                </div>
              </article>
            );
          })}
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

type Linea = { forma: FormaPago; monto: string; recibido: string };
const aCentavos = (gs: string) => Math.round(Number(gs.replace(/\D/g, '') || 0) * 100);
const soloNumeros = (v: string) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 10);

/**
 * Cobro con forma de pago. Una sola forma cubre el total; al dividir, la ultima linea es siempre lo que falta,
 * asi la suma da exacto. En efectivo se puede anotar lo recibido y se muestra el vuelto.
 */
function Cobro({ posto, pedidoId, esMozo, cerrar }: Cobrando & { esMozo: boolean; cerrar: () => void }) {
  const dinero = useDinero();
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['cuenta', posto], queryFn: () => api<{ cuenta: Cuenta | null }>(`/postos/${posto}/cuenta`), gcTime: 0 });
  const [lineas, setLineas] = useState<Linea[]>([{ forma: 'efectivo', monto: '', recibido: '' }]);
  const c = data?.cuenta;
  const total = c?.total ?? 0;
  // Montos en centavos; la ultima linea se calcula.
  const montos = lineas.map((l, i) => (i < lineas.length - 1 ? aCentavos(l.monto) : total - lineas.slice(0, -1).reduce((s, x) => s + aCentavos(x.monto), 0)));
  const valido = total === 0 || (montos.every((m) => m > 0) && lineas.every((l, i) => l.forma !== 'efectivo' || !l.recibido || aCentavos(l.recibido) >= montos[i]!));
  const poner = (i: number, cambio: Partial<Linea>) => setLineas(lineas.map((l, k) => (k === i ? { ...l, ...cambio } : l)));
  const cobrar = useMutation({
    mutationFn: (cu: Cuenta) => enviar(pedidoId ? `/pedidos/${pedidoId}/cobrar` : `/cuentas/${cu.id}/cobrar`, {
      totalEsperado: cu.total,
      pagos: cu.total === 0 ? [] : lineas.map((l, i) => ({
        forma: l.forma, monto: montos[i]!, ...(l.forma === 'efectivo' && l.recibido ? { recibido: aCentavos(l.recibido) } : {}),
      })),
    }),
    onSuccess: cerrar,
    onSettled: () => qc.invalidateQueries(),
  });
  const otros = c?.pedidos.filter((p) => p.estado === 'pendiente' && p.id !== pedidoId) ?? [];
  return (
    <Modal titulo={`Cuenta · ${nombrePosto(posto)}`} cerrar={cerrar}>
      <Aviso error={error ?? cobrar.error} />
      {data && !c && <p>Este Posto no tiene cuenta abierta.</p>}
      {c && (
        <>
          <p className="total">Total {dinero(c.total)}</p>
          {esMozo && <MoverCuenta posto={posto} listo={cerrar} />}
          {otros.length > 0 && <p className="aviso">Para cobrar, primero marcá como atendidos: {otros.map((p) => `#${p.id}`).join(', ')}.</p>}
          {otros.length === 0 && c.total > 0 && (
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
          )}
          {otros.length === 0 && (
            <button className="grande cobrar" disabled={cobrar.isPending || !valido} onClick={() => cobrar.mutate(c)}>
              {pedidoId ? 'Atendido y Cobrado' : 'Cobrado'} · {dinero(c.total)}
            </button>
          )}
          {c.pedidos.map((p) => <DetallePedido key={p.id} p={p} />)}
        </>
      )}
    </Modal>
  );
}
