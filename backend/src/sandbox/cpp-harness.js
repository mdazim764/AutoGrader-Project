import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

function toWslPath(winPath) {
  const resolved = path.resolve(winPath);
  const drive = resolved[0].toLowerCase();
  const rest = resolved.slice(2).replace(/\\/g, "/");
  return `/mnt/${drive}${rest}`;
}

export async function runCppLeetCodeHarness({
  sourceCode,
  driverCode,
  testCases,
  timeLimitSec = 2,
  memoryLimitMb = 256,
}) {
  const id = crypto.randomUUID();
  const baseDir = path.resolve(
    process.env.STORAGE_ROOT || "E:/AI/prep-os-storage",
    "temp",
    `run-${id}`,
  );
  await fs.mkdir(baseDir, { recursive: true });

  const cppPreamble = [
    "#include <bits/stdc++.h>",
    "using namespace std;",
    "",
  ].join("\n");

  const fullCpp = `${cppPreamble}\n\n${sourceCode}\n\n${driverCode}\n`;
  await fs.writeFile(path.join(baseDir, "solution.cpp"), fullCpp, "utf8");

  const wslDir = toWslPath(baseDir);
  const results = [];

  try {
    // Compile once with C++20 + warnings
    try {
      await execFileAsync(
        "wsl",
        [
          "bash",
          "-lc",
          `cd '${wslDir}' && timeout 15 g++ -std=c++20 -O2 -Wall -Wextra -Werror=return-type solution.cpp -o solution`,
        ],
        { timeout: 20000 },
      );
    } catch (compileErr) {
      return {
        compiled: false,
        compileError: compileErr.stderr || compileErr.message,
        results: [],
      };
    }

    // Run each test case under timeout + virtual memory cap
    for (let i = 0; i < testCases.length; i++) {
      const tc = testCases[i];
      const inputFile = path.join(baseDir, `in_${i}.txt`);
      await fs.writeFile(inputFile, tc.input, "utf8");

      const t0 = Date.now();
      try {
        const { stdout } = await execFileAsync(
          "wsl",
          [
            "bash",
            "-lc",
            `cd '${wslDir}' && ulimit -v ${memoryLimitMb * 1024} && timeout ${timeLimitSec}s ./solution < in_${i}.txt`,
          ],
          { timeout: (timeLimitSec + 3) * 1000 },
        );
        const actual = stdout.trim();
        const expected = String(tc.expected).trim();
        results.push({
          index: i,
          passed: actual === expected,
          actual,
          expected,
          runtimeMs: Date.now() - t0,
          status: actual === expected ? "ACCEPTED" : "WRONG_ANSWER",
        });
      } catch (runErr) {
        const code = runErr.code;
        results.push({
          index: i,
          passed: false,
          actual: "",
          expected: String(tc.expected).trim(),
          runtimeMs: Date.now() - t0,
          status: code === 124 ? "TLE" : "RUNTIME_ERROR",
          stderr: (runErr.stderr || runErr.message || "").slice(0, 300),
        });
      }
    }

    return {
      compiled: true,
      passedAll: results.every((r) => r.passed),
      results,
    };
  } finally {
    await fs.rm(baseDir, { recursive: true, force: true }).catch(() => {});
  }
}
