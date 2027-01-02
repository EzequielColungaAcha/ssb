# Plan SSB 1.3.8

1 de enero de 2027 · base `2b5ffae` · versión `1.3.8` · solo planificación.

Este documento no implementa cambios, no sube la versión, no hace commits y no despliega. El cobro local transaccional y la PWA sin conexión se conservan en todas las fases. La versión `1.3.8` se conserva hasta una aprobación separada del código. La aprobación de este plan cubre únicamente planificación. La implementación requiere autorización separada.

## Alcance

Cubrir los cuatro fallos reproducidos, los nueve riesgos de lectura y el top 10 de rendimiento y datos de `docs/auditoria-ssb.md`, contrastados con el código actual. Las correcciones de la auditoría 1.3.7 que ya están en `2b5ffae` (cobro atómico, stock único, IDs de línea, importación atómica, precaché de chunks, recarga diferida) se mantienen.

Fuera de este plan: reescribir la app, borrar ventas de forma automática, cambiar las ventanas de Historial y Estadísticas, tocar el negocio comercial de la tablet, e implementar o publicar.

## Criterios cerrados

Estos criterios sustituyen las preguntas abiertas de la revisión anterior.

1. **Métricas.** El gráfico de ingresos y el indicador usan el importe atribuible al filtro, con el mismo prorrateo de combos y el mismo tratamiento de envíos. El combo se prorratea una sola vez entre todas sus líneas, antes de filtrar. El ejemplo de $100 se prueba en ambos y en la suma por períodos.
2. **Días.** Historial sigue desde las 00:00. Estadísticas sigue desde las 08:00. Ambos se rotulan en pantalla. El fin de cada ventana es exclusivo.
3. **Cocina.** Cola de cliente transaccional, adquisición exclusiva entre pestañas y reintentos acotados. El intento en curso se persiste antes de emitir el POST. Si la pestaña se cierra sin confirmar ID, al recuperar el intento queda incierto aunque haya vencido la exclusividad. Se distingue pendiente de envío y envío incierto. Un POST ambiguo queda bloqueado incluso al reiniciar, hasta una conciliación visible. PUT solo con ID confirmado. La deduplicación por negocio y venta es una mejora externa y no promete entrega exactamente una vez.
4. **Importación.** Un producto histórico eliminado se admite con advertencia si la venta y la línea son válidas. Un huérfano de venta se rechaza.
5. **Tablet.** No hay acceso físico confirmado. Las fases 1 a 5 se verifican en laboratorio. Cuando la tablet esté disponible, se compara la base `2b5ffae` y el candidato en el mismo aparato. No se declara cumplimiento físico ni se relajan objetivos por un incumplimiento.
6. **Versión.** Se conserva `1.3.8` hasta la aprobación separada del código. Este plan no implementa ni publica. La aprobación cubre únicamente planificación. La implementación requiere autorización separada.

## Qué se contrastó

Lectura de código en `/home/ezziel/Projects/ssb` sobre `2b5ffae`. Controles locales de la sesión de planificación, sin repetir la medición de navegador de la auditoría:

| Control | Resultado | Tipo |
|---|---|---|
| `pnpm typecheck` | 15 errores, igual que la auditoría | medición local |
| `pnpm lint` | 3 errores y 4 advertencias, igual que la auditoría | medición local |
| `node --import ./tests/register-ts.mjs --test tests/*.test.ts` | 84/84 en 17 suites | medición local |
| Fallos 1–4 y riesgos 1–9 | Confirmados en las líneas citadas, con matices abajo | lectura de código |
| Cifras de DOM, ms, tareas largas y `getAll` | No se volvieron a medir aquí | medición de la auditoría |
| GPU, RAM, almacenamiento y temperatura de la Lenovo TB-X505F | Sin acceso físico confirmado | pendiente físico |

`docs/medir-ssb.cjs` crea un perfil efímero, apunta solo a `http://127.0.0.1:18767/ssb/` y no usa datos comerciales. Cuenta nodos DOM, lecturas `getAll`, las últimas diez tareas largas por tramo y milisegundos de escritura sintética. No cuenta renders de React ni bytes de red o de instalación. Sirve para comparar builds. No sustituye la comparación física.

## Mediciones y estimaciones

Las cifras de la auditoría son mediciones de laboratorio: Chromium 151, 1280 × 800, CPU 4×, negocio sintético, 10.000 ventas, KDS apagado, PWA ya instalada. No son INP ni presentación física del cuadro.

Las metas de toque, escritura, cobro y pausas son objetivos de aceptación. En las fases 1 a 5 se miden en laboratorio. En la tablet se comparan base y candidato cuando haya acceso. Un incumplimiento no relaja el objetivo ni se declara cumplido.

Los esfuerzos de este plan (bajo, medio, alto) son estimaciones relativas. El ahorro de 2.338 ms a 34 ms al formatear 10.000 fechas es una medición aislada de la auditoría; no se toma como ahorro de la pantalla completa.

## Unidades monetarias

Los importes de caja, vuelto, total, envío y prorrateo de métricas se calculan en unidades menores enteras. Un peso argentino equivale a 100 unidades menores.

La conversión en el límite monetario es decimal exacta. El importe entra como texto decimal o como entero de unidades menores ya persistido. No se convierte multiplicando un flotante binario por 100, porque ese producto no representa el decimal de origen.

Si el decimal tiene a lo sumo dos cifras fraccionarias, la conversión es exacta: `1.00` da 100 y `-1.00` da -100. Si hay más de dos cifras, se redondea al centavo más cercano. En el empate exacto de medio centavo, el redondeo es simétrico: se aleja de cero. `1.005` da 101. `-1.005` da -101. Un valor más cercano al centavo inferior no sube. No se usa `Math.round` de JavaScript como definición de esta regla, ni `toFixed`, ni truncado, ni redondeo a peso entero.

Un billete de denominación entera `d` aporta `d * 100` unidades menores, con `d` entero. La conciliación de caja exige `recibido − entregado === total` en esas unidades. Al mostrar, las unidades menores se escriben como decimal con dos cifras, sin reconvertir por flotante.

Pruebas obligatorias del límite: `1.005` → 101 centavos; `-1.005` → -101 centavos. También `1.004` → 100, `-1.004` → -100, `1.006` → 101 y `-1.006` → -101.

Los precios de catálogo siguen almacenándose como hoy. La conversión ocurre en el borde del cálculo de caja y de métricas, no como migración de todos los registros.

## Prorrateo de combos

