import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ahora, api, cajaDePosto, enviar, FORMAS_PAGO, horaCorta, nombrePosto, postoDeCaja, useAvisos, useDinero, type FormaPago } from '../compartido/api.ts';
import { Atencion, deOtraCaja, PostoCaja, useCuentas, useTickets, type Cobrando, type Vista } from '../compartido/Atencion.tsx';
import { ElegirCaja, useCajas, type CajaResumen } from '../compartido/Cajas.tsx';
import { aCentavos, soloNumeros } from '../compartido/Pago.tsx';
import { Aviso, Encabezado, Modal, useYo } from '../compartido/ui.tsx';
import { Correcciones, CorregirCobro, type Correccion } from './Corregir.tsx';

type Retiro = { id: number; monto: number; motivo: string; creadoEn: string; por: string };
type PorForma = { forma: FormaPago; cuentas: number; monto: number };
type Abierta = {
  id: number; abiertoEn: string; abiertoPor: string; fondo: number; cuentas: number;
  totalRetiros: number; retiros: Retiro[]; correcciones: Correccion[]; otrasFormas: PorForma[];
};
type Turno = {
  id: number; caja: string; abiertoEn: string; cerradoEn: string; abiertoPor: string; cerradoPor: string; nota: string;
  fondo: number; efectivoCobrado: number; totalRetiros: number; esperado: number; contado: number; diferencia: number;
  totalCobrado: number; porForma: PorForma[]; retiros: Retiro[]; correcciones: Correccion[];
};

const fechaHora = (iso: string) => `${new Date(iso).toLocaleDateString('es-PY')} ${horaCorta(iso)}`;

/** El cajero atiende y cobra los Postos ademas de manejar la caja; el admin solo ve la caja. */
export default function Caja() {
  const conectado = useAvisos({ caja: ['caja', 'cajas', 'turnos', 'respaldo'], tickets: ['caja', 'tickets', 'cuentas', 'cuenta'], config: ['config'] });
  const esCajero = useYo().data?.usuario?.rol === 'cajero';
  return (
    <div className="movil">
      <Encabezado titulo="Caja" conectado={conectado} />
      {esCajero ? <CajaYPostos /> : <main><Turnos /></main>}
    </div>
  );
}

function CajaYPostos() {
  const tickets = useTickets();
  const cuentas = useCuentas();
  const { cajas, caja } = useCajas();
  const [elegida, setVista] = useState<Vista | 'caja' | null>(null);
  const [cobro, setCobro] = useState<Cobrando | null>(null);
  // Con la caja cerrada (o sin elegir cual es) no se puede cobrar: se empieza por ahi.
  // Se decide una sola vez al entrar: despues la pantalla cambia solo si se toca un boton.
  if (cajas && !elegida) setVista(caja?.abierta ? 'pendientes' : 'caja');
  const vista = elegida ?? 'pendientes';
  const deAca = <T extends { posto: number }>(l: T[] | undefined) => (l ?? []).filter((x) => !deOtraCaja(x.posto, caja?.id)).length;
  const boton = (v: Vista | 'caja', texto: string) =>
    <button className={vista === v ? '' : 'suave'} onClick={() => setVista(v)}>{texto}</button>;
  return (
    <>
      <main>
        {vista === 'caja' ? <Turnos /> : (
          <>
            {cajas && !caja?.abierta && <p className="aviso">{caja ? `${caja.nombre} está cerrada` : 'Falta elegir la caja'}: abrila en «Caja» para poder cobrar.</p>}
            <Atencion vista={vista} esMozo={false} cobro={cobro} setCobro={setCobro} />
          </>
        )}
      </main>
      <nav className="pie">
        {boton('pendientes', `Pendientes (${deAca(tickets.data)})`)}
        {boton('cuentas', `Cuentas (${deAca(cuentas.data)})`)}
        {boton('caja', caja?.nombre ?? 'Caja')}
      </nav>
    </>
  );
}

