# Auditoría de SSB 1.3.8

1 de enero de 2027 · revisión 2b5ffae · POS, caja, historial, catálogo, recetas, combos, métricas, configuración, negocios, respaldo, PWA y cliente de cocina (KDS).

**Prioridad de entrega.** Primero proteger el dinero, el pedido y el carrito. Después reducir el trabajo de cada toque y eliminar la pausa de Métricas. Conservar el cobro local transaccional y el funcionamiento sin conexión.

## Qué se midió

Build de producción servido en localhost, perfil nuevo de Chromium 151.0.7922.34, 1280 × 800 CSS, CPU ralentizada 4× con DevTools, zona Buenos Aires. Un negocio sintético, 10.000 ventas, 20.000 líneas, 10.000 movimientos, productos simples de una categoría y KDS apagado. Caché de la PWA ya instalada. Estas pruebas permiten comparar cambios. La GPU, memoria, almacenamiento y temperatura de la Lenovo TB-X505F siguen sin medir. No se usaron datos comerciales, un servidor de cocina real ni el sitio publicado.

| Medición de referencia | 30 productos | 300 productos |
|---|---:|---:|
| Elementos DOM al entrar al POS | 357 | 2.247 |
| Mediana de escritura en nombre del cliente | 17 ms | 99 ms |
| Rango de 12 pulsaciones sintéticas | 16–19 ms | 84–119 ms |
| Mayor tarea larga observada al cargar POS | ninguna ≥50 ms | 131 ms |
| Mayor tarea larga al entrar a Métricas | 2.500 ms | 2.519 ms |
| Lecturas completas de líneas al entrar a Métricas | 3 | 3 |
| Elementos DOM en Historial, con POS oculto | 777 | 2.667 |

Se midió desde el evento de entrada sintético hasta el siguiente callback de animación. Es una aproximación al costo de actualizar la interfaz. No mide INP ni la presentación física del cuadro. Una corrida exploratoria anterior dio 17 y 85,5 ms de mediana respectivamente. Las tareas largas son pausas individuales del hilo principal. Las ventanas de observación son fijas y el script informa las últimas diez por tramo.

En una prueba aparte, un toque simulado agregó un producto. Tras instalar la PWA, recargar sin conexión y abrir las otras seis vistas funcionó. A 1024 × 600 el documento midió 726 px de alto y el borde inferior del botón de expansión quedó en 715 px. A 1280 × 800 y 800 × 1280 quedó dentro del área visible.

**Controles.** Compilación correcta y 84/84 pruebas aprobadas en 17 suites. TypeScript informó 15 errores, cuatro imports sin usar, ocho diagnósticos del adaptador de Recharts en `ui/chart.tsx`, dos en `existingDatabase.ts` y uno por nulos en `kdsResend.ts`. ESLint encontró tres interfaces vacías en Input, Label y Select y cuatro advertencias de Fast Refresh. Incorporar estas verificaciones al proceso de publicación una vez corregidas.

## Fallos reproducidos en navegador

### 1. Crítico · La caja descuenta vuelto aunque la pantalla muestre cero

Con un billete de $100 en caja, agregar un producto de $100, ir al pago e ingresar $200. Sin salir del pago, tocar otro producto de $100 y completar. Quedó guardado `total_amount=200`, `cash_received=200`, `change_given=0` y `bills_change={"100":1}`. La caja terminó con $200 cuando correspondían $300.

En `POSView.tsx:1339–1386,2387–2425` el desglose se actualiza al ingresar o deshacer billetes. El total sí cambia al tocar el catálogo. `saleCheckout.ts:202–247,300–366` aplica el desglose sin conciliar importes. Derivarlo del total, billetes recibidos y disponibilidad actual. Dentro de la transacción comprobar que recibido menos entregado coincide con el total en unidades monetarias enteras, validar cantidades y abortar ante diferencias. Probar también cambios de envío, edición, pago pendiente y dos pestañas. Hasta corregirlo, si cambia el pedido, volver e ingresar los billetes desde cero.

### 2. Alta · Una actualización pendiente vacía el carrito

Agregar un producto, simular el evento `controllerchange` del service worker y comprobar que queda pendiente. Agregar un segundo producto distinto. Hubo una recarga y apareció el carrito vacío. Se simuló el evento, sin desplegar otra versión.

En `POSView.tsx:3216–3223` la limpieza del efecto publica ambos indicadores en falso cada vez que cambia la cantidad de líneas o el procesamiento. `App.tsx:126–134` reacciona a ese instante. Publicar un único estado de ocupación de forma atómica y limpiar solo al desmontar. Verificar que la recarga ocurra una sola vez después de finalizar o cancelar.

