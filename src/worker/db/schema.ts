import { sql } from 'drizzle-orm';
import { check, customType, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// Misma base que el sistema local (PostgreSQL), pasada a SQLite dentro del Durable Object.
const id = () => integer().primaryKey({ autoIncrement: true });
/** Fechas en milisegundos desde 1970 (UTC); en JS son Date. */
const fecha = (nombre: string) => integer(nombre, { mode: 'timestamp_ms' });
const ahora = () => new Date();
const booleano = () => integer({ mode: 'boolean' });
/** Cantidades de stock con 3 decimales: se guardan en milesimas enteras para no acumular errores de redondeo. */
const milesimas = customType<{ data: number; driverData: number }>({
  dataType: () => 'integer',
  toDriver: (v) => Math.round(v * 1000),
  fromDriver: (v) => Number(v) / 1000,
});

export const ROLES = ['admin', 'gerencia', 'mozo', 'barra', 'cocina', 'cajero'] as const;
export const FORMAS_PAGO = ['efectivo', 'debito', 'credito', 'transferencia', 'qr'] as const;

export const usuarios = sqliteTable('usuarios', {
  id: id(),
  usuario: text().notNull().unique(),
  nombre: text().notNull(),
  claveHash: text('clave_hash').notNull(),
  rol: text({ enum: ROLES }).notNull(),
  activo: booleano().notNull().default(true),
});

export const sesiones = sqliteTable('sesiones', {
  tokenHash: text('token_hash').primaryKey(),
  usuarioId: integer('usuario_id').notNull().references(() => usuarios.id),
  venceEn: fecha('vence_en').notNull(),
}, (t) => [index('sesiones_usuario').on(t.usuarioId)]);

/** Intentos fallidos de entrar (por IP o por usuario): sobreviven a que el objeto se duerma. */
export const intentos = sqliteTable('intentos', {
  clave: text().primaryKey(),
  n: integer().notNull(),
  hasta: integer().notNull(),
});

export const postos = sqliteTable('postos', {
  id: id(),
  /** 1 a 200: mesas. 201 a 500: dadas de baja. 501 a 505: mostrador (ventas en la barra, sin mesa). 506 a 508: especiales, con nombre. 509 a 520: el de cada caja. */
  numero: integer().notNull().unique(),
  /** Sin uso desde que se dio de baja el pedido por QR; se conserva para no rehacer la tabla. */
  token: text().notNull().unique(),
  activo: booleano().notNull().default(true),
}, (t) => [check('postos_numero_rango', sql`${t.numero} between 1 and 520`)]);

/** Que mesas atiende cada mozo, aprendido de lo que hace (ver pedidos/zonas.ts). `puntos` vale a la hora `ultimo` y baja con el tiempo. */
export const mozoPostos = sqliteTable('mozo_postos', {
  usuarioId: integer('usuario_id').notNull().references(() => usuarios.id),
  postoId: integer('posto_id').notNull().references(() => postos.id),
  puntos: real().notNull(),
  ultimo: fecha('ultimo').notNull(),
}, (t) => [primaryKey({ columns: [t.usuarioId, t.postoId] })]);

/** Sin uso: sesiones de los celulares, de cuando se pedia por QR. */
export const sesionesCliente = sqliteTable('sesiones_cliente', {
  tokenHash: text('token_hash').primaryKey(),
  postoId: integer('posto_id').notNull().references(() => postos.id),
  venceEn: fecha('vence_en').notNull(),
}, (t) => [index('sesiones_cliente_posto').on(t.postoId)]);

export const cuentas = sqliteTable('cuentas', {
  id: id(),
  postoId: integer('posto_id').notNull().references(() => postos.id),
  abiertaEn: fecha('abierta_en').notNull().$defaultFn(ahora),
  cerradaEn: fecha('cerrada_en'),
  cobradaPor: integer('cobrada_por').references(() => usuarios.id),
  /**
   * Resumen guardado (total sin cancelados ni anulados, y tickets pendientes) para la lista del mozo:
   * asi no se suman todos los pedidos de todas las mesas en cada aviso. Lo mantiene `recalcularCuenta`.
   */
  totalCentavos: integer('total_centavos').notNull().default(0),
  pendientes: integer().notNull().default(0),
}, (t) => [
  uniqueIndex('una_cuenta_abierta_por_posto').on(t.postoId).where(sql`${t.cerradaEn} is null`),
  index('cuentas_posto').on(t.postoId),
]);

/** PC de una caja, con el programa que manda los tickets a la impresora. Se identifica con una clave propia. */
export const pcs = sqliteTable('pcs', {
  id: id(),
  nombre: text().notNull().unique(),
  tokenHash: text('token_hash').notNull().unique(),
  /** Impresoras instaladas en esa PC: las informa el programa. */
  impresoras: text({ mode: 'json' }).$type<string[]>().notNull().$defaultFn(() => []),
  instalada: booleano().notNull().default(false),
});

/** Cada caja del bar tiene su fondo, su cierre y su impresora. No se borran: se desactivan. */
export const cajas = sqliteTable('cajas', {
  id: id(),
  nombre: text().notNull().unique(),
  activa: booleano().notNull().default(true),
  pcId: integer('pc_id').references(() => pcs.id),
  /** Nombre de la impresora en Windows, en esa PC. */
  impresora: text().notNull().default(''),
  /** Apagado: imprime sin tildes ni eñes, para impresoras que las sacan mal. */
  tildes: booleano().notNull().default(true),
});

/** Tickets mandados a imprimir. Se borran solos al dia siguiente. */
export const impresiones = sqliteTable('impresiones', {
  id: id(),
  cajaId: integer('caja_id').notNull().references(() => cajas.id),
  pcId: integer('pc_id').notNull().references(() => pcs.id),
  impresora: text().notNull(),
  /** Bytes ESC/POS en base64. */
  contenido: text().notNull(),
  estado: text({ enum: ['pendiente', 'tomada', 'impresa', 'error'] }).notNull().default('pendiente'),
  error: text().notNull().default(''),
  usuarioId: integer('usuario_id').notNull().references(() => usuarios.id),
  creadoEn: fecha('creado_en').notNull().$defaultFn(ahora),
}, (t) => [index('impresiones_pc').on(t.pcId, t.estado)]);

/** Turno de una caja: lo abre el cajero con un fondo y lo cierra contando el efectivo. */
export const turnosCaja = sqliteTable('turnos_caja', {
  id: id(),
  /** Sin referencia en la base: SQLite no deja agregarla a una tabla con datos. Los turnos viejos son de la caja 1. */
  cajaId: integer('caja_id').notNull().default(1),
  abiertoEn: fecha('abierto_en').notNull().$defaultFn(ahora),
  abiertoPor: integer('abierto_por').notNull().references(() => usuarios.id),
  fondoCentavos: integer('fondo_centavos').notNull(),
  cerradoEn: fecha('cerrado_en'),
  cerradoPor: integer('cerrado_por').references(() => usuarios.id),
  /** Al cerrar: lo que debia haber en efectivo (fondo + cobrado en efectivo - retiros) y lo que se conto. */
  esperadoCentavos: integer('esperado_centavos'),
  contadoCentavos: integer('contado_centavos'),
  notaCierre: text('nota_cierre').notNull().default(''),
}, (t) => [
  uniqueIndex('una_caja_abierta').on(t.cajaId).where(sql`${t.cerradoEn} is null`),
  check('turnos_fondo', sql`${t.fondoCentavos} >= 0`),
]);

/** Efectivo que sale de la caja durante el turno (pago a un proveedor, etc.), con motivo. */
export const retirosCaja = sqliteTable('retiros_caja', {
  id: id(),
  turnoId: integer('turno_id').notNull().references(() => turnosCaja.id),
  montoCentavos: integer('monto_centavos').notNull(),
  motivo: text().notNull(),
  usuarioId: integer('usuario_id').notNull().references(() => usuarios.id),
  creadoEn: fecha('creado_en').notNull().$defaultFn(ahora),
}, (t) => [index('retiros_turno').on(t.turnoId), check('retiros_monto', sql`${t.montoCentavos} > 0`)]);

/** Como se pago cada cuenta. Puede haber varias formas en una misma cuenta; la suma de `monto` es el total. */
export const pagos = sqliteTable('pagos', {
  id: id(),
  cuentaId: integer('cuenta_id').notNull().references(() => cuentas.id),
  /** Turno de caja en que entro el pago (todo cobro necesita la caja abierta). */
  turnoId: integer('turno_id').references(() => turnosCaja.id),
  forma: text({ enum: FORMAS_PAGO }).notNull(),
  /** Lo que se aplica a la cuenta. */
  montoCentavos: integer('monto_centavos').notNull(),
  /** Solo efectivo: lo que entrego el cliente. El vuelto es recibido - monto. */
  recibidoCentavos: integer('recibido_centavos'),
  usuarioId: integer('usuario_id').notNull().references(() => usuarios.id),
  creadoEn: fecha('creado_en').notNull().$defaultFn(ahora),
}, (t) => [
  index('pagos_cuenta').on(t.cuentaId), index('pagos_creado').on(t.creadoEn), index('pagos_turno').on(t.turnoId),
  check('pagos_monto', sql`${t.montoCentavos} > 0`),
  check('pagos_recibido', sql`${t.recibidoCentavos} is null or (${t.forma} = 'efectivo' and ${t.recibidoCentavos} >= ${t.montoCentavos})`),
]);

/** Registro de cada correccion de un cobro (cambio de forma de pago o cuenta reabierta): quien, por que y como estaba. */
export const correccionesCobro = sqliteTable('correcciones_cobro', {
  id: id(),
  cuentaId: integer('cuenta_id').notNull().references(() => cuentas.id),
  turnoId: integer('turno_id').notNull().references(() => turnosCaja.id),
  tipo: text({ enum: ['forma', 'reabrir'] }).notNull(),
  /** Pagos antes y despues de corregir. Al reabrir, `despues` queda vacio. */
  antes: text({ mode: 'json' }).$type<{ forma: (typeof FORMAS_PAGO)[number]; monto: number }[]>().notNull(),
  despues: text({ mode: 'json' }).$type<{ forma: (typeof FORMAS_PAGO)[number]; monto: number }[]>().notNull(),
  motivo: text().notNull(),
  usuarioId: integer('usuario_id').notNull().references(() => usuarios.id),
  creadoEn: fecha('creado_en').notNull().$defaultFn(ahora),
}, (t) => [index('correcciones_turno').on(t.turnoId), index('correcciones_cuenta').on(t.cuentaId)]);

/** Sin uso: historial de llamados al mozo desde el celular, de cuando se pedia por QR. */
export const llamados = sqliteTable('llamados', {
  id: id(),
  postoId: integer('posto_id').notNull().references(() => postos.id),
  tipo: text({ enum: ['mozo', 'cuenta'] }).notNull(),
  /** Solo al pedir la cuenta: como dice que va a pagar (el mozo lleva el POS o el vuelto). */
  formaPago: text('forma_pago', { enum: FORMAS_PAGO }),
  creadoEn: fecha('creado_en').notNull().$defaultFn(ahora),
  cerradoEn: fecha('cerrado_en'),
  /** Como termino: lo atendio el personal, lo cancelo el cliente, se cobro la cuenta o se movio la mesa. */
  cierre: text({ enum: ['atendido', 'cancelado', 'cobrado', 'movido'] }),
  cerradoPor: integer('cerrado_por').references(() => usuarios.id),
}, (t) => [
  // Un llamado abierto de cada tipo por Posto: apretar de nuevo no duplica.
  uniqueIndex('un_llamado_abierto').on(t.postoId, t.tipo).where(sql`${t.cerradoEn} is null`),
  index('llamados_creado').on(t.creadoEn),
]);

export const pedidos = sqliteTable('pedidos', {
  id: id(),
  cuentaId: integer('cuenta_id').notNull().references(() => cuentas.id),
  estado: text({ enum: ['pendiente', 'atendido', 'cancelado'] }).notNull().default('pendiente'),
  creadoEn: fecha('creado_en').notNull().$defaultFn(ahora),
  atendidoEn: fecha('atendido_en'),
  atendidoPor: integer('atendido_por').references(() => usuarios.id),
  motivoCancelacion: text('motivo_cancelacion'),
  canceladoPor: integer('cancelado_por').references(() => usuarios.id),
  /** Mozo que cargo el pedido; null en los pedidos viejos hechos por QR. */
  cargadoPor: integer('cargado_por').references(() => usuarios.id),
  clave: text().notNull().unique(),
}, (t) => [
  index('pedidos_cuenta').on(t.cuentaId),
  index('pedidos_creado').on(t.creadoEn),
  index('pedidos_pendientes').on(t.creadoEn).where(sql`${t.estado} = 'pendiente'`),
]);

export const categorias = sqliteTable('categorias', {
  id: id(),
  nombre: text().notNull().unique(),
  orden: integer().notNull().default(0),
  /** Donde se prepara: cada categoria va a la pantalla de la barra o a la de la cocina. */
  sector: text({ enum: ['barra', 'cocina'] }).notNull().default('barra'),
  /** Tasa de IVA (Paraguay: 10 %, 5 % o exenta). */
  iva: text({ enum: ['10', '5', 'exenta'] }).notNull().default('10'),
});

export const productos = sqliteTable('productos', {
  id: id(),
  categoriaId: integer('categoria_id').notNull().references(() => categorias.id),
  nombre: text().notNull(),
  descripcion: text().notNull().default(''),
  precioCentavos: integer('precio_centavos').notNull(),
  activo: booleano().notNull().default(true),
}, (t) => [check('productos_precio', sql`${t.precioCentavos} >= 0`)]);

export const pedidoItems = sqliteTable('pedido_items', {
  id: id(),
  pedidoId: integer('pedido_id').notNull().references(() => pedidos.id),
  productoId: integer('producto_id').notNull().references(() => productos.id),
  nombre: text().notNull(),
  precioCentavos: integer('precio_centavos').notNull(),
  /** Lo que se pidio. Lo que se entrega y se cobra es cantidad - anuladas. */
  cantidad: integer().notNull(),
  anuladas: integer().notNull().default(0),
  nota: text().notNull().default(''),
}, (t) => [
  index('items_pedido').on(t.pedidoId), check('items_cantidad', sql`${t.cantidad} > 0`),
  check('items_anuladas', sql`${t.anuladas} between 0 and ${t.cantidad}`),
]);

/** Registro de cada anulacion de unidades: quien, cuantas y por que. */
export const anulaciones = sqliteTable('anulaciones', {
  id: id(),
  pedidoItemId: integer('pedido_item_id').notNull().references(() => pedidoItems.id),
  cantidad: integer().notNull(),
  motivo: text().notNull(),
  usuarioId: integer('usuario_id').notNull().references(() => usuarios.id),
  creadoEn: fecha('creado_en').notNull().$defaultFn(ahora),
}, (t) => [index('anulaciones_item').on(t.pedidoItemId), check('anulaciones_cantidad', sql`${t.cantidad} > 0`)]);

export const insumos = sqliteTable('insumos', {
  id: id(),
  nombre: text().notNull().unique(),
  unidad: text().notNull(),
  /** Puede ser negativo: lo vendido de mas mientras `configuracion.controlStock` esta apagado. */
  cantidad: milesimas().notNull().default(0),
  minimo: milesimas().notNull().default(0),
});

export const recetas = sqliteTable('recetas', {
  productoId: integer('producto_id').notNull().references(() => productos.id),
  insumoId: integer('insumo_id').notNull().references(() => insumos.id),
  cantidad: milesimas().notNull(),
}, (t) => [
  primaryKey({ columns: [t.productoId, t.insumoId] }), index('recetas_insumo').on(t.insumoId),
  check('recetas_cantidad', sql`${t.cantidad} > 0`),
]);

export const movimientosStock = sqliteTable('movimientos_stock', {
  id: id(),
  insumoId: integer('insumo_id').notNull().references(() => insumos.id),
  tipo: text({ enum: ['ingreso', 'ajuste', 'merma', 'venta', 'devolucion'] }).notNull(),
  /** Con signo: negativo si descuenta. */
  cantidad: milesimas().notNull(),
  nota: text().notNull().default(''),
  usuarioId: integer('usuario_id').references(() => usuarios.id),
  pedidoId: integer('pedido_id').references(() => pedidos.id),
  creadoEn: fecha('creado_en').notNull().$defaultFn(ahora),
}, (t) => [index('movimientos_insumo').on(t.insumoId, t.id), index('movimientos_pedido').on(t.pedidoId)]);

export const configuracion = sqliteTable('configuracion', {
  id: integer().primaryKey().default(1),
  nombreBar: text('nombre_bar').notNull().default('FdodeJaneiro'),
  moneda: text().notNull().default('Gs.'),
  minutosAmarillo: integer('minutos_amarillo').notNull().default(5),
  minutosRojo: integer('minutos_rojo').notNull().default(10),
  /** Hora en que empieza el dia del bar: la madrugada pertenece a la noche anterior. */
  horaJornada: integer('hora_jornada').notNull().default(6),
  /** Diferencia con UTC en horas (Paraguay: -3 todo el año). */
  husoHorario: integer('huso_horario').notNull().default(-3),
  /** Prendido: no se aceptan pedidos sin stock. Apagado: se registran igual y el stock puede quedar negativo. */
  controlStock: integer('control_stock', { mode: 'boolean' }).notNull().default(false),
  /** Cuando se descargo el ultimo respaldo, para avisar si hace mucho. */
  ultimoRespaldo: fecha('ultimo_respaldo'),
}, (t) => [check('configuracion_unica', sql`${t.id} = 1`)]);

/**
 * Datos fiscales para el ticket (un solo registro). Se cargan de a poco: todo puede quedar vacio
 * hasta que el contador los entregue; el ticket fiscal no se emite mientras falte algo obligatorio.
 */
export const datosFiscales = sqliteTable('datos_fiscales', {
  id: integer().primaryKey().default(1),
  razonSocial: text('razon_social').notNull().default(''),
  ruc: text().notNull().default(''),
  nombreFantasia: text('nombre_fantasia').notNull().default(''),
  actividad: text().notNull().default(''),
  direccion: text().notNull().default(''),
  ciudad: text().notNull().default(''),
  telefono: text().notNull().default(''),
  timbrado: text().notNull().default(''),
  /** AAAA-MM-DD */
  timbradoDesde: text('timbrado_desde'),
  timbradoHasta: text('timbrado_hasta'),
  establecimiento: text().notNull().default(''),
  puntoExpedicion: text('punto_expedicion').notNull().default(''),
  numeroDesde: integer('numero_desde'),
  numeroHasta: integer('numero_hasta'),
  /** Proximo numero de ticket a emitir (avanza solo al emitir). */
  proximoNumero: integer('proximo_numero'),
  leyenda: text().notNull().default(''),
  actualizadoEn: fecha('actualizado_en').notNull().$defaultFn(ahora),
}, (t) => [check('datos_fiscales_unico', sql`${t.id} = 1`)]);
