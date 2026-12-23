import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate, useParams } from 'react-router';
import { api, enviar, ErrorApi, FORMAS_PAGO, useAvisos, useConfig, useDinero, uuid, type Cuenta, type FormaPago, type Llamado } from '../compartido/api.ts';
import { Aviso, DetallePedido } from '../compartido/ui.tsx';
import logo from './logo.png';
import './cliente.css';

type Producto = { id: number; nombre: string; descripcion: string; precioCentavos: number; agotado: boolean; imagen: string | null };
type Carta = { posto: number; categorias: { id: number; nombre: string; productos: Producto[] }[] };
type Linea = { productoId: number; cantidad: number; nota: string };
type Envio = { clave: string; items: Linea[] };

const leer = <T,>(k: string, sino: T): T => {
  try { return JSON.parse(sessionStorage.getItem(k)!) ?? sino; } catch { return sino; }
};
const guardar = (k: string, v: unknown) => {
  try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ }
};

/** Pantalla con el logo al centro: llegada, carga y aviso de volver a escanear. */
function Portada({ children }: { children: ReactNode }) {
  const { nombreBar } = useConfig();
  return <div className="cliente centro"><img className="logo-grande" src={logo} alt={nombreBar} width={288} height={152} />{children}</div>;
}

/** Llegada desde el QR: cambia el token por una sesion y lo saca de la direccion. */
export function Entrar() {
  const { token } = useParams();
  const ir = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    enviar<{ numero: number }>('/cliente/entrar', { token }).then(({ numero }) => {
      // Al volver a escanear el mismo Posto se conserva lo elegido; en otro, no.
      if (leer('posto', 0) !== numero) { guardar('carrito', null); guardar('envio', null); }
      guardar('posto', numero);
      qc.clear();
      ir('/bienvenida', { replace: true });
    }, setError);
  }, [token, ir, qc]);
  return <Portada>{error ? <><Aviso error={error} /><button onClick={() => location.reload()}>Reintentar</button></> : <p>Abriendo tu Posto…</p>}</Portada>;
}

/** Primera pantalla tras escanear: logo y numero de Posto. */
export function Bienvenida() {
  const ir = useNavigate();
  const posto = leer('posto', 0);
  if (!posto) return <Navigate replace to="/pedido" />;
  return (
    <Portada>
      <p className="bienvenida-texto">Estás en el</p>
      <h1 className="bienvenida-posto">Posto {posto}</h1>
      <p className="bienvenida-texto">Elegí de la carta y te lo llevamos a tu lugar.</p>
      <button className="grande" onClick={() => ir('/pedido', { replace: true })}>Ver la carta</button>
    </Portada>
  );
}

function Foto({ p }: { p: Producto }) {
  const [falla, setFalla] = useState(false);
  return p.imagen && !falla
    ? <img className="foto" src={p.imagen} alt="" loading="lazy" onError={() => setFalla(true)} />
    : <span className="foto sin-foto" aria-hidden>{p.nombre[0]}</span>;
}