### 3. Alta · Se rechaza un vuelto posible

Con un billete de $50 y tres de $20, cobrar $40 con $100. El botón quedó deshabilitado. `useCashDrawer.ts:229–261` toma primero $50 y se queda sin $10. Usar búsqueda acotada por existencias con mínima cantidad de billetes. Cubrir $60 = 3 × $20, caja vacía, importe exacto y combinaciones imposibles. Compartir el cálculo entre POS, Historial y KDS.

### 4. Media · Configuración escribe en cada pulsación

Escribir seis caracteres separados por 65 ms en la URL de actualización. Se observaron seis operaciones `put` en cada uno de `logo_config`, `businesses` y `app_settings`. La limpieza de `SettingsView.tsx:128–238` guarda el estado anterior en cada cambio de dependencia. Separar cancelación del temporizador y guardado al salir, serializar las escrituras y actualizar solo campos modificados. `ThemeContext.tsx:210–233` también sincroniza el tema. Evitar reenviarlo por cambios de URL o tarifa.

## Riesgos detectados por lectura del código

Se indican disparador y prueba sugerida. No se provocaron fallas del almacenamiento ni cortes de un servidor real.

| Prioridad y área | Riesgo y verificación | Acción |
|---|---|---|
| Alta · Caja | `useCashDrawer.ts:90–169,351–399` guarda ajustes y movimientos por separado. El cierre pone a cero cada denominación por separado y usa el estado de pantalla. Un fallo intermedio o una venta concurrente puede dejar un cierre parcial. | Leer caja y escribir saldo y registro en una transacción. Inyectar un error a mitad y verificar reversión total. Propagar errores del registro. |
| Alta · Cocina | `saleCheckout.ts:323–365,655–660` y `POSView.tsx:1390–1473,2436–2483`. Si la pestaña muere entre confirmar la venta y marcar pendiente, el reintento omite el pedido. Si se pierde la respuesta tras aceptar un POST, repetirlo puede duplicarlo, según el servidor. | Guardar el trabajo pendiente junto a la venta cuando corresponda. Acordar deduplicación por negocio y venta con cocina. Conciliar respuestas ambiguas antes de repetir. |
| Alta · Numeración | `SettingsView.tsx:152–172,209–230` y `useEventMode.ts:52–70` leen y sustituyen ajustes en transacciones distintas. Otra pestaña puede incrementar `next_sale_number` entre ambas. El índice único puede rechazar el próximo cobro. | Modificar campos dentro de una transacción de lectura y escritura. Probar venta concurrente con cambio de modo. Verificar contador al importar. |
| Alta · Negocios | `BusinessSwitcher.tsx:171–175` y `businessRegistry.ts:455–459` cambian la base y recargan sin consultar el estado del POS. | Aplazar el cambio durante el cobro y pedir confirmación si hay carrito. Probar también creación de negocio. |
| Alta · Restauración | `indexeddb.ts:560–590,788–823` valida campos, pero acepta referencias huérfanas y fechas arbitrarias. Las colecciones opcionales ausentes quedan vacías tras reemplazar la base. | Validar relaciones obligatorias e invariantes de caja y numeración. Mostrar recuentos y advertir qué se reemplaza. Conservar compatibilidad con copias antiguas e historial de productos eliminados. |
| Media · Catálogo | `ProductsView.tsx:242–300` guarda producto, receta y costo por etapas. Cambiar a stock simple puede dejar enlaces que impiden borrar un ingrediente en `useMateriaPrima.ts:126–143`. Borrar un producto tampoco remedia los combos que lo referencian en `useProducts.ts:103–131`. | Guardar la edición de forma atómica, limpiar enlaces que dejaron de aplicar y validar combos antes de borrar o desactivar. |
| Media · Gráfico | `MetricsView.tsx:269,726`, `metricsCalc.ts:110–192` y `SalesChart.tsx:51–62`. Al filtrar un producto, el indicador suma la parte atribuible y el gráfico suma tickets completos. Con un ticket de $100 + $200 y filtro por el primero se esperan $100 frente a $300 por código. | Definir una base común o identificar expresamente ambas magnitudes. Probar combos, envíos y filtros. Historial corta a medianoche y Métricas a las 08:00. Aclarar esa diferencia. |
| Media · PWA | `public/sw.js:100–133` sustituye el HTML de respaldo incluso ante HTTP 404/500. Una red lenta también bloquea la navegación hasta que responda o falle. | Guardar solo HTML exitoso de la aplicación, esperar la escritura con `waitUntil` y usar la última versión coherente ante error o demora. Probar 500 seguido de arranque sin red. |
| Media · Táctil | `POSView.tsx:180–232` usa `touchAction: none` al permitir reordenar. Con diseño bloqueado faltan manejo de cancelación del puntero y limpieza del temporizador en desmontaje. | Separar edición y venta, habilitar desplazamiento vertical sobre las tarjetas y cancelar pulsaciones largas al desplazar. Probar gestos reales, teclado y orientación. Dar desplazamiento propio a la barra lateral en poca altura. |

