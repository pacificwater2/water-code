import { runNpmStep } from "./npm.js";
import process from "node:process";

async function main() {
  const includeBridge = process.argv.includes("--bridge");
  const steps = [
    ["test"],
    ["run", "smoke"],
    ["run", "provider-smoke"],
    ["run", "vscode-shim-smoke"]
  ];

  if (includeBridge) {
    steps.push(["run", "bridge-smoke"]);
  }

  for (const args of steps) {
    await runNpmStep(args);
  }

  if (!includeBridge) {
    console.log("\nSkipped bridge smoke. Run `npm run verify -- --bridge` when localhost bind is available.");
  }

  console.log("\nWater Code verification completed.");
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
