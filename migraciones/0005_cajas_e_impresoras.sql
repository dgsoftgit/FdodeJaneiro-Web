CREATE TABLE `cajas` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nombre` text NOT NULL,
	`activa` integer DEFAULT true NOT NULL,
	`pc_id` integer,
	`impresora` text DEFAULT '' NOT NULL,
	`tildes` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`pc_id`) REFERENCES `pcs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cajas_nombre_unique` ON `cajas` (`nombre`);--> statement-breakpoint
CREATE TABLE `impresiones` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`caja_id` integer NOT NULL,
	`pc_id` integer NOT NULL,
	`impresora` text NOT NULL,
	`contenido` text NOT NULL,
	`estado` text DEFAULT 'pendiente' NOT NULL,
	`error` text DEFAULT '' NOT NULL,
	`usuario_id` integer NOT NULL,
	`creado_en` integer NOT NULL,
	FOREIGN KEY (`caja_id`) REFERENCES `cajas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pc_id`) REFERENCES `pcs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `impresiones_pc` ON `impresiones` (`pc_id`,`estado`);--> statement-breakpoint
CREATE TABLE `pcs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nombre` text NOT NULL,
	`token_hash` text NOT NULL,
	`impresoras` text NOT NULL,
	`instalada` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pcs_nombre_unique` ON `pcs` (`nombre`);--> statement-breakpoint
CREATE UNIQUE INDEX `pcs_token_hash_unique` ON `pcs` (`token_hash`);--> statement-breakpoint
DROP INDEX `una_caja_abierta`;--> statement-breakpoint
ALTER TABLE `turnos_caja` ADD `caja_id` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `una_caja_abierta` ON `turnos_caja` (`caja_id`) WHERE "turnos_caja"."cerrado_en" is null;