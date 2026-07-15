import "dotenv/config";
import { runSelfHealingLoop } from "./loop.js";

runSelfHealingLoop().catch((err) => {
  console.error("El agente terminó con un error no manejado:", err);
  process.exitCode = 1;
});
