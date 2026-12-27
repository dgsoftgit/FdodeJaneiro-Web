// Generado por scripts/empaquetar-migraciones.ts: no editar a mano.
export const MIGRACIONES: { nombre: string; pasos: string[] }[] = [
  {
    "nombre": "0000_inicial",
    "pasos": [
      "CREATE TABLE `anulaciones` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`pedido_item_id` integer NOT NULL,\n\t`cantidad` integer NOT NULL,\n\t`motivo` text NOT NULL,\n\t`usuario_id` integer NOT NULL,\n\t`creado_en` integer NOT NULL,\n\tFOREIGN KEY (`pedido_item_id`) REFERENCES `pedido_items`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,\n\tCONSTRAINT \"anulaciones_cantidad\" CHECK(\"anulaciones\".\"cantidad\" > 0)\n);",
      "CREATE INDEX `anulaciones_item` ON `anulaciones` (`pedido_item_id`);",
      "CREATE TABLE `categorias` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`nombre` text NOT NULL,\n\t`orden` integer DEFAULT 0 NOT NULL,\n\t`sector` text DEFAULT 'barra' NOT NULL,\n\t`iva` text DEFAULT '10' NOT NULL\n);",
      "CREATE UNIQUE INDEX `categorias_nombre_unique` ON `categorias` (`nombre`);",
      "CREATE TABLE `configuracion` (\n\t`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,\n\t`nombre_bar` text DEFAULT 'FdodeJaneiro' NOT NULL,\n\t`moneda` text DEFAULT 'Gs.' NOT NULL,\n\t`minutos_amarillo` integer DEFAULT 5 NOT NULL,\n\t`minutos_rojo` integer DEFAULT 10 NOT NULL,\n\t`hora_jornada` integer DEFAULT 6 NOT NULL,\n\t`huso_horario` integer DEFAULT -3 NOT NULL,\n\tCONSTRAINT \"configuracion_unica\" CHECK(\"configuracion\".\"id\" = 1)\n);",
      "CREATE TABLE `cuentas` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`posto_id` integer NOT NULL,\n\t`abierta_en` integer NOT NULL,\n\t`cerrada_en` integer,\n\t`cobrada_por` integer,\n\t`total_centavos` integer DEFAULT 0 NOT NULL,\n\t`pendientes` integer DEFAULT 0 NOT NULL,\n\tFOREIGN KEY (`posto_id`) REFERENCES `postos`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`cobrada_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "CREATE UNIQUE INDEX `una_cuenta_abierta_por_posto` ON `cuentas` (`posto_id`) WHERE \"cuentas\".\"cerrada_en\" is null;",
      "CREATE INDEX `cuentas_posto` ON `cuentas` (`posto_id`);",
      "CREATE TABLE `datos_fiscales` (\n\t`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,\n\t`razon_social` text DEFAULT '' NOT NULL,\n\t`ruc` text DEFAULT '' NOT NULL,\n\t`nombre_fantasia` text DEFAULT '' NOT NULL,\n\t`actividad` text DEFAULT '' NOT NULL,\n\t`direccion` text DEFAULT '' NOT NULL,\n\t`ciudad` text DEFAULT '' NOT NULL,\n\t`telefono` text DEFAULT '' NOT NULL,\n\t`timbrado` text DEFAULT '' NOT NULL,\n\t`timbrado_desde` text,\n\t`timbrado_hasta` text,\n\t`establecimiento` text DEFAULT '' NOT NULL,\n\t`punto_expedicion` text DEFAULT '' NOT NULL,\n\t`numero_desde` integer,\n\t`numero_hasta` integer,\n\t`proximo_numero` integer,\n\t`leyenda` text DEFAULT '' NOT NULL,\n\t`actualizado_en` integer NOT NULL,\n\tCONSTRAINT \"datos_fiscales_unico\" CHECK(\"datos_fiscales\".\"id\" = 1)\n);",
      "CREATE TABLE `insumos` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`nombre` text NOT NULL,\n\t`unidad` text NOT NULL,\n\t`cantidad` integer DEFAULT 0 NOT NULL,\n\t`minimo` integer DEFAULT 0 NOT NULL,\n\tCONSTRAINT \"insumos_no_negativo\" CHECK(\"insumos\".\"cantidad\" >= 0)\n);",
      "CREATE UNIQUE INDEX `insumos_nombre_unique` ON `insumos` (`nombre`);",
      "CREATE TABLE `intentos` (\n\t`clave` text PRIMARY KEY NOT NULL,\n\t`n` integer NOT NULL,\n\t`hasta` integer NOT NULL\n);",
      "CREATE TABLE `llamados` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`posto_id` integer NOT NULL,\n\t`tipo` text NOT NULL,\n\t`forma_pago` text,\n\t`creado_en` integer NOT NULL,\n\t`cerrado_en` integer,\n\t`cierre` text,\n\t`cerrado_por` integer,\n\tFOREIGN KEY (`posto_id`) REFERENCES `postos`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`cerrado_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "CREATE UNIQUE INDEX `un_llamado_abierto` ON `llamados` (`posto_id`,`tipo`) WHERE \"llamados\".\"cerrado_en\" is null;",
      "CREATE INDEX `llamados_creado` ON `llamados` (`creado_en`);",
      "CREATE TABLE `movimientos_stock` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`insumo_id` integer NOT NULL,\n\t`tipo` text NOT NULL,\n\t`cantidad` integer NOT NULL,\n\t`nota` text DEFAULT '' NOT NULL,\n\t`usuario_id` integer,\n\t`pedido_id` integer,\n\t`creado_en` integer NOT NULL,\n\tFOREIGN KEY (`insumo_id`) REFERENCES `insumos`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`pedido_id`) REFERENCES `pedidos`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "CREATE INDEX `movimientos_insumo` ON `movimientos_stock` (`insumo_id`,`id`);",
      "CREATE INDEX `movimientos_pedido` ON `movimientos_stock` (`pedido_id`);",
      "CREATE TABLE `pagos` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`cuenta_id` integer NOT NULL,\n\t`turno_id` integer,\n\t`forma` text NOT NULL,\n\t`monto_centavos` integer NOT NULL,\n\t`recibido_centavos` integer,\n\t`usuario_id` integer NOT NULL,\n\t`creado_en` integer NOT NULL,\n\tFOREIGN KEY (`cuenta_id`) REFERENCES `cuentas`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`turno_id`) REFERENCES `turnos_caja`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,\n\tCONSTRAINT \"pagos_monto\" CHECK(\"pagos\".\"monto_centavos\" > 0),\n\tCONSTRAINT \"pagos_recibido\" CHECK(\"pagos\".\"recibido_centavos\" is null or (\"pagos\".\"forma\" = 'efectivo' and \"pagos\".\"recibido_centavos\" >= \"pagos\".\"monto_centavos\"))\n);",
      "CREATE INDEX `pagos_cuenta` ON `pagos` (`cuenta_id`);",
      "CREATE INDEX `pagos_creado` ON `pagos` (`creado_en`);",
      "CREATE INDEX `pagos_turno` ON `pagos` (`turno_id`);",
      "CREATE TABLE `pedido_items` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`pedido_id` integer NOT NULL,\n\t`producto_id` integer NOT NULL,\n\t`nombre` text NOT NULL,\n\t`precio_centavos` integer NOT NULL,\n\t`cantidad` integer NOT NULL,\n\t`anuladas` integer DEFAULT 0 NOT NULL,\n\t`nota` text DEFAULT '' NOT NULL,\n\tFOREIGN KEY (`pedido_id`) REFERENCES `pedidos`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,\n\tCONSTRAINT \"items_cantidad\" CHECK(\"pedido_items\".\"cantidad\" > 0),\n\tCONSTRAINT \"items_anuladas\" CHECK(\"pedido_items\".\"anuladas\" between 0 and \"pedido_items\".\"cantidad\")\n);",
      "CREATE INDEX `items_pedido` ON `pedido_items` (`pedido_id`);",
      "CREATE TABLE `pedidos` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`cuenta_id` integer NOT NULL,\n\t`estado` text DEFAULT 'pendiente' NOT NULL,\n\t`creado_en` integer NOT NULL,\n\t`atendido_en` integer,\n\t`atendido_por` integer,\n\t`motivo_cancelacion` text,\n\t`cancelado_por` integer,\n\t`cargado_por` integer,\n\t`clave` text NOT NULL,\n\tFOREIGN KEY (`cuenta_id`) REFERENCES `cuentas`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`atendido_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`cancelado_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`cargado_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "CREATE UNIQUE INDEX `pedidos_clave_unique` ON `pedidos` (`clave`);",
      "CREATE INDEX `pedidos_cuenta` ON `pedidos` (`cuenta_id`);",
      "CREATE INDEX `pedidos_creado` ON `pedidos` (`creado_en`);",
      "CREATE INDEX `pedidos_pendientes` ON `pedidos` (`creado_en`) WHERE \"pedidos\".\"estado\" = 'pendiente';",
      "CREATE TABLE `postos` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`numero` integer NOT NULL,\n\t`token` text NOT NULL,\n\t`activo` integer DEFAULT true NOT NULL,\n\tCONSTRAINT \"postos_numero_rango\" CHECK(\"postos\".\"numero\" between 1 and 520)\n);",
      "CREATE UNIQUE INDEX `postos_numero_unique` ON `postos` (`numero`);",
      "CREATE UNIQUE INDEX `postos_token_unique` ON `postos` (`token`);",
      "CREATE TABLE `productos` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`categoria_id` integer NOT NULL,\n\t`nombre` text NOT NULL,\n\t`descripcion` text DEFAULT '' NOT NULL,\n\t`precio_centavos` integer NOT NULL,\n\t`activo` integer DEFAULT true NOT NULL,\n\tFOREIGN KEY (`categoria_id`) REFERENCES `categorias`(`id`) ON UPDATE no action ON DELETE no action,\n\tCONSTRAINT \"productos_precio\" CHECK(\"productos\".\"precio_centavos\" >= 0)\n);",
      "CREATE TABLE `recetas` (\n\t`producto_id` integer NOT NULL,\n\t`insumo_id` integer NOT NULL,\n\t`cantidad` integer NOT NULL,\n\tPRIMARY KEY(`producto_id`, `insumo_id`),\n\tFOREIGN KEY (`producto_id`) REFERENCES `productos`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`insumo_id`) REFERENCES `insumos`(`id`) ON UPDATE no action ON DELETE no action,\n\tCONSTRAINT \"recetas_cantidad\" CHECK(\"recetas\".\"cantidad\" > 0)\n);",
      "CREATE INDEX `recetas_insumo` ON `recetas` (`insumo_id`);",
      "CREATE TABLE `retiros_caja` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`turno_id` integer NOT NULL,\n\t`monto_centavos` integer NOT NULL,\n\t`motivo` text NOT NULL,\n\t`usuario_id` integer NOT NULL,\n\t`creado_en` integer NOT NULL,\n\tFOREIGN KEY (`turno_id`) REFERENCES `turnos_caja`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,\n\tCONSTRAINT \"retiros_monto\" CHECK(\"retiros_caja\".\"monto_centavos\" > 0)\n);",
      "CREATE INDEX `retiros_turno` ON `retiros_caja` (`turno_id`);",
      "CREATE TABLE `sesiones` (\n\t`token_hash` text PRIMARY KEY NOT NULL,\n\t`usuario_id` integer NOT NULL,\n\t`vence_en` integer NOT NULL,\n\tFOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "CREATE INDEX `sesiones_usuario` ON `sesiones` (`usuario_id`);",
      "CREATE TABLE `sesiones_cliente` (\n\t`token_hash` text PRIMARY KEY NOT NULL,\n\t`posto_id` integer NOT NULL,\n\t`vence_en` integer NOT NULL,\n\tFOREIGN KEY (`posto_id`) REFERENCES `postos`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "CREATE INDEX `sesiones_cliente_posto` ON `sesiones_cliente` (`posto_id`);",
      "CREATE TABLE `turnos_caja` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`abierto_en` integer NOT NULL,\n\t`abierto_por` integer NOT NULL,\n\t`fondo_centavos` integer NOT NULL,\n\t`cerrado_en` integer,\n\t`cerrado_por` integer,\n\t`esperado_centavos` integer,\n\t`contado_centavos` integer,\n\t`nota_cierre` text DEFAULT '' NOT NULL,\n\tFOREIGN KEY (`abierto_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`cerrado_por`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,\n\tCONSTRAINT \"turnos_fondo\" CHECK(\"turnos_caja\".\"fondo_centavos\" >= 0)\n);",
      "CREATE UNIQUE INDEX `una_caja_abierta` ON `turnos_caja` ((1)) WHERE \"turnos_caja\".\"cerrado_en\" is null;",
      "CREATE TABLE `usuarios` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`usuario` text NOT NULL,\n\t`nombre` text NOT NULL,\n\t`clave_hash` text NOT NULL,\n\t`rol` text NOT NULL,\n\t`activo` integer DEFAULT true NOT NULL\n);",
      "CREATE UNIQUE INDEX `usuarios_usuario_unique` ON `usuarios` (`usuario`);"
    ]
  },
  {
    "nombre": "0001_200_postos_sin_qr",
    "pasos": [
      "-- Quedan las mesas 1 a 200 y los mostradores. Las 201 a 500 se desactivan (no se borran: tienen ventas asociadas).\nUPDATE `postos` SET `activo` = 0 WHERE `numero` BETWEEN 201 AND 500;",
      "-- Sin pedidos por QR, las sesiones de los celulares ya no sirven.\nDELETE FROM `sesiones_cliente`;"
    ]
  },
  {
    "nombre": "0002_mis_postos",
    "pasos": [
      "CREATE TABLE `mozo_postos` (\n\t`usuario_id` integer NOT NULL,\n\t`posto_id` integer NOT NULL,\n\t`puntos` real NOT NULL,\n\t`ultimo` integer NOT NULL,\n\tPRIMARY KEY(`usuario_id`, `posto_id`),\n\tFOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`posto_id`) REFERENCES `postos`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "-- Arranca con lo ya trabajado: los pedidos que cada mozo entrego en las mesas.\nINSERT INTO `mozo_postos` (`usuario_id`, `posto_id`, `puntos`, `ultimo`)\nSELECT p.`atendido_por`, c.`posto_id`, count(*), max(p.`atendido_en`)\nFROM `pedidos` p JOIN `cuentas` c ON c.`id` = p.`cuenta_id`\nWHERE p.`atendido_por` IS NOT NULL AND p.`atendido_en` IS NOT NULL\nGROUP BY p.`atendido_por`, c.`posto_id`;"
    ]
  },
  {
    "nombre": "0003_stock_sin_limite",
    "pasos": [
      "ALTER TABLE `configuracion` ADD `control_stock` integer DEFAULT false NOT NULL;",
      "-- Se rehace `insumos` sin la regla de \"no negativo\". El objeto no deja apagar las claves foraneas: se posponen hasta\n-- el final de la transaccion, y por eso las filas se vuelven a insertar en la tabla nueva (renombrarla no alcanza).\nPRAGMA defer_foreign_keys = ON;",
      "CREATE TABLE `insumos_copia` AS SELECT * FROM `insumos`;",
      "DROP TABLE `insumos`;",
      "CREATE TABLE `insumos` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`nombre` text NOT NULL,\n\t`unidad` text NOT NULL,\n\t`cantidad` integer DEFAULT 0 NOT NULL,\n\t`minimo` integer DEFAULT 0 NOT NULL\n);",
      "INSERT INTO `insumos` (`id`, `nombre`, `unidad`, `cantidad`, `minimo`) SELECT `id`, `nombre`, `unidad`, `cantidad`, `minimo` FROM `insumos_copia`;",
      "DROP TABLE `insumos_copia`;",
      "CREATE UNIQUE INDEX `insumos_nombre_unique` ON `insumos` (`nombre`);"
    ]
  },
  {
    "nombre": "0004_corregir_cobros",
    "pasos": [
      "CREATE TABLE `correcciones_cobro` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`cuenta_id` integer NOT NULL,\n\t`turno_id` integer NOT NULL,\n\t`tipo` text NOT NULL,\n\t`antes` text NOT NULL,\n\t`despues` text NOT NULL,\n\t`motivo` text NOT NULL,\n\t`usuario_id` integer NOT NULL,\n\t`creado_en` integer NOT NULL,\n\tFOREIGN KEY (`cuenta_id`) REFERENCES `cuentas`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`turno_id`) REFERENCES `turnos_caja`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "CREATE INDEX `correcciones_turno` ON `correcciones_cobro` (`turno_id`);",
      "CREATE INDEX `correcciones_cuenta` ON `correcciones_cobro` (`cuenta_id`);"
    ]
  },
  {
    "nombre": "0005_cajas_e_impresoras",
    "pasos": [
      "CREATE TABLE `cajas` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`nombre` text NOT NULL,\n\t`activa` integer DEFAULT true NOT NULL,\n\t`pc_id` integer,\n\t`impresora` text DEFAULT '' NOT NULL,\n\t`tildes` integer DEFAULT true NOT NULL,\n\tFOREIGN KEY (`pc_id`) REFERENCES `pcs`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "CREATE UNIQUE INDEX `cajas_nombre_unique` ON `cajas` (`nombre`);",
      "CREATE TABLE `impresiones` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`caja_id` integer NOT NULL,\n\t`pc_id` integer NOT NULL,\n\t`impresora` text NOT NULL,\n\t`contenido` text NOT NULL,\n\t`estado` text DEFAULT 'pendiente' NOT NULL,\n\t`error` text DEFAULT '' NOT NULL,\n\t`usuario_id` integer NOT NULL,\n\t`creado_en` integer NOT NULL,\n\tFOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`pc_id`) REFERENCES `pcs`(`id`) ON UPDATE no action ON DELETE no action,\n\tFOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action\n);",
      "CREATE INDEX `impresiones_pc` ON `impresiones` (`pc_id`,`estado`);",
      "CREATE TABLE `pcs` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`nombre` text NOT NULL,\n\t`token_hash` text NOT NULL,\n\t`impresoras` text NOT NULL,\n\t`instalada` integer DEFAULT false NOT NULL\n);",
      "CREATE UNIQUE INDEX `pcs_nombre_unique` ON `pcs` (`nombre`);",
      "CREATE UNIQUE INDEX `pcs_token_hash_unique` ON `pcs` (`token_hash`);",
      "DROP INDEX `una_caja_abierta`;",
      "ALTER TABLE `turnos_caja` ADD `caja_id` integer DEFAULT 1 NOT NULL;",
      "CREATE UNIQUE INDEX `una_caja_abierta` ON `turnos_caja` (`caja_id`) WHERE \"turnos_caja\".\"cerrado_en\" is null;"
    ]
  },
  {
    "nombre": "0006_ultimo_respaldo",
    "pasos": [
      "ALTER TABLE `configuracion` ADD `ultimo_respaldo` integer;"
    ]
  }
];
