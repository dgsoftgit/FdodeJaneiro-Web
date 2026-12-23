import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

export class ErrorApi extends Error {
  estado: number;
  codigo: string;
  datos: Record<string, unknown>;
  constructor(estado: number, codigo: string, mensaje: string, datos: Record<string, unknown> = {}) {
    super(mensaje);
    this.estado = estado;
    this.codigo = codigo;
    this.datos = datos;
  }
}

let desfase = 0;
/** Hora del servidor: el reloj de cada pantalla puede estar mal. */
export const ahora = () => Date.now() + desfase;

export async function api<T = unknown>(ruta: string, op: { method?: string; body?: unknown } = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${ruta}`, {
      method: op.method ?? (op.body === undefined ? 'GET' : 'POST'),
      ...(op.body === undefined ? {} : { body: JSON.stringify(op.body), headers: { 'content-type': 'application/json' } }),
    });
  } catch {
    throw new ErrorApi(0, 'sin_conexion', 'Sin conexión con el servidor.');
  }
  const hora = Number(r.headers.get('x-ahora'));
  if (hora) desfase = hora - Date.now();
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErrorApi(r.status, d.error ?? 'interno', d.mensaje ?? 'Error del servidor. Probá de nuevo.', d);
  return d as T;
}
export const enviar = <T = unknown>(ruta: string, body: unknown = {}, method = 'POST') => api<T>(ruta, { method, body });

const LATIDO_MS = 50_000;
const SIN_RESPUESTA_MS = 10_000;
const AGRUPAR_MS = 700;

/**
 * Refresca las consultas cuando el servidor avisa (WebSocket), y siempre al (re)conectar. `temas` debe ser constante.
 * Cada mensaje es solo el nombre del tema ("tickets", "carta"...). Un latido cada 50 s detecta conexiones muertas
 * (pasa mucho en los celulares con datos moviles).
 */
export function useAvisos(ruta: '/eventos' | '/cliente/eventos', temas: Record<string, string[]>) {
  const qc = useQueryClient();
  const [conectado, setConectado] = useState(true);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let espera: ReturnType<typeof setTimeout> | undefined;
    let latido: ReturnType<typeof setInterval> | undefined;
    let sinRespuesta: ReturnType<typeof setTimeout> | undefined;
    let vivo = true;
    const pendientes = new Set<string>();
    const todas = [...new Set(Object.values(temas).flat())];
    const refrescar = (claves: string[]) => claves.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    const parar = () => { clearInterval(latido); clearTimeout(sinRespuesta); };

    const abrir = () => {
      clearTimeout(espera);
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api${ruta}`;
      const este = new WebSocket(url);
      ws = este;
      este.onopen = () => {
        setConectado(true);
        refrescar(todas);
        latido = setInterval(() => {
          este.send('ping');
          sinRespuesta = setTimeout(() => este.close(), SIN_RESPUESTA_MS);
        }, LATIDO_MS);
      };
      este.onmessage = (e) => {
        if (e.data === 'pong') { clearTimeout(sinRespuesta); return; }
        const tema = String(e.data);
        const claves = temas[tema];
        if (!claves) return;
        if (ruta === '/eventos') {
          // Pantallas del personal: los avisos que llegan seguidos (hora pico) se juntan en una sola recarga.
          if (pendientes.has(tema)) return;
          pendientes.add(tema);
          setTimeout(() => { pendientes.delete(tema); if (vivo) refrescar(claves); }, AGRUPAR_MS);
          return;
        }
        // La carta cambia para todos los celulares a la vez: se reparte la recarga.
        const demora = tema === 'carta' ? Math.random() * 2000 : 0;
        setTimeout(() => vivo && refrescar(claves), demora);
      };
      este.onclose = () => {
        parar();
        if (!vivo || ws !== este) return;
        setConectado(false);
        // Rechazado (p. ej. sesion vencida) o se corto: el refresco muestra el motivo y se reintenta.
        // Espera distinta para cada uno: si se reinicia el servidor, 500 celulares no vuelven en el mismo instante.
        refrescar(todas);
        espera = setTimeout(abrir, 1000 + Math.random() * 3000);
      };
    };
    // Al volver a la pantalla (celular desbloqueado) se reconecta enseguida si hacia falta.
    const alVolver = () => {
      if (document.visibilityState === 'visible' && ws && ws.readyState === WebSocket.CLOSED) abrir();
    };
    document.addEventListener('visibilitychange', alVolver);
    abrir();
    return () => {
      vivo = false;
      parar();
      clearTimeout(espera);
      document.removeEventListener('visibilitychange', alVolver);
      ws?.close();
    };
  }, [ruta, qc]);
  return conectado;
}

