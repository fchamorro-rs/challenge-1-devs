# Nota corta

**Alcance.** El agente opera solo dentro del proyecto objetivo (`../`), y solo sobre código de
producto (`src/domain`, `src/api`, `src/web`, `src/db`). No toca tests, configuración de tests,
`.env` ni `package.json`/lockfile — bloqueado por hooks, no por instrucción en el prompt.

**Criterio de parada.** Tres condiciones independientes, la que se cumpla primero:
1. Suite en verde (`npm test` exit 0, sin tests fallando).
2. 6 iteraciones del bucle externo.
3. 8 minutos de reloj desde el inicio.

Se eligieron 6 iteraciones / 8 min porque la suite del proyecto corre en ~1 segundo: hay margen
para varias correcciones reales sin dejar que un ciclo colgado consuma tiempo o tokens sin límite.

**Cómo se evita el bucle infinito.** Detección de no-progreso: se calcula una firma (hash) del
conjunto de tests que fallan tras cada intento. Si la firma se repite dos veces seguidas —el
agente hizo un cambio pero el conjunto de fallas no se movió— el bucle se detiene con diagnóstico
en vez de seguir intentando ciegamente. Además, cada iteración recibe en el prompt la lista de
intentos previos y su resultado, para no repetir una corrección que ya se probó y falló.

**Qué hace cuando no puede arreglar algo.** Se detiene (por no-progreso o por presupuesto
agotado) y deja en la bitácora (`agent/logs/run-*.md`) el diagnóstico del estado en que quedó:
qué tests siguen en rojo y qué se intentó. No seguimos "fingiendo" iteraciones sin corregir el
prompt.

**Qué faltó por tiempo.** La ejecución real convergió en la 1ª iteración (53s): el agente
encontró y corrigió 5 bugs de causa raíz en `src/domain` (separador de hash en `auth.ts`,
transición `doing -> done` faltante y orden de `sortByPriority` invertido en `tasks.ts`, límite
`<=` vs `<` y `floor` vs `round` en `metrics.ts`) y la suite quedó en 68/68 verde, verificado de
forma independiente. No se llegó a ejercitar en esta corrida la rama de recuperación tras un
intento fallido (memoria de intentos) ni la de parada por no-progreso — están implementadas
(`agent/src/loop.ts`) pero no tuvieron caso real que las disparara. Tampoco se probó el hook de
Bash con un intento explícito de `git push`/`rm -rf` fuera de esta ejecución real (sí se ve en la
bitácora que el hook bloqueó al agente cuando intentó correr `npm test` por su cuenta, quedando
la verificación real en manos del orquestador, como estaba diseñado).
