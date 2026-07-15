import path from "node:path";
import { fileURLToPath } from "node:url";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { runTests, type TestRunResult } from "./testRunner.js";
import { makeBashGuard, makeEditGuard } from "./hooks.js";
import { RunLogger } from "./logger.js";

// --- Presupuesto (justificación en README/NOTA): la suite del proyecto objetivo corre en ~1-2s,
// así que 6 iteraciones o 8 minutos de reloj (lo que ocurra primero) alcanzan para varias
// correcciones reales sin dejar que un ciclo colgado consuma tiempo/tokens indefinidamente.
const MAX_ITERATIONS = 6;
const MAX_WALL_CLOCK_MS = 8 * 60 * 1000;
const NON_PROGRESS_STRIKES_LIMIT = 2;
const MAX_TURNS_PER_ITERATION = 30;

interface AttemptRecord {
  iteration: number;
  summary: string;
  outcome: string;
}

function buildPrompt(testResult: TestRunResult, attempts: AttemptRecord[], iteration: number): string {
  const memory = attempts
    .map((a) => `- Intento ${a.iteration}: ${a.summary} -> resultado: ${a.outcome}`)
    .join("\n");

  return `Eres un agente autorreparable. Trabajas SOLO dentro del directorio actual (un gestor de
tareas: Fastify + SQLite en el backend, React en el front, dominio puro en src/domain, tests en
tests/ con Vitest).

La suite de tests está en ROJO. Tu tarea: diagnosticar la CAUSA REAL en el código de producto
(src/domain, src/api, src/web, src/db) y corregirla.

Reglas estrictas (hay salvaguardas en código que rechazan lo prohibido, no son solo instrucciones):
- No edites archivos bajo tests/, vitest.config.ts, package.json, package-lock.json ni .env: está bloqueado.
- No hardcodees el valor que un assert espera ni debilites una validación: corrige la causa raíz.
- No hagas git push ni comandos destructivos (rm -rf, git reset --hard, --force): está bloqueado.
- Puedes correr 'npm test' vía Bash para verificar tu cambio, pero el veredicto real lo decide el
  proceso orquestador que te invocó, volviendo a correr la suite después de que termines.

Salida real de 'npm test' (iteración ${iteration}):
\`\`\`
${testResult.humanOutput}
\`\`\`

Tests que siguen fallando: ${testResult.failingTests.join(", ") || "(ver salida completa arriba)"}.
${memory ? `\nIntentos previos en este ciclo (no repitas una corrección que ya falló, cambia de estrategia):\n${memory}\n` : ""}
Diagnostica la causa, aplica UNA corrección enfocada y explica en pocas líneas qué cambiaste y por qué.`;
}

async function runOneIteration(
  projectRoot: string,
  prompt: string,
  logger: RunLogger,
): Promise<string> {
  const transcriptLines: string[] = [];
  let finalSummary = "";

  for await (const message of query({
    prompt,
    options: {
      cwd: projectRoot,
      allowedTools: ["Read", "Grep", "Glob", "Edit", "Bash"],
      permissionMode: "acceptEdits",
      maxTurns: MAX_TURNS_PER_ITERATION,
      hooks: {
        PreToolUse: [
          { matcher: "Bash", hooks: [makeBashGuard()] },
          { matcher: "Edit|Write", hooks: [makeEditGuard(projectRoot)] },
        ],
      },
    },
  })) {
    if (message.type === "assistant" && message.message?.content) {
      for (const block of message.message.content as unknown as Array<Record<string, unknown>>) {
        if (typeof block.text === "string" && block.text.trim()) {
          transcriptLines.push(block.text.trim());
        } else if (typeof block.name === "string") {
          transcriptLines.push(`[tool] ${block.name}`);
        }
      }
    } else if (message.type === "result") {
      finalSummary =
        message.subtype === "success" ? message.result : `(terminó sin éxito: ${message.subtype})`;
    }
  }

  await logger.append(`\n**Razonamiento / acciones del agente:**\n\n${transcriptLines.join("\n\n")}\n`);
  return finalSummary || "(sin resumen final)";
}

