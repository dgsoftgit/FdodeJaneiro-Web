import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enviar } from '../compartido/api.ts';
import { EstadoImpresion } from '../compartido/Cajas.tsx';
import { Aviso } from '../compartido/ui.tsx';

type CajaAdmin = { id: number; nombre: string; activa: boolean; pcId: number | null; impresora: string; tildes: boolean };
type Pc = { id: number; nombre: string; impresoras: string[]; instalada: boolean; conectada: boolean };
type Respuesta = { cajas: CajaAdmin[]; pcs: Pc[] };

const CLAVE = ['impresoras'];

/** Que impresora usa cada caja, y las PC que las manejan. */
export default function Impresoras() {
  // Tambien se refresca solo: que una PC se apague no genera aviso.
  const { data, error } = useQuery({ queryKey: CLAVE, queryFn: () => api<Respuesta>('/admin/impresoras'), refetchInterval: 15_000 });
  if (!data) return <Aviso error={error} />;
  return (
    <section>
      <div className="dos-columnas">
        <div>
          <h2>Cajas</h2>
          <p className="tenue">Elegí en qué impresora salen los tickets de cada caja.</p>
          {data.cajas.map((c) => <EditarCaja key={c.id} c={c} pcs={data.pcs} />)}
          <Agregar ruta="/admin/cajas" etiqueta="Nombre de la caja nueva" boton="Agregar caja" />
        </div>
        <div>
          <h2>Computadoras</h2>
          <p className="tenue">Agregá la PC de cada caja y descargá ahí el programa de impresión. Las impresoras aparecen solas en la lista.</p>
          {data.pcs.map((p) => <UnaPc key={p.id} p={p} />)}
          <Agregar ruta="/admin/pcs" etiqueta="Nombre de la PC nueva (ej.: PC Caja 1)" boton="Agregar computadora" />
          <details className="tarjeta">
            <summary>Cómo instalarlo en cada PC</summary>
            <ol>
              <li>En la PC de la caja, dejá la impresora instalada en Windows y probá que imprima.</li>
              <li>Entrá a esta pantalla <b>desde esa misma PC</b> y tocá «Descargar programa».</li>
              <li>Abrí el archivo. Si Windows avisa que protegió la PC, tocá «Más información» y «Ejecutar de todas formas».</li>
              <li>Queda una ventana minimizada: no la cierres. Se abre sola cada vez que se prende la PC.</li>
              <li>Volvé acá, elegí la impresora de la caja, guardá y tocá «Imprimir prueba».</li>
            </ol>
          </details>
        </div>
      </div>
    </section>
  );
}

function Agregar({ ruta, etiqueta, boton }: { ruta: string; etiqueta: string; boton: string }) {
  const qc = useQueryClient();
  const [nombre, setNombre] = useState('');
  const m = useMutation({ mutationFn: () => enviar(ruta, { nombre }), onSuccess: () => { setNombre(''); qc.invalidateQueries(); } });
  return (
    <form className="tarjeta" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <label>{etiqueta}<input required maxLength={40} value={nombre} onChange={(e) => setNombre(e.target.value)} /></label>
      <Aviso error={m.error} />
      <button className="suave" disabled={m.isPending}>{boton}</button>
    </form>
  );
}