El precio del combo se reparte una sola vez entre todas las líneas de esa instancia, antes de cualquier filtro. Cada línea recibe la parte entera de su peso de lista. Los centavos residuales se asignan por mayores restos: primero el mayor resto fraccionario. Si dos restos empatan, gana el desempate estable por `line_id`, y si falta, por `id` de línea, en orden ascendente. El mismo combo produce siempre las mismas partes.

La suma de las partes de todas las líneas es exactamente el precio del combo. Filtrar un producto suma solo las partes ya asignadas a las líneas coincidentes. Filtrar por separado cada producto del combo y sumar esos resultados vuelve a dar el precio del combo. El indicador y el gráfico usan esas mismas partes. No se vuelve a prorratear sobre el subconjunto filtrado.

## Invariantes

- El cobro, el stock, la caja y el número de venta siguen en una transacción IndexedDB local. La cocina no bloquea el commit local.
- La PWA sigue instalable y usable sin red: shell, chunks diferidos, cobro, historial y KDS local.
- Historial: `[día 00:00, día siguiente 00:00)`. Estadísticas: `[día 08:00, día siguiente 08:00)`. Ventas, líneas y movimientos no se purgan solos. Solo se recortan pedidos KDS locales terminados de más de 7 días.
- Modo Evento omite solo el descuento de materia prima.
- Las pruebas de navegador usan un perfil aislado y un negocio sintético. No se abre ni se modifica el negocio comercial de la tablet.
- IndexedDB es por origen. Las copias de respaldo contienen nombres, direcciones, caja y logos: no se suben a servicios externos.
- Una reversión no descarta ventas posteriores a una migración ni pisa en silencio un cobro reciente.

## Trazabilidad de los cuatro fallos reproducidos

### F1 · Crítico · La caja descuenta vuelto aunque la pantalla muestre cero

**Auditoría.** Billete de $100 en caja, producto de $100, pago con $200, segundo producto de $100 sin salir del pago. Quedó `total_amount=200`, `cash_received=200`, `change_given=0`, `bills_change={"100":1}`. La caja terminó en $200; correspondían $300.

**Código.** Confirmado. `addCash` y `undoLastBill` recalculan `changeBreakdown` (`POSView.tsx` 1342–1382). El total cambia al tocar el catálogo (1328–1338) y ese toque no actualiza el desglose. `completeSale` envía el desglose viejo (2387–2425). `checkoutSale` guarda `change_given` como recibido menos total (328–332) y `applyCashSale` aplica `changeBreakdown` sin conciliar importes (202–247, 354–360). `settleUnpaidSale` repite el mismo patrón (443–449). No hay comprobación de que recibido menos entregado coincida con el total.

**Plan.** Derivar el vuelto del total vigente, los billetes recibidos y las existencias actuales, en unidades menores. Si el pedido cambia en el pago, recalcular o invalidar el desglose. Dentro de la transacción, validar cantidades y abortar si recibido − entregado ≠ total. Cubrir envío, edición, pago pendiente y dos pestañas. F1 consume el cálculo de F3; no lo define.

**Archivos.** `src/components/POSView.tsx`, `src/lib/saleCheckout.ts`, `src/hooks/useCashDrawer.ts`, `src/components/SalesView.tsx`.

**Dependencias.** F3 entrega el cálculo puro de vuelto. F1 no es requisito de F3.

**Esfuerzo.** Medio (estimación).

**Regresión.** Reproducir el caso de la auditoría. Cambiar envío y tarifa con el pago abierto. Cobrar pendiente desde Historial y KDS. Dos pestañas cobrando a la vez. Abortar si el desglose no cierra. Un total con centavos cierra en unidades menores. El límite monetario convierte `1.005` a 101 y `-1.005` a -101.

**Aceptación.** En el caso reproducido, `change_given=0`, `bills_change` vacío o ausente, caja = saldo inicial + recibido. Un desglose inconsistente no escribe venta, stock ni caja. Laboratorio: el mismo caso en Chromium con CPU 4×.

### F2 · Alta · Una actualización pendiente vacía el carrito

**Auditoría.** Producto en el carrito, `controllerchange` simulado, segundo producto, recarga y carrito vacío. No se desplegó otra versión.

**Código.** Confirmado. El efecto de `POSView.tsx` 3216–3223 publica carrito y cobro, y en cada cambio de `cart.length` o `processing` la limpieza pone ambos en falso. `posBusy.ts` notifica en cada setter. `App.tsx` 126–134 recarga si hay `__ssbPendingReload` y `isPosBusy()` es falso. Ese instante de limpieza basta para recargar con el carrito todavía lleno.

**Plan.** Publicar un único estado de ocupación de forma atómica. Limpiar solo al desmontar el POS. La recarga ocurre una sola vez, después de vaciar o cancelar el carrito y de terminar el cobro.

**Archivos.** `src/lib/posBusy.ts`, `src/components/POSView.tsx`, `src/App.tsx`, `src/lib/appUpdate.ts`, `src/main.tsx`.

**Dependencias.** Ninguna. No cambia el criterio de diferir la recarga mientras el POS está ocupado.

**Esfuerzo.** Bajo (estimación).

**Regresión.** El caso de la auditoría. Recarga pendiente con cobro en curso. Recarga pendiente con carrito vacío. Dos pestañas, una ocupada.

**Aceptación.** Con carrito abierto, agregar otro producto no recarga. Tras vaciar o completar, hay una sola recarga y el carrito no se pierde a mitad de venta. La PWA sigue abriendo sin red.

### F3 · Alta · Se rechaza un vuelto posible

**Auditoría.** $50 y tres de $20, cobrar $40 con $100. El botón quedó deshabilitado. El algoritmo toma primero el $50 y se queda sin $10.

**Código.** Confirmado. `useCashDrawer.ts` 229–261 es voraz de mayor a menor y no busca otra combinación. POS, Historial (`SalesView.tsx` 185) y el marcado de pago en KDS (`POSView.tsx` 2687–2700) no comparten el mismo cálculo: el de KDS ni siquiera mira existencias.

**Plan.** Módulo puro de búsqueda acotada por existencias, con mínima cantidad de billetes, en unidades menores. Un solo cálculo para POS, Historial y KDS. Cubrir $60 = 3 × $20, caja vacía, importe exacto y combinaciones imposibles. F3 no depende de F1: las pruebas del módulo no cobran ni escriben caja.

**Archivos.** Nuevo módulo de vuelto (p. ej. `src/lib/cashChange.ts`), `src/hooks/useCashDrawer.ts`, `src/components/POSView.tsx`, `src/components/SalesView.tsx`.

**Dependencias.** Ninguna de F1. F1 y los cobros de Historial y KDS pasan a usar este módulo.

**Esfuerzo.** Medio (estimación).

