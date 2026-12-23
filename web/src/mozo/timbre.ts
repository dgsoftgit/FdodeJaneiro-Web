/**
 * Timbre corto para avisar al mozo que una mesa lo llama. El navegador solo deja sonar despues de que
 * la persona toco la pantalla: el contexto de audio se prepara en el primer toque.
 */
let ctx: AudioContext | null = null;

export function prepararTimbre() {
  const abrir = () => {
    try {
      ctx ??= new AudioContext();
      void ctx.resume();
    } catch { /* sin audio */ }
  };
  // click y keydown: en celulares, pointerdown no siempre habilita el audio.
  window.addEventListener('click', abrir, { once: true });
  window.addEventListener('keydown', abrir, { once: true });
  return () => {
    window.removeEventListener('click', abrir);
    window.removeEventListener('keydown', abrir);
  };
}

export function sonarTimbre() {
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* sin vibracion */ }
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  // Dos notas (ding-dong), suaves y cortas.
  for (const [frecuencia, inicio] of [[880, 0], [660, 0.22]] as const) {
    const osc = ctx.createOscillator();
    const vol = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = frecuencia;
    vol.gain.setValueAtTime(0.0001, t + inicio);
    vol.gain.exponentialRampToValueAtTime(0.35, t + inicio + 0.02);
    vol.gain.exponentialRampToValueAtTime(0.0001, t + inicio + 0.4);
    osc.connect(vol).connect(ctx.destination);
    osc.start(t + inicio);
    osc.stop(t + inicio + 0.42);
  }
}
