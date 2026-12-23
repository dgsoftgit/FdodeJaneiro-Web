CREATE TABLE `anulaciones` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`pedido_item_id` integer NOT NULL,
	`cantidad` integer NOT NULL,
	`motivo` text NOT NULL,
	`usuario_id` integer NOT NULL,
	`creado_en` integer NOT NULL,
	FOREIGN KEY (`pedido_item_id`) REFERENCES `pedido_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "anulaciones_cantidad" CHECK("anulaciones"."cantidad" > 0)
);
--> statement-breakpoint
CREATE INDEX `anulaciones_item` ON `anulaciones` (`pedido_item_id`);--> statement-breakpoint
CREATE TABLE `categorias` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nombre` text NOT NULL,
	`orden` integer DEFAULT 0 NOT NULL,
	`sector` text DEFAULT 'barra' NOT NULL,
	`iva` text DEFAULT '10' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categorias_nombre_unique` ON `categorias` (`nombre`);--> statement-breakpoint
CREATE TABLE `configuracion` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`nombre_bar` text DEFAULT 'FdodeJaneiro' NOT NULL,
	`moneda` text DEFAULT 'Gs.' NOT NULL,
	`minutos_amarillo` integer DEFAULT 5 NOT NULL,
	`minutos_rojo` integer DEFAULT 10 NOT NULL,
	`hora_jornada` integer DEFAULT 6 NOT NULL,
	`huso_horario` integer DEFAULT -3 NOT NULL,
	CONSTRAINT "configuracion_unica" CHECK("configuracion"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `cuentas` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`posto_id` integer NOT NULL,
	`abierta_en` integer NOT NULL,
	`cerrada_en` integer,
	`cobrada_por` integer,
	`total_centavos` integer DEFAULT 0 NOT NULL,
	`pendientes` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`posto_id`) REFERENCES `postos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cobrada_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `una_cuenta_abierta_por_posto` ON `cuentas` (`posto_id`) WHERE "cuentas"."cerrada_en" is null;--> statement-breakpoint
CREATE INDEX `cuentas_posto` ON `cuentas` (`posto_id`);--> statement-breakpoint
CREATE TABLE `datos_fiscales` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`razon_social` text DEFAULT '' NOT NULL,
	`ruc` text DEFAULT '' NOT NULL,
	`nombre_fantasia` text DEFAULT '' NOT NULL,
	`actividad` text DEFAULT '' NOT NULL,
	`direccion` text DEFAULT '' NOT NULL,
	`ciudad` text DEFAULT '' NOT NULL,
	`telefono` text DEFAULT '' NOT NULL,
	`timbrado` text DEFAULT '' NOT NULL,
	`timbrado_desde` text,
	`timbrado_hasta` text,
	`establecimiento` text DEFAULT '' NOT NULL,
	`punto_expedicion` text DEFAULT '' NOT NULL,
	`numero_desde` integer,
	`numero_hasta` integer,
	`proximo_numero` integer,
	`leyenda` text DEFAULT '' NOT NULL,
	`actualizado_en` integer NOT NULL,
	CONSTRAINT "datos_fiscales_unico" CHECK("datos_fiscales"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `insumos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nombre` text NOT NULL,
	`unidad` text NOT NULL,
	`cantidad` integer DEFAULT 0 NOT NULL,
	`minimo` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "insumos_no_negativo" CHECK("insumos"."cantidad" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `insumos_nombre_unique` ON `insumos` (`nombre`);--> statement-breakpoint
CREATE TABLE `intentos` (
	`clave` text PRIMARY KEY NOT NULL,
	`n` integer NOT NULL,
	`hasta` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `llamados` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`posto_id` integer NOT NULL,
	`tipo` text NOT NULL,
	`forma_pago` text,
	`creado_en` integer NOT NULL,
	`cerrado_en` integer,
	`cierre` text,
	`cerrado_por` integer,
	FOREIGN KEY (`posto_id`) REFERENCES `postos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cerrado_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `un_llamado_abierto` ON `llamados` (`posto_id`,`tipo`) WHERE "llamados"."cerrado_en" is null;--> statement-breakpoint
CREATE INDEX `llamados_creado` ON `llamados` (`creado_en`);--> statement-breakpoint
CREATE TABLE `movimientos_stock` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`insumo_id` integer NOT NULL,
	`tipo` text NOT NULL,
	`cantidad` integer NOT NULL,
	`nota` text DEFAULT '' NOT NULL,
	`usuario_id` integer,
	`pedido_id` integer,
	`creado_en` integer NOT NULL,
	FOREIGN KEY (`insumo_id`) REFERENCES `insumos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pedido_id`) REFERENCES `pedidos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `movimientos_insumo` ON `movimientos_stock` (`insumo_id`,`id`);--> statement-breakpoint
CREATE INDEX `movimientos_pedido` ON `movimientos_stock` (`pedido_id`);--> statement-breakpoint
CREATE TABLE `pagos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`cuenta_id` integer NOT NULL,
	`turno_id` integer,
	`forma` text NOT NULL,
	`monto_centavos` integer NOT NULL,
	`recibido_centavos` integer,
	`usuario_id` integer NOT NULL,
	`creado_en` integer NOT NULL,
	FOREIGN KEY (`cuenta_id`) REFERENCES `cuentas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`turno_id`) REFERENCES `turnos_caja`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "pagos_monto" CHECK("pagos"."monto_centavos" > 0),
	CONSTRAINT "pagos_recibido" CHECK("pagos"."recibido_centavos" is null or ("pagos"."forma" = 'efectivo' and "pagos"."recibido_centavos" >= "pagos"."monto_centavos"))
);
--> statement-breakpoint
CREATE INDEX `pagos_cuenta` ON `pagos` (`cuenta_id`);--> statement-breakpoint
CREATE INDEX `pagos_creado` ON `pagos` (`creado_en`);--> statement-breakpoint
CREATE INDEX `pagos_turno` ON `pagos` (`turno_id`);--> statement-breakpoint
CREATE TABLE `pedido_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`pedido_id` integer NOT NULL,
	`producto_id` integer NOT NULL,
	`nombre` text NOT NULL,
	`precio_centavos` integer NOT NULL,
	`cantidad` integer NOT NULL,
	`anuladas` integer DEFAULT 0 NOT NULL,
	`nota` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`pedido_id`) REFERENCES `pedidos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "items_cantidad" CHECK("pedido_items"."cantidad" > 0),
	CONSTRAINT "items_anuladas" CHECK("pedido_items"."anuladas" between 0 and "pedido_items"."cantidad")
);
--> statement-breakpoint
CREATE INDEX `items_pedido` ON `pedido_items` (`pedido_id`);--> statement-breakpoint
CREATE TABLE `pedidos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`cuenta_id` integer NOT NULL,
	`estado` text DEFAULT 'pendiente' NOT NULL,
	`creado_en` integer NOT NULL,
	`atendido_en` integer,
	`atendido_por` integer,
	`motivo_cancelacion` text,
	`cancelado_por` integer,
	`cargado_por` integer,
	`clave` text NOT NULL,
	FOREIGN KEY (`cuenta_id`) REFERENCES `cuentas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`atendido_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cancelado_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cargado_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pedidos_clave_unique` ON `pedidos` (`clave`);--> statement-breakpoint
