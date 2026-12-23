import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Route, Routes } from 'react-router';
import { api, enviar, horaCorta, nombrePosto, PRIMER_MOSTRADOR, useAvisos, useConfig, useDinero, type Config, type Cuenta, type Pedido, type Usuario } from '../compartido/api.ts';
import { Anular, Aviso, DetallePedido, MoverCuenta, Encabezado, Modal } from '../compartido/ui.tsx';
import logo from '../cliente/logo.png';
import Facturacion from './Facturacion.tsx';

type Categoria = { id: number; nombre: string; orden: number; sector: 'barra' | 'cocina' };
type Receta = { insumoId: number; cantidad: number };
type Producto = { id: number; categoriaId: number; nombre: string; descripcion: string; precioCentavos: number; activo: boolean; agotado: boolean; imagen: string | null; receta: Receta[] };
type Insumo = { id: number; nombre: string; unidad: string; cantidad: number; minimo: number };
type Persona = Usuario & { activo: boolean };
type Posto = { id: number; numero: number; activo: boolean };
type Movimiento = { id: number; tipo: string; cantidad: number; nota: string; pedidoId: number | null; creadoEn: string; usuario: string | null };

const num = (n: number) => n.toLocaleString('es-PY', { maximumFractionDigits: 3 });
const texto = (f: FormData, k: string) => String(f.get(k) ?? '');

/** Formulario que guarda, refresca todo y avisa errores. */
function Formulario({ guardar, listo, boton = 'Guardar', children }: {
  guardar: (f: FormData) => Promise<unknown>; listo?: () => void; boton?: string; children: ReactNode;
}) {
  const qc = useQueryClient();
  const m = useMutation({ mutationFn: guardar, onSuccess: () => { qc.invalidateQueries(); listo?.(); } });
  return (
    <form onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); m.mutate(new FormData(e.currentTarget)); }}>
      {children}
      <Aviso error={m.error} />
      <button disabled={m.isPending}>{boton}</button>
      {m.isSuccess && !listo && <span className="tenue"> Guardado.</span>}
    </form>
  );
}

const SECCIONES = [['', 'Postos'], ['carta', 'Carta'], ['stock', 'Stock'], ['usuarios', 'Usuarios'], ['qr', 'QR'], ['facturacion', 'Facturación'], ['config', 'Configuración']] as const;

export default function Admin() {
  const conectado = useAvisos('/eventos', { tickets: ['cuentas', 'cuenta'], stock: ['insumos', 'movimientos', 'carta'], carta: ['carta'], config: ['config'] });
  return (
    <div className="ancho">
      <Encabezado titulo="Administración" conectado={conectado}>
        <a href="/barra">Barra</a><a href="/cocina">Cocina</a><a href="/caja">Caja</a><a href="/gerencia">Gerencia</a>
      </Encabezado>
      <nav className="pestanas">{SECCIONES.map(([r, n]) => <NavLink key={r} to={r ? `/admin/${r}` : "/admin"} end>{n}</NavLink>)}</nav>
      <main>
        <Routes>
          <Route index element={<Mapa />} />
          <Route path="carta" element={<Carta />} />
          <Route path="stock" element={<Stock />} />
          <Route path="usuarios" element={<Usuarios />} />
          <Route path="qr" element={<Qr />} />
          <Route path="facturacion" element={<Facturacion />} />
          <Route path="config" element={<Configuracion />} />
        </Routes>
      </main>
    </div>
  );
}

