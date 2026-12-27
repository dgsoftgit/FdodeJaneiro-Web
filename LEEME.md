# FdodeJaneiro Web

El sistema del bar FdodeJaneiro (200 Postos con pedidos que carga el mozo, barra, cocina, mozo, caja, admin y gerencia) en internet,
sobre el plan gratis de Cloudflare. Es un proyecto aparte del sistema local: no comparten nada.

Dirección: https://fdodejaneiro-bar.dgsoftpy.workers.dev

## Cómo está armado
- **Worker** `fdodejaneiro-bar`: sirve la web y las fotos (`dist/`) y pasa cada `/api/*` a un único **Durable Object** `BarDO`.
- **BarDO**: la app (Hono) y toda la base (SQLite). Atiende una operación por vez, así que crear pedidos, cobrar o mover cuentas no se pisan.
- **Tiempo real**: WebSockets con hibernación (el latido no cuenta como pedido).
- **Caché en memoria** de la carta, la configuración, los tickets y los ítems de los pedidos, para no gastar el límite de filas leídas.
- Sin música (derechos de autor).

## Comandos
| | |
|---|---|
| `npm run dev:worker` y `npm run dev` | Probar en la compu (API en :8787, web en :5173) |
| `npm test` | Tests (Cloudflare vitest) |
| `npm run typecheck` | Tipos |
| `npm run deploy` | Compilar (con las fotos de `productos img/`) y publicar |
| `npm run db:generate` | Después de cambiar `src/worker/db/schema.ts`: nueva migración |
| `ADMIN_CLAVE=... npm run respaldo` | Bajar un respaldo completo a `respaldos/` |
| `node scripts/exportar-carta-local.ts` | Leer (solo lectura) la carta del sistema local a `datos/carta-local.json` |
| `ADMIN_CLAVE=... node scripts/importar-carta.ts` | Subir esa carta (una sola vez: si ya hay carta, se rechaza) |
| `SIM_CLAVE=... npm run simular -- --mesas 200 --mozos 8 --segundos 100` | Simular una noche contra `wrangler dev` y medir el consumo |

## Postos
Mesas 1 a 200, mostradores 501 a 505 y especiales 506 a 508 (Mateo, Grupo e Invitado Especial; los nombres están en `src/compartido/postos.ts`). La cantidad de mesas está en `MESAS` (`src/worker/db/seed.ts` y `web/src/compartido/api.ts`).
El pedido por QR se dio de baja: los pedidos los carga el mozo. Las mesas 201 a 500 quedaron desactivadas, con su historial.

**Posto de cada caja** (509 a 520: caja 1 a 12): se crea solo con la caja. Cada caja ve solo el suyo (las mesas las atiende y cobra el mozo). El cajero carga pedidos únicamente ahí, y puede anular productos sin entregar, con motivo.

**Mis Postos**: el sistema aprende qué mesas atiende cada mozo (al cargar, entregar o cobrar) y le muestra hasta 12 botones para cargar el pedido directo. Lo aprendido pierde la mitad de su peso cada 12 horas (`src/worker/pedidos/zonas.ts`).

## Corregir un cobro
En Caja, "Corregir un cobro": el cajero o el encargado cambian la forma de pago o reabren la cuenta, con motivo. Solo mientras siga abierta la caja en que se cobró. Las correcciones se ven en el arqueo (`src/worker/caja/correcciones.ts`).

## Cajas e impresoras
Cada caja tiene su fondo, su cierre y su arqueo. Al cobrar se elige en qué caja entra la plata (queda recordada en cada aparato).

En Admin, Impresoras se elige la impresora de cada caja. La maneja un programa chico instalado en la PC de esa caja (Windows): se descarga de ahí mismo, se conecta por WebSocket y manda el ticket (ESC/POS, 80 mm) a la impresora de Windows, sea USB o de red. El texto del programa está en `src/worker/impresion/programa.ts` y el diseño del ticket en `src/worker/impresion/ticket.ts`.
El ticket de cuenta no es una factura.

## Respaldo
Admin, Configuración: descargar y restaurar. Restaurar reemplaza todos los datos (entero o nada), borra las sesiones y antes baja una copia de lo actual. Sirven los respaldos de versiones anteriores.
Cada fila cargada gasta 1 + sus índices del límite diario de escritura, y cada fila borrada 1: si no entra (80.000), la pantalla ofrece cargar solo el historial reciente (`src/compartido/respaldo.ts`).
La caja cerrada avisa si hace un día o más que no se descarga uno.

## Stock
Hoy no limita los pedidos: se registran igual y el stock puede quedar negativo. Se cambia en Admin, Configuración ("No aceptar pedidos sin stock").

## Fotos de la carta
Se ponen en `productos img/` con el nombre exacto del producto y se publica (`npm run deploy`).

## Límites del plan gratis (por día, se reinician a las 21:00 de Paraguay)
100.000 pedidos al objeto, 5.000.000 de filas leídas y 100.000 escritas. Si se pasa uno, el sistema deja de responder hasta el reinicio (no se cobra).
El consumo desde que arrancó el objeto se ve en `/api/admin/consumo` (admin o gerencia).

## Primer arranque
La clave inicial del usuario `admin` sale del secreto `ADMIN_CLAVE_INICIAL` (`npx wrangler secret put ADMIN_CLAVE_INICIAL`).
Después de entrar, cambiarla y crear los usuarios reales.
