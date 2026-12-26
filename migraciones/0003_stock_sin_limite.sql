ALTER TABLE `configuracion` ADD `control_stock` integer DEFAULT false NOT NULL;
--> statement-breakpoint
-- Se rehace `insumos` sin la regla de "no negativo". El objeto no deja apagar las claves foraneas: se posponen hasta
-- el final de la transaccion, y por eso las filas se vuelven a insertar en la tabla nueva (renombrarla no alcanza).
PRAGMA defer_foreign_keys = ON;
--> statement-breakpoint
CREATE TABLE `insumos_copia` AS SELECT * FROM `insumos`;
--> statement-breakpoint
DROP TABLE `insumos`;
--> statement-breakpoint
CREATE TABLE `insumos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nombre` text NOT NULL,
	`unidad` text NOT NULL,
	`cantidad` integer DEFAULT 0 NOT NULL,
	`minimo` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
INSERT INTO `insumos` (`id`, `nombre`, `unidad`, `cantidad`, `minimo`) SELECT `id`, `nombre`, `unidad`, `cantidad`, `minimo` FROM `insumos_copia`;
--> statement-breakpoint
DROP TABLE `insumos_copia`;
--> statement-breakpoint
CREATE UNIQUE INDEX `insumos_nombre_unique` ON `insumos` (`nombre`);
