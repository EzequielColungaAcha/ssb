# Fase 5 · Recuperación DB_VERSION 12

1 de enero de 2027 · versión de la app `1.3.8` · artefacto no publicado.

La fase 4 subió `DB_VERSION` de 11 a 12 para el índice `kds_sync` en `sales`. Una app que pide versión 11 no abre una base ya migrada. Restaurar el JSON previo descartaría ventas, caja y cola posteriores. El camino principal de reversión es el build de recuperación.

## Artefacto

- `recovery/index.html`
- `recovery/recover.js`

El barrido abre cada base de negocio sin pedir versión y no la migra. Informa versión, último número, próximo número, stock, caja, cola y si faltan almacenes. La migración a 12 se hace solo sobre la base elegida y crea el índice `kds_sync` si falta. No borra ventas, stock, caja, ajustes ni cola. No se publica.

## Comprobación de laboratorio

`docs/lab-recovery.cjs`, origen `http://127.0.0.1:18767`.

1. Se creó `POS_DB_lab_v11` en versión 11, con una venta, stock 10, cuatro billetes de $100, `next_sale_number` 2 y cola `pending`. También se creó `POS_DB_foreign_lab` en versión 11.
2. El barrido dejó ambas bases en versión 11.
3. Migrar solo `POS_DB_lab_v11` la dejó en versión 12 con índice `kds_sync`. La base ajena siguió en 11.
4. La app abrió esa base y registró la venta 2. Quedó stock 9, cinco billetes de $100, `next_sale_number` 3 y la venta 1 siguió `pending`.

Antes de migrar, la cola de una base 11 sin índice `kds_sync` se informa en 0 porque el barrido no crea el índice. Después de migrar, la venta pendiente aparece.

La copia JSON queda como respaldo previo, no como reversión después de cobrar.
