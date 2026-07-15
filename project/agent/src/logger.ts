import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

/** Bitácora incremental: escribe en cada paso, no al final, para que el registro sobreviva a un corte. */
export class RunLogger {
  readonly path: string;

  constructor(logsDir: string, runId: string) {
    this.path = path.join(logsDir, `run-${runId}.md`);
  }

  async init(): Promise<void> {
    await mkdir(path.dirname(this.path), { recursive: true });
  }

  async append(section: string): Promise<void> {
    await appendFile(this.path, section, "utf8");
  }
}
