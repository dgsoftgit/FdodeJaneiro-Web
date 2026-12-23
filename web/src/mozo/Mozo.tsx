import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, duracion, enviar, ErrorApi, FORMAS_PAGO, type FormaPago, type Llamado, nombrePosto, PRIMER_MOSTRADOR, semaforo, useAhora, useAvisos, useConfig, useDinero, uuid, type Cuenta, type Ticket } from '../compartido/api.ts';
import { Anular, Aviso, DetallePedido, Encabezado, Modal, MoverCuenta } from '../compartido/ui.tsx';
import { prepararTimbre, sonarTimbre } from './timbre.ts';

type Resumen = { id: number; posto: number; total: number; pendientes: number };

export default function Mozo() {
  const dinero = useDinero();
  const config = useConfig();
  const t = useAhora();
  const qc = useQueryClient();
  const conectado = useAvisos('/eventos', { tickets: ['tickets', 'cuentas', 'cuenta'], llamados: ['llamados'], config: ['config'] });
  const tickets = useQuery({ queryKey: ['tickets'], queryFn: () => api<Ticket[]>('/tickets') });
  const cuentas = useQuery({ queryKey: ['cuentas'], queryFn: () => api<Resumen[]>('/cuentas') });
  const [vista, setVista] = useState<'pendientes' | 'cuentas'>('pendientes');
  const [busca, setBusca] = useState('');
  const [cobro, setCobro] = useState<{ posto: number; pedidoId?: number } | null>(null);
  const [nuevo, setNuevo] = useState(false);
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
    <div className="movil">
      <Encabezado titulo="Mozo" conectado={conectado} />
      <main>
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
        <button className="grande" onClick={() => setNuevo(true)}>+ Nuevo pedido</button>
        <Aviso error={tickets.error ?? cuentas.error ?? atender.error} />
        <Llamados busca={busca} cobrar={(posto) => setCobro({ posto })} />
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
                    <button className="suave chico" onClick={() => setCorregir(k)}>Anular productos…</button>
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
      </main>
      <nav className="pie">
        <button className={vista === 'pendientes' ? '' : 'suave'} onClick={() => setVista('pendientes')}>Pendientes ({tickets.data?.length ?? 0})</button>
        <button className={vista === 'cuentas' ? '' : 'suave'} onClick={() => setVista('cuentas')}>Cuentas ({cuentas.data?.length ?? 0})</button>
      </nav>
      {cobro && <Cobro {...cobro} cerrar={() => setCobro(null)} />}
      {nuevo && <NuevoPedido cerrar={() => setNuevo(false)} />}
      {corregir && (
        <Modal titulo={`Anular · ${nombrePosto(corregir.posto)}`} cerrar={() => setCorregir(null)}>
          <Anular p={corregir} listo={() => setCorregir(null)} />
        </Modal>
      )}
    </div>
  );
}

type Linea = { forma: FormaPago; monto: string; recibido: string };
const aCentavos = (gs: string) => Math.round(Number(gs.replace(/\D/g, '') || 0) * 100);
const soloNumeros = (v: string) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 10);

/**
 * Cobro con forma de pago. Una sola forma cubre el total; al dividir, la ultima linea es siempre lo que falta,
 * asi la suma da exacto. En efectivo se puede anotar lo recibido y se muestra el vuelto.
 */
