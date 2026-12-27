import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enviar, ErrorApi, MESAS, MOSTRADORES, nombrePosto, POSTOS_ESPECIALES, useAvisos, useDinero, uuid } from '../compartido/api.ts';
import { Atencion, useCuentas, useTickets, type Cobrando, type Vista } from '../compartido/Atencion.tsx';
import { Aviso, Encabezado, Modal } from '../compartido/ui.tsx';

export default function Mozo() {
  const conectado = useAvisos({ tickets: ['tickets', 'cuentas', 'cuenta'], caja: ['cajas'], config: ['config'] });
  const tickets = useTickets();
  const cuentas = useCuentas();
  const [vista, setVista] = useState<Vista>('pendientes');
  const [cobro, setCobro] = useState<Cobrando | null>(null);
  // false: cerrado; null: abierto sin Posto elegido; numero: abierto en ese Posto.
  const [nuevo, setNuevo] = useState<number | null | false>(false);

  return (
    <div className="movil">
      <Encabezado titulo="Mozo" conectado={conectado} />
      <main>
        <Atencion vista={vista} esMozo cobro={cobro} setCobro={setCobro} medio={(busca) => (
          <>
            <button className="grande" onClick={() => setNuevo(null)}>+ Nuevo pedido</button>
            {!busca && <MisPostos elegir={setNuevo} />}
          </>
        )} />
      </main>
      <nav className="pie">
        <button className={vista === 'pendientes' ? '' : 'suave'} onClick={() => setVista('pendientes')}>Pendientes ({tickets.data?.length ?? 0})</button>
        <button className={vista === 'cuentas' ? '' : 'suave'} onClick={() => setVista('cuentas')}>Cuentas ({cuentas.data?.length ?? 0})</button>
      </nav>
      {nuevo !== false && <NuevoPedido inicial={nuevo} cerrar={() => setNuevo(false)} verCuenta={(p) => { setNuevo(false); setCobro({ posto: p }); }} />}
    </div>
  );
}

type Producto = { id: number; nombre: string; precioCentavos: number; agotado: boolean };
type Carta = { categorias: { id: number; nombre: string; productos: Producto[] }[] };
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Botones con las mesas que este mozo suele atender: el sistema las aprende de lo que carga, entrega y cobra. */
function MisPostos({ elegir }: { elegir: (posto: number) => void }) {
  const mios = useQuery({ queryKey: ['mis-postos'], queryFn: () => api<number[]>('/mozo/postos') });
  const cuentas = useCuentas();
  if (!mios.data?.length) return null;
  return (
    <section className="mis-postos" aria-label="Mis Postos">
      <h3>Mis Postos</h3>
      <div className="mapa">
        {mios.data.map((n) => {
          const c = cuentas.data?.find((x) => x.posto === n);
          const estado = !c ? 'libre' : c.pendientes ? 'con pedidos pendientes' : 'cuenta abierta';
          return (
            <button key={n} type="button" className={`posto ${c ? (c.pendientes ? 'pendiente' : 'abierta') : ''}`} onClick={() => elegir(n)}
              aria-label={`Nuevo pedido para el Posto ${n}, ${estado}`}><b>{n}</b></button>
          );
        })}
      </div>
    </section>
  );
}

/** Pedido cargado por el mozo: para una mesa, o venta en la barra (Postos de mostrador). */
function NuevoPedido({ inicial, cerrar, verCuenta }: { inicial: number | null; cerrar: () => void; verCuenta: (posto: number) => void }) {
  const dinero = useDinero();
  const qc = useQueryClient();
  const carta = useQuery({ queryKey: ['carta-mozo'], queryFn: () => api<Carta>('/mozo/carta') });
  const cuentas = useCuentas();
  const [posto, setPosto] = useState<number | null>(inicial);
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
        <form className="fila" onSubmit={(e) => { e.preventDefault(); if (numero >= 1 && numero <= MESAS) setPosto(numero); }}>
          <input inputMode="numeric" placeholder={`Número de Posto (1 a ${MESAS})`} aria-label="Número de Posto" autoFocus value={escrito}
            onChange={(e) => setEscrito(e.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 3))} />
          <button disabled={!(numero >= 1 && numero <= MESAS)}>Seguir</button>
        </form>
        <MisPostos elegir={setPosto} />
        <p className="tenue">Postos especiales:</p>
        <div className="acciones">
          {POSTOS_ESPECIALES.map((n) => <button key={n} className="suave" onClick={() => setPosto(n)}>{nombrePosto(n)}</button>)}
        </div>
        <p className="tenue">O una venta en la barra, sin mesa:</p>
        <div className="acciones">
          {MOSTRADORES.map((n) => <button key={n} className="suave" onClick={() => setPosto(n)}>{nombrePosto(n)}</button>)}
        </div>
      </Modal>
    );
  }

  const abierta = cuentas.data?.find((c) => c.posto === posto);
  const filtro = sinTildes(busca.trim());
  return (
    <Modal titulo={`Nuevo pedido · ${nombrePosto(posto)}`} cerrar={cerrar}>
      <div className="fila">
        <button className="suave chico" onClick={() => setPosto(null)}>Cambiar Posto</button>
        {abierta && <button className="suave chico" onClick={() => verCuenta(posto)}>Ver cuenta · {dinero(abierta.total)}</button>}
      </div>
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