**Regresión.** Los casos de la auditoría. Vuelto exacto. Caja sin billetes chicos. Denominaciones en cero. El mismo importe y la misma caja dan el mismo desglose en los tres llamadores.

**Aceptación.** El caso $50 + 3 × $20, vuelto $60, habilita el cobro y entrega 3 × $20. Un vuelto imposible sigue bloqueado. POS, Historial y KDS dan el mismo desglose para la misma caja.

### F4 · Media · Configuración escribe en cada pulsación

**Auditoría.** Seis caracteres a 65 ms en la URL de actualización: seis `put` en `logo_config`, `businesses` y `app_settings`.

**Código.** Confirmado. El efecto de `SettingsView.tsx` 128–238 guarda al desmontar el temporizador en cada cambio de dependencia, y el temporizador de 500 ms vuelve a guardar. `ThemeContext.tsx` 210–233 reescribe el logo y reenvía el tema. El guardado de ajustes también llama a `syncThemeToKDS` (174–176).

**Plan.** Separar cancelación del temporizador y guardado al salir. Serializar escrituras. Actualizar solo campos modificados. Reenviar el tema a cocina solo si cambian colores o modo, no por URL o tarifa.

**Archivos.** `src/components/SettingsView.tsx`, `src/contexts/ThemeContext.tsx`, `src/lib/businessRegistry.ts`.

**Dependencias.** R3 entra en la misma fase, porque el guardado actual pisa `next_sale_number`. F4 no depende de F1 ni de F3.

**Esfuerzo.** Medio (estimación).

**Regresión.** Seis pulsaciones a 65 ms. Salir antes de 500 ms. Cambiar solo la URL. Cambiar solo el color.

**Aceptación.** Una ráfaga de escritura produce un guardado por almacén al pausar o al salir. Cambiar la URL no reenvía el tema. Un cobro concurrente no pierde `next_sale_number`.

## Nueve riesgos

### R1 · Alta · Caja

**Código.** Confirmado. `updateBillQuantity` escribe el saldo y después registra el movimiento (`useCashDrawer.ts` 114–169). `logMovement` traga el error (90–111). `resetCashDrawer` pone a cero cada denominación por separado y usa el estado de pantalla (351–391). `adjustBillQuantity` en `saleCheckout.ts` 458–476 ya es transaccional para el saldo, pero el cierre y los ajustes de la vista siguen el camino viejo. `addBills` y `removeBills` suman sobre el estado de pantalla (194–226).

**Plan.** Leer caja y escribir saldo y registro en una transacción. El cierre lee las existencias confirmadas, no la pantalla. Propagar errores del registro. Un fallo a mitad revierte todo. Los importes del cierre se suman en unidades menores.

**Archivos.** `src/hooks/useCashDrawer.ts`, `src/lib/saleCheckout.ts`, `src/components/CashDrawerView.tsx`, `src/lib/drawerSnapshot.ts`.

**Esfuerzo.** Medio (estimación). **Fase.** 1, con F1 y F3.

**Aceptación.** Inyectar un error a mitad del cierre deja caja y movimientos como antes. Un toque rápido doble no pierde el segundo ajuste. Una venta concurrente no queda fuera del cierre.

### R2 · Alta · Cocina

**Código.** Confirmado. `checkoutSale` confirma la venta sin marcar `kds_sync` (322–400). `sendToKDS` marca `pending` después (1406). Si la pestaña muere en ese hueco, `listPendingKdsSales` no ve la venta (655–660). Un POST aceptado cuya respuesta se pierde puede repetirse según el servidor. El cliente ya bloquea un POST sin id usable (`saleBlocksRepeatKdsPost`). `completeSale` y `sendUnpaid` esperan a `sendToKDS` y a `fetchKdsOrders` antes de limpiar el carrito (2437–2488, 2615). No hay límite de espera. No hay adquisición exclusiva entre pestañas.

**Plan.** En la misma transacción que la venta, cuando el modo no es `off`, dejar la venta en estado `pendiente de envío`. Liberar el POS al confirmar localmente. Una sola pestaña adquiere el envío (bloqueo exclusivo por negocio, con dueño y vencimiento). Antes de emitir el POST, persistir el intento en curso: venta, dueño, instante y que el POST va a salir. Recién entonces se envía. Si la pestaña se cierra sin persistir un ID confirmado, al recuperar ese intento se trata como `envío incierto`, aunque el vencimiento de la exclusividad ya haya pasado. Un intento persistido y no confirmado no vuelve a `pendiente de envío` por el solo hecho de vencer el bloqueo. Reintentos acotados: tope de intentos y espera creciente, visibles en pantalla, y solo desde `pendiente de envío` o desde un PUT con ID confirmado. `envío incierto` bloquea un nuevo POST incluso al reiniciar, hasta una conciliación visible: el operador ve la venta, consulta cocina si hay red y elige reintentar PUT si ya hay ID, o marcar conciliado. PUT solo con ID confirmado. Un POST sin ID usable sigue bloqueado. La deduplicación por negocio y venta en el servidor es una mejora externa: este repo no la implementa y el plan no promete entrega exactamente una vez.

**Archivos.** `src/lib/saleCheckout.ts`, `src/lib/indexeddb.ts`, `src/components/POSView.tsx`, `src/lib/kdsResend.ts`, `src/lib/kdsEditSync.ts`. Si hace falta un almacén o índice de cola, subir `DB_VERSION` desde 11 con migración aditiva.

**Esfuerzo.** Alto (estimación). **Fase.** 2.

**Aceptación.** Caída justo antes de emitir el POST, con el intento ya persistido: al recuperar, el intento queda `envío incierto`, no se dispara otro POST, y da igual que la exclusividad haya vencido. Caída justo después del POST, sin ID confirmado: el mismo estado incierto y el mismo bloqueo al reiniciar. Un corte entre el commit de la venta y la persistencia del intento deja `pendiente de envío` y otra pestaña o el reinicio la retoma una sola vez. La conciliación es visible. Cocina caída 30 s: la siguiente venta puede empezar. El cobro local sigue con KDS apagado y sin red. Laboratorio, sin servidor real de cocina: se simulan las dos caídas y la respuesta perdida.

### R3 · Alta · Numeración

**Código.** Confirmado. `SettingsView.tsx` 152–172 y 209–230, y `useEventMode.ts` 52–70, leen y sustituyen `app_settings` fuera de la transacción de cobro. `nextSaleNumber` incrementa el contador dentro del cobro (`saleCheckout.ts` 124–147). Otra pestaña puede pisar `next_sale_number`. El índice único de `sale_number` rechazaría el cobro siguiente.