/** Abrir y cerrar la caja, retiros y ultimos cierres. */
function Turnos() {
  const { cajas, caja, error } = useCajas();
  const esCajero = useYo().data?.usuario?.rol === 'cajero';
  const turnos = useQuery({ queryKey: ['turnos'], queryFn: () => api<Turno[]>('/caja/turnos') });
  const [resultado, setResultado] = useState<Turno | null>(null);
  const [ver, setVer] = useState<Turno | null>(null);
  const dinero = useDinero();
  return (
    <>
        <Aviso error={error ?? turnos.error} />
        <ElegirCaja titulo="¿Qué caja es esta?" />
        {cajas && !caja && <p className="aviso">Elegí la caja. Queda guardada en este aparato.</p>}
        {caja && esCajero && cajaDePosto(postoDeCaja(caja.id)) && <PostoCaja key={`posto-${caja.id}`} posto={postoDeCaja(caja.id)} abierta={caja.abierta} />}
        {resultado && resultado.caja === caja?.nombre && <Arqueo t={resultado} />}
        {caja && !caja.abierta && <AvisoRespaldo />}
        {caja && <UnaCaja key={caja.id} caja={caja} resultado={setResultado} />}
        {!!turnos.data?.length && (
          <section>
            <h2>Últimos cierres</h2>
            {turnos.data.map((t) => (
              <button key={t.id} className="tarjeta fila" onClick={() => setVer(t)}>
                <span><b>{t.caja}</b> · {fechaHora(t.cerradoEn)}<br /><span className="tenue">Cobrado {dinero(t.totalCobrado)}</span></span>
                <span className="llenar" />
                <Diferencia d={t.diferencia} />
              </button>
            ))}
          </section>
        )}
      {ver && <Modal titulo={`${ver.caja} · Cierre del ${fechaHora(ver.cerradoEn)}`} cerrar={() => setVer(null)}><Arqueo t={ver} /></Modal>}
    </>
  );
}

/** Con la caja cerrada, avisa si hace un dia o mas que no se descarga un respaldo. */
function AvisoRespaldo() {
  const esAdmin = useYo().data?.usuario?.rol === 'admin';
  const { data, refetch } = useQuery({ queryKey: ['respaldo'], queryFn: () => api<{ ultimo: string | null }>('/respaldo/ultimo') });
  if (!data) return null;
  const dias = data.ultimo ? Math.floor((ahora() - Date.parse(data.ultimo)) / 86_400_000) : null;
  if (dias === 0) return null;
  return (
    <div className="aviso" role="status">
      <b>{dias === null ? 'No hay registro de ningún respaldo descargado.' : dias === 1 ? 'Hace 1 día que no se descarga un respaldo.' : `Hace ${dias} días que no se descarga un respaldo.`}</b>
      {esAdmin
        ? <p><a className="boton" href="/api/admin/respaldo" download onClick={() => setTimeout(() => refetch(), 3000)}>Descargar respaldo</a></p>
        : <p>Avisale al encargado: se descarga en Administración, Configuración.</p>}
    </div>
  );
}

function UnaCaja({ caja, resultado }: { caja: CajaResumen; resultado: (t: Turno | null) => void }) {
  const { data, error } = useQuery({ queryKey: ['caja', caja.id], queryFn: () => api<{ abierto: Abierta | null }>(`/caja?caja=${caja.id}`) });
  if (!data) return <Aviso error={error} />;
  return data.abierto ? <Abierta caja={caja} a={data.abierto} cerrada={resultado} /> : <Abrir caja={caja} listo={() => resultado(null)} />;
}

function Diferencia({ d }: { d: number }) {
  const dinero = useDinero();
  if (d === 0) return <span className="chip atendido">Cuadra</span>;
  return <span className={`chip ${d < 0 ? 'rojo' : 'pendiente'}`}>{d < 0 ? `Falta ${dinero(-d)}` : `Sobra ${dinero(d)}`}</span>;
}