// ---- Postos
function Mapa() {
  const dinero = useDinero();
  const postos = useQuery({ queryKey: ['postos'], queryFn: () => api<Posto[]>('/admin/postos') });
  const cuentas = useQuery({ queryKey: ['cuentas'], queryFn: () => api<{ posto: number; total: number; pendientes: number }[]>('/cuentas') });
  const [ver, setVer] = useState<Posto | null>(null);
  const de = new Map((cuentas.data ?? []).map((c) => [c.posto, c]));
  return (
    <section>
      <h2>Postos: {de.size} con cuenta abierta</h2>
      <p className="tenue">Amarillo: pedidos pendientes. Verde: cuenta abierta sin pendientes. Tachado: desactivado.</p>
      <Aviso error={postos.error ?? cuentas.error} />
      <div className="mapa">
        {postos.data?.map((p) => {
          const c = de.get(p.numero);
          return (
            <button key={p.id} className={`posto ${c ? (c.pendientes ? 'pendiente' : 'abierta') : ''} ${p.activo ? '' : 'inactivo'}`} onClick={() => setVer(p)}
              aria-label={`${nombrePosto(p.numero)}${c ? `, ${c.pendientes} pendientes, ${dinero(c.total)}` : ''}${p.activo ? '' : ', desactivado'}`}>
              <b>{p.numero >= PRIMER_MOSTRADOR ? `M${p.numero - PRIMER_MOSTRADOR + 1}` : p.numero}</b>{c && <small>{dinero(c.total)}</small>}
            </button>
          );
        })}
      </div>
      {ver && <VerPosto posto={postos.data?.find((p) => p.id === ver.id) ?? ver} cerrar={() => setVer(null)} />}
    </section>
  );
}

function VerPosto({ posto, cerrar }: { posto: Posto; cerrar: () => void }) {
  const dinero = useDinero();
  const { data, error } = useQuery({ queryKey: ['cuenta', posto.numero], queryFn: () => api<{ cuenta: Cuenta | null }>(`/postos/${posto.numero}/cuenta`), gcTime: 0 });
  return (
    <Modal titulo={nombrePosto(posto.numero)} cerrar={cerrar}>
      <Aviso error={error} />
      {data && !data.cuenta && <p className="tenue">Sin cuenta abierta.</p>}
      {data?.cuenta && (
        <>
          <p className="total">Total {dinero(data.cuenta.total)}</p>
          <MoverCuenta posto={posto.numero} listo={cerrar} />
          {data.cuenta.pedidos.map((p) => <DetallePedido key={p.id} p={p} extra={p.estado !== 'cancelado' && <><Anular p={p} /><Cancelar p={p} /></>} />)}
        </>
      )}
      <Formulario key={String(posto.activo)} boton={posto.activo ? 'Desactivar Posto' : 'Activar Posto'}
        guardar={() => enviar(`/admin/postos/${posto.id}`, { activo: !posto.activo }, 'PUT')} listo={cerrar}>
        <p className="tenue">{posto.activo ? 'Al desactivarlo, su QR deja de aceptar pedidos.' : 'Al activarlo, su QR vuelve a aceptar pedidos.'}</p>
      </Formulario>
    </Modal>
  );
}

function Cancelar({ p }: { p: Pedido }) {
  const [abierto, setAbierto] = useState(false);
  if (!abierto) return <button className="suave" onClick={() => setAbierto(true)}>Cancelar pedido…</button>;
  return (
    <Formulario boton={`Cancelar el pedido #${p.id}`} guardar={(f) => enviar(`/pedidos/${p.id}/cancelar`, { motivo: texto(f, 'motivo') })}>
      <label>Motivo (obligatorio; el stock se devuelve)<input name="motivo" required minLength={3} maxLength={300} /></label>
    </Formulario>
  );
}

