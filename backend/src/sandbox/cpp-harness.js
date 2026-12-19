const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

function toWslPath(winPath) {
  const resolved = path.resolve(winPath);
  const drive = resolved[0].toLowerCase();
  const rest = resolved.slice(2).replace(/\\/g, "/");
  return `/mnt/${drive}${rest}`;
}

function wrapPythonHarness(sourceCode, driverCode) {
  const cleanedDriver = (driverCode || "")
    .replace(/if\s+__name__\s*==\s*["']__main__["']\s*:\s*/g, "")
    .trim();
  return `${sourceCode}\n\n${cleanedDriver || "if __name__ == '__main__':\n    pass"}\n`;
}

function wrapJsHarness(sourceCode, driverCode) {
  return `${sourceCode}\n\n${driverCode || ""}\n`;
}

async function runHarness({
  language = "cpp",
  sourceCode,
  driverCode = "",
  testCases = [],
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
  const wslDir = toWslPath(baseDir);

  try {
    let runCmdPrefix = "";

    if (language === "cpp") {
      const preamble = "#include <bits/stdc++.h>\nusing namespace std;\n\n";
      await fs.writeFile(
        path.join(baseDir, "solution.cpp"),
        `${preamble}${sourceCode}\n\n${driverCode}\n`,
        "utf8",
      );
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
      runCmdPrefix = `ulimit -v ${memoryLimitMb * 1024} && timeout ${timeLimitSec}s ./solution`;
    } else if (language === "python") {
      await fs.writeFile(
        path.join(baseDir, "solution.py"),
        wrapPythonHarness(sourceCode, driverCode),
        "utf8",
      );
      runCmdPrefix = `timeout ${Math.max(timeLimitSec, 3)}s python3 solution.py`;
    } else if (language === "javascript") {
      await fs.writeFile(
        path.join(baseDir, "solution.js"),
        wrapJsHarness(sourceCode, driverCode),
        "utf8",
      );
      runCmdPrefix = `timeout ${Math.max(timeLimitSec, 3)}s node solution.js`;
    } else {
      return {
        compiled: false,
        compileError: `Unsupported language: ${language}`,
        results: [],
      };
    }

    const cases =
      Array.isArray(testCases) && testCases.length > 0
        ? testCases
        : [{ input: "", expected: null }];

    const results = [];
    for (let i = 0; i < cases.length; i++) {
      const tc = cases[i];
      const inputFile = path.join(baseDir, `in_${i}.txt`);
      await fs.writeFile(inputFile, tc.input || "", "utf8");

      const t0 = Date.now();
      try {
        const { stdout } = await execFileAsync(
          "wsl",
          ["bash", "-lc", `cd '${wslDir}' && ${runCmdPrefix} < in_${i}.txt`],
          { timeout: (Math.max(timeLimitSec, 3) + 3) * 1000 },
        );
        const actual = stdout.trim();
        const hasExpected = tc.expected !== null && tc.expected !== undefined;
        const expected = hasExpected ? String(tc.expected).trim() : null;
        const passed = hasExpected ? actual === expected : true;

        results.push({
          index: i,
          passed,
          actual,
          expected,
          runtimeMs: Date.now() - t0,
          status: !hasExpected ? "RAN" : passed ? "ACCEPTED" : "WRONG_ANSWER",
        });
      } catch (runErr) {
        results.push({
          index: i,
          passed: false,
          actual: "",
          expected: tc.expected ?? null,
          runtimeMs: Date.now() - t0,
          status: runErr.code === 124 ? "TLE" : "RUNTIME_ERROR",
          stderr: (runErr.stderr || runErr.message || "").slice(0, 400),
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

module.exports = { runHarness, runCppLeetCodeHarness: runHarness };
