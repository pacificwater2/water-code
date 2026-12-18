import { runNpmStep } from "./npm.js";

const steps = [
  ["run", "verify"],
  ["run", "package-smoke"],
  ["run", "real-world-smoke"],
  ["run", "release-check"]
];

for (const args of steps) {
  await runNpmStep(args);
}

console.log("\nWater Code ship check completed.");