export function useAhora(cadaMs = 1000) {
  const [t, setT] = useState(ahora);
  useEffect(() => {
    const i = setInterval(() => setT(ahora()), cadaMs);
    return () => clearInterval(i);
  }, [cadaMs]);
  return t;
}

export type Config = { nombreBar: string; moneda: string; minutosAmarillo: number; minutosRojo: number; horaJornada: number };
export const useConfig = () => useQuery({ queryKey: ['config'], queryFn: () => api<Config>('/config'), staleTime: Infinity }).data
  ?? { nombreBar: 'FdodeJaneiro', moneda: 'Gs.', minutosAmarillo: 5, minutosRojo: 10, horaJornada: 6 };

export function useDinero() {
  const { moneda } = useConfig();
  return (centavos: number) => `${moneda} ${(centavos / 100).toLocaleString('es-PY', { maximumFractionDigits: 0 })}`;
}

export const duracion = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const dos = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${dos(Math.floor(s / 60) % 60)}:${dos(s % 60)}` : `${dos(Math.floor(s / 60))}:${dos(s % 60)}`;
};
export const horaCorta = (f: string | number) => new Date(f).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hour12: false });

export function semaforo(ms: number, c: Config) {
  const m = ms / 60_000;
  return m < c.minutosAmarillo ? 'verde' : m <= c.minutosRojo ? 'amarillo' : 'rojo';
}

/** crypto.randomUUID no existe en paginas HTTP de la red local. */
export function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** `cantidad`: lo que se entrega y se cobra (sin las anuladas). */
export type Item = { id: number; nombre: string; cantidad: number; anuladas: number; nota: string; precioCentavos: number };
export type Ticket = { id: number; cuentaId: number; posto: number; creadoEn: string; items: Item[] };
export type Pedido = {
  id: number; estado: 'pendiente' | 'atendido' | 'cancelado'; creadoEn: string; atendidoEn: string | null;
  atendidoPor: string | null; motivoCancelacion: string | null; items: Item[];
};
export type Cuenta = { id: number; abiertaEn: string; total: number; pedidos: Pedido[] };
export type Usuario = { id: number; usuario: string; nombre: string; rol: 'admin' | 'gerencia' | 'mozo' | 'barra' | 'cocina' | 'cajero' };

/** 1 a 500 son mesas; 501 en adelante, Postos de mostrador (ventas en la barra, sin mesa). */
export const PRIMER_MOSTRADOR = 501;
export const nombrePosto = (n: number) => (n >= PRIMER_MOSTRADOR ? `Mostrador ${n - PRIMER_MOSTRADOR + 1}` : `Posto ${n}`);

/** Llamado abierto desde la mesa. `posto` viene solo en la lista del mozo. */
export type Llamado = { id: number; posto?: number; tipo: 'mozo' | 'cuenta'; formaPago: FormaPago | null; creadoEn: string };

export type FormaPago = 'efectivo' | 'debito' | 'credito' | 'transferencia' | 'qr';
export const FORMAS_PAGO: Record<FormaPago, string> = {
  efectivo: 'Efectivo', debito: 'Débito', credito: 'Crédito', transferencia: 'Transferencia', qr: 'QR',
};