function EditarCaja({ c, pcs }: { c: CajaAdmin; pcs: Pc[] }) {
  const qc = useQueryClient();
  // Solo lo que se cambio y todavia no se guardo: lo demas sigue al servidor.
  const [cambios, setCambios] = useState<Partial<CajaAdmin>>({});
  const v = { ...c, ...cambios };
  const sinGuardar = (Object.keys(cambios) as (keyof CajaAdmin)[]).some((k) => cambios[k] !== c[k]);
  const poner = (x: Partial<CajaAdmin>) => setCambios({ ...cambios, ...x });
  const guardar = useMutation({
    mutationFn: () => enviar(`/admin/cajas/${c.id}`, { nombre: v.nombre, activa: v.activa, pcId: v.pcId, impresora: v.impresora, tildes: v.tildes }, 'PUT'),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: CLAVE }); setCambios({}); qc.invalidateQueries({ queryKey: ['cajas'] }); },
  });
  const prueba = useMutation({
    mutationFn: async () => ({ ...(await enviar<{ id: number }>(`/admin/cajas/${c.id}/prueba`)), desde: Date.now() }),
  });
  const pc = pcs.find((p) => p.id === c.pcId);
  // Opcion = "id de la PC|impresora". Si la impresora elegida ya no figura en la PC, se muestra igual.
  const valor = v.pcId ? `${v.pcId}|${v.impresora}` : '';
  const falta = v.pcId && !pcs.find((p) => p.id === v.pcId)?.impresoras.includes(v.impresora);
  return (
    <form className="tarjeta" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <header>
        <b>{c.nombre}</b>
        {!c.activa ? <span className="chip rojo">Desactivada</span>
          : pc ? <span className={`chip ${pc.conectada ? 'atendido' : 'rojo'}`}>{pc.conectada ? 'Lista para imprimir' : 'PC sin conexión'}</span>
            : <span className="chip">Sin impresora</span>}
      </header>
      <label>Nombre<input required maxLength={40} value={v.nombre} onChange={(e) => poner({ nombre: e.target.value })} /></label>
      <label>Impresora<select value={valor} onChange={(e) => {
        const i = e.target.value.indexOf('|');
        poner(i < 0 ? { pcId: null, impresora: '' } : { pcId: Number(e.target.value.slice(0, i)), impresora: e.target.value.slice(i + 1) });
      }}>
        <option value="">No imprime</option>
        {falta && <option value={valor}>{v.impresora} (ya no figura en la PC)</option>}
        {pcs.filter((p) => p.impresoras.length).map((p) => (
          <optgroup key={p.id} label={p.nombre}>
            {p.impresoras.map((n) => <option key={n} value={`${p.id}|${n}`}>{n}</option>)}
          </optgroup>
        ))}
      </select></label>
      <label><input type="checkbox" checked={v.tildes} onChange={(e) => poner({ tildes: e.target.checked })} /> Imprimir con tildes</label>
      <label><input type="checkbox" checked={v.activa} onChange={(e) => poner({ activa: e.target.checked })} /> Caja en uso</label>
      <Aviso error={guardar.error ?? prueba.error} />
      <div className="acciones">
        <button disabled={!sinGuardar || guardar.isPending}>Guardar</button>
        <button type="button" className="suave" disabled={sinGuardar || !c.pcId || prueba.isPending} onClick={() => prueba.mutate()}>Imprimir prueba</button>
      </div>
      {prueba.data && !prueba.isPending && <EstadoImpresion key={prueba.data.id} {...prueba.data} />}
    </form>
  );
}

function UnaPc({ p }: { p: Pc }) {
  const qc = useQueryClient();
  const [quitar, setQuitar] = useState(false);
  const refrescar = () => qc.invalidateQueries({ queryKey: CLAVE });
  const bajar = useMutation({
    mutationFn: () => enviar<{ programa: string }>(`/admin/pcs/${p.id}/programa`),
    onSuccess: ({ programa }) => {
      const url = URL.createObjectURL(new Blob([programa], { type: 'application/octet-stream' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: 'impresora-fdodejaneiro.cmd' });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      refrescar();
    },
  });
  const borrar = useMutation({ mutationFn: () => api(`/admin/pcs/${p.id}`, { method: 'DELETE' }), onSuccess: refrescar });
  return (
    <div className="tarjeta">
      <header>
        <b>{p.nombre}</b>
        <span className={`chip ${p.conectada ? 'atendido' : p.instalada ? 'rojo' : ''}`}>{p.conectada ? 'Conectada' : p.instalada ? 'Sin conexión' : 'Falta instalar'}</span>
      </header>
      {p.impresoras.length > 0 && <p className="tenue">Impresoras: {p.impresoras.join(', ')}</p>}
      <Aviso error={bajar.error ?? borrar.error} />
      <div className="acciones">
        <button type="button" className="suave" disabled={bajar.isPending} onClick={() => bajar.mutate()}>Descargar programa</button>
        <button type="button" className={quitar ? 'peligro' : 'suave'} disabled={borrar.isPending} onClick={() => (quitar ? borrar.mutate() : setQuitar(true))}>
          {quitar ? 'Confirmar: quitar' : 'Quitar'}
        </button>
      </div>
      {p.instalada && <p className="tenue">Si lo descargás de nuevo, el anterior deja de funcionar: hay que abrir el nuevo en esa PC.</p>}
    </div>
  );
}
