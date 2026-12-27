import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router';
import { api, enviar, MESAS, MOSTRADORES, nombrePosto, POSTOS_ESPECIALES, useConfig, useDinero, type Item, type Pedido, type Usuario } from './api.ts';
import icono from './icono.png';

export const Aviso = ({ error }: { error: unknown }) => (error ? <p className="aviso" role="alert">{(error as Error).message}</p> : null);

export function Modal({ titulo, cerrar, children }: { titulo: string; cerrar: () => void; children: ReactNode }) {
  return (
    <div className="velo">
      <div className="modal" role="dialog" aria-label={titulo}>
        <header><h2>{titulo}</h2><button type="button" className="suave" onClick={cerrar}>Cerrar</button></header>
        {children}
      </div>
    </div>
  );
}

const ESTADOS = { pendiente: 'Pendiente', atendido: 'Entregado', cancelado: 'Cancelado' };
export function DetallePedido({ p, extra }: { p: Pedido; extra?: ReactNode }) {
  const dinero = useDinero();
  return (
    <article className={`tarjeta ${p.estado}`}>
      <header><b>Pedido #{p.id}</b><span className={`chip ${p.estado}`}>{ESTADOS[p.estado]}</span></header>
      {p.items.map((i, k) => (
        <div className={`linea ${i.cantidad ? '' : 'anulada'}`} key={k}>
          <span>
            {i.cantidad || i.anuladas} × {i.nombre}{i.nota && <em>{i.nota}</em>}
            {i.anuladas > 0 && <small className="tenue"> {i.cantidad ? `(${i.anuladas} anulada${i.anuladas > 1 ? 's' : ''})` : '(anulado)'}</small>}
          </span>
          <span>{dinero(i.precioCentavos * i.cantidad)}</span>
        </div>
      ))}
      {p.motivoCancelacion && <p className="tenue">Motivo: {p.motivoCancelacion}</p>}
      {extra}
    </article>
  );
}

/** Anular unidades de un producto del pedido, con motivo. El servidor decide si el usuario puede (mozo y cajero: solo sin entregar). */
export function Anular({ p, listo }: { p: { id: number; items: Item[] }; listo?: () => void }) {
  const qc = useQueryClient();
  const vivos = p.items.filter((i) => i.cantidad > 0);
  const [itemId, setItemId] = useState(vivos[0]?.id ?? 0);
  const [unidades, setUnidades] = useState(1);
  const [motivo, setMotivo] = useState('');
  const item = vivos.find((i) => i.id === itemId);
  const m = useMutation({
    mutationFn: () => enviar<{ cancelado: boolean }>(`/pedidos/${p.id}/anular`, { itemId, unidades, motivo }),
    onSuccess: () => { setMotivo(''); setUnidades(1); listo?.(); },
    onSettled: () => qc.invalidateQueries(),
  });
  if (!vivos.length) return null;
  return (
    <form className="tarjeta" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <b>Anular del pedido #{p.id}</b>
      <label>Producto<select value={itemId} onChange={(e) => { setItemId(Number(e.target.value)); setUnidades(1); }}>
        {vivos.map((i) => <option key={i.id} value={i.id}>{i.cantidad} × {i.nombre}</option>)}
      </select></label>
      {item && item.cantidad > 1 && (
        <div className="cantidad">
          <span>Unidades a anular</span>
          <button type="button" className="suave" aria-label="Menos" disabled={unidades <= 1} onClick={() => setUnidades(unidades - 1)}>−</button>
          <b>{unidades}</b>
          <button type="button" className="suave" aria-label="Más" disabled={unidades >= item.cantidad} onClick={() => setUnidades(unidades + 1)}>+</button>
        </div>
      )}
      <label>Motivo (obligatorio)<input required minLength={3} maxLength={300} value={motivo} placeholder="Ej.: se cargó de más"
        onChange={(e) => setMotivo(e.target.value)} /></label>
      <Aviso error={m.error} />
      <button className="peligro" disabled={m.isPending || !item}>
        Anular {unidades} × {item?.nombre}{vivos.length === 1 && unidades === item?.cantidad ? ' (cancela el pedido)' : ''}
      </button>
      <p className="tenue">El stock se devuelve y queda registrado quién lo anuló.</p>
    </form>
  );
}

export const useYo = () => useQuery({ queryKey: ['yo'], queryFn: () => api<{ usuario: Usuario | null }>('/yo') });

const INICIO = { admin: '/admin', gerencia: '/gerencia', mozo: '/mozo', barra: '/barra', cocina: '/cocina', cajero: '/caja' };
export function Inicio() {
  const { data, error } = useYo();
  if (error && !data) return <div className="centro"><Aviso error={error} /></div>;
  if (!data) return <p className="centro">Cargando…</p>;
  return <Navigate replace to={data.usuario ? INICIO[data.usuario.rol] : '/login'} />;
}

