CREATE TABLE `correcciones_cobro` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`cuenta_id` integer NOT NULL,
	`turno_id` integer NOT NULL,
	`tipo` text NOT NULL,
	`antes` text NOT NULL,
	`despues` text NOT NULL,
	`motivo` text NOT NULL,
	`usuario_id` integer NOT NULL,
	`creado_en` integer NOT NULL,
	FOREIGN KEY (`cuenta_id`) REFERENCES `cuentas`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`turno_id`) REFERENCES `turnos_caja`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `correcciones_turno` ON `correcciones_cobro` (`turno_id`);--> statement-breakpoint
CREATE INDEX `correcciones_cuenta` ON `correcciones_cobro` (`cuenta_id`);