**Plan.** Modificar campos de ajustes dentro de una transacción de lectura y escritura. El guardado de Configuración y el Modo Evento no reescriben el contador. Al importar, el contador queda por encima del máximo `sale_number`.

**Archivos.** `src/lib/indexeddb.ts`, `src/components/SettingsView.tsx`, `src/hooks/useEventMode.ts`, `src/lib/saleCheckout.ts`.

**Esfuerzo.** Medio (estimación). **Fase.** 1, con F4.

**Aceptación.** Venta concurrente con cambio de modo o de URL: el siguiente cobro obtiene un número único. Importar una copia deja el contador coherente.

### R4 · Alta · Negocios

**Código.** Confirmado. `BusinessSwitcher.tsx` 171–175 llama a `activateBusiness`. `businessRegistry.ts` 455–459 cierra la base y recarga sin mirar el POS. `CreateBusinessForm.tsx` 53 también recarga al crear.

**Plan.** Aplazar el cambio y la creación durante el cobro. Si hay carrito, pedir confirmación. Reutilizar el estado de ocupación de F2. No cambiar de negocio mientras una importación tiene el reemplazo exclusivo.

**Archivos.** `src/components/BusinessSwitcher.tsx`, `src/lib/businessRegistry.ts`, `src/components/CreateBusinessForm.tsx`, `src/contexts/BusinessContext.tsx`, `src/lib/posBusy.ts`.

**Esfuerzo.** Bajo (estimación). **Fase.** 2.

**Aceptación.** Con cobro en curso no cambia el negocio. Con carrito, cancelar deja el pedido. Confirmar cambia y recarga. Sin carrito ni cobro, el cambio sigue siendo inmediato.

### R5 · Alta · Restauración

**Código.** Confirmado. `validateImportData` exige campos (`indexeddb.ts` 655–823) y `importData` reemplaza en una transacción (560–589). No valida que `sale_id` exista. Un `product_id` de una línea puede no estar en el catálogo. Las colecciones opcionales ausentes quedan vacías tras el reemplazo. `DataManagement.tsx` avisa que se reemplaza todo, sin recuentos. No coordina otras pestañas ni impide un cobro durante el reemplazo. Una importación posterior puede pisar ventas hechas después de la copia.

**Plan.** Validar antes de borrar. Rechazar una línea cuyo `sale_id` no está en las ventas del archivo. Admitir un `product_id` ausente del catálogo si la venta y la línea son válidas, con advertencia de producto histórico eliminado. Validar invariantes de caja y numeración, y fechas parseables. Mostrar recuentos y qué se reemplaza. Coordinar pestañas: adquirir reemplazo exclusivo, impedir cobros y otras escrituras mientras dura, y soltar el bloqueo al terminar o abortar. Si la base actual tiene ventas más recientes que la copia, no reemplazar en silencio: mostrar ambos recuentos y exigir confirmación explícita. Un archivo inválido o un aborto deja la base anterior.

**Archivos.** `src/lib/indexeddb.ts`, `src/components/DataManagement.tsx`, `src/contexts/BusinessContext.tsx`.

**Esfuerzo.** Medio (estimación). **Fase.** 2.

**Aceptación.** Una línea con `sale_id` inexistente rechaza la importación y no toca la base. Una línea válida cuyo producto ya no está en el catálogo importa y muestra la advertencia. Una copia 1.3.7 válida sigue importando. El diálogo muestra recuentos. Durante el reemplazo, otra pestaña no cobra. Una copia más vieja que las ventas actuales no las pisa sin confirmación. Tras importar, un cobro nuevo no choca con `sale_number`.

### R6 · Media · Catálogo

**Código.** Confirmado. `ProductsView.tsx` 242–300 guarda producto, receta y costo por etapas. Pasar a stock simple puede dejar enlaces. `deleteMateriaPrima` rechaza si queda cualquier enlace (`useMateriaPrima.ts` 126–143). `deleteProduct` borra producto y enlaces (`useProducts.ts` 103–131) y no mira combos.

**Plan.** Guardar la edición en una transacción. Al pasar a stock simple, limpiar enlaces que dejaron de aplicar. Antes de borrar o desactivar un producto, validar combos que lo referencian. Las líneas históricas de ese producto siguen siendo válidas, alineado con R5.

**Archivos.** `src/components/ProductsView.tsx`, `src/hooks/useProducts.ts`, `src/hooks/useMateriaPrima.ts`, `src/components/CombosView.tsx`.

**Esfuerzo.** Medio (estimación). **Fase.** 3.

**Aceptación.** Un fallo a mitad de edición no deja producto nuevo sin receta. Un ingrediente solo ligado a un producto pasado a stock simple se puede borrar. Borrar un producto de un combo activo se rechaza con aviso. El historial de ventas de un producto ya borrado sigue legible.

### R7 · Media · Gráfico

**Código.** Confirmado. Con filtro de producto, `metricsCalc.ts` 110–192 suma la parte atribuible. El envío entra solo si no hay filtro (182–185). `SalesChart.tsx` 51–62 suma `sale.total_amount` del ticket completo. Un ticket de $100 + $200 filtrado por el primero puede mostrar $100 en el indicador y $300 en el gráfico. Historial corta a medianoche con fin inclusivo 23:59:59.999 (`SalesView.tsx` 76–87). Métricas usa `resolveDateRange`; `businessDayEnd` es inclusivo a las 07:59:59.999 (`dateFilter.ts` 35–48).

**Plan.** Una sola función de importe atribuible alimenta el indicador y el gráfico. El combo se prorratea una vez entre todas sus líneas, antes de filtrar, con mayores restos y desempate estable. Con filtro de producto o categoría, cada ticket aporta solo las partes ya asignadas a las líneas coincidentes. El envío se suma solo cuando no hay filtro de producto ni de categoría, en indicador y en gráfico. Sin filtro, ambos suman el ticket completo, envío incluido. Historial se rotula «desde las 00:00, hasta las 00:00 del día siguiente, sin incluir ese instante». Estadísticas se rotula «desde las 08:00, hasta las 08:00 del día siguiente, sin incluir ese instante». Las ventanas no cambian de día; el fin pasa a exclusivo, de modo que una venta exactamente a las 00:00 o a las 08:00 pertenece a la ventana que empieza, no a la que termina.

**Archivos.** `src/lib/metricsCalc.ts`, `src/components/MetricsView.tsx`, `src/components/SalesChart.tsx`, `src/components/SalesView.tsx`, `src/lib/dateFilter.ts`.

**Esfuerzo.** Medio (estimación). **Fase.** 3.

