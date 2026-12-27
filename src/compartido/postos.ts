// Lo usan la web y el servidor (el ticket impreso lleva el nombre del Posto).
/** 501 a 505, Postos de mostrador (ventas en la barra, sin mesa). */
export const PRIMER_MOSTRADOR = 501;
/** Postos con nombre propio. Para agregar otro, sumarlo tambien a `NUMEROS_POSTOS` en src/worker/db/seed.ts (hasta el 520). */
export const ESPECIALES: Record<number, string> = { 506: 'Mateo', 507: 'Grupo', 508: 'Invitado Especial' };
export const nombrePosto = (n: number) => ESPECIALES[n] ?? (n >= PRIMER_MOSTRADOR ? `Mostrador ${n - PRIMER_MOSTRADOR + 1}` : `Posto ${n}`);
