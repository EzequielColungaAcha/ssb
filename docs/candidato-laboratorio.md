# Candidato de laboratorio · revisión 2

1 de enero de 2027 · base `2b5ffae` · versión `1.3.8` · sin commit, sin publicación.

Esta corrida es de laboratorio, con datos sintéticos y perfiles aislados. No declara cumplimiento en la Lenovo TB-X505F. `docs/auditoria-ssb.md` no se modificó. La cifra anterior de 132 ms queda invalidada: el script trataba la ausencia de Proceder al Pago como carrito vacío, y ese botón ya no está antes del clic.

## Controles

- `node --import ./tests/register-ts.mjs --test tests/*.test.ts`: 154/154.
- `pnpm typecheck`: verde.
- `pnpm lint`: 0 errores, 4 avisos de Fast Refresh ya conocidos.
- Chrome 159.0.8154.107, viewport 1280 × 800, CPU 4×.
- Scripts: `docs/lab-checkout.cjs`, `docs/lab-kds-drain.cjs`, `docs/lab-kds-hour.cjs`, `docs/lab-combo-export.cjs`, `docs/lab-install.cjs`, `docs/lab-review1.cjs`, `docs/lab-recovery.cjs`, `docs/medir-ssb.cjs`.

## Revisión 2 · cocina

Pruebas en `tests/review2Fixes.test.ts`, con fake-indexeddb.

- PUT abandonado con ID confirmado, dueño anterior y bloqueo vencido: la recuperación lo deja `failed` y reintentable. El envío siguiente hace un PUT y termina `synced`.
- POST ambiguo abandonado: queda `uncertain` y no se reenvía.
- Un intento `sending` vivo no aparece en la lista de inciertos.
- Tras recuperar, el token queda inválido y una escritura tardía no pisa la venta.
- Seis reenvíos exitosos seguidos no agotan el presupuesto. El contador vuelve a 0 al sincronizar.
- URL ausente: la venta queda `failed`, `kds_post_started` falso, sin POST y fuera de inciertos.
- La conciliación borra el token.
- El timeout cubre la lectura del cuerpo: la venta queda incierta en unos 8 s.
- Dos pestañas, primer POST demorado 2,5 s, dos ventas distintas, sin reintento manual: 2 POST, ventas 1 y 2 `synced`. La misma venta, con la otra pestaña recargada durante el envío: 1 POST adicional y las tres ventas `synced`.
- Una venta `failed` con ID confirmado y 5 intentos no se reprograma. El sondeo fijo de 1 s se reemplazó por avisos de trabajo y un temporizador puntual para trabajo elegible o vencimiento del bloqueo. Con la cola vacía y con una sola venta agotada, el drenaje inicial dejó 12 lecturas `getAllByIndex` y 0 envíos. A los 500, 1500, 2500 y 3000 ms las lecturas siguieron en 12. Las pruebas exigen 2,5 s de reposo sin lecturas adicionales tras ese drenaje. Con el consumidor detenido no hubo más lecturas.
- El POS arranca un solo consumidor. El envío tras el cobro y el drenaje automático revalidan `synced` y no reclaman esa venta. El reenvío manual desde el historial sigue pudiendo hacer PUT. Si el consumidor marca una venta incierta en segundo plano, el aviso de cola actualiza la lista de inciertos.
- Arranque con una venta pendiente: 1 POST y la venta queda `synced`. Con el bloqueo de otra pestaña, no hubo POST mientras el bloqueo seguía vivo. Al liberarlo, 1 POST y la venta quedó `synced`.
- Un drenaje automático no reclama una venta que pasó a `synced` durante la espera. El reenvío manual de esa venta sí hace PUT.

## Cobro real

`docs/lab-checkout.cjs` mide dentro de la página con `performance.now` desde el click. Registra el `complete` de la transacción de venta, la aparición de El carrito está vacío, Proceder al Pago deshabilitado y el cuadro siguiente. La venta única se comprueba después. Once repeticiones. El tiempo informado es el del cuadro siguiente.

| Catálogo | Base mediana | Base p95 | Candidato mediana | Candidato p95 |
|---|---|---|---|---|
| 30 productos | 84 ms | 104 ms | 39 ms | 41 ms |
| 300 productos | 330 ms | 415 ms | 104 ms | 142 ms |

Muestras del cuadro siguiente, 30 productos. Base: 104, 96, 86, 84, 89, 68, 97, 78, 75, 69, 71. Candidato: 41, 37, 40, 35, 39, 41, 39, 33, 39, 36, 40.

Muestras, 300 productos. Base: 415, 351, 328, 315, 399, 347, 330, 305, 325, 323, 347. Candidato: 117, 104, 100, 142, 103, 134, 101, 135, 99, 133, 98.

Cocina caída 30 s, candidato: primera venta 44 ms, segunda 41 ms, ambas bajo 500 ms. La base no vació el carrito dentro de 15 s.

## Revisión 1 · navegador, repetida

Build de medición en `http://127.0.0.1:18769/ssb/`.

