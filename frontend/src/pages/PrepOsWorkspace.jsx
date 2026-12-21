import { useEffect, useMemo, useRef, useState } from "react";
import { prepApi } from "../api/services";
import VideoLibraryTab from "../components/prep/VideoLibraryTab";
import AiMentorChat from "../components/prep/AiMentorChat";
import CustomPlaygroundTab from "../components/prep/CustomPlaygroundTab";
import CodeEditorBox from "../components/prep/CodeEditorBox";
import VoiceCourseTab from "../components/prep/VoiceCourseTab";

const VOICE = import.meta.env.VITE_VOICE_WORKER_URL || "http://127.0.0.1:8001";

const LANG_STARTERS = {
  cpp: (p) => p?.starterCpp || `class Solution {\npublic:\n    \n};`,
  python: (p) => p?.starterPy || `class Solution:\n    def solve(self):\n        pass`,
  javascript: () => `function solve() {\n    \n}\n`,
};

function formatTimer(sec) {
  const abs = Math.abs(sec);
  const m = String(Math.floor(abs / 60)).padStart(2, "0");
  const s = String(abs % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function diffBadge(diff) {
  if (diff === "EASY") return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
  if (diff === "MEDIUM") return "bg-amber-500/15 text-amber-300 border-amber-500/30";
  return "bg-rose-500/15 text-rose-300 border-rose-500/30";
}

export default function PrepOsWorkspace() {
  const [tab, setTab] = useState("dsa");
  const [dsaSubView, setDsaSubView] = useState("editor"); // "editor" | "sheet"
  const [leftTab, setLeftTab] = useState("statement"); // "statement" | "mentor" | "notes"
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [dash, setDash] = useState(null);
  const [activeSlug, setActiveSlug] = useState("two-sum");
  const [problem, setProblem] = useState(null);
  const [language, setLanguage] = useState("cpp");
  const [codeByLang, setCodeByLang] = useState({ cpp: "", python: "", javascript: "" });
  const [fontSize, setFontSize] = useState(13);
  const [runOut, setRunOut] = useState(null);
  const [activeCaseIdx, setActiveCaseIdx] = useState(0);
  const [runningCode, setRunningCode] = useState(false);
  const [hintOut, setHintOut] = useState("");
  const [hintLevel, setHintLevel] = useState(1);
  const [note, setNote] = useState({ intuition: "", complexity: "", mistakes: "", confidence: 3 });
  const [statusMsg, setStatusMsg] = useState("");
  const [pushingGh, setPushingGh] = useState(false);

  // Filter & accordion state
  const [diffFilter, setDiffFilter] = useState("ALL");
  const [searchTerm, setSearchTerm] = useState("");
  const [openModules, setOpenModules] = useState({});

  // Timer + Overtime
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerRunning, setTimerRunning] = useState(true);

  // Voice Mirror
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const [recording, setRecording] = useState(false);
  const [busyVoice, setBusyVoice] = useState(false);
  const [topic, setTopic] = useState("Explain CS5202 DFA vs NFA in simple words");
  const [hinglishDraft, setHinglishDraft] = useState("");
  const [lastTurn, setLastTurn] = useState(null);
  const [ttsUrl, setTtsUrl] = useState("");

  async function loadDashboard() {
    const data = await prepApi.getDashboard();
    setDash(data);
    const mods = data?.tracks?.flatMap((t) => t.modules) || [];
    setOpenModules((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const init = {};
      mods.slice(0, 3).forEach((m) => (init[m.id] = true));
      return init;
    });
  }

  async function loadProblem(slug, openEditor = true) {
    setActiveSlug(slug);
    if (openEditor) {
      setTab("dsa");
      setDsaSubView("editor");
      setDrawerOpen(false);
    }
    setRunOut(null);
    setActiveCaseIdx(0);
    setHintOut("");
    setHintLevel(1);
    setStatusMsg("");
    setElapsedSec(0);
    setTimerRunning(true);

    const data = await prepApi.getProblem(slug);
    const p = data.problem;
    setProblem(p);
    setCodeByLang({
      cpp: LANG_STARTERS.cpp(p),
      python: LANG_STARTERS.python(p),
      javascript: LANG_STARTERS.javascript(p),
    });
    setNote({
      intuition: data.note?.intuition || "",
      complexity: data.note?.complexity || "",
      mistakes: data.note?.mistakes || "",
      confidence: data.note?.confidence || 3,
    });
  }

  useEffect(() => {
    loadDashboard();
    loadProblem("two-sum", false);
  }, []);

  useEffect(() => {
    if (!timerRunning || tab !== "dsa" || dsaSubView !== "editor") return;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [timerRunning, tab, dsaSubView]);

  const activeCode = codeByLang[language] ?? "";
  function setActiveCode(nextCode) {
    setCodeByLang((prev) => ({ ...prev, [language]: nextCode }));
  }

  const lastError = useMemo(() => {
    const er = runOut?.execResult;
    if (!er) return "";
    if (er.compileError) return er.compileError;
    return (er.results || [])
      .filter((r) => !r.passed)
      .map((r) => r.stderr || `Case #${r.index + 1}: ${r.status} (got "${r.actual}", expected "${r.expected}")`)
      .join("\n");
  }, [runOut]);

  async function handleRunCode() {
    setRunningCode(true);
    setStatusMsg("");
    try {
      const data = await prepApi.runProblem(activeSlug, {
        code: activeCode,
        actualSec: elapsedSec,
        language,
      });
      setRunOut(data);
      setActiveCaseIdx(0);
      if (data.execResult?.passedAll) setTimerRunning(false);
      loadDashboard();
    } finally {
      setRunningCode(false);
    }
  }

  async function handleHint() {
    const data = await prepApi.getHint(activeSlug, { code: activeCode, hintLevel, lastError });
    setHintOut(data.content || "");
    setHintLevel((l) => Math.min(4, l + 1));
    setLeftTab("statement");
  }

  async function handleSaveNote() {
    await prepApi.saveNote(activeSlug, note);
    setStatusMsg("Note saved!");
    setTimeout(() => setStatusMsg(""), 2000);
    loadDashboard();
  }

  async function handleCopyCode() {
    await navigator.clipboard.writeText(activeCode);
    setStatusMsg(`${language.toUpperCase()} code copied!`);
    setTimeout(() => setStatusMsg(""), 2000);
  }

  async function handleGithubPush() {
    setPushingGh(true);
    setStatusMsg("");
    try {
      const data = await prepApi.pushToGithub(activeSlug, { code: activeCode });
      setStatusMsg(data.commitUrl ? `Pushed: ${data.commitUrl}` : "Pushed to GitHub!");
    } catch (err) {
      setStatusMsg(`GitHub push failed: ${err?.response?.data?.error || err.message}`);
    } finally {
      setPushingGh(false);
    }
  }

  async function startRecording() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    chunksRef.current = [];
    const mr = new MediaRecorder(stream, { mimeType: "audio/webm" });
    mr.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    mr.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      setBusyVoice(true);
      try {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const fd = new FormData();
        fd.append("file", blob, "turn.webm");
        fd.append("purpose", "speaking");

        const sttRes = await fetch(`${VOICE}/stt`, { method: "POST", body: fd });
        const stt = await sttRes.json();

        const turnData = await prepApi.submitVoiceTurn({
          topic,
          courseTag: "CS5202",
          promptText: topic,
          transcript: stt.transcript || "",
          hinglishDraft,
          pauseCount: stt.pauseCount || 0,
          maxPauseMs: stt.maxPauseMs || 0,
          audioAsset: stt.audioAsset,
        });
        setLastTurn(turnData);

        const ttsFd = new FormData();
        ttsFd.append("text", turnData.coachReply || "Good attempt.");
        ttsFd.append("voice", "en-IN-PrabhatNeural");
        const ttsRes = await fetch(`${VOICE}/tts`, { method: "POST", body: ttsFd });
        if (ttsRes.ok) {
          const mp3Blob = await ttsRes.blob();
          setTtsUrl(URL.createObjectURL(mp3Blob));
        }
        loadDashboard();
      } finally {
        setBusyVoice(false);
      }
    };
    recorderRef.current = mr;
    mr.start();
    setRecording(true);
  }

  function stopRecording() {
    recorderRef.current?.stop();
    setRecording(false);
  }

  const solvedSet = useMemo(() => new Set(dash?.solvedProblemIds || []), [dash]);
  const modules = useMemo(() => dash?.tracks?.flatMap((t) => t.modules) || [], [dash]);
  const allProblems = useMemo(() => modules.flatMap((m) => m.problems || []), [modules]);

  const stats = useMemo(() => {
    const byDiff = { EASY: [0, 0], MEDIUM: [0, 0], HARD: [0, 0] };
    for (const p of allProblems) {
      const bucket = byDiff[p.difficulty] || byDiff.MEDIUM;
      bucket[1] += 1;
      if (solvedSet.has(p.id)) bucket[0] += 1;
    }
    return { totalSolved: solvedSet.size, totalCount: allProblems.length, byDiff };
  }, [allProblems, solvedSet]);

  const filteredModules = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return modules
      .map((m) => ({
        ...m,
        problems: (m.problems || []).filter((p) => {
          const matchDiff = diffFilter === "ALL" || p.difficulty === diffFilter;
          const matchQ =
            !q ||
            p.title.toLowerCase().includes(q) ||
            (Array.isArray(p.companyTags) &&
              p.companyTags.some((tag) => String(tag).toLowerCase().includes(q)));
          return matchDiff && matchQ;
        }),
      }))
      .filter((m) => m.problems.length > 0);
  }, [modules, diffFilter, searchTerm]);

  const targetSec = (problem?.targetMinutes || 20) * 60;
  const remainingOrOvertime = targetSec - elapsedSec;
  const isOvertime = remainingOrOvertime < 0;
  const results = runOut?.execResult?.results || [];
  const activeResult = results[activeCaseIdx];

  const tabBtn = (key) =>
    `rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
      tab === key
        ? "border-blue-500 bg-blue-600 text-white"
        : "border-gray-700 text-gray-300 hover:bg-gray-800"
    }`;

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 p-4 text-gray-100">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-3">
        <div>
          <h2 className="text-xl font-bold text-white">PrepOS Workspace</h2>
          <p className="text-xs text-gray-400">
            Streak: <b className="text-amber-400">{dash?.streak?.currentStreak ?? 0}d</b> · Best:{" "}
            <b className="text-gray-200">{dash?.streak?.bestStreak ?? 0}d</b> · Freeze:{" "}
            <b className="text-gray-200">{dash?.streak?.freezesLeft ?? 1}</b> · Solved:{" "}
            <b className="text-emerald-400">
              {stats.totalSolved}/{stats.totalCount}
            </b>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={tabBtn("dsa")} onClick={() => setTab("dsa")}>
            DSA &amp; Overtime
          </button>
          <button className={tabBtn("playground")} onClick={() => setTab("playground")}>
            Custom Compiler
          </button>
          <button className={tabBtn("videos")} onClick={() => setTab("videos")}>
            Video Hub
          </button>
          <button className={tabBtn("voice")} onClick={() => setTab("voice")}>
            Voice Mirror
          </button>
          <button className={tabBtn("mission")} onClick={() => setTab("mission")}>
            Mission &amp; Contest
          </button>
        </div>
      </header>

      {/* TAB 1: DSA WORKSPACE */}
      {tab === "dsa" && (
        <div className="relative space-y-3">
          {/* Top Bar: Collapsible Problem List Trigger + Subview + Difficulty Progress */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-800 bg-gray-900 px-4 py-2.5">
            <div className="flex items-center gap-2">
              {dsaSubView === "editor" && (
                <button
                  onClick={() => setDrawerOpen((o) => !o)}
                  className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-xs font-semibold text-gray-200 hover:border-blue-500"
                >
                  {drawerOpen ? "✕ Close List" : "☰ Problem List"}
                </button>
              )}
              <button
                onClick={() => setDsaSubView("editor")}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  dsaSubView === "editor"
                    ? "border-blue-500 bg-blue-600 text-white"
                    : "border-gray-700 text-gray-300 hover:bg-gray-800"
                }`}
              >
                Code Editor
              </button>
              <button
                onClick={() => setDsaSubView("sheet")}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                  dsaSubView === "sheet"
                    ? "border-blue-500 bg-blue-600 text-white"
                    : "border-gray-700 text-gray-300 hover:bg-gray-800"
                }`}
              >
                Sheet &amp; Progress
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              {["EASY", "MEDIUM", "HARD"].map((d) => {
                const [done, total] = stats.byDiff[d] || [0, 0];
                const color =
                  d === "EASY" ? "text-emerald-400" : d === "MEDIUM" ? "text-amber-400" : "text-rose-400";
                return (
                  <span key={d} className="text-gray-400">
                    <b className={color}>{d}:</b> {done}/{total}
                  </span>
                );
              })}
            </div>
          </div>

          {/* COLLAPSIBLE PROBLEM DRAWER */}
          {drawerOpen && dsaSubView === "editor" && (
            <div className="fixed inset-0 z-40 flex bg-black/60" onClick={() => setDrawerOpen(false)}>
              <aside
                onClick={(e) => e.stopPropagation()}
                className="flex h-full w-80 flex-col gap-3 border-r border-gray-800 bg-gray-950 p-4 shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">DSA Problems ({stats.totalSolved}/{stats.totalCount})</h3>
                  <button
                    onClick={() => setDrawerOpen(false)}
                    className="rounded border border-gray-700 px-2 py-0.5 text-xs text-gray-300 hover:bg-gray-800"
                  >
                    ✕
                  </button>
                </div>
                <input
                  className="w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-1.5 text-xs text-gray-100"
                  placeholder="Search problem or company..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                <div className="flex gap-1">
                  {["ALL", "EASY", "MEDIUM", "HARD"].map((d) => (
                    <button
                      key={d}
                      onClick={() => setDiffFilter(d)}
                      className={`flex-1 rounded border py-1 text-[11px] ${
                        diffFilter === d
                          ? "border-blue-500 bg-blue-600 text-white"
                          : "border-gray-700 text-gray-400"
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
                <div className="flex-1 space-y-2 overflow-y-auto pr-1">
                  {filteredModules.map((mod) => {
                    const isOpen = openModules[mod.id] ?? true;
                    return (
                      <div key={mod.id} className="rounded-lg border border-gray-800 bg-gray-900">
                        <button
                          onClick={() => setOpenModules((prev) => ({ ...prev, [mod.id]: !isOpen }))}
                          className="flex w-full items-center justify-between px-2.5 py-2 text-left text-xs font-semibold text-gray-200"
                        >
                          <span className="truncate pr-2">{mod.title}</span>
                          <span className="text-gray-500">{isOpen ? "▾" : "▸"}</span>
                        </button>
                        {isOpen && (
                          <div className="space-y-1 border-t border-gray-800 p-1.5">
                            {mod.problems.map((p) => (
                              <button
                                key={p.id}
                                onClick={() => loadProblem(p.slug, true)}
                                className={`flex w-full items-center justify-between gap-1.5 rounded border px-2 py-1.5 text-left text-xs ${
                                  p.slug === activeSlug
                                    ? "border-blue-500 bg-blue-600/20 font-semibold text-blue-200"
                                    : "border-gray-800 text-gray-300 hover:bg-gray-800"
                                }`}
                              >
                                <span className="truncate">
                                  {solvedSet.has(p.id) ? "✓ " : ""}
                                  {p.title}
                                </span>
                                <span className={`rounded border px-1 text-[10px] ${diffBadge(p.difficulty)}`}>
                                  {p.difficulty[0]}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </aside>
            </div>
          )}

          {/* SUB-VIEW A: SHEET & PROGRESS TABLE */}
          {dsaSubView === "sheet" && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <input
                  className="min-w-[240px] flex-1 rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-gray-100"
                  placeholder="Search by problem name or company..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                {["ALL", "EASY", "MEDIUM", "HARD"].map((d) => (
                  <button
                    key={d}
                    onClick={() => setDiffFilter(d)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                      diffFilter === d
                        ? "border-blue-500 bg-blue-600 text-white"
                        : "border-gray-700 bg-gray-900 text-gray-300"
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>

              {filteredModules.map((mod) => {
                const modDone = mod.problems.filter((p) => solvedSet.has(p.id)).length;
                const modPct = Math.round((modDone / mod.problems.length) * 100);
                return (
                  <div key={mod.id} className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 px-4 py-3">
                      <h4 className="text-sm font-semibold text-white">{mod.title}</h4>
                      <div className="flex items-center gap-3 text-xs text-gray-400">
                        <span>{modDone}/{mod.problems.length} solved ({modPct}%)</span>
                        <div className="h-2 w-28 overflow-hidden rounded-full bg-gray-800">
                          <div className="h-full bg-blue-500" style={{ width: `${modPct}%` }} />
                        </div>
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-gray-950 text-gray-400">
                          <tr>
                            <th className="px-4 py-2">Status</th>
                            <th className="px-4 py-2">Problem</th>
                            <th className="px-4 py-2">Difficulty</th>
                            <th className="px-4 py-2">Companies</th>
                            <th className="px-4 py-2">Target</th>
                            <th className="px-4 py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-800">
                          {mod.problems.map((p) => (
                            <tr key={p.id} className="hover:bg-gray-800/40">
                              <td className="px-4 py-2.5 font-semibold">
                                {solvedSet.has(p.id) ? (
                                  <span className="text-emerald-400">✓ Solved</span>
                                ) : (
                                  <span className="text-gray-500">Todo</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 font-medium text-gray-100">{p.title}</td>
                              <td className="px-4 py-2.5">
                                <span className={`rounded border px-2 py-0.5 text-[11px] ${diffBadge(p.difficulty)}`}>
                                  {p.difficulty}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 text-gray-400">
                                {Array.isArray(p.companyTags) ? p.companyTags.join(", ") : "-"}
                              </td>
                              <td className="px-4 py-2.5 text-gray-400">{p.targetMinutes}m</td>
                              <td className="px-4 py-2.5 text-right">
                                <button
                                  onClick={() => loadProblem(p.slug, true)}
                                  className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-500"
                                >
                                  Solve
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* SUB-VIEW B: 40% LEFT PROBLEM STATEMENT / AI MENTOR | 60% RIGHT CODE EDITOR + BOTTOM RESULT */}
          {dsaSubView === "editor" && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-10">
              {/* LEFT 40% (4 cols): Statement / AI Mentor / Notes */}
              <section className="flex h-[78vh] flex-col rounded-xl border border-gray-800 bg-gray-900 p-3 lg:col-span-4">
                <div className="mb-3 flex gap-1.5 border-b border-gray-800 pb-2">
                  {[
                    ["statement", "Description"],
                    ["mentor", "AI Mentor"],
                    ["notes", "Notes"],
                  ].map(([k, label]) => (
                    <button
                      key={k}
                      onClick={() => setLeftTab(k)}
                      className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                        leftTab === k
                          ? "bg-blue-600 text-white"
                          : "text-gray-400 hover:bg-gray-800 hover:text-gray-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {leftTab === "statement" && (
                  <div className="flex-1 space-y-3 overflow-y-auto pr-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-base font-bold text-white">{problem?.title || "Loading..."}</h3>
                      {problem?.difficulty && (
                        <span className={`rounded border px-2 py-0.5 text-xs ${diffBadge(problem.difficulty)}`}>
                          {problem.difficulty}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {Array.isArray(problem?.companyTags) &&
                        problem.companyTags.map((tag) => (
                          <span key={tag} className="rounded bg-gray-800 px-2 py-0.5 text-gray-300">
                            {tag}
                          </span>
                        ))}
                      {problem?.leetcodeUrl && (
                        <a href={problem.leetcodeUrl} target="_blank" rel="noreferrer" className="text-blue-400 underline">
                          LeetCode ↗
                        </a>
                      )}
                      {problem?.tufUrl && (
                        <a href={problem.tufUrl} target="_blank" rel="noreferrer" className="text-amber-400 underline">
                          TUF ↗
                        </a>
                      )}
                    </div>
                    {problem?.statement && (
                      <div className="whitespace-pre-wrap rounded-lg border border-gray-800 bg-gray-950 p-3 text-xs leading-relaxed text-gray-200">
                        {problem.statement}
                      </div>
                    )}
                    {hintOut && (
                      <div className="rounded-lg border-l-4 border-blue-500 bg-blue-950/50 p-3 text-xs text-blue-100">
                        <b>Hint L{Math.max(1, hintLevel - 1)}:</b> {hintOut}
                      </div>
                    )}
                  </div>
                )}

                {leftTab === "mentor" && (
                  <div className="min-h-0 flex-1">
                    <AiMentorChat
                      mode="sheet"
                      slug={activeSlug}
                      language={language}
                      code={activeCode}
                      lastError={lastError}
                    />
                  </div>
                )}

                {leftTab === "notes" && (
                  <div className="flex-1 space-y-2.5 overflow-y-auto">
                    <input
                      className="w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-xs text-gray-100"
                      placeholder="Intuition / Pattern..."
                      value={note.intuition}
                      onChange={(e) => setNote({ ...note, intuition: e.target.value })}
                    />
                    <input
                      className="w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-xs text-gray-100"
                      placeholder="Time & Space Complexity..."
                      value={note.complexity}
                      onChange={(e) => setNote({ ...note, complexity: e.target.value })}
                    />
                    <textarea
                      rows={5}
                      className="w-full rounded border border-gray-700 bg-gray-950 p-3 text-xs text-gray-100"
                      placeholder="Edge cases / Mistakes..."
                      value={note.mistakes}
                      onChange={(e) => setNote({ ...note, mistakes: e.target.value })}
                    />
                    <button
                      onClick={handleSaveNote}
                      className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                    >
                      Save Revision Note
                    </button>
                  </div>
                )}
              </section>

              {/* RIGHT 60% (6 cols): Code Editor + Bottom Testcase Result */}
              <section className="flex h-[78vh] flex-col gap-3 rounded-xl border border-gray-800 bg-gray-900 p-3 lg:col-span-6">
                {/* Editor Top Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
                  <div className="flex items-center gap-2">
                    <select
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-1.5 text-xs font-medium text-gray-100"
                    >
                      <option value="cpp">C++20 (g++ Harness)</option>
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
                      onClick={() => setActiveCode(LANG_STARTERS[language](problem))}
                      className="rounded border border-gray-700 px-2.5 py-1 text-xs text-gray-300 hover:bg-gray-800"
                    >
                      Reset
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className={isOvertime ? "text-xs font-bold text-rose-400" : "text-xs font-bold text-emerald-400"}>
                      {isOvertime
                        ? `Overtime +${formatTimer(elapsedSec - targetSec)}`
                        : `Left ${formatTimer(remainingOrOvertime)}`}
                    </span>
                    <button
                      className="rounded border border-gray-700 px-2 py-1 text-xs hover:bg-gray-800"
                      onClick={() => setTimerRunning((r) => !r)}
                    >
                      {timerRunning ? "Pause" : "Resume"}
                    </button>
                  </div>
                </div>

                {/* Pro Code Editor */}
                <CodeEditorBox
                  value={activeCode}
                  onChange={setActiveCode}
                  onRun={handleRunCode}
                  language={language}
                  fontSize={fontSize}
                />

                {/* Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      disabled={runningCode}
                      className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                      onClick={handleRunCode}
                    >
                      {runningCode ? "Running..." : "▶ Run Tests (Ctrl+Enter)"}
                    </button>
                    <button
                      className="rounded-lg border border-gray-700 px-3 py-1.5 text-xs hover:bg-gray-800"
                      onClick={handleHint}
                    >
                      Hint L{Math.min(4, hintLevel)}
                    </button>
                    <button
                      className="rounded-lg border border-gray-700 px-3 py-1.5 text-xs hover:bg-gray-800"
                      onClick={handleCopyCode}
                    >
                      Copy
                    </button>
                    <button
                      disabled={pushingGh}
                      className="rounded-lg border border-emerald-600/60 bg-emerald-600/15 px-3 py-1.5 text-xs text-emerald-300 hover:bg-emerald-600/25 disabled:opacity-50"
                      onClick={handleGithubPush}
                    >
                      {pushingGh ? "Pushing..." : "GitHub Push"}
                    </button>
                  </div>
                  {statusMsg && <span className="text-xs text-emerald-400">{statusMsg}</span>}
                </div>

                {/* Bottom Result Panel (LeetCode-style Testcase Tabs) */}
                <div className="rounded-lg border border-gray-800 bg-gray-950 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
                    <span className="text-xs font-semibold text-gray-300">Test Result</span>
                    {runOut?.execResult && (
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                          runOut.execResult.passedAll
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {runOut.execResult.compiled === false
                          ? "COMPILE ERROR"
                          : runOut.execResult.passedAll
                          ? "ALL ACCEPTED"
                          : "FAILED"}
                      </span>
                    )}
                  </div>

                  {!runOut && (
                    <p className="text-xs text-gray-500">Click &ldquo;Run Tests&rdquo; or press Ctrl+Enter to execute.</p>
                  )}

                  {runOut?.execResult?.compileError && (
                    <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap font-mono text-xs text-rose-400">
                      {runOut.execResult.compileError}
                    </pre>
                  )}

                  {results.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {results.map((r, i) => (
                          <button
                            key={i}
                            onClick={() => setActiveCaseIdx(i)}
                            className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                              activeCaseIdx === i
                                ? "border-blue-500 bg-blue-600/20 text-white"
                                : "border-gray-800 text-gray-400"
                            }`}
                          >
                            <span className={r.passed ? "text-emerald-400" : "text-rose-400"}>● </span>
                            Case {i + 1}
                          </button>
                        ))}
                      </div>

                      {activeResult && (
                        <div className="grid grid-cols-1 gap-2 font-mono text-xs sm:grid-cols-2">
                          <div className="rounded border border-gray-800 bg-gray-900 p-2">
                            <div className="text-[10px] text-gray-400">Your Output ({activeResult.runtimeMs}ms)</div>
                            <div className={activeResult.passed ? "text-emerald-300" : "text-rose-300"}>
                              {activeResult.actual || "(empty)"}
                            </div>
                          </div>
                          <div className="rounded border border-gray-800 bg-gray-900 p-2">
                            <div className="text-[10px] text-gray-400">Expected</div>
                            <div className="text-blue-300">{activeResult.expected}</div>
                          </div>
                          {activeResult.stderr && (
                            <pre className="col-span-full whitespace-pre-wrap text-rose-400">
                              {activeResult.stderr}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CUSTOM COMPILER */}
      {tab === "playground" && <CustomPlaygroundTab />}

      {/* TAB 3: VIDEO HUB */}
      {tab === "videos" && <VideoLibraryTab onJumpToProblem={(slug) => loadProblem(slug, true)} />}

      {/* TAB 4: VOICE MIRROR */}
      {/* {tab === "voice" && (
        <section className="space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4">
          <h3 className="text-lg font-semibold">Daily 5-Min Speaking &amp; Voice Mirror</h3>
          <div className="flex gap-2">
            <input
              className="flex-1 rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            />
            <button
              className="rounded border border-gray-700 px-3 py-2 text-sm hover:bg-gray-800"
              onClick={() =>
                setTopic(
                  [
                    "Explain CS5202 DFA vs NFA in simple words",
                    "Explain RM6201 p-value and ANOVA to a junior",
                    "Walk through Kadane's algorithm and edge cases",
                    "Explain your AutoGrader WSL2 sandbox security boundary",
                  ][Math.floor(Math.random() * 4)]
                )
              }
            >
              Random Topic
            </button>
          </div>
          <input
            className="w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100"
            placeholder="Optional Hinglish draft (if you blank out in English)..."
            value={hinglishDraft}
            onChange={(e) => setHinglishDraft(e.target.value)}
          />
          <div className="flex gap-2">
            {!recording ? (
              <button
                className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
                onClick={startRecording}
                disabled={busyVoice}
              >
                Start Recording
              </button>
            ) : (
              <button
                className="rounded bg-rose-600 px-4 py-2 text-sm font-medium text-white"
                onClick={stopRecording}
              >
                Stop &amp; Analyze
              </button>
            )}
          </div>
          {busyVoice && <p className="text-sm text-gray-400">Transcribing + Coach reply...</p>}
          {lastTurn && (
            <div className="space-y-2 rounded-lg border border-gray-700 bg-gray-950 p-4 text-sm">
              <p><b>Transcript:</b> {lastTurn.turn?.transcript}</p>
              <p className="text-gray-400">
                <b>Pauses (&ge;3.5s):</b> {lastTurn.turn?.pauseCount} (max {lastTurn.turn?.maxPauseMs} ms) ·{" "}
                <b>Provider:</b> {lastTurn.provider}
              </p>
              <p><b>Coach Reply:</b> {lastTurn.coachReply}</p>
              {lastTurn.audioAssetId && (
                <audio controls src={prepApi.getAudioStreamUrl(lastTurn.audioAssetId)} className="mt-1 w-full" />
              )}
              {ttsUrl && <audio controls src={ttsUrl} className="mt-1 w-full" />}
            </div>
          )}
        </section>
      )} */}
      {tab === "voice" && <VoiceCourseTab onActivityDone={loadDashboard} />}

      {/* TAB 5: MISSION & CONTEST */}
      {tab === "mission" && (
        <section className="space-y-2 rounded-xl border border-gray-800 bg-gray-900 p-4">
          <h3 className="text-lg font-semibold">Today&apos;s Mission ({dash?.dateKey})</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-gray-300">
            <li>DSA Done: <b>{dash?.mission?.dsaDone ? "Yes" : "No"}</b></li>
            <li>Speaking Done: <b>{dash?.mission?.speakingDone ? "Yes" : "No"}</b></li>
            <li>Book Reading Done: <b>{dash?.mission?.readingDone ? "Yes" : "No"}</b></li>
          </ul>
        </section>
      )}
    </div>
  );
}