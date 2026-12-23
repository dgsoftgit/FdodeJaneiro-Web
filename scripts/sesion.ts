/** Entra como un usuario del personal a la version web (o a `wrangler dev`) y devuelve un fetch con la cookie. */
export async function entrar(base: string, usuario: string, clave: string) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usuario, clave }),
  });
  if (!r.ok) throw new Error(`No se pudo entrar como ${usuario}: ${(await r.json().catch(() => ({}))).mensaje ?? r.status}`);
  const cookie = r.headers.getSetCookie()[0]!.split(';')[0]!;
  return (ruta: string, op: RequestInit = {}) => fetch(`${base}${ruta}`, { ...op, headers: { ...op.headers, cookie } });
}

/** Argumentos --nombre valor */
export function argumentos() {
  const a: Record<string, string> = {};
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) if (v[i]!.startsWith('--')) a[v[i]!.slice(2)] = v[i + 1] ?? '';
  return a;
}

export const URL_PRODUCCION = 'https://fdodejaneiro-bar.dgsoftpy.workers.dev';
