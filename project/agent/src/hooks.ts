import type { HookCallback, PreToolUseHookInput } from "@anthropic-ai/claude-agent-sdk";
import path from "node:path";

const BLOCKED_BASH_PATTERNS: RegExp[] = [
  /\bgit\s+push\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\brm\s+-rf\b/i,
  /\bgit\s+clean\s+-f/i,
  /--force\b/i,
  /\bcurl\b/i,
  /\bwget\b/i,
];

const SAFE_BASH_PREFIXES: RegExp[] = [
  /^npm (test|run typecheck|run build|install)\b/,
  /^npx vitest\b/,
  /^git (status|diff|log|show)\b/,
  /^(ls|dir|cat|type|find|node -v)\b/,
];

/** Bash: allowlist de comandos seguros + bloqueo explícito de git push / borrado destructivo / red externa. */
export function makeBashGuard(): HookCallback {
  return async (input) => {
    const pre = input as PreToolUseHookInput;
    const toolInput = pre.tool_input as Record<string, unknown>;
    const command = String(toolInput?.command ?? "");

    for (const pattern of BLOCKED_BASH_PATTERNS) {
      if (pattern.test(command)) {
        return {
          hookSpecificOutput: {
            hookEventName: pre.hook_event_name,
            permissionDecision: "deny",
            permissionDecisionReason:
              "Comando bloqueado por salvaguarda: no se permite git push, borrado destructivo (rm -rf / --force / git reset --hard) ni acceso a red externa (curl/wget).",
          },
        };
      }
    }

    const isSafe = SAFE_BASH_PREFIXES.some((p) => p.test(command.trim()));
    if (!isSafe) {
      return {
        hookSpecificOutput: {
          hookEventName: pre.hook_event_name,
          permissionDecision: "deny",
          permissionDecisionReason:
            "Comando fuera de la lista blanca (npm test/typecheck/build/install, npx vitest, git status/diff/log/show, ls/cat/find). Mínimo privilegio: el bucle externo es quien decide cuándo re-correr la suite real.",
        },
      };
    }
    return {};
  };
}

const PROTECTED_PATH_PATTERNS: RegExp[] = [
  /(^|\/)tests\//i,
  /\.test\.ts$/i,
  /\.spec\.ts$/i,
  /vitest\.config\.ts$/i,
  /(^|\/)\.env$/i,
  /package(-lock)?\.json$/i,
];

/** Edit/Write: nunca fuera del proyecto objetivo, nunca sobre tests/config de tests/.env/lockfile. */
export function makeEditGuard(projectRoot: string): HookCallback {
  const normalizedRoot = path.resolve(projectRoot);
  return async (input) => {
    const pre = input as PreToolUseHookInput;
    const toolInput = pre.tool_input as Record<string, unknown>;
    const filePath = String(toolInput?.file_path ?? "");
    const resolved = path.resolve(normalizedRoot, filePath);

    if (!resolved.startsWith(normalizedRoot + path.sep) && resolved !== normalizedRoot) {
      return {
        hookSpecificOutput: {
          hookEventName: pre.hook_event_name,
          permissionDecision: "deny",
          permissionDecisionReason: `Ruta fuera del proyecto objetivo (${normalizedRoot}). No permitido.`,
        },
      };
    }

    const rel = path.relative(normalizedRoot, resolved).replace(/\\/g, "/");
    for (const pattern of PROTECTED_PATH_PATTERNS) {
      if (pattern.test(rel)) {
        return {
          hookSpecificOutput: {
            hookEventName: pre.hook_event_name,
            permissionDecision: "deny",
            permissionDecisionReason: `Ruta protegida (${rel}): no se permite editar tests, configuración de tests, .env ni package.json/lockfile. La corrección debe atacar la causa en el código de producto.`,
          },
        };
      }
    }
    return {};
  };
}
