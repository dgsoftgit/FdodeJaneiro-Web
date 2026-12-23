import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// PBKDF2-SHA256 con WebCrypto (100.000 vueltas: el maximo que acepta Workers).
const VUELTAS = 100_000;

async function derivar(clave: string, sal: Uint8Array, vueltas: number) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveBits']);
  return Buffer.from(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: vueltas }, k, 256));
}

/** Formato: pbkdf2$vueltas$sal$hash */
export async function hashClave(clave: string) {
  const sal = randomBytes(16);
  return `pbkdf2$${VUELTAS}$${sal.toString('base64url')}$${(await derivar(clave, sal, VUELTAS)).toString('base64url')}`;
}

export async function claveCorrecta(clave: string, guardado: string) {
  const [tipo, vueltas, sal, hash] = guardado.split('$');
  if (tipo !== 'pbkdf2' || !vueltas || !sal || !hash) return false;
  const a = await derivar(clave, Buffer.from(sal, 'base64url'), Number(vueltas));
  const b = Buffer.from(hash, 'base64url');
  return a.length === b.length && timingSafeEqual(a, b);
}

export const nuevoToken = () => randomBytes(16).toString('base64url');
/** Sincronico a proposito: no deja que otra operacion se intercale en medio de una transaccion. */
export const hashToken = (t: string) => createHash('sha256').update(t).digest('base64url');