**Aceptación.** Ticket de $100 + $200, filtro por el producto de $100: indicador = $100 y gráfico = $100. La suma de los períodos del gráfico iguala el indicador. Un combo filtrado por un componente usa las mismas partes en indicador y gráfico. Filtrar por separado cada producto del combo y sumar esas partes da el precio del combo. Con filtro, el envío no entra en ninguno de los dos. Sin filtro, ambos incluyen el envío. Historial y Estadísticas muestran el rótulo de inicio y de fin exclusivo. Una venta a las 00:00 entra en el día de Historial que empieza. Una venta a las 08:00 entra en el día de Estadísticas que empieza.

### R8 · Media · PWA

**Código.** Confirmado. En navegación, `public/sw.js` 111–121 guarda el HTML aunque la respuesta sea 404 o 500, y no espera la escritura con `waitUntil`. Una red lenta bloquea hasta que responda o falle. El resto del worker ya evita cachear `/api/`, `/health` y `version.json`, y conserva caches viejos hasta que todos los clientes aceptan.

**Plan.** Guardar solo HTML exitoso de la aplicación. Esperar la escritura. Ante error o demora, servir la última versión coherente. Conservar la precarga de chunks y el arranque sin red.

**Archivos.** `public/sw.js`, `vite.config.ts`, `src/main.tsx`, `src/lib/appUpdate.ts`.

**Esfuerzo.** Medio (estimación). **Fase.** 3.

**Aceptación.** Un 500 seguido de arranque sin red abre la última app buena. Instalar, recargar sin conexión y abrir las otras vistas sigue funcionando. Un cliente ocupado no pierde su caché.

### R9 · Media · Táctil

**Código.** Confirmado. Con diseño desbloqueado, `touchAction: none` (`POSView.tsx` 183). Con diseño bloqueado hay `pointerdown`/`up`/`leave` y no hay `pointercancel` ni limpieza del temporizador al desmontar (186–210). La barra lateral (`App.tsx` 206–226) no tiene desplazamiento propio. La auditoría midió, a 1024 × 600, el botón de expansión en 715 px con documento de 726 px.

**Plan.** Separar edición y venta. Permitir desplazamiento vertical sobre las tarjetas. Cancelar la pulsación larga al desplazar o al desmontar. Dar desplazamiento propio a la barra en poca altura.

**Archivos.** `src/components/POSView.tsx`, `src/App.tsx`.

**Esfuerzo.** Medio (estimación). **Fase.** 3.

**Aceptación.** En laboratorio, a 1024 × 600 y 800 × 1280, con diseño bloqueado, un desplazamiento del catálogo no agrega un producto. El botón de expandir queda dentro del área visible. El teclado no tapa el cobro. La misma prueba en la tablet queda para cuando haya acceso, sin declarar cumplimiento físico ahora.

## Controles técnicos

Estos controles aplican a cada fase de implementación, cuando exista autorización separada. La aprobación de este plan no autoriza implementar:

1. Cobro local: una transacción; abortar deja venta, stock, caja y número intactos. `checkout_id` sigue impidiendo el doble cobro.
2. Caja: recibido − entregado = total, en unidades menores; cantidades no negativas; existencias leídas en la misma transacción; conversión decimal exacta y redondeo simétrico en el límite, con las pruebas de `1.005` y `-1.005`.
3. Stock: validar dentro de la transacción, incluidas ediciones y Modo Evento. Productos de receta no usan `product.stock`.
4. Ajustes: lectura y escritura en una transacción; no pisar `next_sale_number`.
5. Cocina: el commit local no espera al servidor. Cola transaccional. Adquisición exclusiva entre pestañas. Intento persistido antes del POST. Reintentos acotados. `pendiente de envío` distinto de `envío incierto`. Cierre sin ID confirmado: incierto al recuperar, aunque haya vencido la exclusividad. POST ambiguo bloqueado al reiniciar hasta conciliación visible. PUT solo con ID confirmado. Sin promesa de entrega exactamente una vez.
6. Actualización: ocupación atómica; recarga única; caché ajena intacta; HTML solo si es exitoso.
7. Importación: validar antes de reemplazar; rechazar huérfanos de venta; advertir productos históricos eliminados; bloqueo exclusivo entre pestañas; no pisar ventas más recientes en silencio; un fallo deja la base anterior.
8. Datos: pruebas con negocio sintético y perfil aislado. Sin datos comerciales en scripts ni en registros.
9. Publicación: 84 pruebas actuales en verde, más las nuevas. Typecheck y lint entran al proceso cuando se corrijan los 15 errores y los 3 de ESLint. La versión no cambia en estas fases.
10. PWA: tras cada fase, instalar, recargar sin red y abrir POS, Caja, Historial, Productos, Materia Prima, Métricas y Configuración.
11. Reversión: build de recuperación compatible con la `DB_VERSION` superior; venta posterior a la migración conservada.

Comandos de control, sin agregar dependencias al proyecto:

```bash
pnpm typecheck
pnpm lint
node --import ./tests/register-ts.mjs --test tests/*.test.ts
```

La medición comparable de laboratorio sigue el procedimiento de la auditoría y `docs/medir-ssb.cjs`, contra un build local, perfil temporal y CPU 4×. Esa corrida no se hizo en la sesión de planificación. Renders y bytes se instrumentan aparte, como se detalla en el top 10.

## Top 10 de rendimiento y datos

Orden de la auditoría. El esfuerzo es estimación. Las lecturas de IndexedDB gastan CPU, memoria y disco local. Solo cocina, actualización y tema hacia el servidor gastan red.

Instrumentación que el script actual no hace, para laboratorio:

- **Renders.** En el build de medición, un contador de commits por tarjeta de producto y por `POSView`, expuesto en `window` solo en ese build. Cada tecla del nombre registra cuántas tarjetas confirmaron render. Criterio del ítem 1: cero tarjetas. No se deja el contador en el build de uso diario.
- **Bytes.** CDP `Network.loadingFinished` / `encodedDataLength`, más `performance.getEntriesByType('resource')` (`transferSize`, `encodedBodySize`). Se registran bytes de arranque, de instalación de la PWA y de una hora de cocina. Distinguir caché de red: un recurso servido desde caché cuenta 0 de red.
- **Lecturas.** El gancho actual de `getAll` se extiende a `get`, `getAll` por índice y cursores, para los ítems 4 a 8.

`docs/medir-ssb.cjs` se mantiene como comparación de nodos, `getAll`, tareas largas y escritura. Los renders y los bytes se anotan en la misma corrida de laboratorio, con el mismo perfil y la misma CPU 4×.

### 1 · Aislar catálogo, carrito y pago