export function Pedido() {
  const dinero = useDinero();
  const { nombreBar } = useConfig();
  const qc = useQueryClient();
  const [vista, setVista] = useState<'carta' | 'carrito' | 'cuenta'>(() => (leer('envio', null) ? 'carrito' : 'carta'));
  const [carrito, setCarrito] = useState<Linea[]>(() => leer('carrito', []));
  // Un envio sin respuesta se repite tal cual, con la misma clave, para no duplicar el pedido.
  const [envio, setEnvio] = useState<Envio | null>(() => leer('envio', null));
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<unknown>();
  const conectado = useAvisos('/cliente/eventos', { carta: ['carta'], tickets: ['cuenta'], llamados: ['llamados'], config: ['config'] });
  const carta = useQuery({ queryKey: ['carta'], queryFn: () => api<Carta>('/cliente/carta') });
  const cuenta = useQuery({ queryKey: ['cuenta'], queryFn: () => api<{ cuenta: Cuenta | null }>('/cliente/cuenta') });
  const vencida = [carta.error, cuenta.error, error].find((e) => e instanceof ErrorApi && e.codigo === 'reescanear') as Error | undefined;
  useEffect(() => guardar('carrito', carrito), [carrito]);
  useEffect(() => guardar('envio', envio), [envio]);
  // Cuenta cobrada: el grupo siguiente no hereda lo que quedo en este celular.
  useEffect(() => {
    if (vencida) { setCarrito([]); setEnvio(null); }
  }, [vencida]);

  if (vencida) return <Portada><h1>Escaneá tu Posto</h1><p>{vencida.message}</p></Portada>;
  if (!carta.data) {
    return <Portada>{carta.error ? <><Aviso error={carta.error} /><button onClick={() => carta.refetch()}>Reintentar</button></> : <p>Cargando la carta…</p>}</Portada>;
  }

  const productos = new Map(carta.data.categorias.flatMap((c) => c.productos).map((p) => [p.id, p]));
  const lineas = carrito.filter((l) => productos.has(l.productoId));
  const unidades = lineas.reduce((n, l) => n + l.cantidad, 0);
  const total = lineas.reduce((n, l) => n + l.cantidad * productos.get(l.productoId)!.precioCentavos, 0);
  const cambiar = (productoId: number, d: number) => {
    const actual = carrito.find((l) => l.productoId === productoId);
    const cantidad = Math.min(50, (actual?.cantidad ?? 0) + d);
    setCarrito(cantidad <= 0 ? carrito.filter((l) => l.productoId !== productoId)
      : actual ? carrito.map((l) => (l === actual ? { ...l, cantidad } : l))
        : [...carrito, { productoId, cantidad, nota: '' }]);
  };

  async function mandar(e: Envio) {
    setEnvio(e);
    setEnviando(true);
    setError(undefined);
    try {
      await enviar('/cliente/pedidos', e);
      setEnvio(null);
      setCarrito([]);
      setVista('cuenta');
      qc.invalidateQueries({ queryKey: ['cuenta'] });
    } catch (x) {
      setError(x);
      // Rechazo definitivo: no se creo nada y se puede corregir. Si fue un corte, queda para reintentar.
      if (x instanceof ErrorApi && x.estado >= 400 && x.estado < 500) {
        setEnvio(null);
        qc.invalidateQueries({ queryKey: ['carta'] });
      }
    } finally {
      setEnviando(false);
    }
  }

  const posto = carta.data.posto;
  return (
    <div className="cliente movil">
      <header className="barra-sup">
        <img className="logo" src={logo} alt={nombreBar} width={288} height={152} /><span className="llenar" />
        {!conectado && <span className="chip rojo">Sin conexión</span>}
        <BotonMozo />
        <span className="chip-posto">Posto {posto}</span>
      </header>
      {vista === 'carta' && carta.data.categorias.length > 1 && (
        <nav className="categorias" aria-label="Categorías">
          {carta.data.categorias.map((c, k) => (
            <button key={c.id} className={`c${k % 6}`} onClick={() => document.getElementById(`cat-${c.id}`)?.scrollIntoView({ behavior: 'smooth' })}>{c.nombre}</button>
          ))}
        </nav>
      )}
      <Llamados />
      <main className="movil-main">
        {vista === 'carta' && carta.data.categorias.map((c, k) => (
          <section key={c.id} id={`cat-${c.id}`} className={`seccion c${k % 6}`}>
            <h2>{c.nombre}</h2>
            {c.productos.map((p) => {
              const n = carrito.find((l) => l.productoId === p.id)?.cantidad ?? 0;
              return (
                <div className={`producto ${p.agotado ? 'agotado' : ''} ${n ? 'elegido' : ''}`} key={p.id}>
                  <Foto p={p} />
                  <div className="datos-producto"><b>{p.nombre}</b>{p.descripcion && <p className="tenue">{p.descripcion}</p>}<p className="precio">{dinero(p.precioCentavos)}</p></div>
                  {p.agotado && <span className="chip">Agotado</span>}
                  {(!p.agotado || n > 0) && (
                    <fieldset className="cantidad" disabled={!!envio}>
                      {n > 0 && <><button className="suave" aria-label={`Quitar ${p.nombre}`} onClick={() => cambiar(p.id, -1)}>−</button><b>{n}</b></>}
                      <button aria-label={`Agregar ${p.nombre}`} disabled={p.agotado} onClick={() => cambiar(p.id, 1)}>+</button>
                    </fieldset>
                  )}
                </div>
              );
            })}
          </section>
        ))}

        {vista === 'carrito' && (
          <section>
            <h2>Tu pedido</h2>
            {!lineas.length && !envio && <p className="tenue">Todavía no agregaste nada.</p>}
            {lineas.map((l) => {
              const p = productos.get(l.productoId)!;
              return (
                <article className="tarjeta" key={l.productoId}>
                  <div className="renglon-pedido"><Foto p={p} /><div className="linea"><b>{p.nombre}</b><span className="precio">{dinero(p.precioCentavos * l.cantidad)}</span></div></div>
                  {p.agotado && <p className="aviso">Se agotó: quitalo para enviar el resto.</p>}
                  <fieldset disabled={!!envio}>
                    <div className="cantidad">
                      <button className="suave" aria-label="Quitar uno" onClick={() => cambiar(p.id, -1)}>−</button><b>{l.cantidad}</b>
                      <button className="suave" aria-label="Agregar uno" disabled={p.agotado} onClick={() => cambiar(p.id, 1)}>+</button>
                    </div>
                    <input placeholder="Nota (opcional): sin hielo…" maxLength={200} value={l.nota} aria-label={`Nota para ${p.nombre}`}
                      onChange={(e) => setCarrito(carrito.map((x) => (x === l ? { ...x, nota: e.target.value } : x)))} />
                  </fieldset>
                </article>
              );
            })}
            <Aviso error={error} />
            {envio
              ? <button className="grande" disabled={enviando} onClick={() => mandar(envio)}>{enviando ? 'Enviando…' : 'Reintentar envío'}</button>
              : lineas.length > 0 && <button className="grande" onClick={() => mandar({ clave: uuid(), items: lineas })}>Enviar pedido · {dinero(total)}</button>}
          </section>
        )}

        {vista === 'cuenta' && (
          <section>
            <h2>Cuenta del Posto {posto}</h2>
            <Aviso error={cuenta.error} />
            {cuenta.data && !cuenta.data.cuenta && <p className="tenue">Sin pedidos todavía.</p>}
            {cuenta.data?.cuenta && (
              <>
                <p className="total">Total {dinero(cuenta.data.cuenta.total)}</p>
                {cuenta.data.cuenta.total > 0 && <PedirCuenta />}
                {cuenta.data.cuenta.pedidos.map((p) => <DetallePedido key={p.id} p={p} />)}
              </>
            )}
          </section>
        )}
      </main>
      {vista === 'carta' && unidades > 0 && (
        <div className="ver-pedido"><button onClick={() => setVista('carrito')}><span>Ver pedido ({unidades})</span><span>{dinero(total)}</span></button></div>
      )}
      <nav className="pie">
        <button aria-current={vista === 'carta' ? 'page' : undefined} onClick={() => setVista('carta')}>Carta</button>
        <button aria-current={vista === 'carrito' ? 'page' : undefined} onClick={() => setVista('carrito')}>Pedido{unidades > 0 && ` (${unidades})`}</button>
        <button aria-current={vista === 'cuenta' ? 'page' : undefined} onClick={() => setVista('cuenta')}>Cuenta</button>
      </nav>
    </div>
  );
}

