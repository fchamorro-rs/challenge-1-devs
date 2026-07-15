import { exec } from "node:child_process";
import { promisify } from "node:util";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const execAsync = promisify(exec);

export interface TestRunResult {
  passed: boolean;
  humanOutput: string;
  failureSignature: string | null;
  failingTests: string[];
  numFailed: number;
  numPassed: number;
}

/** Corre la suite real del proyecto objetivo (npm test) y deriva una firma estable de la falla. */
export async function runTests(projectRoot: string): Promise<TestRunResult> {
  const jsonOut = path.join(projectRoot, ".agent-test-report.json");

  const command = `npm test -- --reporter=default --reporter=json --outputFile="${jsonOut}"`;

  let humanOutput = "";
  let errored = false;
  try {
    const { stdout, stderr } = await execAsync(command, {
      cwd: projectRoot,
      timeout: 60_000,
      maxBuffer: 20 * 1024 * 1024,
    });
    humanOutput = stdout + stderr;
  } catch (err) {
    errored = true;
    const e = err as { stdout?: string; stderr?: string };
    humanOutput = (e.stdout ?? "") + (e.stderr ?? "");
  }

  let failingTests: string[] = [];
  let numPassed = 0;
  let numFailed = 0;
  try {
    const raw = await readFile(jsonOut, "utf8");
    const report = JSON.parse(raw) as {
      testResults?: Array<{ name: string; assertionResults?: Array<{ status: string; fullName: string }> }>;
    };
    for (const suite of report.testResults ?? []) {
      for (const assertion of suite.assertionResults ?? []) {
        if (assertion.status === "failed") {
          failingTests.push(`${suite.name}::${assertion.fullName}`);
          numFailed++;
        } else if (assertion.status === "passed") {
          numPassed++;
        }
      }
    }
    await unlink(jsonOut).catch(() => {});
  } catch {
    // Sin reporte JSON (crash antes de correr tests, etc.): nos quedamos con la salida humana.
  }

  const passed = !errored && numFailed === 0;
  const sortedFailing = failingTests.sort();
  const failureSignature = sortedFailing.length
    ? crypto.createHash("sha256").update(sortedFailing.join("|")).digest("hex").slice(0, 16)
    : null;

  return {
    passed,
    humanOutput: truncate(humanOutput, 12_000),
    failureSignature,
    failingTests: sortedFailing,
    numFailed,
    numPassed,
  };
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) + "\n... [truncado]" : s;
}