**Acción.** Extraer el formulario de pago y el nombre a un hijo. Memorizar la grilla con propiedades estables. Mapas por categoría e ID. Montar arrastre solo al ordenar. Reutilizar `Intl.NumberFormat` en `lib/utils.ts`.

**Código.** Cada tecla del nombre re-renderiza `POSView` (6536 líneas). Categorías y filtros en 817–837 y 3499–3550. Sin `React.memo`. `formatPrice` crea formato en cada llamada (`utils.ts` 8–13).

**Criterio medible.** Con 300 productos y CPU 4×, doce teclas en el nombre: cero commits de tarjetas de producto; mediana de escritura por debajo de la base de laboratorio de `2b5ffae`. Agregar y quitar un producto no re-renderiza categorías ajenas. Esfuerzo medio. Fase 4.

### 2 · Agrupar fechas antes de formatear

**Acción.** Formatear una vez por grupo, con un `Intl.DateTimeFormat` reutilizado. Conservar año, huso y corte de las 08:00. El gráfico usa el importe atribuible de R7.

**Código.** `shortDayLabel` llama `toLocaleDateString` por venta (`salesChartBuckets.ts` 19–24). El gráfico agrupa después (`SalesChart.tsx` 51–62).

**Criterio medible.** En la prueba aislada de 10.000 fechas, el tiempo con formateador reutilizado queda en el orden de la medición de 34 ms de la auditoría, no en el de 2.338 ms. En la pantalla completa, la tarea larga al entrar a Métricas baja respecto de la base de laboratorio. Las etiquetas coinciden con las actuales, incluido el año cuando hay colisión. Esfuerzo bajo. Fase 4.

### 3 · Liberar el POS tras confirmar localmente

**Acción.** La cola de R2. El POS limpia el carrito al commit local. Estado visible de pendiente, incierto y fallido. Reintentos acotados.

**Código.** `completeSale` y `sendUnpaid` esperan cocina y otra lectura de pedidos (2437–2488, 2615).

**Criterio medible.** Cocina simulada caída 30 s: el tiempo desde Completar hasta carrito vacío queda bajo 500 ms en laboratorio, y la siguiente venta puede empezar. La venta queda en cola. Esfuerzo alto. Fase 2, con R2.

### 4 · Reducir lecturas de Métricas

**Acción.** Esperar los datos base, compartir una lectura de líneas, posponer la ficha hasta elegir producto y reutilizar datos al cambiar filtros. El indicador y el gráfico consumen esa lectura y la función de R7.

**Código.** `useSales` carga todas las ventas. Con rango, una consulta de líneas por venta (`MetricsView.tsx` 217–230). `ProductDossier.tsx` 102–124 lee todas las líneas al montar. La auditoría midió 3 lecturas completas y ~2,5 s de tarea larga.

**Criterio medible.** Al entrar a Métricas con el negocio sintético de 20.000 líneas, hay una lectura de `sale_items`, no tres. La ficha no lee líneas hasta elegir producto. La mayor tarea larga al entrar baja respecto de la base de laboratorio. Esfuerzo medio. Fase 4.

### 5 · Cargar una vez al inicio

**Acción.** Unificar inicialización. Saldos de una sola lectura confirmada. Al volver al POS, refrescar solo lo modificado. Conservar recuperación de negocios y avisos entre pestañas.

**Código.** Montaje y `visible` disparan cargas repetidas (`POSView.tsx` 3033–3053). La auditoría midió lecturas duplicadas de catálogo, caja y registro.

**Criterio medible.** Arranque del POS: una lectura de cada colección de catálogo, una de caja y una del registro, contadas con el gancho extendido. Volver al POS sin cambios no relee el catálogo entero. Esfuerzo bajo. Fase 4.

### 6 · Acotar cada cobro al pedido

**Acción.** Leer productos afectados y recetas por índice, agrupar ingredientes y escribir solo saldos cambiados. Conservar validación de stock dentro de la transacción, incluidas ediciones y Modo Evento. Contrastar con la lectura completa en catálogos pequeños.

**Código.** `loadSnapshot` lee productos, ingredientes y relaciones completos (`saleCheckout.ts` 92–113). `applyCashSale` reescribe todas las denominaciones (231–235). Después se recarga el catálogo.

**Criterio medible.** Un cobro de un producto lee ese producto y sus recetas, no las 300 filas. Solo se reescriben las denominaciones tocadas. Con 30 productos, el tiempo de cobro local no empeora respecto de la base. Con 300, baja. Stock, caja y número siguen correctos. Esfuerzo medio. Fase 4.

### 7 · Paginar desde IndexedDB

**Acción.** Cursores inversos sobre `completed_at` y `created_at`, con desempate por clave primaria. Filtros antes del límite. Conteo aparte. Números de venta en lote o guardados en el movimiento.

**Código.** `useSales.ts` 12–18 lee y ordena todas las ventas. `getCashMovements` ordena todo y corta a 100 (`useCashDrawer.ts` 335–346). `CashDrawerView.tsx` 139–161 busca ventas en serie. Índices actuales: `completed_at`, `created_at`.

**Criterio medible.** Historial muestra 30 filas sin materializar 10.000 ventas. Abrir movimientos lee una página, no 10.000 movimientos, y resuelve números en lote. Las tareas de 231–255 ms de la auditoría bajan respecto de la base de laboratorio. Esfuerzo medio. Fase 4. Si hace falta un índice nuevo, migración aditiva.

### 8 · Reducir trabajo y tráfico de cocina

**Acción.** Índice de estado de sincronización. Aviso de cambios locales. Sin peticiones superpuestas. Espera progresiva. Reconciliar al recuperar conexión. Mantener alertas necesarias con el POS oculto. Encaja con la cola de R2.

**Código.** Local: intervalo de 3 s y dos lecturas por estado (`POSView.tsx` 3189–3190, 1548–1557). Servidor: sondeo de 10 s si no hay WebSocket (3183–3188). `listPendingKdsSales` recorre todas las ventas; `kds_sync` no tiene índice.

**Criterio medible.** Buscar pendientes usa el índice, no un `getAll` de ventas. En local, un ciclo sin cambios no reescribe el estado de React. En servidor sin WebSocket, no hay dos sondeos a la vez. Bytes de una hora de cocina, medidos con CDP, quedan por debajo de la base de laboratorio. Esfuerzo medio. Fase 4, después de R2.

### 9 · Evitar consultas en serie y guardados repetidos

**Acción.** Reutilizar los mapas del catálogo vigente. Abrir un combo sin consultas por opción. Exportar web con recetas ya cargadas. F4 cubre el guardado de Configuración.