## Top 10 de rendimiento y datos

Orden recomendado por frecuencia, impacto observado y riesgo operativo. El esfuerzo es relativo. Las lecturas de IndexedDB consumen CPU, memoria y almacenamiento local. Solo las solicitudes externas consumen tráfico de red.

| Orden | Cambio y evidencia | Esfuerzo | Comprobación propuesta |
|---|---|---|---|
| 1 | **Aislar catálogo, carrito y pago.** En `POSView.tsx:817–840,3499–3550` cada cambio del nombre vuelve a filtrar categorías, crear callbacks, formatear precios y renderizar tarjetas ordenables. Separar el formulario, memorizar la grilla con propiedades estables y usar mapas por categoría e ID. Montar los controles de arrastre solo al ordenar. Reutilizar `Intl.NumberFormat` en `lib/utils.ts`. | Medio | Con 300 productos, escribir el nombre debe actualizar cero tarjetas. Medir también agregar y quitar. Si el montaje sigue lento, renderizar filas visibles con margen. |
| 2 | **Agrupar fechas antes de formatear.** `salesChartBuckets.ts:19–24` y `SalesChart.tsx:51–62` crean la etiqueta por venta. En la prueba aislada, 10.000 fechas tardaron 2.338 ms con la llamada actual y 34 ms reutilizando un `Intl.DateTimeFormat`, con etiquetas idénticas. | Bajo | Formatear una vez por grupo. Mantener año, huso y corte de las 08:00. Volver a medir la pantalla completa. La diferencia aislada no garantiza el mismo ahorro total. |
| 3 | **Liberar el POS tras confirmar localmente.** `POSView.tsx:1428–1469,2436–2483` espera al servidor y a otra consulta de pedidos antes de limpiar. No hay límite explícito de espera. | Alto | Implementar la cola persistente descrita arriba, con estado visible y reintentos seguros. Simular cocina caída durante 30 s y comprobar que la siguiente venta pueda comenzar. |
| 4 | **Reducir lecturas de Métricas.** `MetricsView.tsx:217–258,391–413` y `ProductDossier.tsx:102–124` leyeron 60.000 líneas para 20.000 únicas. Con rango se abre una consulta por venta. | Medio | Esperar los datos base, compartir una lectura, posponer la ficha hasta elegir producto y reutilizar datos al cambiar filtros. Para historiales grandes, agregar por día y recalcular al editar o cobrar pendientes. |
| 5 | **Cargar una vez al inicio.** `POSView.tsx:3033–3053` repite cargas de los hooks. Se midieron dos lecturas de cada colección de catálogo, seis de caja y cuatro del registro de negocios. | Bajo | Unificar inicialización, obtener saldos de una sola lectura confirmada y refrescar solo lo modificado al volver. Conservar recuperación de negocios y avisos entre pestañas. |
| 6 | **Acotar cada cobro al pedido.** `saleCheckout.ts:92–113,202–239` lee productos, ingredientes y relaciones completos y reescribe todas las denominaciones. Después se vuelve a cargar el catálogo. | Medio | Leer productos afectados y recetas por índice, agrupar ingredientes y escribir solo saldos cambiados. Conservar validación de stock dentro de la transacción, incluidas ediciones y Modo Evento. Medir frente a lectura completa en catálogos pequeños. |
| 7 | **Paginar desde IndexedDB.** `useSales.ts:12–18` carga 10.000 ventas para mostrar 30. `useCashDrawer.ts:335–346` ordena 10.000 movimientos para mostrar 100. `CashDrawerView.tsx:139–161` busca hasta 100 ventas en serie. Se observaron tareas de 231–255 ms al abrir movimientos. | Medio | Cursores inversos sobre `completed_at` y `created_at`, con desempate por clave primaria. Aplicar filtros antes del límite y contar aparte. Leer números en lote o guardarlos en el movimiento. |
| 8 | **Reducir trabajo y tráfico de cocina.** `POSView.tsx:1476–1497,1536–1605,3172–3214` y `saleCheckout.ts:655–660`. Sin WebSocket hay hasta 360 sondeos/hora a cadencia nominal. Localmente son 1.200 ciclos/hora, con dos lecturas de pedidos por ciclo y comparación JSON. Buscar pendientes recorre ventas completas. | Medio | Indexar estado de sincronización, notificar cambios locales, evitar peticiones superpuestas, aplicar espera progresiva y reconciliar al recuperar conexión. Mantener alertas necesarias mientras el POS está oculto. |
| 9 | **Evitar consultas en serie y guardados repetidos.** `POSView.tsx:1034–1053` y `useCombo.ts:161–209` releen cada opción y selección predeterminada. `ProductsView.tsx:439–465` vuelve a buscar recetas al exportar. | Bajo | Reutilizar los mapas del catálogo vigente y corregir el guardado de Configuración. Abrir un combo sin consultas por opción y guardar una vez por ráfaga de escritura. |
| 10 | **Reducir instalación y picos de memoria.** `vite.config.ts:32–62` precarga todos los módulos y ambos iconos. `indexeddb.ts:511–590` y `DataManagement.tsx:13–48` materializan la base y el JSON completos y restauran registro a registro. | Medio | Optimizar PNG, reutilizar módulos con hash idéntico entre versiones y medir el peso de copias. Para bases grandes, procesar por lotes con progreso y validar antes del reemplazo atómico. |