function Cobro({ posto, pedidoId, cerrar }: { posto: number; pedidoId?: number; cerrar: () => void }) {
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
          <MoverCuenta posto={posto} listo={cerrar} />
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

type Producto = { id: number; nombre: string; precioCentavos: number; agotado: boolean };
type Carta = { categorias: { id: number; nombre: string; productos: Producto[] }[] };
const MOSTRADORES = [0, 1, 2, 3, 4].map((i) => PRIMER_MOSTRADOR + i);
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Pedido cargado por el mozo: cliente sin celular, o venta en la barra (Postos de mostrador). */
function NuevoPedido({ cerrar }: { cerrar: () => void }) {
  const dinero = useDinero();
  const qc = useQueryClient();
  const carta = useQuery({ queryKey: ['carta-mozo'], queryFn: () => api<Carta>('/mozo/carta') });
  const [posto, setPosto] = useState<number | null>(null);
  const [escrito, setEscrito] = useState('');
  const [busca, setBusca] = useState('');
  const [lineas, setLineas] = useState<Record<number, { cantidad: number; nota: string }>>({});
  // La misma clave en cada reintento: si la red falla y se reenvia, no se duplica el pedido.
  const [clave, setClave] = useState(uuid);
  const productos = (carta.data?.categorias ?? []).flatMap((c) => c.productos);
  const elegidos = productos.filter((p) => lineas[p.id]);
  const total = elegidos.reduce((s, p) => s + p.precioCentavos * lineas[p.id]!.cantidad, 0);
  const sumar = (id: number, d: number) => setLineas((l) => {
    const n = (l[id]?.cantidad ?? 0) + d;
    const { [id]: _, ...resto } = l;
    return n > 0 ? { ...resto, [id]: { cantidad: Math.min(n, 50), nota: l[id]?.nota ?? '' } } : resto;
  });
  const enviarPedido = useMutation({
    mutationFn: () => enviar(`/postos/${posto}/pedidos`, {
      clave, items: elegidos.map((p) => ({ productoId: p.id, cantidad: lineas[p.id]!.cantidad, nota: lineas[p.id]!.nota })),
    }),
    onSuccess: cerrar,
    // Si el servidor lo rechazo (sin stock, etc.), el proximo intento es un pedido nuevo.
    onError: (e) => { if (e instanceof ErrorApi) setClave(uuid()); },
    onSettled: () => qc.invalidateQueries(),
  });
  const numero = Number(escrito);

  if (posto === null) {
    return (
      <Modal titulo="Nuevo pedido" cerrar={cerrar}>
        <p className="tenue">¿Para dónde es?</p>
        <form className="fila" onSubmit={(e) => { e.preventDefault(); if (numero >= 1 && numero <= 500) setPosto(numero); }}>
          <input inputMode="numeric" placeholder="Número de Posto (1 a 500)" aria-label="Número de Posto" autoFocus value={escrito}
            onChange={(e) => setEscrito(e.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 3))} />
          <button disabled={!(numero >= 1 && numero <= 500)}>Seguir</button>
        </form>
        <p className="tenue">O una venta en la barra, sin mesa:</p>
        <div className="acciones">
          {MOSTRADORES.map((n) => <button key={n} className="suave" onClick={() => setPosto(n)}>{nombrePosto(n)}</button>)}
        </div>
      </Modal>
    );
  }

  const filtro = sinTildes(busca.trim());
  return (
    <Modal titulo={`Nuevo pedido · ${nombrePosto(posto)}`} cerrar={cerrar}>
      <button className="suave chico" onClick={() => setPosto(null)}>Cambiar Posto</button>
      <Aviso error={carta.error ?? enviarPedido.error} />
      <input placeholder="Buscar producto" aria-label="Buscar producto" value={busca} onChange={(e) => setBusca(e.target.value)} />
      {carta.data?.categorias.map((c) => {
        const ps = c.productos.filter((p) => !filtro || sinTildes(p.nombre).includes(filtro));
        if (!ps.length) return null;
        return (
          <section key={c.id}>
            <h3>{c.nombre}</h3>
            {ps.map((p) => {
              const l = lineas[p.id];
              return (
                <div className={`producto ${p.agotado ? 'agotado' : ''}`} key={p.id}>
                  <div>
                    <b>{p.nombre}</b><br /><span className="tenue">{p.agotado ? 'Agotado' : dinero(p.precioCentavos)}</span>
                    {l && <input className="chico" placeholder="Nota (ej.: sin hielo)" aria-label={`Nota para ${p.nombre}`} maxLength={200} value={l.nota}
                      onChange={(e) => setLineas((x) => ({ ...x, [p.id]: { ...x[p.id]!, nota: e.target.value } }))} />}
                  </div>
                  <div className="cantidad">
                    {l && <button className="suave" aria-label={`Quitar ${p.nombre}`} onClick={() => sumar(p.id, -1)}>−</button>}
                    {l && <b>{l.cantidad}</b>}
                    <button aria-label={`Agregar ${p.nombre}`} disabled={p.agotado} onClick={() => sumar(p.id, 1)}>+</button>
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
      <div className="pie-modal">
        <button className="grande" disabled={!elegidos.length || enviarPedido.isPending} onClick={() => enviarPedido.mutate()}>
          {elegidos.length ? `Enviar ${elegidos.reduce((s, p) => s + lineas[p.id]!.cantidad, 0)} · ${dinero(total)}` : 'Elegí productos'}
        </button>
      </div>
    </Modal>
  );
}

/**
 * Mesas que llaman: arriba de todo, el más viejo primero. Suena y vibra cuando entra uno nuevo.
 * "Pide la cuenta" abre el cobro; el llamado se cierra solo al cobrar.
 */
function Llamados({ busca, cobrar }: { busca: string; cobrar: (posto: number) => void }) {
  const t = useAhora();
  const config = useConfig();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['llamados'], queryFn: () => api<Llamado[]>('/llamados') });
  const atender = useMutation({ mutationFn: (id: number) => enviar(`/llamados/${id}/atender`), onSettled: () => qc.invalidateQueries({ queryKey: ['llamados'] }) });
  const vistos = useRef<Set<number> | null>(null);
  useEffect(prepararTimbre, []);
  useEffect(() => {
    if (!data) return;
    // La primera carga no suena: solo lo que entra mientras la pantalla está abierta.
    if (vistos.current && data.some((l) => !vistos.current!.has(l.id))) sonarTimbre();
    vistos.current = new Set(data.map((l) => l.id));
  }, [data]);
  const lista = (data ?? []).filter((l) => !busca || String(l.posto) === busca);
  if (!lista.length && !atender.error) return null;
  return (
    <section aria-label="Llamados de las mesas">
      <Aviso error={atender.error} />
      {lista.map((l) => {
        const ms = t - Date.parse(l.creadoEn);
        return (
          <article className={`ticket llamado-mesa ${semaforo(ms, config)}`} key={l.id}>
            <header>
              <b>{nombrePosto(l.posto!)} · {l.tipo === 'mozo' ? 'Te llama' : 'Pide la cuenta'}</b>
              <b className="crono">{duracion(ms)}</b>
            </header>
            {l.formaPago && <p>Paga con <b>{FORMAS_PAGO[l.formaPago]}</b></p>}
            <div className="acciones">
              {l.tipo === 'cuenta' && <button className="cobrar" onClick={() => cobrar(l.posto!)}>Cobrar</button>}
              <button className={l.tipo === 'cuenta' ? 'suave' : ''} disabled={atender.isPending && atender.variables === l.id}
                onClick={() => atender.mutate(l.id)}>{l.tipo === 'cuenta' ? 'Ya fui' : 'Voy / Atendido'}</button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