function Abrir({ caja, listo }: { caja: CajaResumen; listo: () => void }) {
  const qc = useQueryClient();
  const [fondo, setFondo] = useState('');
  const abrir = useMutation({
    mutationFn: () => enviar('/caja/abrir', { cajaId: caja.id, fondo: aCentavos(fondo) }),
    onSuccess: () => { setFondo(''); listo(); },
    onSettled: () => qc.invalidateQueries(),
  });
  return (
    <form className="tarjeta" onSubmit={(e) => { e.preventDefault(); abrir.mutate(); }}>
      <h2>{caja.nombre} está cerrada</h2>
      <p className="tenue">Mientras esté cerrada, nadie puede cobrar en esta caja.</p>
      <label>Fondo inicial en efectivo (Gs.)<input inputMode="numeric" required value={fondo} placeholder="0"
        onChange={(e) => setFondo(soloNumeros(e.target.value))} /></label>
      <Aviso error={abrir.error} />
      <button className="grande" disabled={abrir.isPending || fondo === ''}>Abrir {caja.nombre}</button>
    </form>
  );
}

function Abierta({ caja, a, cerrada }: { caja: CajaResumen; a: Abierta; cerrada: (t: Turno) => void }) {
  const dinero = useDinero();
  const qc = useQueryClient();
  const [monto, setMonto] = useState('');
  const [motivo, setMotivo] = useState('');
  const [contado, setContado] = useState('');
  const [nota, setNota] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const [corregir, setCorregir] = useState(false);
  const cuentas = useCuentas();
  const sinCobrar = (cuentas.data ?? []).filter((c) => !deOtraCaja(c.posto, caja.id) && (c.total > 0 || c.pendientes > 0));
  // Antes de confirmar se vuelve a pedir la lista: el aviso tiene que ser el del momento.
  const revisar = useMutation({ mutationFn: () => cuentas.refetch({ throwOnError: true }), onSuccess: () => setConfirmar(true) });
  const retiro = useMutation({
    mutationFn: () => enviar('/caja/retiros', { cajaId: caja.id, monto: aCentavos(monto), motivo }),
    onSuccess: () => { setMonto(''); setMotivo(''); },
    onSettled: () => qc.invalidateQueries(),
  });
  const cerrar = useMutation({
    mutationFn: () => enviar<Turno>('/caja/cerrar', { cajaId: caja.id, contado: aCentavos(contado), nota }),
    onSuccess: (t) => { cerrada(t); setContado(''); setNota(''); setConfirmar(false); },
    onSettled: () => qc.invalidateQueries(),
  });
  return (
    <>
      <section className="tarjeta">
        <header><h2>{caja.nombre}</h2><span className="chip atendido">Abierta</span></header>
        <p className="tenue">Desde {fechaHora(a.abiertoEn)} · abrió {a.abiertoPor}</p>
        <div className="datos">
          <div className="dato"><span className="tenue">Fondo inicial</span><b>{dinero(a.fondo)}</b></div>
          <div className="dato"><span className="tenue">Cuentas cobradas</span><b>{a.cuentas}</b></div>
          <div className="dato"><span className="tenue">Retiros</span><b>{dinero(a.totalRetiros)}</b></div>
        </div>
        {a.otrasFormas.length > 0 && (
          <>
            <b>Cobrado sin efectivo</b>
            {a.otrasFormas.map((f) => <div className="linea" key={f.forma}><span>{FORMAS_PAGO[f.forma]}</span><span>{dinero(f.monto)}</span></div>)}
          </>
        )}
        <p className="tenue">El efectivo se muestra al cerrar, después de contarlo.</p>
        <Correcciones lista={a.correcciones} />
        <button className="suave" onClick={() => setCorregir(true)}>Corregir un cobro…</button>
        {corregir && <CorregirCobro cajaId={caja.id} cerrar={() => setCorregir(false)} />}
      </section>

      <form className="tarjeta" onSubmit={(e) => { e.preventDefault(); retiro.mutate(); }}>
        <b>Retiro de efectivo</b>
        {a.retiros.map((r) => (
          <div className="linea" key={r.id}><span>{horaCorta(r.creadoEn)} · {r.motivo} <span className="tenue">({r.por})</span></span><span>{dinero(r.monto)}</span></div>
        ))}
        <label>Monto (Gs.)<input inputMode="numeric" required value={monto} onChange={(e) => setMonto(soloNumeros(e.target.value))} /></label>
        <label>Motivo (obligatorio)<input required minLength={3} maxLength={300} value={motivo} placeholder="Ej.: pago de hielo al proveedor"
          onChange={(e) => setMotivo(e.target.value)} /></label>
        <Aviso error={retiro.error} />
        <button className="suave" disabled={retiro.isPending || !aCentavos(monto)}>Registrar retiro</button>
      </form>

      <form className="tarjeta" onSubmit={(e) => { e.preventDefault(); if (confirmar) cerrar.mutate(); else revisar.mutate(); }}>
        <b>Cerrar {caja.nombre}</b>
        <p className="tenue">Contá todo el efectivo de la caja (incluido el fondo) y anotá el total.</p>
        <label>Efectivo contado (Gs.)<input inputMode="numeric" required value={contado}
          onChange={(e) => { setContado(soloNumeros(e.target.value)); setConfirmar(false); }} /></label>
        <label>Nota (opcional)<input maxLength={300} value={nota} onChange={(e) => setNota(e.target.value)} /></label>
        {confirmar && sinCobrar.length > 0 && (
          <div className="aviso" role="alert">
            <b>{sinCobrar.length === 1 ? 'Queda 1 cuenta sin cobrar' : `Quedan ${sinCobrar.length} cuentas sin cobrar`}: {dinero(sinCobrar.reduce((s, c) => s + c.total, 0))}</b>
            {sinCobrar.map((c) => (
              <div className="linea" key={c.id}>
                <span>{nombrePosto(c.posto)}{c.pendientes > 0 && ` (${c.pendientes} sin entregar)`}</span><span>{dinero(c.total)}</span>
              </div>
            ))}
            <p>Si cerrás igual, no se pierden: se cobran en otra caja abierta, o cuando se vuelva a abrir una.
              {sinCobrar.some((c) => cajaDePosto(c.posto)) && ` La de ${nombrePosto(postoDeCaja(caja.id))} solo se ve en ${caja.nombre}.`}</p>
          </div>
        )}
        <Aviso error={revisar.error ?? cerrar.error} />
        <button className={confirmar ? 'grande peligro' : 'grande'} disabled={revisar.isPending || cerrar.isPending || contado === ''}>
          {confirmar ? `${sinCobrar.length ? 'Cerrar igual' : 'Confirmar cierre'} con ${dinero(aCentavos(contado))}` : `Cerrar ${caja.nombre}`}
        </button>
      </form>
    </>
  );
}

