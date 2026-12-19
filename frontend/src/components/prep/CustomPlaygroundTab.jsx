import { useState } from "react";
import { prepApi } from "../../api/services";
import CodeEditorBox from "./CodeEditorBox";
import AiMentorChat from "./AiMentorChat";

const STARTERS = {
  cpp: `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    int n; if (!(cin >> n)) return 0;\n    cout << n * 2 << "\\n";\n    return 0;\n}`,
  python: `import sys\ndata = sys.stdin.read().strip().split()\nif data:\n    n = int(data[0])\n    print(n * 2)`,
  javascript: `const fs = require("fs");\nconst input = fs.readFileSync(0, "utf8").trim().split(/\\s+/);\nif (input[0]) {\n    const n = Number(input[0]);\n    console.log(n * 2);\n}`,
};

export default function CustomPlaygroundTab() {
  const [title, setTitle] = useState("Custom Practice / Concept Lab");
  const [referenceUrl, setReferenceUrl] = useState("");
  const [statement, setStatement] = useState("");
  const [language, setLanguage] = useState("cpp");
  const [code, setCode] = useState(STARTERS.cpp);
  const [fontSize, setFontSize] = useState(13);
  const [stdin, setStdin] = useState("21");
  const [expectedOutput, setExpectedOutput] = useState("42");
  const [output, setOutput] = useState(null);
  const [running, setRunning] = useState(false);
  const [bottomTab, setBottomTab] = useState("input"); // "input" | "result"

  function switchLang(nextLang) {
    setLanguage(nextLang);
    setCode(STARTERS[nextLang] || "");
    setOutput(null);
  }

  async function handleRun() {
    setRunning(true);
    setBottomTab("result");
    try {
      const res = await prepApi.runPlayground({
        language,
        code,
        stdin,
        expectedOutput,
      });
      setOutput(res.execResult);
    } finally {
      setRunning(false);
    }
  }

  const firstRes = output?.results?.[0];
  const lastError =
    output?.compileError ||
    output?.results?.map((r) => r.stderr || `Status: ${r.status} | Output: ${r.actual}`).join("\n") ||
    "";

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-10">
      {/* LEFT 60% (6 cols): ONLY Code Editor + Bottom Result */}
      <div className="flex h-[80vh] flex-col gap-3 rounded-xl border border-gray-800 bg-gray-900 p-3 lg:col-span-6">
        {/* Editor Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
          <div className="flex items-center gap-2">
            <select
              value={language}
              onChange={(e) => switchLang(e.target.value)}
              className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-1.5 text-xs font-medium text-gray-100"
            >
              <option value="cpp">C++20 (g++)</option>
              <option value="python">Python 3</option>
              <option value="javascript">JavaScript (Node)</option>
            </select>
            <button
              onClick={() => setFontSize((s) => Math.max(11, s - 1))}
              className="rounded border border-gray-700 px-2 py-1 text-xs text-gray-300 hover:bg-gray-800"
            >
              A-
            </button>
            <button
              onClick={() => setFontSize((s) => Math.min(18, s + 1))}
              className="rounded border border-gray-700 px-2 py-1 text-xs text-gray-300 hover:bg-gray-800"
            >
              A+
            </button>
            <button
              onClick={() => setCode(STARTERS[language] || "")}
              className="rounded border border-gray-700 px-2.5 py-1 text-xs text-gray-300 hover:bg-gray-800"
            >
              Reset
            </button>
          </div>

          <button
            onClick={handleRun}
            disabled={running}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {running ? "Running..." : "▶ Run (Ctrl+Enter)"}
          </button>
        </div>

        {/* Code Editor */}
        <CodeEditorBox
          value={code}
          onChange={setCode}
          onRun={handleRun}
          language={language}
          fontSize={fontSize}
        />

        {/* Bottom Panel: Input & Output Result */}
        <div className="rounded-lg border border-gray-800 bg-gray-950 p-3">
          <div className="mb-2 flex items-center justify-between border-b border-gray-800 pb-2">
            <div className="flex gap-2">
              <button
                onClick={() => setBottomTab("input")}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  bottomTab === "input" ? "bg-blue-600 text-white" : "text-gray-400 hover:bg-gray-800"
                }`}
              >
                Custom Input
              </button>
              <button
                onClick={() => setBottomTab("result")}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  bottomTab === "result" ? "bg-blue-600 text-white" : "text-gray-400 hover:bg-gray-800"
                }`}
              >
                Result
              </button>
            </div>
            {firstRes && (
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                  firstRes.passed
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {firstRes.status} · {firstRes.runtimeMs}ms
              </span>
            )}
          </div>

          {bottomTab === "input" ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] text-gray-400">Stdin</label>
                <textarea
                  rows={3}
                  value={stdin}
                  onChange={(e) => setStdin(e.target.value)}
                  className="w-full rounded border border-gray-800 bg-gray-900 p-2 font-mono text-xs text-gray-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-gray-400">Expected Output (optional)</label>
                <textarea
                  rows={3}
                  value={expectedOutput}
                  onChange={(e) => setExpectedOutput(e.target.value)}
                  className="w-full rounded border border-gray-800 bg-gray-900 p-2 font-mono text-xs text-gray-100"
                />
              </div>
            </div>
          ) : (
            <div className="max-h-36 overflow-y-auto font-mono text-xs">
              {!output && <p className="text-gray-500">Run your program to see output here.</p>}
              {output?.compileError && (
                <pre className="whitespace-pre-wrap text-rose-400">{output.compileError}</pre>
              )}
              {firstRes && !output?.compileError && (
                <div className="space-y-1.5">
                  <div>
                    <span className="text-gray-400">Stdout: </span>
                    <span className="text-emerald-300">{firstRes.actual || "(empty)"}</span>
                  </div>
                  {firstRes.expected !== null && (
                    <div>
                      <span className="text-gray-400">Expected: </span>
                      <span className="text-blue-300">{firstRes.expected}</span>
                    </div>
                  )}
                  {firstRes.stderr && (
                    <pre className="whitespace-pre-wrap text-rose-400">{firstRes.stderr}</pre>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT 40% (4 cols): Problem Details + AI Mentor */}
      <div className="flex h-[80vh] flex-col gap-3 lg:col-span-4">
        <div className="space-y-2 rounded-xl border border-gray-800 bg-gray-900 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-300">Problem / Concept Details</span>
            {referenceUrl && (
              <a
                href={referenceUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-blue-400 underline"
              >
                Open Link ↗
              </a>
            )}
          </div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Problem title or topic..."
            className="w-full rounded border border-gray-700 bg-gray-950 px-2.5 py-1.5 text-xs text-gray-100"
          />
          <input
            value={referenceUrl}
            onChange={(e) => setReferenceUrl(e.target.value)}
            placeholder="Optional LeetCode / GFG / TUF link..."
            className="w-full rounded border border-gray-700 bg-gray-950 px-2.5 py-1.5 text-xs text-gray-100"
          />
          <textarea
            rows={3}
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            placeholder="Paste problem statement or concept goal (AI Mentor reads this automatically)..."
            className="w-full rounded border border-gray-700 bg-gray-950 p-2 text-xs text-gray-100"
          />
        </div>

        <div className="min-h-0 flex-1">
          <AiMentorChat
            mode="playground"
            customTitle={title}
            customStatement={statement}
            customUrl={referenceUrl}
            language={language}
            code={code}
            lastError={lastError}
          />
        </div>
      </div>
    </div>
  );
}