import type { Env } from './contexto.ts';

/** Un solo bar: un solo objeto con toda su base. */
export const NOMBRE_BAR = 'fdodejaneiro';
export const barDe = (env: Env) => env.BAR.get(env.BAR.idFromName(NOMBRE_BAR));
