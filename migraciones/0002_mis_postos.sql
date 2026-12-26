CREATE TABLE `mozo_postos` (
	`usuario_id` integer NOT NULL,
	`posto_id` integer NOT NULL,
	`puntos` real NOT NULL,
	`ultimo` integer NOT NULL,
	PRIMARY KEY(`usuario_id`, `posto_id`),
	FOREIGN KEY (`usuario_id`) REFERENCES `usuarios`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`posto_id`) REFERENCES `postos`(`id`) ON UPDATE no action ON DELETE no action
);

--> statement-breakpoint
-- Arranca con lo ya trabajado: los pedidos que cada mozo entrego en las mesas.
INSERT INTO `mozo_postos` (`usuario_id`, `posto_id`, `puntos`, `ultimo`)
SELECT p.`atendido_por`, c.`posto_id`, count(*), max(p.`atendido_en`)
FROM `pedidos` p JOIN `cuentas` c ON c.`id` = p.`cuenta_id`
WHERE p.`atendido_por` IS NOT NULL AND p.`atendido_en` IS NOT NULL
GROUP BY p.`atendido_por`, c.`posto_id`;
