/** Letra normal en papel de 80 mm: 48 letras por renglon. */
export const ANCHO = 48;

// Letras con tilde en la pagina de codigos 850, la que traen casi todas las impresoras de tickets.
const CP850: Record<string, number> = {
  á: 0xa0, é: 0x82, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ü: 0x81, Ü: 0x9a, Á: 0xb5, É: 0x90, Í: 0xd6, Ó: 0xe0, Ú: 0xe9,
  ç: 0x87, Ç: 0x80, ã: 0xc6, Ã: 0xc7, õ: 0xe4, Õ: 0xe5, â: 0x83, ê: 0x88, ô: 0x93, à: 0x85, ä: 0x84, ö: 0x94, '¿': 0xa8, '¡': 0xad, '°': 0xf8, º: 0xa7, ª: 0xa6,
};
const PARECIDAS: Record<string, string> = { '’': "'", '‘': "'", '´': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '×': 'x' };

/** Arma un ticket en ESC/POS, el lenguaje de las impresoras termicas. */
export class Ticket {
  private b: number[] = [];
  private tildes: boolean;
  constructor(tildes = true) {
    this.tildes = tildes;
    // Reiniciar, salir del modo chino (viene prendido en muchas impresoras) y elegir la pagina de codigos 850.
    this.b.push(0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x74, 2);
  }

  private escribir(t: string) {
    for (const l of t.normalize('NFC').replace(/[’‘´“”–—…×]/g, (x) => PARECIDAS[x]!)) {
      const c = l.charCodeAt(0);
      if (c >= 0x20 && c < 0x7f) this.b.push(c);
      else if (this.tildes && CP850[l]) this.b.push(CP850[l]);
      else {
        const base = l.normalize('NFD').charCodeAt(0);
        this.b.push(base >= 0x20 && base < 0x7f ? base : 0x3f);
      }
    }
  }

  /** Un texto, en los renglones que haga falta. `grande`: doble ancho y alto (24 letras por renglon). */
  texto(t: string, op: { centro?: boolean; grande?: boolean; negrita?: boolean } = {}) {
    this.b.push(0x1b, 0x61, op.centro ? 1 : 0, 0x1d, 0x21, op.grande ? 0x11 : 0, 0x1b, 0x45, op.negrita ? 1 : 0);
    for (const r of renglones(t, op.grande ? ANCHO / 2 : ANCHO)) { this.escribir(r); this.b.push(0x0a); }
    this.b.push(0x1d, 0x21, 0, 0x1b, 0x45, 0, 0x1b, 0x61, 0);
    return this;
  }

  /** Texto a la izquierda e importe a la derecha, en el ultimo renglon del texto. */
  importe(izq: string, der: string, op: { grande?: boolean; negrita?: boolean } = {}) {
    const ancho = op.grande ? ANCHO / 2 : ANCHO;
    const rs = renglones(izq, ancho - der.length - 1);
    const ultimo = rs.pop() ?? '';
    return this.texto([...rs, ultimo + ' '.repeat(Math.max(1, ancho - ultimo.length - der.length)) + der].join('\n'), op);
  }

  linea() { return this.texto('-'.repeat(ANCHO)); }

  /** Avanza el papel, corta y devuelve los bytes en base64. */
  cortar() {
    this.b.push(0x0a, 0x1d, 0x56, 0x42, 0x03);
    return Buffer.from(this.b).toString('base64');
  }
}

/** Parte el texto por palabras; una palabra mas larga que el renglon se corta. */
export function renglones(t: string, ancho: number) {
  return t.split('\n').flatMap((parrafo) => {
    if (parrafo.length <= ancho) return [parrafo];
    const salida: string[] = [];
    let r = '';
    for (let p of parrafo.split(' ')) {
      if (r && r.length + 1 + p.length > ancho) { salida.push(r); r = ''; }
      while (p.length > ancho) { salida.push(p.slice(0, ancho)); p = p.slice(ancho); }
      r = r ? `${r} ${p}` : p;
    }
    if (r) salida.push(r);
    return salida;
  });
}

const miles = (centavos: number) => String(Math.round(centavos / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
/** Fecha y hora del bar (el servidor trabaja en UTC). */
const fechaHora = (huso: number) => {
  const [f, h] = new Date(Date.now() + huso * 3600_000).toISOString().split('T') as [string, string];
  return `${f.split('-').reverse().join('/')} ${h.slice(0, 5)}`;
};

type Bar = { nombreBar: string; moneda: string; husoHorario: number };
export type Renglon = { nombre: string; cantidad: number; precioCentavos: number };

export function ticketCuenta(bar: Bar, d: { posto: string; cuentaId: number; por: string; items: Renglon[]; total: number }, tildes: boolean) {
  const t = new Ticket(tildes);
  t.texto(bar.nombreBar, { centro: true, grande: true }).texto('CUENTA', { centro: true, negrita: true });
  t.texto(d.posto, { centro: true, grande: true });
  t.importe(fechaHora(bar.husoHorario), `N. ${d.cuentaId}`).texto(`Pedida por: ${d.por}`).linea();
  // Lo mismo pedido en varias veces sale en un solo renglon.
  const juntos = new Map<string, Renglon>();
  for (const i of d.items) {
    const k = `${i.precioCentavos}|${i.nombre}`;
    juntos.set(k, { ...i, cantidad: i.cantidad + (juntos.get(k)?.cantidad ?? 0) });
  }
  for (const i of juntos.values()) {
    t.importe(`${i.cantidad} x ${i.nombre}`, miles(i.precioCentavos * i.cantidad));
    if (i.cantidad > 1) t.texto(`    (${miles(i.precioCentavos)} c/u)`);
  }
  t.linea().importe('TOTAL', `${bar.moneda} ${miles(d.total)}`, { grande: true, negrita: true });
  return t.texto('\nNo válido como factura', { centro: true }).texto('¡Gracias por su visita!', { centro: true }).cortar();
}

export function ticketPrueba(bar: Bar, d: { caja: string; pc: string; impresora: string }, tildes: boolean) {
  return new Ticket(tildes).texto(bar.nombreBar, { centro: true, grande: true }).texto('PRUEBA DE IMPRESORA', { centro: true, negrita: true })
    .texto(d.caja, { centro: true, grande: true }).texto(fechaHora(bar.husoHorario)).texto(`PC: ${d.pc}`).texto(`Impresora: ${d.impresora}`)
    .linea().texto('Tildes: á é í ó ú ñ Ñ ü').texto('Si esas letras salen mal, apagá "Imprimir con tildes" en Administración, Impresoras.')
    .linea().importe('El importe tiene que quedar a la derecha', '25.000').cortar();
}
