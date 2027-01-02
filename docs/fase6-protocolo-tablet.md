# Fase 6 · Protocolo de comparación en Lenovo TB-X505F

1 de enero de 2027 · base `2b5ffae` · candidato de laboratorio · versión `1.3.8`.

Esta fase queda pendiente: no hay acceso físico confirmado a la Lenovo TB-X505F. No se declara cumplimiento físico ni se relajan objetivos.

## Condiciones

- Mismo aparato, mismo perfil de prueba y mismos datos sintéticos.
- Exportar solo el negocio de prueba. No abrir ni modificar el negocio comercial.
- Si una prueba toca datos reales, detenerse.
- Medir primero `2b5ffae` y después el candidato, en ese orden.

## Escenarios

1. Arranque en frío, 30 repeticiones.
2. Arranque en caliente, 30 repeticiones.
3. Teclado: doce teclas en el nombre del cliente.
4. Desplazamiento del catálogo a 1024 × 600 y 800 × 1280, diseño bloqueado.
5. Cobro local en efectivo, con caja, stock y número único.
6. Cocina conectada y cocina caída.
7. Sesión de 30 minutos.

## Registro

Para cada escenario: mediana, p95, tareas largas, memoria y bytes por hora.

## Objetivos, sin relajarlos

- p95 de toque a respuesta visual bajo 100 ms
- escritura bajo 50 ms
- cobro local bajo 500 ms
- ninguna pausa de más de 200 ms durante la venta
- en cada escenario: saldo de caja, stock, número único y, si hay cocina, recepción del pedido

Si el candidato incumple un objetivo, se informa el incumplimiento. El despliegue sigue fuera de alcance.
