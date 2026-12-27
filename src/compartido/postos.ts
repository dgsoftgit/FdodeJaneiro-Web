// Lo usan la web y el servidor (el ticket impreso lleva el nombre del Posto).
/** 501 a 505, Postos de mostrador (ventas en la barra, sin mesa). */
export const PRIMER_MOSTRADOR = 501;
/** Postos con nombre propio. Para agregar otro, sumarlo tambien a `NUMEROS_POSTOS` en src/worker/db/seed.ts, con un numero fuera de los de las cajas (509 a 520). */
export const ESPECIALES: Record<number, string> = { 506: 'Mateo', 507: 'Grupo', 508: 'Invitado Especial' };
/** 509 a 520: el Posto propio de cada caja (509 = caja 1), para vender directo en la caja. Los crea `sembrar` y el alta de cajas. */
const ANTES_DE_CAJAS = 508;
export const MAX_CAJAS_CON_POSTO = 12;
export const postoDeCaja = (cajaId: number) => ANTES_DE_CAJAS + cajaId;
/** De que caja es el Posto; null si no es de ninguna. */
export const cajaDePosto = (n: number) => (n > ANTES_DE_CAJAS && n <= ANTES_DE_CAJAS + MAX_CAJAS_CON_POSTO ? n - ANTES_DE_CAJAS : null);
export const nombrePosto = (n: number) => ESPECIALES[n] ?? (cajaDePosto(n) ? `Posto Caja ${cajaDePosto(n)}` : n >= PRIMER_MOSTRADOR ? `Mostrador ${n - PRIMER_MOSTRADOR + 1}` : `Posto ${n}`);
