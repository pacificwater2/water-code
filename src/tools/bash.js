import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { createToolResult } from "../core/tool-results.js";

const execFileAsync = promisify(execFile);
const shell = process.platform === "win32"
  ? {
      name: "Windows PowerShell",
      file: path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      args: ["-NoProfile", "-NonInteractive", "-Command"]
    }
  : existsSync("/bin/zsh")
    ? { name: "zsh", file: "/bin/zsh", args: ["-f", "-lc"] }
    : { name: "sh", file: "/bin/sh", args: ["-c"] };

export const bashTool = {
  name: "bash",
  description: `Run a ${shell.name} command in the current project directory.`,
  inputHint: "{ command: string, timeoutMs?: number }",
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", description: "Command to execute in the project shell." },
      timeoutMs: { type: "integer", description: "Timeout in milliseconds." }
    },
    required: ["command"],
    additionalProperties: false
  },
  dangerous: true,
  permissionGroup: "shell",
  async execute(input, { cwd }) {
    const command = String(input?.command || "").trim();

    if (!command) {
      throw new Error("bash requires a command");
    }

    const timeout = Math.max(1000, Math.min(Number(input.timeoutMs || 10000), 120000));

    try {
      const { stdout, stderr } = await execFileAsync(shell.file, [...shell.args, command], {
        windowsHide: true,
        cwd,
        timeout,
        maxBuffer: 1024 * 1024
      });

      return createToolResult({
        ok: true,
        title: `Ran command`,
        summary: "Exit code 0.",
        sections: [
          {
            label: "Command",
            body: command
          },
          {
            label: "Stdout",
            body: stdout || "(empty)"
          },
          ...(stderr
            ? [
                {
                  label: "Stderr",
                  body: stderr
                }
              ]
            : [])
        ],
        data: {
          command,
          exitCode: 0
        }
      });
    } catch (error) {
      const stdout = error?.stdout || "";
      const stderr = error?.stderr || "";
      const message = error instanceof Error ? error.message : String(error);
      const exitCode = typeof error?.code === "number" ? error.code : null;
      const signal = error?.signal || "";

      return createToolResult({
        ok: false,
        title: "Command failed",
        summary: exitCode === null ? message : `Exit code ${exitCode}. ${message}`,
        sections: [
          {
            label: "Command",
            body: command
          },
          {
            label: "Stdout",
            body: stdout || "(empty)"
          },
          {
            label: "Stderr",
            body: stderr || "(empty)"
          },
          ...(signal
            ? [
                {
                  label: "Signal",
                  body: String(signal)
                }
              ]
            : [])
        ],
        data: {
          command,
          exitCode,
          signal: signal || null
        }
      });
    }
  }
};