**Código.** Abrir combo relee cada opción (`POSView.tsx` 1034–1053, `useCombo.ts` 161–209). Exportar web relee recetas (`ProductsView.tsx` 439–465).

**Criterio medible.** Abrir un combo de tres opciones hace cero `get` por producto si el catálogo ya está en memoria. Exportar web no relee recetas una por producto. Esfuerzo bajo. Fase 4.

### 10 · Reducir instalación y picos de memoria

**Acción.** Optimizar PNG. Reutilizar módulos con hash idéntico entre versiones. Medir el peso de copias. Para bases grandes, procesar por lotes con progreso y validar antes del reemplazo atómico de R5. Avanzar un cursor por serie en `priceHistory.ts`.

**Código.** El worker precarga todos los JS/CSS y ambos iconos (`vite.config.ts` 42–49). `icon-512.png` pesa 243 kB en disco. Exportar e importar materializan la base y el JSON enteros (`indexeddb.ts` 511–589, `DataManagement.tsx` 13–48). `alignSeries` refiltra puntos (`priceHistory.ts` 77–95).

**Criterio medible.** Bytes de instalación, medidos con CDP, bajan respecto de la base. El icono de 512 px baja de 242.877 bytes sin perder el manifiesto. Exportar el negocio sintético de 10.000 ventas informa progreso y el pico de memoria queda registrado. La PWA sigue arrancando sin red. Esfuerzo medio. Fase 5.

**Red y almacenamiento (cifras de la auditoría, no re-medidas aquí).** JS principal 450,87 kB, CSS 31,34 kB, ~135,37 kB gzip de ambos, 289,74 kB gzip con HTML, PNG 288.042 bytes. El chunk de gráficos aporta 101,22 kB gzip y el worker lo descarga al instalar. El escenario de 7,2 MB/h de cocina es hipotético (360 × 20 kB). Los bytes reales se miden con la instrumentación de arriba.

## Fases priorizadas

Cada fase, cuando se autorice, termina con pruebas nuevas, las 84 actuales en verde, cobro local y PWA sin conexión. La versión no se sube. Las fases 1 a 5 se aceptan en laboratorio. La comparación en la tablet no forma parte de esa aceptación.

Orden interno de la fase 1, sin ciclo: F3 (cálculo puro), F1 (persistencia que consume F3), R1, F2, F4 con R3.

### Fase 0 · Línea base de laboratorio

Sin cambios de código de producto. Repetir en laboratorio el negocio sintético de 30 y 300 productos sobre `2b5ffae`, con el script actual más la instrumentación de renders y bytes. Esa tabla es la base de las fases 1 a 5.

La Lenovo TB-X505F no tiene acceso confirmado. No se bloquean las fases 1 a 5 por esa ausencia. Cuando el aparato esté disponible, se mide `2b5ffae` en él, con el mismo protocolo previsto para el candidato, sin declarar cumplimiento.

### Fase 1 · Dinero, carrito y numeración

F3, F1, R1, F2, F4, R3.

**Dependencias.** F1 depende de F3. F3 no depende de F1. F4 y R3 van juntos. F2 no depende de caja.

**Archivos.** `POSView.tsx`, `saleCheckout.ts`, `useCashDrawer.ts`, `SalesView.tsx`, `posBusy.ts`, `App.tsx`, `appUpdate.ts`, `main.tsx`, `SettingsView.tsx`, `ThemeContext.tsx`, `useEventMode.ts`, `indexeddb.ts`, `CashDrawerView.tsx`, `drawerSnapshot.ts`, módulo nuevo de vuelto.

**Esfuerzo.** Alto en conjunto (estimación): varios días de una persona, por las transacciones y las pruebas de dos pestañas.

**Aceptación de fase.** Laboratorio: los cuatro fallos dejan de reproducirse. Cierre y ajustes de caja son atómicos. Un cobro concurrente con Configuración o Modo Evento no pierde el número. Cobro en efectivo sin red sigue registrando venta, stock y caja. Conciliación en unidades menores. `1.005` da 101 centavos y `-1.005` da -101.

### Fase 2 · Pedido, negocios y respaldo

R2, R4, R5, y el ítem 3 del top 10.

**Dependencias.** F2 para la ocupación del POS. Fase 1 cerrada, para no mezclar un cobro de caja aún incorrecto con la cola de cocina.

**Archivos.** `saleCheckout.ts`, `POSView.tsx`, `kdsResend.ts`, `kdsEditSync.ts`, `BusinessSwitcher.tsx`, `businessRegistry.ts`, `CreateBusinessForm.tsx`, `BusinessContext.tsx`, `indexeddb.ts`, `DataManagement.tsx`.

**Esfuerzo.** Alto (estimación), sobre todo por la cola persistente, el bloqueo entre pestañas y la conciliación visible.

**Aceptación de fase.** Laboratorio: la venta local no espera a cocina. Caída justo antes del POST y caída justo después, ambas sin ID confirmado, dejan `envío incierto` al recuperar aunque haya vencido la exclusividad, y no reenvían. Un corte antes de persistir el intento deja `pendiente de envío`. Cambiar de negocio no tira un cobro. Un huérfano de venta rechaza la importación. Un producto histórico eliminado importa con advertencia. Durante el reemplazo no hay escrituras concurrentes. Una copia vieja no pisa ventas recientes en silencio. KDS local y PWA sin red siguen operativos.

### Fase 3 · Catálogo, métricas, PWA y tacto

R6, R7, R8, R9.

**Dependencias.** R8 no debe romper la recarga diferida de F2. R7 unifica importes y rotula los días con fin exclusivo.

**Archivos.** `ProductsView.tsx`, `useProducts.ts`, `useMateriaPrima.ts`, `CombosView.tsx`, `metricsCalc.ts`, `MetricsView.tsx`, `SalesChart.tsx`, `SalesView.tsx`, `dateFilter.ts`, `public/sw.js`, `vite.config.ts`, `POSView.tsx`, `App.tsx`.

**Esfuerzo.** Medio (estimación).

**Aceptación de fase.** Laboratorio: edición de producto atómica. Combos protegidos al borrar. El ejemplo de $100 coincide en indicador, gráfico y suma por períodos. Las partes de un combo, filtradas por separado, suman el precio del combo. Historial y Estadísticas muestran inicio y fin exclusivo. Un 500 no envenena el HTML cacheado. A 1024 × 600 y 800 × 1280 se puede desplazar y alcanzar el botón de expandir.

### Fase 4 · Toque, Métricas e historial

Top 10 ítems 1, 2 y 4 a 9.

**Dependencias.** Fases 1 y 2 cerradas. Ítem 8 después de R2. Ítem 2 y 4 usan la función de R7.

