import "dotenv/config";
import { query } from "@anthropic-ai/claude-agent-sdk";

for await (const message of query({
  prompt: "Reply with exactly the word: ok",
  options: { allowedTools: [] },
})) {
  if (message.type === "result") {
    console.log("RESULT:", message.subtype, message.subtype === "success" ? message.result : "");
  }
}
