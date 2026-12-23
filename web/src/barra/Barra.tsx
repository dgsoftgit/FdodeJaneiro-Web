import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, duracion, horaCorta, nombrePosto, semaforo, useAhora, useAvisos, useConfig, type Ticket } from '../compartido/api.ts';
import { Aviso, Encabezado } from '../compartido/ui.tsx';

const ANCHO = 330;
const RENGLON = 28;
const LETRAS = 28;
const renglones = (t: Ticket) => 4 + t.items.reduce((n, i) =>
  n + Math.ceil((i.nombre.length + 4) / LETRAS) + (i.nota ? Math.ceil(i.nota.length / LETRAS) : 0), 0);

/** Reparte los tickets en columnas segun el alto que ocupan, sin cortar ninguno. */
function columnas(tickets: Ticket[], capacidad: number) {
  const cols: Ticket[][] = [];
  let usado = Infinity;
  for (const t of tickets) {
    const r = renglones(t);
    if (usado + r > capacidad) { cols.push([]); usado = 0; }
    cols.at(-1)!.push(t);
    usado += r;
  }
  return cols;
}

/** Pantalla fija de pedidos pendientes. La misma sirve para la barra y para la cocina: cada una ve solo lo suyo. */
export default function Barra({ sector = 'barra' }: { sector?: 'barra' | 'cocina' }) {
  const config = useConfig();
  const t = useAhora();
  const conectado = useAvisos('/eventos', { tickets: ['tickets'], config: ['config'] });
  const { data = [], error } = useQuery({ queryKey: ['tickets', sector], queryFn: () => api<Ticket[]>(`/tickets?sector=${sector}`), refetchInterval: 20_000 });
  const [pagina, setPagina] = useState(0);
  const [pantalla, setPantalla] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const f = () => setPantalla({ w: innerWidth, h: innerHeight });
    addEventListener('resize', f);
    const i = setInterval(() => setPagina((p) => p + 1), 10_000);
    return () => { removeEventListener('resize', f); clearInterval(i); };
  }, []);

  const cols = columnas(data, Math.max(8, Math.floor((pantalla.h - 90) / RENGLON)));
  const porPagina = Math.max(1, Math.floor(pantalla.w / ANCHO));
  const paginas = Math.max(1, Math.ceil(cols.length / porPagina));
  const actual = pagina % paginas;

  return (
    <div className="pantalla-barra">
      <Encabezado titulo={sector === 'cocina' ? 'Cocina' : 'Barra'} conectado={conectado}>
        <b className="total">{data.length} {data.length === 1 ? 'pendiente' : 'pendientes'}</b>
        {paginas > 1 && <span className="chip">Página {actual + 1} de {paginas}</span>}
        <span>{horaCorta(t)}</span>
        <button className="suave" onClick={() => document.documentElement.requestFullscreen?.()}>Pantalla completa</button>
      </Encabezado>
      <Aviso error={error} />
      {!data.length && !error && <p className="centro">Sin pedidos pendientes.</p>}
      <div className="columnas">
        {cols.slice(actual * porPagina, (actual + 1) * porPagina).map((col) => (
          <div key={col[0]!.id}>
            {col.map((k) => {
              const ms = t - Date.parse(k.creadoEn);
              return (
                <article className={`ticket ${semaforo(ms, config)}`} key={k.id}>
                  <header><b>{nombrePosto(k.posto)}</b><b className="crono">{duracion(ms)}</b></header>
                  <p className="tenue">#{k.id} · {horaCorta(k.creadoEn)}</p>
                  {k.items.map((i, n) => <div className="item" key={n}><b>{i.cantidad}</b> {i.nombre}{i.nota && <em>{i.nota}</em>}</div>)}
                </article>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
