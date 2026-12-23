// Copia las fotos de `productos img` a la web publicada y arma la lista que usa el Worker.
// Cada archivo se llama igual que su producto. Solo se copian imagenes.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const ES_IMAGEN = /\.(jpe?g|png|webp)$/i;
const origen = new URL('../productos img/', import.meta.url);
const destino = new URL('../web/public/productos-img/', import.meta.url);

rmSync(destino, { recursive: true, force: true });
mkdirSync(destino, { recursive: true });
const lista = readdirSync(origen).filter((a) => ES_IMAGEN.test(a)).sort().map((a) => {
  const datos = readFileSync(new URL(a, origen));
  // Nombre del archivo publicado: sin espacios ni acentos raros (el original puede tener "+", "´", etc.).
  const v = createHash('sha256').update(datos).digest('hex').slice(0, 10);
  const archivo = `${v}${a.match(ES_IMAGEN)![0].toLowerCase()}`;
  writeFileSync(new URL(archivo, destino), datos);
  return { nombre: a.replace(ES_IMAGEN, '').trim(), url: `/productos-img/${archivo}` };
});
writeFileSync(new URL('../src/worker/carta/fotos.json', import.meta.url), `${JSON.stringify(lista, null, 1)}\n`);
console.log(`Fotos: ${lista.length}`);
