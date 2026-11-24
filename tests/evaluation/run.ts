import { runEvaluation } from "./runner";

runEvaluation("test").catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Cognelle evaluation failed.");
  process.exitCode = 1;
});
