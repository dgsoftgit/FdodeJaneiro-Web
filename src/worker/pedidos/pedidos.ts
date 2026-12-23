import { and, asc, count, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { errorReescanear, type SesionCliente } from '../auth/rutas.ts';
import type { Base, BaseOTx } from '../db/conexion.ts';
import { anulaciones, categorias, cuentas, pedidoItems, pedidos, postos, productos, sesionesCliente, usuarios } from '../db/schema.ts';
import { ErrorNegocio } from '../errores.ts';
import { descontar, devolver, devolverUnidades } from '../stock/stock.ts';
import { enLotes, filasPorLote } from '../db/lotes.ts';
import { recalcularCuenta } from '../cuentas/resumen.ts';

export const MAX_PEDIDOS_POR_MINUTO = 5;

export const esquemaPedido = z.object({
  clave: z.uuid(),
  items: z.array(z.object({
    productoId: z.int().positive(), cantidad: z.int().min(1).max(50), nota: z.string().trim().max(200).default(''),
  })).min(1).max(30),
});

/** Quien carga el pedido: el cliente con su sesion del QR, o un mozo para un Posto (mesa o mostrador). */
export type Origen = { cliente: SesionCliente } | { mozoId: number; postoId: number };

/**
 * Todo dentro de una transaccion sincronica: el objeto del bar no atiende otra operacion en el medio,
 * asi que no hacen falta los bloqueos de fila del sistema local.
 */
export function crearPedido(db: Base, origen: Origen, datos: z.infer<typeof esquemaPedido>) {
  const cliente = 'cliente' in origen ? origen.cliente : null;
  const postoId = cliente ? cliente.postoId : (origen as { postoId: number }).postoId;
  return db.transaction((tx) => {
    const posto = tx.select().from(postos).where(eq(postos.id, postoId)).get();
    if (cliente) {
      // Si se cobro la cuenta, esta sesion ya no vale.
      const sesion = tx.select({ v: sesionesCliente.venceEn }).from(sesionesCliente)
        .where(and(eq(sesionesCliente.tokenHash, cliente.tokenHash), gt(sesionesCliente.venceEn, new Date()))).get();
      if (!posto?.activo || !sesion) throw errorReescanear();
    } else if (!posto?.activo) {
      throw new ErrorNegocio(409, 'posto_inactivo', 'Ese Posto está desactivado.');
    }

    const previo = tx.select({ id: pedidos.id, postoId: cuentas.postoId }).from(pedidos)
      .innerJoin(cuentas, eq(cuentas.id, pedidos.cuentaId)).where(eq(pedidos.clave, datos.clave)).get();
    if (previo) {
      if (previo.postoId !== posto.id) throw new ErrorNegocio(409, 'clave_usada', 'No se pudo enviar el pedido. Volvé a intentarlo.');
      return { id: previo.id, repetido: true, cambioCarta: false };
    }

    // El limite frena abusos desde los celulares de los clientes; el mozo puede cargar seguido (mostrador).
    if (cliente) {
      // Solo los pedidos de la cuenta abierta de este Posto (indice por cuenta), no los de todo el bar.
      const abierta = tx.select({ id: cuentas.id }).from(cuentas).where(and(eq(cuentas.postoId, posto.id), isNull(cuentas.cerradaEn))).get();
      const recientes = abierta ? tx.select({ n: count() }).from(pedidos)
        .where(and(eq(pedidos.cuentaId, abierta.id), isNull(pedidos.cargadoPor), gt(pedidos.creadoEn, new Date(Date.now() - 60_000)))).get()!.n : 0;
      if (recientes >= MAX_PEDIDOS_POR_MINUTO) {
        throw new ErrorNegocio(429, 'muy_seguido', 'Se enviaron muchos pedidos seguidos. Esperá un minuto.');
      }
    }

    const ids = [...new Set(datos.items.map((i) => i.productoId))];
    const carta = new Map(tx.select().from(productos)
      .where(and(inArray(productos.id, ids), eq(productos.activo, true))).all().map((p) => [p.id, p]));
    if (carta.size !== ids.length) {
      throw new ErrorNegocio(409, 'no_disponible', 'Un producto de tu pedido ya no está en la carta.',
        { productos: ids.filter((i) => !carta.has(i)).map((id) => ({ id })) });
    }

    const abierta = tx.select({ id: cuentas.id }).from(cuentas).where(and(eq(cuentas.postoId, posto.id), isNull(cuentas.cerradaEn))).get();
    const cuentaId = abierta?.id ?? tx.insert(cuentas).values({ postoId: posto.id }).returning().get().id;
    const pedido = tx.insert(pedidos)
      .values({ cuentaId, clave: datos.clave, cargadoPor: cliente ? null : (origen as { mozoId: number }).mozoId }).returning().get();
    const filas = datos.items.map((i) => {
      const p = carta.get(i.productoId)!;
      return { pedidoId: pedido.id, productoId: p.id, nombre: p.nombre, precioCentavos: p.precioCentavos, cantidad: i.cantidad, nota: i.nota };
    });
    for (const lote of enLotes(filas, filasPorLote(8))) tx.insert(pedidoItems).values(lote).run();
    const cambioCarta = descontar(tx, pedido.id);
    recalcularCuenta(tx, cuentaId);
    return { id: pedido.id, repetido: false, cambioCarta };
  });
}

function buscar(db: BaseOTx, id: number) {
  const p = db.select({ estado: pedidos.estado, postoId: cuentas.postoId, cuentaId: cuentas.id, cerradaEn: cuentas.cerradaEn })
    .from(pedidos).innerJoin(cuentas, eq(cuentas.id, pedidos.cuentaId)).where(eq(pedidos.id, id)).get();
  if (!p) throw new ErrorNegocio(404, 'no_existe', 'Ese pedido no existe.');
  return p;
}

export function atender(db: Base, id: number, mozoId: number) {
  return db.transaction((tx) => {
    const cambio = tx.update(pedidos)
      .set({ estado: 'atendido', atendidoEn: new Date(), atendidoPor: mozoId })
      .where(and(eq(pedidos.id, id), eq(pedidos.estado, 'pendiente'))).returning({ cuentaId: pedidos.cuentaId }).all();
    const p = buscar(tx, id);
    if (!cambio.length && p.estado === 'cancelado') throw new ErrorNegocio(409, 'cancelado', 'Ese pedido fue cancelado.');
    if (cambio.length) recalcularCuenta(tx, cambio[0]!.cuentaId);
    return { postoId: p.postoId, repetido: !cambio.length };
  });
}

export function cancelar(db: Base, id: number, adminId: number, motivo: string) {
  return db.transaction((tx) => {
    const p = buscar(tx, id);
    if (p.cerradaEn) throw new ErrorNegocio(409, 'cuenta_cerrada', 'La cuenta de ese pedido ya se cobró.');
    const cambio = tx.update(pedidos).set({ estado: 'cancelado', motivoCancelacion: motivo, canceladoPor: adminId })
      .where(and(eq(pedidos.id, id), inArray(pedidos.estado, ['pendiente', 'atendido']))).returning({ id: pedidos.id }).all();
    if (!cambio.length) return { postoId: p.postoId, repetido: true, cambioCarta: false };
    const cambioCarta = devolver(tx, id, adminId);
    recalcularCuenta(tx, p.cuentaId);
    return { postoId: p.postoId, repetido: false, cambioCarta };
  });
}

/**
 * Anula unidades de un producto de un pedido, con motivo. El encargado puede mientras la cuenta este abierta;
 * el mozo, solo antes de entregarlo. Devuelve el stock de esas unidades. Si no queda nada, el pedido queda cancelado.
 */
export function anular(db: Base, pedidoId: number, datos: { itemId: number; unidades: number; motivo: string }, quien: { id: number; rol: string }) {
  return db.transaction((tx) => {
    const p = buscar(tx, pedidoId);
    if (p.cerradaEn) throw new ErrorNegocio(409, 'cuenta_cerrada', 'La cuenta de ese pedido ya se cobró.');
    if (p.estado === 'cancelado') throw new ErrorNegocio(409, 'cancelado', 'Ese pedido ya está cancelado.');
    if (quien.rol === 'mozo' && p.estado !== 'pendiente') {
      throw new ErrorNegocio(403, 'ya_entregado', 'Ese pedido ya se entregó: para anularlo pedíselo al encargado.');
    }
    const it = tx.select().from(pedidoItems).where(and(eq(pedidoItems.id, datos.itemId), eq(pedidoItems.pedidoId, pedidoId))).get();
    if (!it) throw new ErrorNegocio(404, 'no_existe', 'Ese producto no está en el pedido.');
    const quedan = it.cantidad - it.anuladas;
    if (datos.unidades > quedan) {
      throw new ErrorNegocio(409, 'mas_de_lo_pedido', `Solo quedan ${quedan} de «${it.nombre}» en ese pedido.`);
    }
    tx.update(pedidoItems).set({ anuladas: sql`${pedidoItems.anuladas} + ${datos.unidades}` }).where(eq(pedidoItems.id, it.id)).run();
    tx.insert(anulaciones).values({ pedidoItemId: it.id, cantidad: datos.unidades, motivo: datos.motivo, usuarioId: quien.id }).run();
    const cambioCarta = devolverUnidades(tx, pedidoId, it.productoId, datos.unidades, quien.id);
    const resto = tx.select({ n: sql<number>`sum(${pedidoItems.cantidad} - ${pedidoItems.anuladas})` })
      .from(pedidoItems).where(eq(pedidoItems.pedidoId, pedidoId)).get();
    const cancelado = Number(resto!.n) === 0;
    if (cancelado) {
      tx.update(pedidos).set({ estado: 'cancelado', motivoCancelacion: `Se anuló todo: ${datos.motivo}`, canceladoPor: quien.id })
        .where(eq(pedidos.id, pedidoId)).run();
    }
    recalcularCuenta(tx, p.cuentaId);
    return { postoId: p.postoId, cancelado, cambioCarta };
  });
}

export type Sector = 'barra' | 'cocina';
/** `cantidad` es lo que se entrega y se cobra (ya sin las anuladas). */
type Item = { id: number; nombre: string; cantidad: number; anuladas: number; nota: string; precioCentavos: number; sector: Sector };

type FilaItem = { id: number; pedidoId: number; productoId: number | null; nombre: string; pedidas: number; anuladas: number; nota: string; precioCentavos: number };

/** Items guardados en memoria por pedido (ver `Cache.items`). */
export type MemoItems = Map<number, unknown[]>;

function itemsDe(db: BaseOTx, ids: number[], memo?: MemoItems) {
  const porPedido = new Map<number, Item[]>();
  if (!ids.length) return porPedido;
  const filas: FilaItem[] = [];
  const faltan = memo ? ids.filter((id) => !memo.has(id)) : ids;
  if (memo) for (const id of ids) if (memo.has(id)) filas.push(...(memo.get(id) as FilaItem[]));
  const leidas = enLotes(faltan, 90).flatMap((lote) => db.select({
    id: pedidoItems.id, pedidoId: pedidoItems.pedidoId, productoId: pedidoItems.productoId, nombre: pedidoItems.nombre,
    pedidas: pedidoItems.cantidad, anuladas: pedidoItems.anuladas, nota: pedidoItems.nota, precioCentavos: pedidoItems.precioCentavos,
  }).from(pedidoItems).where(inArray(pedidoItems.pedidoId, lote)).all());
  if (memo) {
    for (const id of faltan) memo.set(id, []);
    for (const f of leidas) memo.get(f.pedidoId)!.push(f);
  }
  filas.push(...leidas);
  filas.sort((a, b) => a.id - b.id);
  // El sector sale de la categoria actual del producto: si se pasa una categoria a cocina, sus tickets pendientes tambien.
  const sectores = sectorPorProducto(db, [...new Set(filas.map((f) => f.productoId).filter((x) => x !== null))]);
  for (const { pedidoId, productoId, pedidas, ...i } of filas) {
    if (!porPedido.has(pedidoId)) porPedido.set(pedidoId, []);
    porPedido.get(pedidoId)!.push({ ...i, cantidad: pedidas - i.anuladas, sector: sectores.get(productoId ?? -1) ?? 'barra' });
  }
  return porPedido;
}

function sectorPorProducto(db: BaseOTx, ids: number[]) {
  return new Map(enLotes(ids, 90).flatMap((lote) => db.select({ id: productos.id, sector: categorias.sector })
    .from(productos).innerJoin(categorias, eq(categorias.id, productos.categoriaId)).where(inArray(productos.id, lote)).all())
    .map((f) => [f.id, f.sector]));
}

/** Pendientes, el mas antiguo primero. Con sector, cada ticket trae solo lo que se prepara alli (un pedido mixto sale en las dos pantallas). */
export function ticketsPendientes(db: BaseOTx, sector?: Sector, memo?: MemoItems) {
  const filas = db.select({ id: pedidos.id, cuentaId: pedidos.cuentaId, posto: postos.numero, creadoEn: pedidos.creadoEn })
    .from(pedidos).innerJoin(cuentas, eq(cuentas.id, pedidos.cuentaId)).innerJoin(postos, eq(postos.id, cuentas.postoId))
    .where(eq(pedidos.estado, 'pendiente')).orderBy(asc(pedidos.creadoEn), asc(pedidos.id)).all();
  const items = itemsDe(db, filas.map((f) => f.id), memo);
  // En las pantallas no se muestra lo anulado del todo: no hay que prepararlo.
  return filas.map((f) => ({ ...f, items: (items.get(f.id) ?? []).filter((i) => i.cantidad > 0 && (!sector || i.sector === sector)) }))
    .filter((f) => !sector || f.items.length);
}

export function pedidosDeCuenta(db: BaseOTx, cuentaId: number) {
  const filas = db.select({
    id: pedidos.id, estado: pedidos.estado, creadoEn: pedidos.creadoEn, atendidoEn: pedidos.atendidoEn,
    atendidoPor: usuarios.nombre, motivoCancelacion: pedidos.motivoCancelacion,
  }).from(pedidos).leftJoin(usuarios, eq(usuarios.id, pedidos.atendidoPor))
    .where(eq(pedidos.cuentaId, cuentaId)).orderBy(desc(pedidos.id)).all();
  const items = itemsDe(db, filas.map((f) => f.id));
  return filas.map((f) => ({ ...f, items: items.get(f.id) ?? [] }));
}
