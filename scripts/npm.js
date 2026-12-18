import { spawn } from "node:child_process";

// Reuse the npm CLI through Node so Windows needs no shell wrapper.
export function npmCommand(args) {
  const cli = process.env.npm_execpath;
  return cli ? [process.execPath, [cli, ...args]] : ["npm", args];
}

export function runNpmStep(args) {
  console.log(`\n==> npm ${args.join(" ")}`);
  return new Promise((resolve, reject) => {
    const child = spawn(...npmCommand(args), {
      stdio: "inherit",
      shell: false
    });

    child.on("error", reject);
    child.on("exit", code => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`npm ${args.join(" ")} exited with code ${code}`));
    });
  });
}
