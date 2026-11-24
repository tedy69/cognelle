import { runEvaluation } from "./runner";

runEvaluation("gemini").catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Cognelle live smoke test failed.");
  process.exitCode = 1;
});
