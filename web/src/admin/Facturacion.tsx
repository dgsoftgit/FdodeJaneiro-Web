import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enviar } from '../compartido/api.ts';
import { Aviso } from '../compartido/ui.tsx';

type Datos = {
  razonSocial: string; ruc: string; nombreFantasia: string; actividad: string; direccion: string; ciudad: string; telefono: string;
  timbrado: string; timbradoDesde: string | null; timbradoHasta: string | null; establecimiento: string; puntoExpedicion: string;
  numeroDesde: number | null; numeroHasta: number | null; proximoNumero: number | null; leyenda: string; actualizadoEn: string;
};
type Iva = '10' | '5' | 'exenta';
type Respuesta = { datos: Datos; faltan: string[]; categorias: { id: number; nombre: string; iva: Iva }[] };

const IVAS: Record<Iva, string> = { '10': 'IVA 10 %', '5': 'IVA 5 %', exenta: 'Exenta' };
const fechaPy = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '__/__/____');

export default function Facturacion() {
  const { data, error } = useQuery({ queryKey: ['facturacion'], queryFn: () => api<Respuesta>('/admin/facturacion') });
  if (!data) return <Aviso error={error} />;
  return (
    <section>
      <p className="tenue">
        Datos que van impresos en el ticket. Se pueden cargar de a poco, a medida que los entregue el contador.
        El ticket fiscal se va a poder emitir cuando esté todo lo obligatorio.
      </p>
      {data.faltan.length
        ? <p className="aviso">Falta cargar: {data.faltan.join(', ')}.</p>
        : <p className="chip atendido">Datos fiscales completos</p>}
      <div className="dos-columnas">
        <Formulario d={data.datos} />
        <div>
          <Vista d={data.datos} />
          <IvaCategorias cats={data.categorias} />
        </div>
      </div>
    </section>
  );
}

function Formulario({ d }: { d: Datos }) {
  const qc = useQueryClient();
  const [v, setV] = useState(d);
  const guardar = useMutation({
    mutationFn: () => enviar('/admin/facturacion', v, 'PUT'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['facturacion'] }),
  });
  const t = (k: keyof Datos, etiqueta: string, extra: Record<string, unknown> = {}) => (
    <label>{etiqueta}<input value={(v[k] as string | null) ?? ''} {...extra}
      onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>
  );
  const n = (k: 'numeroDesde' | 'numeroHasta' | 'proximoNumero', etiqueta: string) => (
    <label>{etiqueta}<input inputMode="numeric" value={v[k] ?? ''}
      onChange={(e) => { const s = e.target.value.replace(/\D/g, '').slice(0, 7); setV({ ...v, [k]: s ? Number(s) : null }); }} /></label>
  );
  const f = (k: 'timbradoDesde' | 'timbradoHasta', etiqueta: string) => (
    <label>{etiqueta}<input type="date" value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value || null })} /></label>
  );
  return (
    <form className="tarjeta" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
      <h3>Contribuyente</h3>
      {t('razonSocial', 'Razón social', { maxLength: 150 })}
      {t('ruc', 'RUC (con dígito verificador)', { placeholder: '80012345-6', maxLength: 10 })}
      {t('nombreFantasia', 'Nombre de fantasía', { maxLength: 100 })}
      {t('actividad', 'Actividad económica', { maxLength: 200 })}
      {t('direccion', 'Dirección', { maxLength: 200 })}
      {t('ciudad', 'Ciudad', { maxLength: 80 })}
      {t('telefono', 'Teléfono', { maxLength: 40 })}
      <h3>Timbrado</h3>
      {t('timbrado', 'Número de timbrado (8 números)', { inputMode: 'numeric', maxLength: 8 })}
      <div className="fila">{f('timbradoDesde', 'Vigente desde')}{f('timbradoHasta', 'Vigente hasta')}</div>
      <div className="fila">
        {t('establecimiento', 'Establecimiento', { placeholder: '001', inputMode: 'numeric', maxLength: 3 })}
        {t('puntoExpedicion', 'Punto de expedición', { placeholder: '001', inputMode: 'numeric', maxLength: 3 })}
      </div>
      <h3>Numeración autorizada</h3>
      <div className="fila">{n('numeroDesde', 'Desde el número')}{n('numeroHasta', 'Hasta el número')}</div>
      {n('proximoNumero', 'Próximo número a emitir')}
      <h3>Leyendas</h3>
      <label>Texto al pie del ticket<textarea rows={3} maxLength={500} value={v.leyenda} placeholder="Ej.: Original: cliente"
        onChange={(e) => setV({ ...v, leyenda: e.target.value })} /></label>
      <Aviso error={guardar.error} />
      <button disabled={guardar.isPending}>Guardar datos fiscales</button>
      {guardar.isSuccess && <span className="tenue"> Guardado.</span>}
    </form>
  );
}

/** Como se va a ver el encabezado del ticket con los datos guardados. */
function Vista({ d }: { d: Datos }) {
  const nro = `${d.establecimiento || '___'}-${d.puntoExpedicion || '___'}-${String(d.proximoNumero ?? 0).padStart(7, '0')}`;
  return (
    <div className="tarjeta">
      <h3>Vista previa del ticket</h3>
      <pre className="ticket-vista">{[
        d.nombreFantasia || '(nombre de fantasía)',
        d.razonSocial || '(razón social)',
        `RUC: ${d.ruc || '________-_'}`,
        d.actividad,
        [d.direccion, d.ciudad].filter(Boolean).join(' - ') || '(dirección)',
        d.telefono && `Tel.: ${d.telefono}`,
        '--------------------------------',
        `Timbrado N°: ${d.timbrado || '________'}`,
        `Vigencia: ${fechaPy(d.timbradoDesde)} al ${fechaPy(d.timbradoHasta)}`,
        `TICKET N° ${nro}`,
        '--------------------------------',
        '... productos, totales y IVA ...',
        '--------------------------------',
        d.leyenda,
      ].filter(Boolean).join('\n')}</pre>
      <p className="tenue">Así queda el encabezado. El diseño final del ticket se arma en la tarea 1.7.</p>
    </div>
  );
}

function IvaCategorias({ cats }: { cats: Respuesta['categorias'] }) {
  const qc = useQueryClient();
  const cambiar = useMutation({
    mutationFn: ({ id, iva }: { id: number; iva: Iva }) => enviar(`/admin/facturacion/iva/${id}`, { iva }, 'PUT'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['facturacion'] }),
  });
  return (
    <div className="tarjeta">
      <h3>IVA de cada categoría</h3>
      <p className="tenue">Por defecto todo es IVA 10 %. Confirmalo con el contador.</p>
      {cats.map((c) => (
        <div className="linea" key={c.id}>
          <span>{c.nombre}</span>
          <select value={c.iva} onChange={(e) => cambiar.mutate({ id: c.id, iva: e.target.value as Iva })}>
            {Object.entries(IVAS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
          </select>
        </div>
      ))}
      <Aviso error={cambiar.error} />
    </div>
  );
}