// ---- Carta
function Carta() {
  const dinero = useDinero();
  const { data, error } = useQuery({ queryKey: ['carta'], queryFn: () => api<{ categorias: Categoria[]; productos: Producto[]; imagenesSinProducto: string[] }>('/admin/carta') });
  const insumos = useQuery({ queryKey: ['insumos'], queryFn: () => api<Insumo[]>('/admin/insumos') });
  const [prod, setProd] = useState<Producto | { nuevo: string } | null>(null);
  const [cat, setCat] = useState<Categoria | 'nueva' | null>(null);
  if (!data || !insumos.data) return <Aviso error={error ?? insumos.error} />;
  return (
    <section>
      <div className="acciones izquierda">
        <button disabled={!data.categorias.length} onClick={() => setProd({ nuevo: '' })}>Nuevo producto</button>
        <button className="suave" onClick={() => setCat('nueva')}>Nueva categoría</button>
      </div>
      <p className="tenue">La foto de cada producto es el archivo de la carpeta «productos img» que se llama igual que él (jpg, png o webp).</p>
      {data.imagenesSinProducto.length > 0 && (
        <div className="tarjeta">
          <b>Fotos sin producto</b>
          {data.imagenesSinProducto.map((n) => (
            <div className="fila renglon" key={n}><span className="llenar">{n}</span><button className="chico" disabled={!data.categorias.length} onClick={() => setProd({ nuevo: n })}>Agregar a la carta</button></div>
          ))}
        </div>
      )}
      {data.categorias.map((c) => (
        <div key={c.id}>
          <h2>{c.nombre} <span className="chip">{c.sector === 'cocina' ? 'Cocina' : 'Barra'}</span> <button className="suave chico" onClick={() => setCat(c)}>Editar</button></h2>
          {data.productos.filter((p) => p.categoriaId === c.id).map((p) => (
            <button key={p.id} className="tarjeta fila" onClick={() => setProd(p)}>
              {p.imagen && <img className="mini" src={p.imagen} alt="" loading="lazy" />}
              <b>{p.nombre}</b>{!p.activo && <span className="chip">Fuera de carta</span>}{p.agotado && <span className="chip rojo">Agotado</span>}
              <span className="llenar" />{dinero(p.precioCentavos)}
            </button>
          ))}
        </div>
      ))}
      {cat && (
        <Modal titulo="Categoría" cerrar={() => setCat(null)}>
          <Formulario listo={() => setCat(null)} guardar={(f) => {
            const d = { nombre: texto(f, 'nombre'), orden: Number(f.get('orden')), sector: texto(f, 'sector') };
            return cat === 'nueva' ? enviar('/admin/categorias', d) : enviar(`/admin/categorias/${cat.id}`, d, 'PUT');
          }}>
            <label>Nombre<input name="nombre" required maxLength={80} defaultValue={cat === 'nueva' ? '' : cat.nombre} /></label>
            <label>Orden en la carta<input name="orden" type="number" min={0} max={9999} required defaultValue={cat === 'nueva' ? data.categorias.length : cat.orden} /></label>
            <label>Se prepara en<select name="sector" defaultValue={cat === 'nueva' ? 'barra' : cat.sector}><option value="barra">Barra</option><option value="cocina">Cocina</option></select></label>
          </Formulario>
          {cat !== 'nueva' && !data.productos.some((p) => p.categoriaId === cat.id) && (
            <Formulario boton="Eliminar categoría vacía" listo={() => setCat(null)} guardar={() => api(`/admin/categorias/${cat.id}`, { method: 'DELETE' })}>{null}</Formulario>
          )}
        </Modal>
      )}
      {prod && <EditarProducto p={'nuevo' in prod ? null : prod} nombre={'nuevo' in prod ? prod.nuevo : ''} categorias={data.categorias} insumos={insumos.data} cerrar={() => setProd(null)} />}
    </section>
  );
}