// ---- Llamar al mozo y pedir la cuenta

const useLlamados = () => useQuery({ queryKey: ['llamados'], queryFn: () => api<Llamado[]>('/cliente/llamados') });

function useLlamar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { tipo: Llamado['tipo']; formaPago?: FormaPago; cancelar?: boolean }) => (a.cancelar
      ? enviar(`/cliente/llamados/${a.tipo}`, undefined, 'DELETE')
      : enviar('/cliente/llamados', { tipo: a.tipo, formaPago: a.formaPago ?? null })),
    onSettled: () => qc.invalidateQueries({ queryKey: ['llamados'] }),
  });
}

/** En la barra de arriba, siempre a mano. */
function BotonMozo() {
  const { data } = useLlamados();
  const m = useLlamar();
  const llamado = data?.some((l) => l.tipo === 'mozo');
  return (
    <button className="llamar-mozo" disabled={!data || llamado || m.isPending} onClick={() => m.mutate({ tipo: 'mozo' })}>
      {llamado ? 'Mozo llamado' : 'Llamar al mozo'}
    </button>
  );
}

/** Franja con lo que el cliente ya pidió, para que sepa que llegó y pueda arrepentirse. */
function Llamados() {
  const { data } = useLlamados();
  const m = useLlamar();
  if (!data?.length && !m.error) return null;
  return (
    <div className="llamados" role="status">
      <Aviso error={m.error} />
      {data?.map((l) => (
        <div className="llamado" key={l.id}>
          <span className="llenar">
            {l.tipo === 'mozo' ? 'Llamaste al mozo: ya viene.' : `Pediste la cuenta${l.formaPago ? ` (${FORMAS_PAGO[l.formaPago]})` : ''}: el mozo viene a cobrarte.`}
          </span>
          <button className="suave chico" disabled={m.isPending} onClick={() => m.mutate({ tipo: l.tipo, cancelar: true })}>Cancelar</button>
        </div>
      ))}
    </div>
  );
}

/** En la vista de la cuenta: elegir cómo paga avisa al mozo (lleva el POS o el cambio). */
function PedirCuenta() {
  const { data } = useLlamados();
  const m = useLlamar();
  const pedida = data?.find((l) => l.tipo === 'cuenta');
  return (
    <div className="tarjeta pedir-cuenta">
      <b>{pedida ? 'Cuenta pedida. ¿Cambiás la forma de pago?' : 'Pedir la cuenta: ¿cómo vas a pagar?'}</b>
      <div className="formas">
        {(Object.keys(FORMAS_PAGO) as FormaPago[]).map((f) => (
          <button key={f} className={pedida?.formaPago === f ? '' : 'suave'} aria-pressed={pedida?.formaPago === f}
            disabled={!data || m.isPending} onClick={() => m.mutate({ tipo: 'cuenta', formaPago: f })}>{FORMAS_PAGO[f]}</button>
        ))}
      </div>
      <p className="tenue">Se paga al mozo, en tu lugar.</p>
    </div>
  );
}
