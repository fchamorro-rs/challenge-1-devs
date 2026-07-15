# Agente autorreparable

Agente headless que sana el proyecto en `../` (gestor de tareas): corre la suite real,
diagnostica la causa de cada falla con el Claude Agent SDK, aplica una corrección en el código
de producto, verifica corriendo la suite otra vez, y repite hasta ponerse en verde o agotar el
presupuesto. Arquitectura **(A) bucle externo**: un `while` en TypeScript decide cuándo invocar
al agente; el agente nunca decide por sí mismo si terminó.

## Configurar el token

Autenticación por variable de entorno, nunca en el código ni en el repo:

```bash
# agent/.env  (ignorado por git)
CLAUDE_CODE_OAUTH_TOKEN=<tu token de 'claude setup-token'>
# o, alternativamente:
# ANTHROPIC_API_KEY=<tu api key>
```

Verificar que el token funciona antes de correr el ciclo completo:

```bash
npm run verify-auth
```

## Ejecutar (comando único, headless)

```bash
cd agent
npm install
npm start
```

Corre una vez y trabaja solo hasta su criterio de parada. No requiere que el proyecto objetivo
esté ya en verde ni en rojo: el agente hace su propio diagnóstico inicial.

## Qué hace el bucle

1. Corre `npm test` en el proyecto objetivo y calcula una **firma de fallo** (hash de los tests
   que fallan).
2. Si está en verde, no hace nada.
3. Si está en rojo, invoca al agente (Claude Agent SDK) con la salida real del fallo + memoria de
   intentos previos en este ciclo, para que diagnostique y aplique **una** corrección enfocada en
   `src/domain`, `src/api`, `src/web` o `src/db`.
4. Vuelve a correr la suite real (el veredicto lo decide el proceso, no lo que el agente diga).
5. Si la firma de fallo no cambia dos veces seguidas, se detiene con diagnóstico (no-progreso).
6. Repite hasta 6 iteraciones o 8 minutos de reloj, lo que ocurra primero.

Ver [`../docs/`](../../docs/) para el detalle del presupuesto y su justificación, y [`NOTA.md`](./NOTA.md)
para el resumen de decisiones de diseño.

## Salvaguardas (en código, no en el prompt)

- `allowedTools` acotado a `Read, Grep, Glob, Edit, Bash` — nada de `Write`, `WebFetch` ni acceso
  a red.
- Hook `PreToolUse` sobre `Bash`: lista blanca de comandos seguros (`npm test`, `npm run
  typecheck/build`, `npx vitest`, `git status/diff/log/show`, lectura de archivos) y bloqueo
  explícito de `git push`, `rm -rf`, `git reset --hard`, `--force`, `curl`/`wget`.
- Hook `PreToolUse` sobre `Edit|Write`: rechaza rutas fuera del proyecto objetivo y rutas
  protegidas (`tests/`, `*.test.ts`, `*.spec.ts`, `vitest.config.ts`, `.env`,
  `package.json`/`package-lock.json`) — el agente no puede tocar la suite ni sus dependencias.
- El secreto vive solo en `agent/.env` (ignorado por git) y nunca se imprime en la bitácora.

## Bitácora

Cada ejecución escribe `agent/logs/run-<timestamp>.md` **incrementalmente** (no al final):
diagnóstico inicial, razonamiento y acciones de cada iteración, verificación real tras cada una,
y el motivo de la parada final.
