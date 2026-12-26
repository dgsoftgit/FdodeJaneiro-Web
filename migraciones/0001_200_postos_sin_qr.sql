-- Quedan las mesas 1 a 200 y los mostradores. Las 201 a 500 se desactivan (no se borran: tienen ventas asociadas).
UPDATE `postos` SET `activo` = 0 WHERE `numero` BETWEEN 201 AND 500;
--> statement-breakpoint
-- Sin pedidos por QR, las sesiones de los celulares ya no sirven.
DELETE FROM `sesiones_cliente`;