- Reposo tras pago exacto: `posCommits` 9, 9, 9, 9.
- Reposo con vuelto: `posCommits` 19, 19, 19, 19.
- F1: total $200, recibido $200, vuelto $0, caja 5710 → 5910.
- F3: vuelto `3x $20`, venta conciliada.
- Cobro pendiente desde Historial: caja 5950 → 6050. La vista Caja mostró `$6.050`.
- Tarifa de delivery $250 al salir de inmediato. Pausa: 275. Otra pestaña: cargo $300 y total $500.
- Dos pestañas: 2 pedidos, ventas 6 y 7 `synced`.
- Caída del KDS: venta 8 `uncertain`, aviso visible. Al reiniciar, 0 POST nuevos.
- Agotamiento con PUT 500: conteos 3, 5, 5, 5, 5, 5. El tope de 5 se mantiene. El drenaje automático consume intentos además del reenvío manual.

## Recuperación y service worker

- El barrido dejó las dos bases en versión 11.
- Migrar la base elegida la dejó en 12 con índice `kds_sync`. La base ajena siguió en 11.
- Venta posterior: número 2, stock 9, billetes de $100 de 4 a 5, `next_sale_number` 3, la venta 1 siguió `pending`.
- Tras navegar a otra ruta, el shell en caché siguió siendo el HTML de la app.

## Diez ítems

| Ítem | Criterio | Resultado de esta corrida |
|---|---|---|
| 1 Catálogo | 300 productos, 12 teclas, 0 commits de tarjeta | Escritura mediana 17 ms. Commits de tarjeta al escribir: 0. |
| 2 Fechas | Formateador reutilizado y Métricas más corta | 1983 ms la primera vez y 29 ms con formateador reutilizado. Métricas, tarea más larga: 183 ms con 30 productos y 168 ms con 300. |
| 3 Liberar POS | Cocina caída 30 s, carrito vacío bajo 500 ms y segunda venta | Candidato: 44 ms y 41 ms. |
| 4 Métricas | Una lectura de `sale_items` | `sale_items` getAll 1. |
| 5 Arranque | Una lectura de catálogo, caja y registro | products 1, cash_drawer 1, businesses 1. |
| 6 Cobro acotado | 30 productos no empeora; 300 baja | 30: 39 ms contra 84 ms. 300: 104 ms contra 330 ms. |
| 7 Paginación | Números de venta en lote | Movimientos: cursor de `cash_movements` y 100 `get` de ventas dentro de una sola transacción `getMany`. Ya no hay 100 transacciones independientes. |
| 8 Cocina | Avisos locales, espera progresiva y bytes de una hora bajo la base | No se acredita ahorro. La hora completa subió los bytes. La corrida desglosada se cortó antes de emitir contadores. |
| 9 Combos y export | Abrir combo sin get por opción; exportar sin releer recetas | Abrir combo de tres opciones: candidato 0 `get` de products, base 6. Exportar web: 0 `get` de products en ambos. |
| 10 Instalación | Bytes de instalación bajo la base; chunks inmutables; copia grande; sin red | Instalación CDP del build diario, con worker: candidato 771802, base 772170. Segunda visita: 0. El chunk `CashDrawerView` se reutilizó desde la caché anterior sin nueva petición. Icono 512: 235280 bytes. Copia de 10.000 ventas exportada. Arranque sin red con el POS visible. |

## Fase 6

El protocolo está en `docs/fase6-protocolo-tablet.md`. La medición física en la Lenovo TB-X505F sigue pendiente.

## Ítem 8 · cocina, sin acreditar ahorro

La contabilidad comparable es la misma en las dos corridas de una hora: bytes CDP de solicitudes cuyo host es el KDS simulado, más los bytes de carga de los marcos WebSocket recibidos. El script no contó mensajes recibidos. No se redujo la entrega de eventos ni se cambió el criterio.

Hora completa, terminada, ventana 3.600.000 ms, 30 cortes de socket en cada lado:

| | Base | Candidato |
|---|---|---|
| CDP cocina, total | 29803 | 33257 |
| Aciertos CDP | 207 | 236 |
| Bytes HTTP del servidor | 1999 | 2376 |
| Bytes WebSocket del servidor | 20930 | 24472 |
| Solicitudes HTTP del servidor | 210 | 239 |

El candidato gastó más. La causa medida es que recibió más carga WebSocket y hizo más solicitudes HTTP. No se acredita ahorro.

La segunda medición, la hora desglosada, se interrumpió sin datos. No dejó contadores y no se inicia otra hora.

La sonda de ocho minutos es independiente de esas dos horas. Contó mensajes en la página: base 19 mensajes y 45 intentos de conexión; candidato 22 mensajes y 13 intentos. No sustituye la hora completa.

## Pendiente

- Ítem 8: los bytes totales de la hora completa quedaron por encima de la base.
- Fase 6: falta el aparato físico.
- La versión sigue en `1.3.8`. No hay commit, publicación ni despliegue.