CREATE INDEX `pedidos_cuenta` ON `pedidos` (`cuenta_id`);--> statement-breakpoint
CREATE INDEX `pedidos_creado` ON `pedidos` (`creado_en`);--> statement-breakpoint
CREATE INDEX `pedidos_pendientes` ON `pedidos` (`creado_en`) WHERE "pedidos"."estado" = 'pendiente';--> statement-breakpoint
CREATE TABLE `postos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`numero` integer NOT NULL,
	`token` text NOT NULL,
	`activo` integer DEFAULT true NOT NULL,
	CONSTRAINT "postos_numero_rango" CHECK("postos"."numero" between 1 and 520)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `postos_numero_unique` ON `postos` (`numero`);--> statement-breakpoint
CREATE UNIQUE INDEX `postos_token_unique` ON `postos` (`token`);--> statement-breakpoint
CREATE TABLE `productos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`categoria_id` integer NOT NULL,
	`nombre` text NOT NULL,
	`descripcion` text DEFAULT '' NOT NULL,
	`precio_centavos` integer NOT NULL,
	`activo` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`categoria_id`) REFERENCES `categorias`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "productos_precio" CHECK("productos"."precio_centavos" >= 0)
);
--> statement-breakpoint
CREATE TABLE `recetas` (
	`producto_id` integer NOT NULL,
	`insumo_id` integer NOT NULL,
	`cantidad` integer NOT NULL,
	PRIMARY KEY(`producto_id`, `insumo_id`),
	FOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`insumo_id`) REFERENCES `insumos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "recetas_cantidad" CHECK("recetas"."cantidad" > 0)
);
--> statement-breakpoint
CREATE INDEX `recetas_insumo` ON `recetas` (`insumo_id`);--> statement-breakpoint
CREATE TABLE `retiros_caja` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`turno_id` integer NOT NULL,
	`monto_centavos` integer NOT NULL,
	`motivo` text NOT NULL,
	`usuario_id` integer NOT NULL,
	`creado_en` integer NOT NULL,
	FOREIGN KEY (`turno_id`) REFERENCES `turnos_caja`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "retiros_monto" CHECK("retiros_caja"."monto_centavos" > 0)
);
--> statement-breakpoint
CREATE INDEX `retiros_turno` ON `retiros_caja` (`turno_id`);--> statement-breakpoint
CREATE TABLE `sesiones` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`usuario_id` integer NOT NULL,
	`vence_en` integer NOT NULL,
	FOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sesiones_usuario` ON `sesiones` (`usuario_id`);--> statement-breakpoint
CREATE TABLE `sesiones_cliente` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`posto_id` integer NOT NULL,
	`vence_en` integer NOT NULL,
	FOREIGN KEY (`posto_id`) REFERENCES `postos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sesiones_cliente_posto` ON `sesiones_cliente` (`posto_id`);--> statement-breakpoint
CREATE TABLE `turnos_caja` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`abierto_en` integer NOT NULL,
	`abierto_por` integer NOT NULL,
	`fondo_centavos` integer NOT NULL,
	`cerrado_en` integer,
	`cerrado_por` integer,
	`esperado_centavos` integer,
	`contado_centavos` integer,
	`nota_cierre` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`abierto_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cerrado_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "turnos_fondo" CHECK("turnos_caja"."fondo_centavos" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `una_caja_abierta` ON `turnos_caja` ((1)) WHERE "turnos_caja"."cerrado_en" is null;--> statement-breakpoint
CREATE TABLE `usuarios` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`usuario` text NOT NULL,
	`nombre` text NOT NULL,
	`clave_hash` text NOT NULL,
	`rol` text NOT NULL,
	`activo` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `usuarios_usuario_unique` ON `usuarios` (`usuario`);