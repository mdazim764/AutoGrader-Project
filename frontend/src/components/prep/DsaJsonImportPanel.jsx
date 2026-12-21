import { useMemo, useState } from "react";
import { prepApi } from "../../api/services";

function cleanRawJson(raw) {
  return String(raw || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

export default function DsaJsonImportPanel({ tracks = [], onImported, onClose }) {
  const [preset, setPreset] = useState("sheet"); // "sheet" | "company" | "topic"
  const [sheetName, setSheetName] = useState("Striver A2Z DSA Sheet (400+)");
  const [topicOrCompany, setTopicOrCompany] = useState("Step 16: Dynamic Programming (Batch 1 — 1D & Grid DP)");
  const [batchCount, setBatchCount] = useState(10);

  const [targetTrackId, setTargetTrackId] = useState("");
  const [targetModuleId, setTargetModuleId] = useState("");
  const [defaultCompanyTag, setDefaultCompanyTag] = useState("");

  const [rawJson, setRawJson] = useState("");
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [copied, setCopied] = useState(false);

  const selectedTrack = useMemo(
    () => tracks.find((t) => t.id === targetTrackId) || null,
    [tracks, targetTrackId]
  );

  // Live JSON validation & problem breakdown preview
  const preview = useMemo(() => {
    const cleaned = cleanRawJson(rawJson);
    if (!cleaned) return null;
    try {
      const obj = JSON.parse(cleaned);
      let modList = [];
      let trackTitle = obj?.track?.title || obj?.title || "Auto / Selected Sheet";

      if (Array.isArray(obj?.modules)) {
        modList = obj.modules;
      } else if (Array.isArray(obj?.problems)) {
        modList = [{ title: obj?.module?.title || obj?.title || "Imported Module", problems: obj.problems }];
      } else if (Array.isArray(obj)) {
        modList = [{ title: "Imported Problems", problems: obj }];
      } else {
        return { error: "Expected `{ track, modules: [...] }`, `{ module, problems: [...] }`, or `[...]`." };
      }

      const allProbs = modList.flatMap((m) => (Array.isArray(m?.problems) ? m.problems : []));
      if (!allProbs.length) return { error: "0 problems found inside JSON." };

      const counts = { EASY: 0, MEDIUM: 0, HARD: 0 };
      let missingHarness = 0;
      for (const p of allProbs) {
        const d = String(p?.difficulty || "MEDIUM").toUpperCase();
        if (counts[d] !== undefined) counts[d]++;
        else counts.MEDIUM++;
        if (!p?.harnessCpp || !(p?.testCasesJson?.length || p?.testCases?.length)) {
          missingHarness++;
        }
      }

      return {
        valid: true,
        trackTitle,
        moduleCount: modList.length,
        problemCount: allProbs.length,
        counts,
        missingHarness,
      };
    } catch (e) {
      return { error: e.message };
    }
  }, [rawJson]);

  function buildPrompt() {
    const scopeLine =
      preset === "company"
        ? `SHEET TYPE: Company-Wise Interview Sheet for "${topicOrCompany || "Amazon"}" (${batchCount} high-frequency problems). Put "${topicOrCompany || "Amazon"}" in every problem's companyTags.`
        : preset === "topic"
        ? `SHEET TYPE: Topic-Wise DSA Module on "${topicOrCompany || "Dynamic Programming"}" (${batchCount} problems ordered Easy -> Medium -> Hard).`
        : `SHEET TYPE: "${sheetName || "Striver A2Z DSA Sheet"}" — Module / Batch: "${topicOrCompany || "Step X"}" (${batchCount} problems).`;

    return `Generate a PrepOS Executable C++20 DSA Sheet as STRICT RAW JSON ONLY (no markdown prose, no comments, valid JSON).

${scopeLine}

CRITICAL COMPILER & SCHEMA RULES:
1. PrepOS compiles: \`#include <bits/stdc++.h>\\nusing namespace std;\\n\` + \`starterCpp\` (with user's code) + \`harnessCpp\` using g++ -std=c++20.
2. \`starterCpp\` MUST contain ONLY \`class Solution { public: ... };\` (do NOT put main() inside starterCpp).
3. \`harnessCpp\` MUST contain \`int main()\` that reads stdin, calls \`Solution\`, and prints exact output matching \`testCasesJson[i].expected\`.
4. Every problem MUST have a unique kebab-case \`slug\`, complete \`statement\` (with constraints & examples), 2-3 verified \`testCasesJson\` entries, 3 progressive \`hintsJson\`, \`companyTags\`, and \`leetcodeUrl\` (if applicable).
5. Use \`\\n\` properly escaped inside JSON strings.

OUTPUT EXACTLY THIS JSON SCHEMA:
{
  "track": {
    "slug": "${preset === "company" ? "company-wise-dsa-sheet" : "striver-a2z-placement-master"}",
    "title": "${preset === "company" ? `${topicOrCompany || "Amazon"} Top DSA Sheet` : sheetName || "Striver A2Z DSA Sheet"}",
    "sourceUrl": "https://takeuforward.org/strivers-a2z-dsa-course/strivers-a2z-dsa-course-sheet-2"
  },
  "modules": [
    {
      "slug": "unique-module-slug",
      "order": 13,
      "title": "${topicOrCompany || "Step 13: Topic Name"}",
      "problems": [
        {
          "slug": "unique-problem-slug",
          "title": "Exact Problem Title",
          "difficulty": "MEDIUM",
          "targetMinutes": 25,
          "companyTags": ["Amazon", "Google", "Microsoft"],
          "leetcodeUrl": "https://leetcode.com/problems/example/",
          "tufUrl": "https://takeuforward.org/",
          "statement": "Clear problem statement with Input/Output format, Examples, and Constraints.",
          "starterCpp": "class Solution {\\npublic:\\n    int solve(vector<int>& nums) {\\n        \\n    }\\n};",
          "harnessCpp": "int main() {\\n    ios::sync_with_stdio(false); cin.tie(nullptr);\\n    int n; if (!(cin >> n)) return 0;\\n    vector<int> a(n); for (int i = 0; i < n; i++) cin >> a[i];\\n    Solution sol;\\n    cout << sol.solve(a) << \\"\\\\n\\";\\n    return 0;\\n}",
          "testCasesJson": [
            { "input": "4\\n1 2 3 4\\n", "expected": "10" },
            { "input": "3\\n5 -2 7\\n", "expected": "10" }
          ],
          "hintsJson": [
            "Hint 1: Brute-force observation",
            "Hint 2: Optimal data structure / invariant",
            "Hint 3: Final O(N) approach and edge case"
          ]
        }
      ]
    }
  ]
}`;
  }

  async function handleCopyPrompt() {
    await navigator.clipboard.writeText(buildPrompt());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function handleFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setRawJson(String(reader.result || ""));
    reader.readAsText(file);
  }

  async function handleSeed() {
    if (!rawJson.trim() || importing) return;
    setImporting(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await prepApi.importDsaJson({
        rawJson,
        targetTrackId,
        targetModuleId,
        defaultCompanyTag,
      });
      setSuccessMsg(
        `Seeded ${res.problemsUpserted} problem(s) across ${res.modulesUpserted || 1} module(s) into "${res.track.title}"!`
      );
      setRawJson("");
      if (onImported) await onImported(res);
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-emerald-500/40 bg-emerald-950/15 p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/20 pb-2">
        <div>
          <h3 className="text-sm font-bold text-white">
            📥 DSA Sheet Bulk JSON Seeder (Striver 400+ / Company-Wise / Topic-Wise)
          </h3>
          <p className="text-[11px] text-gray-400">
            Generate batches of 10–20 problems in Gemini / GPT / Claude and seed directly to PostgreSQL without losing existing progress.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded border border-gray-700 px-2.5 py-1 text-gray-300 hover:bg-gray-800"
        >
          ✕ Close
        </button>
      </div>

      {/* Prompt Builder Presets */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          ["sheet", "📚 Full Sheet / Striver A2Z Batch"],
          ["company", "🏢 Company-Wise Sheet"],
          ["topic", "🧩 Topic-Wise Module"],
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setPreset(k);
              if (k === "company") {
                setTopicOrCompany("Amazon");
                setDefaultCompanyTag("Amazon");
              } else if (k === "topic") {
                setTopicOrCompany("Dynamic Programming on Grids & Subsequences");
                setDefaultCompanyTag("");
              } else {
                setTopicOrCompany("Step 16: Dynamic Programming (Batch 1)");
                setDefaultCompanyTag("");
              }
            }}
            className={`rounded-lg border px-3 py-1 font-semibold transition ${
              preset === k
                ? "border-blue-500 bg-blue-600 text-white"
                : "border-gray-700 bg-gray-950 text-gray-300 hover:bg-gray-800"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Prompt Controls + Copy Button */}
      <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_1fr_110px_auto_auto]">
        {preset === "sheet" ? (
          <input
            value={sheetName}
            onChange={(e) => setSheetName(e.target.value)}
            placeholder="Sheet name (e.g., Striver A2Z DSA Sheet)"
            className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-gray-100"
          />
        ) : (
          <input
            value={defaultCompanyTag}
            onChange={(e) => setDefaultCompanyTag(e.target.value)}
            placeholder="Auto-tag company on all imported problems (optional)"
            className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-gray-100"
          />
        )}

        <input
          value={topicOrCompany}
          onChange={(e) => setTopicOrCompany(e.target.value)}
          placeholder={
            preset === "company"
              ? "Company name (e.g., Google, Amazon, Flipkart)"
              : "Topic / Step name (e.g., Step 15: Graphs Shortest Path)"
          }
          className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-gray-100"
        />

        <select
          value={batchCount}
          onChange={(e) => setBatchCount(Number(e.target.value))}
          className="rounded-lg border border-gray-700 bg-gray-950 px-2 py-1.5 text-gray-100"
        >
          <option value={5}>5 Qs</option>
          <option value={10}>10 Qs</option>
          <option value={15}>15 Qs</option>
          <option value={20}>20 Qs</option>
        </select>

        <button
          type="button"
          onClick={handleCopyPrompt}
          className="rounded-lg border border-blue-500/50 bg-blue-600/20 px-3 py-1.5 font-semibold text-blue-200 hover:bg-blue-600/30"
        >
          {copied ? "✓ Prompt Copied!" : "📋 Copy Ready Prompt"}
        </button>

        <label className="cursor-pointer rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-center text-gray-200 hover:bg-gray-800">
          📁 Upload .json
          <input
            type="file"
            accept=".json,application/json"
            onChange={handleFileUpload}
            className="hidden"
          />
        </label>
      </div>

      {/* Destination Track & Module Overrides */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <select
          value={targetTrackId}
          onChange={(e) => {
            setTargetTrackId(e.target.value);
            setTargetModuleId("");
          }}
          className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-1.5 text-gray-100"
        >
          <option value="">Sheet Destination: Use JSON `track` (or Create New Sheet)</option>
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              Add Into Existing Sheet: {t.title}
            </option>
          ))}
        </select>

        <select
          value={targetModuleId}
          onChange={(e) => setTargetModuleId(e.target.value)}
          disabled={!selectedTrack}
          className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-1.5 text-gray-100 disabled:opacity-40"
        >
          <option value="">Module Destination: Create / Match from JSON</option>
          {(selectedTrack?.modules || []).map((m) => (
            <option key={m.id} value={m.id}>
              Append Into Module: {m.title} ({m.problems?.length || 0} Qs)
            </option>
          ))}
        </select>
      </div>

      {/* JSON Paste Area */}
      <textarea
        rows={7}
        spellCheck={false}
        value={rawJson}
        onChange={(e) => setRawJson(e.target.value)}
        placeholder='Paste DSA JSON from Gemini / ChatGPT / Claude here (supports { "track": ..., "modules": [...] }, { "module": ..., "problems": [...] }, or a problems array [...])...'
        className="w-full rounded-lg border border-gray-700 bg-gray-950 p-3 font-mono text-[11px] text-emerald-200 focus:border-emerald-500 focus:outline-none"
      />

      {/* Validation Status + Seed Action */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5 text-[11px]">
          {preview?.valid && (
            <div className="text-emerald-400">
              ✓ Valid JSON: <b>{preview.trackTitle}</b> · {preview.moduleCount} module(s) ·{" "}
              <b>{preview.problemCount} problems</b> (E:{preview.counts.EASY} / M:{preview.counts.MEDIUM} / H:{preview.counts.HARD})
              {preview.missingHarness > 0 && (
                <span className="ml-2 text-amber-300">
                  ⚠ {preview.missingHarness} problem(s) missing harness/testcases (will use fallback)
                </span>
              )}
            </div>
          )}
          {preview?.error && <div className="text-rose-400">✗ JSON Error: {preview.error}</div>}
          {errorMsg && <div className="text-rose-400">✗ {errorMsg}</div>}
          {successMsg && <div className="font-semibold text-emerald-300">✓ {successMsg}</div>}
        </div>

        <button
          type="button"
          onClick={handleSeed}
          disabled={importing || !preview?.valid}
          className="rounded-lg bg-emerald-600 px-5 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
        >
          {importing ? "Seeding to Database..." : `⚡ Seed ${preview?.problemCount || ""} DSA Problems`}
        </button>
      </div>
    </div>
  );
}