**Archivos.** `POSView.tsx`, `utils.ts`, `salesChartBuckets.ts`, `SalesChart.tsx`, `MetricsView.tsx`, `ProductDossier.tsx`, `useSales.ts`, `useCashDrawer.ts`, `CashDrawerView.tsx`, `saleCheckout.ts`, `useCombo.ts`, `ProductsView.tsx`, `indexeddb.ts`. Si hace falta un índice nuevo (`kds_sync` u otro), subir `DB_VERSION` desde 11 con migración aditiva.

**Esfuerzo.** Alto (estimación).

**Aceptación de fase.** Laboratorio: cada ítem cumple su criterio medible contra la base de la fase 0, con renders y bytes instrumentados. El cobro local y el modo sin conexión no cambian de contrato. No se declara cumplimiento en la tablet.

### Fase 5 · Instalación, copias y controles de publicación

Top 10 ítem 10. Typecheck y lint. Presupuesto de red y almacenamiento: uso y cuota por origen, tamaño de exportaciones, cachés anteriores. Alertas y respaldo verificable. Sin purga automática de ventas. El build de recuperación compatible con la `DB_VERSION` superior queda preparado como artefacto de reversión, sin publicarlo.

**Archivos.** `vite.config.ts`, `public/sw.js`, `public/icon-192.png`, `public/icon-512.png`, `indexeddb.ts`, `DataManagement.tsx`, `priceHistory.ts`, `ui/chart.tsx`, `existingDatabase.ts`, `kdsResend.ts`, `ui/input.tsx`, `ui/label.tsx`, `ui/select.tsx`.

**Esfuerzo.** Medio (estimación).

**Aceptación de fase.** Laboratorio: `pnpm typecheck` y `pnpm lint` en verde. Importación y exportación de un historial grande muestran progreso y no congelan el cobro de otra pestaña. La PWA instalada sigue arrancando sin red. El icono de 512 px baja de peso. Bytes de instalación medidos con CDP. La versión sigue en `1.3.8`.

### Fase 6 · Comparación en la Lenovo TB-X505F

Solo cuando haya acceso físico. En el mismo aparato, mismo perfil de prueba y mismos datos sintéticos: medir `2b5ffae` y el candidato. Arranque en frío y en caliente, 30 repeticiones, teclado, desplazamiento, cobro, cocina conectada y caída, sesión de 30 minutos. Registrar mediana, p95, tareas largas, memoria y bytes por hora.

**Objetivos, sin relajarlos si no se cumplen:**

- p95 de toque a respuesta visual bajo 100 ms
- escritura bajo 50 ms
- cobro local bajo 500 ms
- ninguna pausa de más de 200 ms durante la venta
- en cada escenario: saldo de caja, stock, número único y, si hay cocina, recepción del pedido

Si el candidato incumple un objetivo, se informa el incumplimiento. No se baja el objetivo. No se declara aceptación física en este plan. El despliegue sigue fuera de alcance.

## Protección de datos

- Trabajar sobre copias sintéticas. El script de medición ya usa un perfil efímero y localhost.
- No exportar el negocio comercial a un directorio compartido ni a un chat.
- La importación pide confirmación con recuentos, advierte productos históricos eliminados y conserva la base si el archivo falla.
- Si la base tiene ventas más recientes que la copia, no se reemplaza en silencio.
- Nombres de clientes, direcciones y logos no se escriben en logs de rendimiento.
- Un índice o `DB_VERSION` nuevo migra; no llama a `deleteDatabase` salvo el borrado explícito de un negocio.
- Las cachés de otros orígenes no se tocan.
- La cola de cocina y las ventas posteriores a una migración se conservan en cualquier reversión.

## Reversión

Una versión antigua puede no abrir una base ya migrada: IndexedDB rechaza abrir con una versión menor que la del disco. Restaurar el JSON exportado antes del cambio descartaría las ventas, la caja y la cola de cocina posteriores. Por eso la reversión no usa esa copia como camino principal.

1. **Build de recuperación.** Si una fase sube `DB_VERSION`, se prepara un build de recuperación que abre esa versión superior, lee los almacenes e índices nuevos y no exige el código nuevo de interfaz. Ese build conserva ventas, stock, caja, ajustes y la cola (`pendiente de envío` y `envío incierto`). No se publica en este plan.
2. **Datos recientes.** Tras migrar, se registra una venta de prueba. La reversión abre esa base con el build de recuperación y comprueba que la venta, su número, el stock, la caja y el estado de cola siguen ahí. Recién entonces se da por reversible la fase.
3. **Código de interfaz.** Se puede volver al comportamiento anterior solo si ese código abre la base migrada, o mediante el build de recuperación. No se reinstala a ciegas un build que pide una `DB_VERSION` menor.
4. **Copia JSON.** Sirve como respaldo previo, no como reversión después de haber cobrado. Restaurarla exige el bloqueo de R5 y la confirmación de que se perderían las ventas posteriores. Sin esa confirmación, no se restaura.
5. **PWA.** El worker nuevo no borra la caché anterior hasta que todos los clientes aceptan. Un cliente ocupado conserva shell y datos. El build de recuperación precarga su propio shell y abre la base migrada.
6. **Caja y stock.** Un aborto transaccional no deja un estado a medias. Un cierre o una importación de las fases 1 y 2 cumple lo mismo.
7. **Tablet.** Antes de cualquier prueba física futura: exportar el negocio de prueba, no el comercial. Si una prueba toca datos reales, detenerse.

## Orden de implementación sugerido

1. Fase 0 de laboratorio sobre `2b5ffae`.
2. Fase 1, en el orden F3, F1, R1, F2, F4 con R3.
3. Fase 2.
4. Fase 3.
5. Fase 4, midiendo antes y después con el mismo procedimiento de laboratorio.
6. Fase 5.
7. Fase 6 solo cuando la tablet esté disponible.

No empezar la fase 4 antes de cerrar F1–F3: un POS más rápido que sigue descuadrando la caja no cumple la prioridad de la auditoría.

## Aprobación

La aprobación de este documento cubre únicamente planificación. Incorpora las precisiones de dinero, prorrateo y cola de cocina pedidas en la revisión final. No autoriza implementar, cambiar la versión, hacer commits ni publicar. La implementación requiere autorización separada. Cualquier cambio de versión espera además la aprobación del código.

## Qué no hace este plan

No modifica `src/`, `public/`, `package.json` ni la versión. No ejecuta `docs/medir-ssb.cjs`. No despliega. No declara cumplimiento en la Lenovo TB-X505F. No inicia la implementación.
