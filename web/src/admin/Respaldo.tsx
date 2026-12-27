import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { escrituras, MAX_ESCRITURAS, recortar, SISTEMA, type Respaldo } from '../../../src/compartido/respaldo.ts';
import { api, enviar, ErrorApi, horaCorta } from '../compartido/api.ts';
import { Aviso } from '../compartido/ui.tsx';

const DIA = 86_400_000;
const fechaHora = (f: string | number) => `${new Date(f).toLocaleDateString('es-PY')} ${horaCorta(f)}`;
const num = (n: number) => n.toLocaleString('es-PY');

export default function Respaldos() {
  const ultimo = useQuery({ queryKey: ['respaldo'], queryFn: () => api<{ ultimo: string | null }>('/respaldo/ultimo') });
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <h3>Respaldo</h3>
      <p className="tenue">Descarga todos los datos del bar (carta, stock, usuarios, pedidos, cobros y caja) en un archivo. Guardalo en un lugar seguro, fuera de esta PC.</p>
      {ultimo.data && <p>Último respaldo: <b>{ultimo.data.ultimo ? fechaHora(ultimo.data.ultimo) : 'sin registro'}</b></p>}
      <div className="acciones izquierda">
        <a className="boton" href="/api/admin/respaldo" download onClick={() => setTimeout(() => ultimo.refetch(), 3000)}>Descargar respaldo</a>
        {!abierto && <button type="button" className="suave" onClick={() => setAbierto(true)}>Restaurar un respaldo…</button>}
      </div>
      {abierto && <Restaurar cerrar={() => setAbierto(false)} />}
    </>
  );
}

async function leer(archivo: File): Promise<Respaldo> {
  let r: Respaldo;
  try { r = JSON.parse(await archivo.text()) as Respaldo; } catch { throw new Error('Ese archivo no es un respaldo de este sistema.'); }
  if (r?.sistema !== SISTEMA || !r.tablas) throw new Error('Ese archivo no es un respaldo de este sistema.');
  return r;
}

function Restaurar({ cerrar }: { cerrar: () => void }) {
  const costo = useQuery({ queryKey: ['costo-restaurar'], queryFn: () => api<{ pesos: Record<string, number>; borrar: number }>('/admin/restaurar/costo'), gcTime: 0 });
  const abrir = useMutation({ mutationFn: leer });
  return (
    <div className="tarjeta">
      <header><b>Restaurar un respaldo</b><button type="button" className="suave chico" onClick={cerrar}>Cancelar</button></header>
      <p className="aviso">Reemplaza todo lo que hay ahora en el sistema. Lo que pasó después de ese respaldo se pierde. Hacelo con el bar cerrado.</p>
      <label>Archivo del respaldo<input type="file" accept=".json,application/json" onChange={(e) => { const f = e.target.files?.[0]; if (f) abrir.mutate(f); }} /></label>
      <Aviso error={abrir.error ?? costo.error} />
      {abrir.data && costo.data && <Confirmar key={abrir.submittedAt} r={abrir.data} {...costo.data} />}
    </div>
  );
}

function Confirmar({ r, pesos, borrar }: { r: Respaldo; pesos: Record<string, number>; borrar: number }) {
  const creado = Date.parse(r.creado);
  // Solo las opciones que entran en lo que se puede escribir en un dia; la primera es la que mas trae.
  const [opciones] = useState(() => [
    { nombre: 'Todo', tablas: r.tablas },
    ...[180, 90, 30, 15, 7].map((d) => ({ nombre: `Los últimos ${d} días`, tablas: recortar(r.tablas, creado - d * DIA) })),
    { nombre: 'Nada: solo carta, stock, usuarios, configuración y lo que quedó abierto', tablas: recortar(r.tablas, Infinity) },
  ].filter((o) => borrar + escrituras(o.tablas, pesos) <= MAX_ESCRITURAS));
  const [cual, setCual] = useState(0);
  const [palabra, setPalabra] = useState('');
  const elegida = opciones[cual];
  const restaurar = useMutation({
    mutationFn: async () => {
      // Primero se guarda una copia de lo que hay ahora: si no se puede bajar, no se toca nada.
      const copia = await fetch('/api/admin/respaldo');
      if (!copia.ok) throw new ErrorApi(copia.status, 'sin_copia', 'No se pudo descargar la copia de los datos actuales. No se cambió nada.');
      const url = URL.createObjectURL(await copia.blob());
      Object.assign(document.createElement('a'), { href: url, download: `antes-de-restaurar-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json` }).click();
      await enviar('/admin/restaurar', { ...r, tablas: elegida!.tablas });
    },
    onSuccess: () => location.assign('/login'),
  });
  const n = (t: string) => num(r.tablas[t]?.length ?? 0);
  if (!elegida) return <p className="aviso">Este respaldo no se puede cargar en un solo día con el plan gratis: hay demasiados datos. Pedí ayuda antes de seguir.</p>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); restaurar.mutate(); }}>
      <p><b>Respaldo del {fechaHora(creado)}</b></p>
      <p>{n('productos')} productos, {n('insumos')} insumos, {n('usuarios')} usuarios, {n('pedidos')} pedidos y {n('turnos_caja')} turnos de caja.</p>
      <label>Historial de pedidos y cobros a cargar<select value={cual} onChange={(e) => setCual(Number(e.target.value))}>
        {opciones.map((o, i) => <option key={o.nombre} value={i}>{o.nombre} ({num(o.tablas.pedidos?.length ?? 0)} pedidos)</option>)}
      </select></label>
      {opciones[0]!.nombre !== 'Todo' && <p className="aviso">Todo el historial no entra en lo que el plan gratis deja escribir en un día. El archivo no cambia: lo que no se cargue sigue guardado ahí.</p>}
      <p className="tenue">
        Antes de reemplazar se descarga una copia de lo que hay ahora. Después todos tienen que volver a entrar, con los usuarios y
        contraseñas que había en ese respaldo. Si alguna caja deja de imprimir, descargá de nuevo su programa en Impresoras.
      </p>
      <label>Para confirmar, escribí RESTAURAR<input value={palabra} autoComplete="off" autoCapitalize="characters" onChange={(e) => setPalabra(e.target.value)} /></label>
      <Aviso error={restaurar.error} />
      <button className="grande peligro" disabled={restaurar.isPending || palabra.trim().toUpperCase() !== 'RESTAURAR'}>
        {restaurar.isPending ? 'Restaurando… no cierres esta página' : 'Reemplazar todo por este respaldo'}
      </button>
    </form>
  );
}