function EditarProducto({ p, nombre, categorias, insumos, cerrar }: { p: Producto | null; nombre: string; categorias: Categoria[]; insumos: Insumo[]; cerrar: () => void }) {
  const [simple, setSimple] = useState(!p);
  const [receta, setReceta] = useState<Receta[]>(p?.receta ?? []);
  const poner = (k: number, r: Partial<Receta>) => setReceta(receta.map((x, i) => (i === k ? { ...x, ...r } : x)));
  const libres = insumos.filter((i) => !receta.some((r) => r.insumoId === i.id));
  return (
    <Modal titulo={p ? p.nombre : 'Nuevo producto'} cerrar={cerrar}>
      <Formulario listo={cerrar} guardar={(f) => {
        const d = {
          categoriaId: Number(f.get('categoriaId')), nombre: texto(f, 'nombre'), descripcion: texto(f, 'descripcion'),
          precioCentavos: Math.round(Number(f.get('precio')) * 100), activo: f.get('activo') === 'on', simple, receta: simple ? [] : receta,
        };
        return p ? enviar(`/admin/productos/${p.id}`, d, 'PUT') : enviar('/admin/productos', d);
      }}>
        <label>Nombre<input name="nombre" required maxLength={80} defaultValue={p?.nombre ?? nombre} /></label>
        <label>Categoría<select name="categoriaId" defaultValue={p?.categoriaId}>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
        <label>Descripción<input name="descripcion" maxLength={300} defaultValue={p?.descripcion} /></label>
        <label>Precio en guaraníes<input name="precio" type="number" min={0} max={10000000} step="1" required defaultValue={p ? p.precioCentavos / 100 : ''} /></label>
        <label><input type="checkbox" name="activo" defaultChecked={p?.activo ?? true} /> En la carta</label>
        {!p && <label><input type="checkbox" checked={simple} onChange={(e) => setSimple(e.target.checked)} /> Producto simple: crea su propio insumo y descuenta 1 por unidad</label>}
        {!simple && (
          <fieldset>
            <b>Receta (lo que descuenta cada unidad)</b>
            {receta.map((r, k) => {
              const i = insumos.find((x) => x.id === r.insumoId)!;
              return (
                <div className="fila renglon" key={r.insumoId}>
                  <span className="llenar">{i.nombre}</span>
                  <input type="number" min={0.001} step="0.001" required value={r.cantidad || ''} aria-label={`Cantidad de ${i.nombre}`}
                    onChange={(e) => poner(k, { cantidad: Number(e.target.value) })} />
                  <span>{i.unidad}</span>
                  <button type="button" className="suave chico" onClick={() => setReceta(receta.filter((_, x) => x !== k))}>Quitar</button>
                </div>
              );
            })}
            {libres.length > 0 && (
              <select value="" aria-label="Agregar insumo" onChange={(e) => setReceta([...receta, { insumoId: Number(e.target.value), cantidad: 1 }])}>
                <option value="" disabled>Agregar insumo…</option>
                {libres.map((i) => <option key={i.id} value={i.id}>{i.nombre}</option>)}
              </select>
            )}
          </fieldset>
        )}
      </Formulario>
    </Modal>
  );
}

// ---- Stock
function Stock() {
  const { data, error } = useQuery({ queryKey: ['insumos'], queryFn: () => api<Insumo[]>('/admin/insumos') });
  const [ver, setVer] = useState<number | 'nuevo' | null>(null);
  const abierto = data?.find((i) => i.id === ver);
  return (
    <section>
      <div className="acciones izquierda"><button onClick={() => setVer('nuevo')}>Nuevo insumo</button></div>
      <Aviso error={error} />
      {data?.map((i) => (
        <button className="tarjeta fila" key={i.id} onClick={() => setVer(i.id)}>
          <b>{i.nombre}</b>{i.cantidad <= i.minimo && <span className="chip rojo">Bajo mínimo</span>}
          <span className="llenar" />{num(i.cantidad)} {i.unidad} <span className="tenue">(mín. {num(i.minimo)})</span>
        </button>
      ))}
      {ver === 'nuevo' && <Modal titulo="Nuevo insumo" cerrar={() => setVer(null)}><FichaInsumo listo={() => setVer(null)} /></Modal>}
      {abierto && (
        <Modal titulo={`${abierto.nombre}: ${num(abierto.cantidad)} ${abierto.unidad}`} cerrar={() => setVer(null)}>
          <Mover i={abierto} />
          <Historial i={abierto} />
          <h2>Datos del insumo</h2>
          <FichaInsumo i={abierto} listo={() => setVer(null)} />
        </Modal>
      )}
    </section>
  );
}

function FichaInsumo({ i, listo }: { i?: Insumo; listo: () => void }) {
  return (
    <Formulario listo={listo} guardar={(f) => {
      const d = { nombre: texto(f, 'nombre'), unidad: texto(f, 'unidad'), minimo: Number(f.get('minimo')) };
      return i ? enviar(`/admin/insumos/${i.id}`, d, 'PUT') : enviar('/admin/insumos', d);
    }}>
      <label>Nombre<input name="nombre" required maxLength={80} defaultValue={i?.nombre} /></label>
      <label>Unidad (ml, g, unidad…)<input name="unidad" required maxLength={20} defaultValue={i?.unidad} /></label>
      <label>Mínimo<input name="minimo" type="number" min={0} step="0.001" required defaultValue={i?.minimo ?? 0} /></label>
    </Formulario>
  );
}