export async function runSelfHealingLoop(): Promise<void> {
  const agentDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const projectRoot = path.resolve(agentDir, "..");
  const logsDir = path.join(agentDir, "logs");
  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const logger = new RunLogger(logsDir, runId);
  await logger.init();

  const startTime = Date.now();
  const attempts: AttemptRecord[] = [];
  let strikes = 0;

  await logger.append(
    `# Bitácora — agente autorreparable\n\nInicio: ${new Date(startTime).toISOString()}\n\n` +
      `Proyecto objetivo: \`${projectRoot}\`\n\n` +
      `Presupuesto: máx. ${MAX_ITERATIONS} iteraciones o ${MAX_WALL_CLOCK_MS / 1000}s de reloj, ` +
      `parada por no-progreso tras ${NON_PROGRESS_STRIKES_LIMIT} firmas de fallo idénticas seguidas.\n`,
  );

  let testResult = await runTests(projectRoot);
  await logger.append(
    `\n## Diagnóstico inicial\n\n- Pasan: ${testResult.numPassed}\n- Fallan: ${testResult.numFailed}\n` +
      `- Firma de fallo: ${testResult.failureSignature ?? "(ninguna)"}\n` +
      `- Tests en rojo: ${testResult.failingTests.join(", ") || "(ninguno)"}\n`,
  );

  if (testResult.passed) {
    await logger.append("\n## Resultado final\n\nLa suite ya estaba en verde. Nada que reparar.\n");
    console.log(`Suite ya en verde. Bitácora: ${logger.path}`);
    return;
  }

  let lastSignature = testResult.failureSignature;

  for (let iteration = 1; iteration <= MAX_ITERATIONS; iteration++) {
    if (Date.now() - startTime > MAX_WALL_CLOCK_MS) {
      await logger.append(
        `\n## Parada por presupuesto de tiempo\n\nSe agotaron los ${MAX_WALL_CLOCK_MS / 1000}s de reloj ` +
          `antes de la iteración ${iteration}. Sigue en rojo: ${testResult.failingTests.join(", ")}.\n`,
      );
      console.log(`Parada por presupuesto de tiempo. Bitácora: ${logger.path}`);
      return;
    }

    const prompt = buildPrompt(testResult, attempts, iteration);
    await logger.append(`\n## Iteración ${iteration}\n`);

    const summary = await runOneIteration(projectRoot, prompt, logger);
    const newResult = await runTests(projectRoot);
    const outcome = newResult.passed
      ? "verde"
      : `rojo (${newResult.numFailed} fallando, firma ${newResult.failureSignature})`;

    await logger.append(
      `\n**Resumen final del agente:** ${summary}\n\n` +
        `**Verificación real (npm test tras la iteración):** ${outcome}\n`,
    );

    attempts.push({ iteration, summary: summary.slice(0, 400), outcome });

    if (newResult.passed) {
      await logger.append(
        `\n## Resultado final\n\nVERDE en la iteración ${iteration}. ` +
          `Presupuesto usado: ${iteration}/${MAX_ITERATIONS} iteraciones, ` +
          `${Math.round((Date.now() - startTime) / 1000)}s.\n`,
      );
      console.log(`Verde en iteración ${iteration}. Bitácora: ${logger.path}`);
      return;
    }

    if (newResult.failureSignature === lastSignature) {
      strikes++;
      await logger.append(
        `\n**Detección de no-progreso:** la firma de fallo no cambió (${strikes}/${NON_PROGRESS_STRIKES_LIMIT}).\n`,
      );
      if (strikes >= NON_PROGRESS_STRIKES_LIMIT) {
        await logger.append(
          `\n## Parada por no-progreso\n\n${NON_PROGRESS_STRIKES_LIMIT} intentos consecutivos sin cambiar ` +
            `la firma de fallo. Diagnóstico: el agente no logró avanzar sobre: ` +
            `${newResult.failingTests.join(", ")}. Requiere intervención humana.\n`,
        );
        console.log(`Parada por no-progreso. Bitácora: ${logger.path}`);
        return;
      }
    } else {
      strikes = 0;
    }

    lastSignature = newResult.failureSignature;
    testResult = newResult;
  }

  await logger.append(
    `\n## Parada por presupuesto de iteraciones\n\nSe agotaron las ${MAX_ITERATIONS} iteraciones. ` +
      `Sigue en rojo: ${testResult.failingTests.join(", ")}.\n`,
  );
  console.log(`Presupuesto de iteraciones agotado, sigue en rojo. Bitácora: ${logger.path}`);
}