/** Resultado de un cierre: lo esperado, lo contado y la diferencia, con el detalle. */
function Arqueo({ t }: { t: Turno }) {
  const dinero = useDinero();
  return (
    <section className="tarjeta">
      <header><h2>Arqueo · {t.caja}</h2><Diferencia d={t.diferencia} /></header>
      <p className="tenue">{fechaHora(t.abiertoEn)} a {fechaHora(t.cerradoEn)} · abrió {t.abiertoPor}, cerró {t.cerradoPor}</p>
      <div className="linea"><span>Fondo inicial</span><span>{dinero(t.fondo)}</span></div>
      <div className="linea"><span>+ Cobrado en efectivo</span><span>{dinero(t.efectivoCobrado)}</span></div>
      <div className="linea"><span>− Retiros</span><span>{dinero(t.totalRetiros)}</span></div>
      <div className="linea"><b>Debía haber</b><b>{dinero(t.esperado)}</b></div>
      <div className="linea"><b>Contado</b><b>{dinero(t.contado)}</b></div>
      <div className="linea"><b>Diferencia</b><b className={t.diferencia < 0 ? 'rojo-texto' : ''}>{dinero(t.diferencia)}</b></div>
      {t.nota && <p className="tenue">Nota: {t.nota}</p>}
      <h3>Cobrado en el turno: {dinero(t.totalCobrado)}</h3>
      {t.porForma.map((f) => (
        <div className="linea" key={f.forma}><span>{FORMAS_PAGO[f.forma]} <span className="tenue">({f.cuentas} cuenta{f.cuentas === 1 ? '' : 's'})</span></span><span>{dinero(f.monto)}</span></div>
      ))}
      {t.retiros.length > 0 && <h3>Retiros</h3>}
      {t.retiros.map((r) => (
        <div className="linea" key={r.id}><span>{horaCorta(r.creadoEn)} · {r.motivo} <span className="tenue">({r.por})</span></span><span>{dinero(r.monto)}</span></div>
      ))}
      <Correcciones lista={t.correcciones} />
    </section>
  );
}