function Mover({ i }: { i: Insumo }) {
  const [tipo, setTipo] = useState('ingreso');
  const [vez, setVez] = useState(0);
  return (
    <Formulario key={vez} boton="Registrar" listo={() => setVez(vez + 1)}
      guardar={(f) => enviar(`/admin/insumos/${i.id}/movimientos`, { tipo, cantidad: Number(f.get('cantidad')), nota: texto(f, 'nota') })}>
      <label>Movimiento
        <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="ingreso">Ingreso (suma)</option><option value="merma">Merma (resta)</option><option value="ajuste">Ajuste (cantidad contada)</option>
        </select>
      </label>
      <label>{tipo === 'ajuste' ? 'Cantidad contada' : 'Cantidad'} ({i.unidad})<input name="cantidad" type="number" min={tipo === 'ajuste' ? 0 : 0.001} step="0.001" required /></label>
      <label>Nota<input name="nota" maxLength={200} /></label>
    </Formulario>
  );
}

function Historial({ i }: { i: Insumo }) {
  const { data, error } = useQuery({ queryKey: ['movimientos', i.id], queryFn: () => api<Movimiento[]>(`/admin/insumos/${i.id}/movimientos`) });
  return (
    <details>
      <summary>Historial (últimos 200)</summary>
      <Aviso error={error} />
      <div className="desplaza">
        <table>
          <thead><tr><th>Fecha</th><th>Tipo</th><th className="n">Cantidad</th><th>Detalle</th></tr></thead>
          <tbody>{data?.map((m) => (
            <tr key={m.id}>
              <td>{new Date(m.creadoEn).toLocaleDateString('es-PY')} {horaCorta(m.creadoEn)}</td><td>{m.tipo}</td><td className="n">{num(m.cantidad)}</td>
              <td>{[m.pedidoId && `Pedido #${m.pedidoId}`, m.usuario, m.nota].filter(Boolean).join(' · ')}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </details>
  );
}

// ---- Usuarios
const ROLES = { admin: 'Administrador', gerencia: 'Gerencia', mozo: 'Mozo', barra: 'Barra', cocina: 'Cocina', cajero: 'Cajero' };
function Usuarios() {
  const { data, error } = useQuery({ queryKey: ['usuarios'], queryFn: () => api<Persona[]>('/admin/usuarios') });
  const [ver, setVer] = useState<Persona | 'nuevo' | null>(null);
  const u = ver === 'nuevo' ? null : ver;
  return (
    <section>
      <div className="acciones izquierda"><button onClick={() => setVer('nuevo')}>Nuevo usuario</button></div>
      <Aviso error={error} />
      {data?.map((p) => (
        <button className="tarjeta fila" key={p.id} onClick={() => setVer(p)}>
          <b>{p.nombre}</b><span className="tenue">{p.usuario}</span>{!p.activo && <span className="chip rojo">Desactivado</span>}
          <span className="llenar" />{ROLES[p.rol]}
        </button>
      ))}
      {ver && (
        <Modal titulo={u ? u.nombre : 'Nuevo usuario'} cerrar={() => setVer(null)}>
          <Formulario listo={() => setVer(null)} guardar={(f) => {
            const d = { nombre: texto(f, 'nombre'), rol: texto(f, 'rol'), clave: texto(f, 'clave') || undefined };
            return u ? enviar(`/admin/usuarios/${u.id}`, { ...d, activo: f.get('activo') === 'on' }, 'PUT')
              : enviar('/admin/usuarios', { ...d, usuario: texto(f, 'usuario') });
          }}>
            {!u && <label>Usuario para ingresar<input name="usuario" required autoCapitalize="none" autoComplete="off" /></label>}
            <label>Nombre<input name="nombre" required maxLength={80} defaultValue={u?.nombre} /></label>
            <label>Rol<select name="rol" defaultValue={u?.rol ?? 'mozo'}>{Object.entries(ROLES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
            <label>{u ? 'Contraseña nueva (vacío: no cambia)' : 'Contraseña'}<input name="clave" type="password" minLength={8} required={!u} autoComplete="new-password" /></label>
            {u && <label><input type="checkbox" name="activo" defaultChecked={u.activo} /> Activo</label>}
          </Formulario>
        </Modal>
      )}
    </section>
  );
}

// ---- QR
function Qr() {
  const { nombreBar } = useConfig();
  const [rango, setRango] = useState({ desde: 1, hasta: 20 });
  const { data, error } = useQuery({ queryKey: ['qr', rango], queryFn: () => api<{ numero: number; svg: string }[]>(`/admin/qr?desde=${rango.desde}&hasta=${rango.hasta}`) });
  const postos = useQuery({ queryKey: ['postos'], queryFn: () => api<Posto[]>('/admin/postos') });
  const elegidos = postos.data?.filter((p) => p.numero >= rango.desde && p.numero <= rango.hasta).map((p) => p.id) ?? [];
  const [confirma, setConfirma] = useState(false);
  return (
    <section>
      <form className="fila no-imprime" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setRango({ desde: Number(f.get('desde')), hasta: Number(f.get('hasta')) });
      }}>
        <label>Desde<input name="desde" type="number" min={1} max={500} required defaultValue={rango.desde} /></label>
        <label>Hasta<input name="hasta" type="number" min={1} max={500} required defaultValue={rango.hasta} /></label>
        <button>Ver</button><button type="button" className="suave" onClick={() => print()}>Imprimir</button>
        <button type="button" className="suave" onClick={() => setConfirma(true)}>Regenerar…</button>
      </form>
      <Aviso error={error ?? postos.error} />
      <div className="hojas">
        {data?.map((q) => (
          <div className="qr" key={q.numero}>
            <header><img src={logo} alt={nombreBar} /><b>Posto {q.numero}</b></header>
            <div dangerouslySetInnerHTML={{ __html: q.svg }} />
            <small>Escaneá para pedir</small>
          </div>
        ))}
      </div>
      {confirma && (
        <Modal titulo="Regenerar QR" cerrar={() => setConfirma(false)}>
          <p>Los QR impresos de los Postos {rango.desde} a {rango.hasta} dejarán de funcionar y habrá que imprimirlos de nuevo.</p>
          <Formulario boton={`Regenerar ${elegidos.length} QR`} listo={() => setConfirma(false)} guardar={() => enviar('/admin/postos/regenerar', { ids: elegidos })}>{null}</Formulario>
        </Modal>
      )}
    </section>
  );
}

// ---- Configuracion
function Configuracion() {
  const { data, error } = useQuery({ queryKey: ['config'], queryFn: () => api<Config>('/config') });
  if (!data) return <Aviso error={error} />;
  const n = (nombre: keyof Config, etiqueta: string, min: number, max: number) =>
    <label>{etiqueta}<input name={nombre} type="number" min={min} max={max} required defaultValue={data[nombre]} /></label>;
  return (
    <section>
      <Formulario guardar={(f) => enviar('/admin/config', {
        nombreBar: texto(f, 'nombreBar'), moneda: texto(f, 'moneda'), minutosAmarillo: Number(f.get('minutosAmarillo')),
        minutosRojo: Number(f.get('minutosRojo')), horaJornada: Number(f.get('horaJornada')),
      }, 'PUT')}>
        <label>Nombre del bar<input name="nombreBar" required maxLength={80} defaultValue={data.nombreBar} /></label>
        <label>Símbolo de moneda<input name="moneda" required maxLength={5} defaultValue={data.moneda} /></label>
        {n('minutosAmarillo', 'Amarillo desde (minutos)', 1, 240)}
        {n('minutosRojo', 'Rojo después de (minutos)', 1, 480)}
        {n('horaJornada', 'Hora en que empieza la jornada (0 a 23)', 0, 23)}
      </Formulario>
      <h3>Respaldo</h3>
      <p className="tenue">Descarga todos los datos del bar (carta, stock, usuarios, pedidos, cobros y caja) en un archivo. Guardalo en un lugar seguro.</p>
      <a className="boton" href="/api/admin/respaldo" download>Descargar respaldo</a>
    </section>
  );
}
