import fotos from './fotos.json';

/** Para comparar nombres: sin importar mayusculas ni espacios de mas. */
const normal = (t: string) => t.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Fotos de los productos: cada archivo de `productos img` se llama igual que su producto.
 * La lista se arma al publicar (`npm run fotos`); el nombre publicado lleva el contenido, asi una foto cambiada se ve enseguida.
 */
export class Imagenes {
  private lista: { nombre: string; url: string }[];
  private mapa: Map<string, string>;
  constructor(lista: { nombre: string; url: string }[] = fotos) {
    this.lista = lista;
    this.mapa = new Map(lista.map((i) => [normal(i.nombre), i.url]));
  }

  porNombre() {
    return (producto: string) => this.mapa.get(normal(producto)) ?? null;
  }

  sinProducto(productos: string[]) {
    const hay = new Set(productos.map(normal));
    return [...new Set(this.lista.map((i) => i.nombre).filter((n) => !hay.has(normal(n))))];
  }
}