export function SoloRol({ roles, children }: { roles: Usuario['rol'][]; children: ReactNode }) {
  const { data, error } = useYo();
  if (error && !data) return <div className="centro"><Aviso error={error} /></div>;
  if (!data) return <p className="centro">Cargando…</p>;
  if (!data.usuario) return <Navigate replace to="/login" />;
  if (!roles.includes(data.usuario.rol)) return <p className="centro">Tu usuario no tiene acceso a esta pantalla. <Link to="/">Volver</Link></p>;
  return children;
}

/** Con `iniciales` (mozo y caja) muestra las dos primeras letras del usuario en vez del nombre del bar. */
export function Encabezado({ titulo, children, conectado = true, iniciales }: { titulo: string; children?: ReactNode; conectado?: boolean; iniciales?: boolean }) {
  const { nombreBar } = useConfig();
  const yo = useYo().data?.usuario;
  const salir = useMutation({ mutationFn: () => enviar('/logout'), onSuccess: () => location.assign('/login') });
  return (
    <header className="barra-sup">
      <b className="titulo-encabezado"><img className="icono-encabezado" src={icono} alt="" width={40} height={40} />{iniciales ? yo?.usuario.slice(0, 2).toUpperCase() : nombreBar} · {titulo}</b>
      {!conectado && <span className="chip rojo">Sin conexión, reintentando…</span>}
      <span className="llenar" />
      {children}
      <button className="suave" onClick={() => salir.mutate()}>Salir</button>
    </header>
  );
}

export function Login() {
  const qc = useQueryClient();
  const { data } = useYo();
  const [usuario, setUsuario] = useState('');
  const [clave, setClave] = useState('');
  const entrar = useMutation({
    mutationFn: () => enviar('/login', { usuario, clave }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['yo'] }),
  });
  if (data?.usuario) return <Navigate replace to="/" />;
  return (
    <form className="caja login" onSubmit={(e) => { e.preventDefault(); entrar.mutate(); }}>
      <img className="icono-login" src={icono} alt="FdodeJaneiro" width={120} height={120} />
      <h1 className="titulo-login">SO ALEGRIA</h1>
      <label>Usuario<input value={usuario} onChange={(e) => setUsuario(e.target.value)} autoComplete="username" autoCapitalize="none" required /></label>
      <label>Contraseña<input type="password" value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="current-password" required /></label>
      <Aviso error={entrar.error} />
      <button disabled={entrar.isPending}>Entrar</button>
    </form>
  );
}

/** Mover la cuenta de un Posto a otro: si el destino esta libre se muda, si tiene cuenta se unen. */
export function MoverCuenta({ posto, listo }: { posto: number; listo: () => void }) {
  const qc = useQueryClient();
  const dinero = useDinero();
  const [abierto, setAbierto] = useState(false);
  const [escrito, setEscrito] = useState('');
  const cuentas = useQuery({ queryKey: ['cuentas'], queryFn: () => api<{ posto: number; total: number }[]>('/cuentas'), enabled: abierto });
  const destino = Number(escrito);
  const sinMesa = [...POSTOS_ESPECIALES, ...MOSTRADORES].filter((n) => n !== posto);
  const valido = destino !== posto && ((destino >= 1 && destino <= MESAS) || sinMesa.includes(destino));
  const conCuenta = cuentas.data?.find((c) => c.posto === destino);
  const mover = useMutation({
    mutationFn: (d: number) => enviar<{ unida: boolean }>(`/postos/${posto}/mover`, { destino: d }),
    onSuccess: listo,
    onSettled: () => qc.invalidateQueries(),
  });
  if (!abierto) return <button className="suave" onClick={() => setAbierto(true)}>Mover a otro Posto…</button>;
  return (
    <form className="tarjeta" onSubmit={(e) => { e.preventDefault(); if (valido) mover.mutate(destino); }}>
      <b>Mover la cuenta de {nombrePosto(posto)}</b>
      <label>Al Posto número<input inputMode="numeric" autoFocus value={escrito} placeholder={`1 a ${MESAS}`}
        onChange={(e) => setEscrito(e.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 3))} /></label>
      <div className="acciones">{sinMesa.map((n) => <button type="button" key={n} className="suave chico" onClick={() => setEscrito(String(n))}>{nombrePosto(n)}</button>)}</div>
      {valido && (
        <p className={conCuenta ? 'aviso' : 'tenue'}>
          {conCuenta
            ? `${nombrePosto(destino)} ya tiene una cuenta abierta (${dinero(conCuenta.total)}): las dos cuentas se van a UNIR en una sola.`
            : `${nombrePosto(destino)} está libre: la cuenta se muda completa.`}
        </p>
      )}
      <Aviso error={mover.error} />
      <div className="acciones">
        <button type="button" className="suave" onClick={() => setAbierto(false)}>Cancelar</button>
        <button disabled={!valido || mover.isPending}>{conCuenta ? 'Unir cuentas' : 'Mover cuenta'}</button>
      </div>
    </form>
  );
}
