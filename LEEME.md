# FdodeJaneiro Web

El sistema del bar FdodeJaneiro (pedidos por QR en los Postos 1–500, barra, cocina, mozo, caja, admin y gerencia) en internet,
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
| `SIM_CLAVE=... npm run simular -- --mesas 500 --segundos 600` | Simular una noche contra `wrangler dev` y medir el consumo |

## Fotos de la carta
Se ponen en `productos img/` con el nombre exacto del producto y se publica (`npm run deploy`).

## Límites del plan gratis (por día, se reinician a las 21:00 de Paraguay)
100.000 pedidos al objeto, 5.000.000 de filas leídas y 100.000 escritas. Si se pasa uno, el sistema deja de responder hasta el reinicio (no se cobra).
El consumo desde que arrancó el objeto se ve en `/api/admin/consumo` (admin o gerencia).

## Primer arranque
La clave inicial del usuario `admin` sale del secreto `ADMIN_CLAVE_INICIAL` (`npx wrangler secret put ADMIN_CLAVE_INICIAL`).
Después de entrar, cambiarla y crear los usuarios reales.