### Presupuesto de red y almacenamiento

- **Arranque.** El JS principal pesa 450,87 kB y el CSS 31,34 kB sin comprimir. Juntos suman unos 135,37 kB gzip según Vite. El conjunto HTML, JS y CSS suma 289,74 kB gzip. Los PNG suman 288.042 bytes. La instalación completa ronda 578 kB si se comprime el código como estima Vite, más manifest, worker y cabeceras. La caché HTTP y el servidor determinan los bytes reales.
- **Actualizaciones.** El módulo de gráficos aporta 101,22 kB gzip. La carga diferida aplaza su ejecución, pero el worker igualmente lo descarga al instalar. Mantener la disponibilidad offline. Priorizar el icono de 512 px de 242.877 bytes y reutilizar archivos inmutables. Revisar la recarga del primer control y la comprobación programada cada cinco minutos en `main.tsx`.
- **Cocina.** Con WebSocket abierto se omite el sondeo periódico del servidor. Si falla y cada respuesta transfiere 20 kB, 360 respuestas equivalen a 7,2 MB por hora, más cabeceras y reintentos. Es un escenario hipotético. Distinguir Wi-Fi local de datos móviles. Medir bytes reales y acordar mensajes incrementales con el servidor.
- **Almacenamiento.** Registrar uso y cuota por origen, tamaño de las exportaciones, cachés anteriores y crecimiento de ventas, líneas y movimientos. Ofrecer alertas y respaldo verificable. Evitar purgar ventas automáticamente. En `priceHistory.ts:77–95` avanzar un cursor por serie en lugar de volver a filtrar todos sus puntos para cada fecha.

## Repetir las mediciones

Desde la raíz, con Node 24, pnpm, Python 3, Playwright Core y un Chromium compatible. El script crea un perfil efímero y solo apunta al servidor de prueba local. No agrega dependencias al proyecto. Se usó Playwright Core 1.63.0 con Chromium instalado por separado.

```bash
pnpm typecheck
pnpm lint
node --import ./tests/register-ts.mjs --test tests/*.test.ts
base=$(mktemp -d)
pnpm build --outDir "$base/ssb"
python -m http.server 18767 --bind 127.0.0.1 --directory "$base"
```

En otra terminal, con las rutas locales correspondientes, ejecutar [medir-ssb.cjs](medir-ssb.cjs).

```bash
NODE_PATH=/ruta/a/node_modules CHROMIUM_PATH=/ruta/a/chromium node docs/medir-ssb.cjs
```

La prueba imprime los tiempos, lecturas `getAll`, cantidad de elementos y tareas largas. Las pruebas de caja, actualización, guardado, gestos y modo sin conexión fueron sesiones independientes. Para reproducirlas usar un negocio de prueba y los pasos del informe.

**Validación propuesta en la Lenovo.** Ejecutar con datos sintéticos de 30 y 300 productos, luego agregar recetas variables y combos. Probar arranque en frío y caliente, 30 repeticiones por interacción, teclado abierto, desplazamiento, cobro, cocina conectada y caída, y una sesión sostenida de 30 minutos. Registrar mediana, p95, tareas largas, memoria y bytes por hora. Como metas iniciales, p95 bajo 100 ms de toque a respuesta visual, escritura bajo 50 ms, cobro local bajo 500 ms y ninguna pausa de más de 200 ms en venta. Verificar saldo, stock, número único y recepción en cocina en cada escenario. Son objetivos pendientes de validación física.
