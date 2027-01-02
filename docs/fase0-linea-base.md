# Fase 0 · Línea base de laboratorio

1 de enero de 2027 · commit `2b5ffae` · versión `1.3.8` · sin cambios de código de producto.

Esta tabla es la base de las fases 1 a 5. No declara cumplimiento en la Lenovo TB-X505F.

## Procedimiento

- Build de producción de `2b5ffae` servido en `http://127.0.0.1:18767/ssb/`.
- Chrome `/usr/bin/google-chrome-stable` 159.0.8154.107, viewport 1280 × 800, CPU 4×, perfil efímero, negocio sintético, 10.000 ventas y 20.000 líneas, KDS apagado, PWA ya instalada.
- Script `docs/medir-ssb.cjs`, con ganchos de `get`, `openCursor`, mutaciones de tarjetas, `performance` resource timing y CDP `Network.loadingFinished`.
- Los contadores de commits de React (`posCommits`, `cardCommits`) quedaron en 0 porque el build de `2b5ffae` no los expone. El observador de mutaciones también quedó en 0 durante la escritura. Esos renders se miden en el candidato de la fase 4.
- Registro crudo: `/tmp/ssb-fase0-medicion.txt`.

## Arranque y bytes

| Medida | Valor |
|---|---|
| Recursos de arranque del POS | 4 |
| Bytes encoded de arranque | 770413 |
| Bytes encoded tras visitar las vistas | 1404120 |
| Bytes de red CDP en pasos con PWA en caché | 0 |

## 30 productos

| Vista | Nodos DOM | Lecturas destacadas | Tareas largas (ms) |
|---|---|---|---|
| POS | 357 | catálogo y caja duplicados; `app_settings` get 6 | ninguna ≥ 50 |
| Historial | 777 | `sales` getAll 1 | 50 |
| Métricas | 793 | `sale_items` getAll 3 | 110, 86, 164, **2242**, 211 |
| Caja | 620 | `cash_drawer` getAll 3 | ninguna ≥ 50 |
| Movimientos | 1647 | `sales` get 100 en serie | 302, 66 |
| Productos | 418 | catálogo 1 | ninguna ≥ 50 |
| Materia Prima | 392 | ingredientes 1 | ninguna ≥ 50 |
| Configuración | 621 | `app_settings` get 1 | ninguna ≥ 50 |

Escritura del nombre, 12 teclas (ms): 20, 17, 17, 17, 18, 17, 17, 16, 17, 16, 17, 17. Mediana 17.

Formato aislado de 10.000 fechas: 2041 ms con `toLocaleDateString` por fecha; 31 ms con `Intl.DateTimeFormat` reutilizado; etiquetas idénticas.

## 300 productos

| Vista | Nodos DOM | Lecturas destacadas | Tareas largas (ms) |
|---|---|---|---|
| POS | 2247 | mismas lecturas duplicadas que con 30 | 118, 90, 72, 73, 66, 74, 70 |
| Historial | 2667 | `sales` getAll 1 | 93 |
| Métricas | 2953 | `sale_items` getAll 3 | 84, 88, 91, 163, **2255**, 108 |
| Caja | 2510 | `cash_drawer` getAll 3 | 110 |
| Movimientos | 3537 | `sales` get 100 en serie | 252, 56 |
| Productos | 2308 | catálogo 1 | 95 |
| Materia Prima | 2282 | ingredientes 1 | 89 |
| Configuración | 2511 | `app_settings` get 1 | 99 |

Escritura del nombre, 12 teclas (ms): 96, 86, 88, 94, 82, 82, 84, 76, 71, 72, 72, 74. Mediana 83.

Durante la escritura con 300 productos hubo tareas largas de 70 a 93 ms.

## Contraste con la auditoría

Los nodos DOM coinciden con `docs/auditoria-ssb.md` (POS 357 / 2247, Historial 777 / 2667). La escritura y la pausa de Métricas quedan en el mismo orden. Esta corrida usa Chrome 159, no el Chromium 151 de la auditoría. Las cifras de esta tabla son la base oficial de laboratorio para el candidato.
