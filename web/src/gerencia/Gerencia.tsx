import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ahora, api, duracion, FORMAS_PAGO, nombrePosto, type FormaPago, useAhora, useAvisos, useConfig, useDinero, type Ticket } from '../compartido/api.ts';
import { Aviso, Encabezado } from '../compartido/ui.tsx';

type Medida = { n: number; promedio: number | null; mediana: number | null; p90: number | null; dentro: number | null };
type Fila = Medida & { clave: string | number };
type Periodo = {
  objetivoMinutos: number; tiempos: Medida; ventas: number; pedidos: number; cancelados: number;
  porHora: Fila[]; porMozo: Fila[]; porPosto: Fila[];
  porJornada: { clave: string; n: number; ventas: number }[]; productos: { clave: string; unidades: number; ventas: number }[];
  porFormaPago: { clave: FormaPago; cuentas: number; monto: number }[];
};

const tiempo = (s: number | null) => (s === null ? '—' : duracion(s * 1000));
const pct = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('es-PY', { maximumFractionDigits: 0 })} %`);
const fecha = (ms: number) => {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-');
};
const Dato = ({ nombre, valor, nota }: { nombre: string; valor: string | number; nota?: string }) =>
  <div className="dato"><span className="tenue">{nombre}</span><b>{valor}</b>{nota && <span className="tenue">{nota}</span>}</div>;

/** Tabla con una barra de magnitud; el valor siempre esta escrito al lado. */
function Tabla({ titulo, columnas, filas }: { titulo: string; columnas: string[]; filas: { clave: string; barra: number; celdas: string[] }[] }) {
  const max = Math.max(1, ...filas.map((f) => f.barra));
  return (
    <section>
      <h2>{titulo}</h2>
      {!filas.length ? <p className="tenue">Sin datos en el período.</p> : (
        <div className="desplaza">
          <table>
            <thead><tr>{columnas.map((c, k) => <th key={c} className={k ? 'n' : ''}>{c}</th>)}<th>{columnas.includes('Ventas') ? 'Ventas' : 'Promedio'}</th></tr></thead>
            <tbody>{filas.map((f) => (
              <tr key={f.clave} title={`${f.clave}: ${f.celdas.join(' · ')}`}>
                <td>{f.clave}</td>{f.celdas.map((c, k) => <td className="n" key={k}>{c}</td>)}
                <td className="celda-barra" aria-hidden><i style={{ width: `${(100 * f.barra) / max}%` }} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function Gerencia() {
  const dinero = useDinero();
  const config = useConfig();
  const t = useAhora();
  const conectado = useAvisos('/eventos', { tickets: ['tickets'], config: ['config', 'periodo'] });
  const hoy = fecha(ahora() - config.horaJornada * 3600_000);
  const [elegido, setElegido] = useState<{ desde: string; hasta: string } | null>(null);
  const { desde, hasta } = elegido ?? { desde: hoy, hasta: hoy };
  const vivo = useQuery({ queryKey: ['tickets'], queryFn: () => api<Ticket[]>('/tickets') });
  const { data: p, error } = useQuery({
    queryKey: ['periodo', desde, hasta], queryFn: () => api<Periodo>(`/gerencia/periodo?desde=${desde}&hasta=${hasta}`),
    refetchInterval: 30_000, placeholderData: keepPreviousData,
  });
  const tickets = vivo.data ?? [];
  const vencidos = tickets.filter((k) => t - Date.parse(k.creadoEn) > config.minutosRojo * 60_000).length;
  const viejo = tickets[0];
  const haceDias = (n: number) => setElegido({ desde: fecha(Date.parse(`${hoy}T12:00`) - (n - 1) * 86_400_000), hasta: hoy });
  const deTiempos = (f: Fila, clave: string) => ({ clave, barra: f.promedio ?? 0, celdas: [String(f.n), tiempo(f.promedio), tiempo(f.mediana), tiempo(f.p90), pct(f.dentro)] });
  const colsTiempo = (c: string) => [c, 'Pedidos', 'Promedio', 'Mediana', 'p90', 'En objetivo'];

  return (
    <div className="ancho">
      <Encabezado titulo="Gerencia" conectado={conectado} />
      <main>
        <h2>En vivo</h2>
        <Aviso error={vivo.error} />
        <div className="datos">
          <Dato nombre="Pendientes" valor={vivo.data ? tickets.length : '—'} />
          <Dato nombre="Más antiguo" valor={viejo ? duracion(t - Date.parse(viejo.creadoEn)) : '—'} nota={viejo && nombrePosto(viejo.posto)} />
          <Dato nombre="Vencidos" valor={vivo.data ? `${vencidos ? '⚠ ' : ''}${vencidos}` : '—'} nota={`más de ${config.minutosRojo} min`} />
        </div>

        <h2>Por período</h2>
        <div className="fila filtros">
          <label>Desde<input type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setElegido({ desde: e.target.value, hasta })} /></label>
          <label>Hasta<input type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setElegido({ desde, hasta: e.target.value })} /></label>
          <button className="suave" onClick={() => setElegido(null)}>Hoy</button>
          <button className="suave" onClick={() => haceDias(7)}>7 días</button>
          <button className="suave" onClick={() => haceDias(30)}>30 días</button>
        </div>
        <p className="tenue">Cada jornada empieza a las {config.horaJornada} h. Tiempo: desde que el cliente pide hasta "Atendido". Los cancelados no cuentan.</p>
        <Aviso error={error} />
        {p && (
          <>
            <div className="datos">
              <Dato nombre="Tiempo promedio" valor={tiempo(p.tiempos.promedio)} nota={`${p.tiempos.n} atendidos`} />
              <Dato nombre="Mediana" valor={tiempo(p.tiempos.mediana)} nota="la mitad tardó menos" />
              <Dato nombre="p90" valor={tiempo(p.tiempos.p90)} nota="9 de cada 10 tardaron menos" />
              <Dato nombre="En objetivo" valor={pct(p.tiempos.dentro)} nota={`hasta ${p.objetivoMinutos} min`} />
              <Dato nombre="Ventas" valor={dinero(p.ventas)} nota={`${p.pedidos} pedidos`} />
              <Dato nombre="Cancelados" valor={p.cancelados} />
            </div>
            <Tabla titulo="Tiempo por hora del pedido" columnas={colsTiempo('Hora')} filas={p.porHora.map((f) => deTiempos(f, `${f.clave} h`))} />
            <Tabla titulo="Tiempo por mozo que atendió" columnas={colsTiempo('Mozo')} filas={p.porMozo.map((f) => deTiempos(f, String(f.clave)))} />
            <Tabla titulo="Los 20 Postos con más demora" columnas={colsTiempo('Posto')} filas={p.porPosto.map((f) => deTiempos(f, nombrePosto(Number(f.clave))))} />
            <Tabla titulo="Cobrado por forma de pago" columnas={['Forma', 'Cuentas', 'Cobrado']}
              filas={p.porFormaPago.map((x) => ({ clave: FORMAS_PAGO[x.clave], barra: x.monto, celdas: [String(x.cuentas), dinero(x.monto)] }))} />
            <Tabla titulo="Ventas por jornada" columnas={['Jornada', 'Pedidos', 'Ventas']}
              filas={p.porJornada.map((j) => ({ clave: j.clave.split('-').reverse().join('/'), barra: j.ventas, celdas: [String(j.n), dinero(j.ventas)] }))} />
            <Tabla titulo="Productos" columnas={['Producto', 'Unidades', 'Ventas']}
              filas={p.productos.map((x) => ({ clave: x.clave, barra: x.ventas, celdas: [String(x.unidades), dinero(x.ventas)] }))} />
          </>
        )}
      </main>
    </div>
  );
}
