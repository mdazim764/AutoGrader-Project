import { useEffect, useMemo, useRef, useState } from "react";
import { prepApi } from "../api/services";
import VideoLibraryTab from "../components/prep/VideoLibraryTab";

const VOICE = import.meta.env.VITE_VOICE_WORKER_URL || "http://127.0.0.1:8001";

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
  const [dash, setDash] = useState(null);
  const [activeSlug, setActiveSlug] = useState("two-sum");
  const [problem, setProblem] = useState(null);
  const [code, setCode] = useState("");
  const [runOut, setRunOut] = useState(null);
  const [runningCode, setRunningCode] = useState(false);
  const [hintOut, setHintOut] = useState("");
  const [hintLevel, setHintLevel] = useState(1);
  const [note, setNote] = useState({ intuition: "", complexity: "", mistakes: "", confidence: 3 });
  const [statusMsg, setStatusMsg] = useState("");
  const [pushingGh, setPushingGh] = useState(false);

  // Sidebar filter & accordion state
  const [diffFilter, setDiffFilter] = useState("ALL");
  const [searchTerm, setSearchTerm] = useState("");
  const [openModules, setOpenModules] = useState({});

  // Timer + Overtime state
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerRunning, setTimerRunning] = useState(true);

  // Voice Mirror state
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
    // Auto-open first 3 modules on initial load
    const mods = data?.tracks?.flatMap((t) => t.modules) || [];
    setOpenModules((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const init = {};
      mods.slice(0, 3).forEach((m) => {
        init[m.id] = true;
      });
      return init;
    });
  }

  async function loadProblem(slug) {
    setActiveSlug(slug);
    setRunOut(null);
    setHintOut("");
    setHintLevel(1);
    setStatusMsg("");
    setElapsedSec(0);
    setTimerRunning(true);

    const data = await prepApi.getProblem(slug);
    setProblem(data.problem);
    setCode(data.problem?.starterCpp || "");
    setNote({
      intuition: data.note?.intuition || "",
      complexity: data.note?.complexity || "",
      mistakes: data.note?.mistakes || "",
      confidence: data.note?.confidence || 3,
    });
  }

  useEffect(() => {
    loadDashboard();
    loadProblem("two-sum");
  }, []);

  useEffect(() => {
    if (!timerRunning || tab !== "dsa") return;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [timerRunning, tab]);

  async function handleRunCode() {
    setRunningCode(true);
    setStatusMsg("");
    try {
      const data = await prepApi.runProblem(activeSlug, {
        code,
        actualSec: elapsedSec,
        language: "cpp",
      });
      setRunOut(data);
      if (data.execResult?.passedAll) setTimerRunning(false);
      loadDashboard();
    } finally {
      setRunningCode(false);
    }
  }

  async function handleHint() {
    const lastErr =
      runOut?.execResult?.compileError || JSON.stringify(runOut?.execResult?.results || []);
    const data = await prepApi.getHint(activeSlug, { code, hintLevel, lastError });
    setHintOut(data.content || "");
    setHintLevel((l) => Math.min(4, l + 1));
  }

  async function handleSaveNote() {
    await prepApi.saveNote(activeSlug, note);
    setStatusMsg("Note saved!");
    setTimeout(() => setStatusMsg(""), 2000);
    loadDashboard();
  }

  async function handleCopyLeetCode() {
    await navigator.clipboard.writeText(code);
    setStatusMsg("C++ code copied for LeetCode!");
    setTimeout(() => setStatusMsg(""), 2000);
  }

  async function handleGithubPush() {
    setPushingGh(true);
    setStatusMsg("");
    try {
      const data = await prepApi.pushToGithub(activeSlug, { code });
      setStatusMsg(data.commitUrl ? `Pushed to GitHub: ${data.commitUrl}` : "Pushed to GitHub!");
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
  const totalProblems = useMemo(
    () => modules.reduce((acc, m) => acc + (m.problems?.length || 0), 0),
    [modules]
  );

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

  const tabBtn = (key) =>
    `rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
      tab === key
        ? "border-blue-500 bg-blue-600 text-white"
        : "border-gray-700 text-gray-300 hover:bg-gray-800"
    }`;

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-5 text-gray-100">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-3">
        <div>
          <h2 className="text-xl font-bold text-white">PrepOS Workspace</h2>
          <p className="text-sm text-gray-400">
            Streak: <b className="text-amber-400">{dash?.streak?.currentStreak ?? 0}d</b> · Best:{" "}
            <b className="text-gray-200">{dash?.streak?.bestStreak ?? 0}d</b> · Freeze:{" "}
            <b className="text-gray-200">{dash?.streak?.freezesLeft ?? 1}</b> · Solved:{" "}
            <b className="text-emerald-400">
              {solvedSet.size}/{totalProblems}
            </b>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={tabBtn("dsa")} onClick={() => setTab("dsa")}>
            DSA &amp; Overtime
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

      {/* TAB 1: DSA & OVERTIME */}
      {tab === "dsa" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[310px_1fr]">
          {/* Left Sidebar: Filters + Module Accordions */}
          <aside className="max-h-[82vh] space-y-3 overflow-y-auto rounded-xl border border-gray-800 bg-gray-900 p-3">
            <input
              className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-sm text-gray-100 placeholder-gray-500"
              placeholder="Search problem or company (Amazon)..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <div className="flex gap-1">
              {["ALL", "EASY", "MEDIUM", "HARD"].map((d) => (
                <button
                  key={d}
                  onClick={() => setDiffFilter(d)}
                  className={`flex-1 rounded border py-1 text-xs font-medium ${
                    diffFilter === d
                      ? "border-blue-500 bg-blue-600 text-white"
                      : "border-gray-700 text-gray-400 hover:bg-gray-800"
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              {filteredModules.map((mod) => {
                const isOpen = openModules[mod.id] ?? true;
                const modSolved = mod.problems.filter((p) => solvedSet.has(p.id)).length;
                return (
                  <div key={mod.id} className="rounded-lg border border-gray-800 bg-gray-950">
                    <button
                      onClick={() =>
                        setOpenModules((prev) => ({ ...prev, [mod.id]: !isOpen }))
                      }
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold text-gray-200 hover:bg-gray-900"
                    >
                      <span className="pr-2">{mod.title}</span>
                      <span className="shrink-0 text-gray-400">
                        {modSolved}/{mod.problems.length} {isOpen ? "▾" : "▸"}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="space-y-1 border-t border-gray-800 p-2">
                        {mod.problems.map((p) => {
                          const done = solvedSet.has(p.id);
                          return (
                            <button
                              key={p.id}
                              onClick={() => loadProblem(p.slug)}
                              className={`flex w-full items-center justify-between gap-2 rounded border px-2.5 py-2 text-left text-xs transition ${
                                p.slug === activeSlug
                                  ? "border-blue-500 bg-blue-600/20 font-semibold text-blue-200"
                                  : "border-gray-800 text-gray-300 hover:bg-gray-800"
                              }`}
                            >
                              <span className="truncate">
                                {done ? "✓ " : ""}
                                {p.title}
                              </span>
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${diffBadge(
                                  p.difficulty
                                )}`}
                              >
                                {p.difficulty}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Main Editor + Problem Statement + Notes */}
          <main className="space-y-3">
            {/* Title + Timer + External Links */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-800 bg-gray-900 p-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-bold text-white">{problem?.title || "Loading..."}</h3>
                  {problem?.difficulty && (
                    <span
                      className={`rounded border px-2 py-0.5 text-xs font-medium ${diffBadge(
                        problem.difficulty
                      )}`}
                    >
                      {problem.difficulty}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {Array.isArray(problem?.companyTags) &&
                    problem.companyTags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-gray-800 px-2 py-0.5 text-gray-300"
                      >
                        {tag}
                      </span>
                    ))}
                  {problem?.leetcodeUrl && (
                    <a
                      href={problem.leetcodeUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="ml-2 text-blue-400 underline"
                    >
                      LeetCode ↗
                    </a>
                  )}
                  {problem?.tufUrl && (
                    <a
                      href={problem.tufUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-amber-400 underline"
                    >
                      TUF Article ↗
                    </a>
                  )}
                  {problem?.playlistSlug && (
                    <button
                      onClick={() => setTab("videos")}
                      className="ml-1 text-emerald-400 underline"
                    >
                      Watch Playlist ▶
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={
                    isOvertime ? "font-bold text-rose-400" : "font-bold text-emerald-400"
                  }
                >
                  {isOvertime
                    ? `Overtime +${formatTimer(elapsedSec - targetSec)}`
                    : `Left ${formatTimer(remainingOrOvertime)}`}
                </span>
                <button
                  className="rounded border border-gray-700 px-2.5 py-1 text-xs hover:bg-gray-800"
                  onClick={() => setTimerRunning((r) => !r)}
                >
                  {timerRunning ? "Pause" : "Resume"}
                </button>
              </div>
            </div>

            {/* Full Problem Statement */}
            {problem?.statement && (
              <div className="whitespace-pre-wrap rounded-xl border border-gray-800 bg-gray-900/70 p-4 text-sm leading-relaxed text-gray-200">
                {problem.statement}
              </div>
            )}

            {/* C++20 Code Editor */}
            <textarea
              rows={13}
              spellCheck={false}
              className="w-full rounded-xl border border-gray-700 bg-gray-950 p-3 font-mono text-sm text-gray-100 focus:border-blue-500 focus:outline-none"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={runningCode}
                className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                onClick={handleRunCode}
              >
                {runningCode ? "Running..." : "Run C++20 Harness"}
              </button>
              <button
                className="rounded-lg border border-gray-700 px-3 py-1.5 text-sm hover:bg-gray-800"
                onClick={handleHint}
              >
                Hint L{Math.min(4, hintLevel)}
              </button>
              <button
                className="rounded-lg border border-gray-700 px-3 py-1.5 text-sm hover:bg-gray-800"
                onClick={handleSaveNote}
              >
                Save Note
              </button>
              <button
                className="rounded-lg border border-gray-700 px-3 py-1.5 text-sm hover:bg-gray-800"
                onClick={handleCopyLeetCode}
              >
                Copy for LeetCode
              </button>
              <button
                disabled={pushingGh}
                className="rounded-lg border border-emerald-600/60 bg-emerald-600/15 px-3 py-1.5 text-sm text-emerald-300 hover:bg-emerald-600/25 disabled:opacity-50"
                onClick={handleGithubPush}
              >
                {pushingGh ? "Pushing..." : "Push to GitHub"}
              </button>
              {statusMsg && <span className="text-xs text-emerald-400">{statusMsg}</span>}
            </div>

            {/* Execution Output */}
            {runOut && (
              <pre className="max-h-72 overflow-auto rounded-xl border border-gray-800 bg-black/80 p-3 text-xs text-gray-100">
                {JSON.stringify(runOut.execResult, null, 2)}
              </pre>
            )}

            {/* Socratic Hint Box */}
            {hintOut && (
              <div className="rounded-xl border-l-4 border-blue-500 bg-blue-950/50 p-3 text-sm text-blue-100">
                <b>Socratic Coach:</b> {hintOut}
              </div>
            )}

            {/* Personal Revision Notes */}
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-gray-800 bg-gray-900 p-3 md:grid-cols-2">
              <input
                className="rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100"
                placeholder="Intuition / Pattern..."
                value={note.intuition}
                onChange={(e) => setNote({ ...note, intuition: e.target.value })}
              />
              <input
                className="rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100"
                placeholder="Time & Space Complexity..."
                value={note.complexity}
                onChange={(e) => setNote({ ...note, complexity: e.target.value })}
              />
              <input
                className="rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100 md:col-span-2"
                placeholder="Edge cases / Mistakes..."
                value={note.mistakes}
                onChange={(e) => setNote({ ...note, mistakes: e.target.value })}
              />
              <div className="flex items-center gap-2 text-xs text-gray-400">
                <span>Confidence (1–5):</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    onClick={() => setNote({ ...note, confidence: n })}
                    className={`rounded border px-2 py-0.5 ${
                      note.confidence === n
                        ? "border-blue-500 bg-blue-600 text-white"
                        : "border-gray-700 text-gray-300"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </main>
        </div>
      )}

      {/* TAB 2: VIDEO HUB (DSA + OS + DBMS + CN + NOTES) */}
      {tab === "videos" && (
        <VideoLibraryTab
          onJumpToProblem={(slug) => {
            setTab("dsa");
            loadProblem(slug);
          }}
        />
      )}

      {/* TAB 3: VOICE MIRROR */}
      {tab === "voice" && (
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
              <p>
                <b>Transcript:</b> {lastTurn.turn?.transcript}
              </p>
              <p className="text-gray-400">
                <b>Pauses (&ge;3.5s):</b> {lastTurn.turn?.pauseCount} (max{" "}
                {lastTurn.turn?.maxPauseMs} ms) · <b>Provider:</b> {lastTurn.provider}
              </p>
              <p>
                <b>Coach Reply:</b> {lastTurn.coachReply}
              </p>
              {lastTurn.audioAssetId && (
                <div>
                  <small className="font-medium text-gray-400">Your Actual Voice (HTTP 206):</small>
                  <audio
                    controls
                    src={prepApi.getAudioStreamUrl(lastTurn.audioAssetId)}
                    className="mt-1 w-full"
                  />
                </div>
              )}
              {ttsUrl && (
                <div>
                  <small className="font-medium text-gray-400">AI Reference Voice:</small>
                  <audio controls src={ttsUrl} className="mt-1 w-full" />
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: MISSION & CONTEST */}
      {tab === "mission" && (
        <section className="space-y-2 rounded-xl border border-gray-800 bg-gray-900 p-4">
          <h3 className="text-lg font-semibold">Today&apos;s Mission ({dash?.dateKey})</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-gray-300">
            <li>
              DSA Done: <b>{dash?.mission?.dsaDone ? "Yes" : "No"}</b>
            </li>
            <li>
              Speaking Done: <b>{dash?.mission?.speakingDone ? "Yes" : "No"}</b>
            </li>
            <li>
              Book Reading Done: <b>{dash?.mission?.readingDone ? "Yes" : "No"}</b>
            </li>
          </ul>
        </section>
      )}
    </div>
  );
}