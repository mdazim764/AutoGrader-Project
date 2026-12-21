import { useEffect, useMemo, useRef, useState } from "react";
import { commApi, prepApi } from "../../api/services";

const VOICE_URL = import.meta.env.VITE_VOICE_WORKER_URL || "http://127.0.0.1:8001";

const VOICE_OPTIONS = [
  { id: "en-IN-PrabhatNeural", label: "Prabhat (EN-IN Male)" },
  { id: "en-IN-NeerjaNeural", label: "Neerja (EN-IN Female)" },
  { id: "hi-IN-MadhurNeural", label: "Madhur (HI-IN Male)" },
  { id: "hi-IN-SwaraNeural", label: "Swara (HI-IN Female)" },
];

const STAGE_LABELS = {
  SCRIPTED: "1. Read & Record",
  CLOZE: "2. Fill Blanks",
  FREE: "3. Real Turn",
};

const EXTERNAL_MIC_RE = /headset|headphone|earphone|bluetooth|hands-free|buds|airpods|usb|external|jack|aux|wired/i;
const INTERNAL_MIC_RE = /array|internal|built-in|laptop|integrated/i;

function pickPreferredMic(inputs, currentId) {
  if (!inputs.length) return "";
  // 1. Prefer newly attached external / earphone / headset mic
  const external = inputs.find(
    (d) => d.deviceId !== "default" && d.deviceId !== "communications" && EXTERNAL_MIC_RE.test(d.label || "")
  );
  if (external) return external.deviceId;

  // 2. Keep user's current choice if still connected
  if (currentId && inputs.some((d) => d.deviceId === currentId)) return currentId;

  // 3. Otherwise prefer non-internal device or system default
  const nonInternal = inputs.find(
    (d) => d.deviceId !== "default" && d.deviceId !== "communications" && !INTERNAL_MIC_RE.test(d.label || "")
  );
  if (nonInternal) return nonInternal.deviceId;

  const sysDefault = inputs.find((d) => d.deviceId === "default");
  return (sysDefault || inputs[0]).deviceId;
}

function langBadge(lang) {
  if (lang === "hi") return "bg-amber-500/15 text-amber-300 border-amber-500/30";
  if (lang === "bilingual") return "bg-purple-500/15 text-purple-300 border-purple-500/30";
  return "bg-blue-500/15 text-blue-300 border-blue-500/30";
}

export default function VoiceCourseTab({ onActivityDone }) {
  const [langFilter, setLangFilter] = useState("ALL");
  const [leftTab, setLeftTab] = useState("lessons"); // "lessons" | "monitor"
  const [courses, setCourses] = useState([]);
  const [progress, setProgress] = useState(null);

  // Active lesson & session
  const [activeLesson, setActiveLesson] = useState(null);
  const [activeCourseLang, setActiveCourseLang] = useState("en");
  const [session, setSession] = useState(null);
  const [stage, setStage] = useState("SCRIPTED");
  const [turnIdx, setTurnIdx] = useState(0);
  const [voiceName, setVoiceName] = useState("en-IN-PrabhatNeural");
  const [speechRate, setSpeechRate] = useState("-10%");
  const [showHint, setShowHint] = useState(true);

  // Microphone selection (auto-switches to earphones/headset)
  const [mics, setMics] = useState([]);
  const [selectedMicId, setSelectedMicId] = useState(
    () => localStorage.getItem("prepos_mic_id") || ""
  );
  const selectedMicRef = useRef(selectedMicId);
  selectedMicRef.current = selectedMicId;

  // Recording & AI feedback per user turn
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const aiAudioRef = useRef(null);
  const recordStartRef = useRef(0);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [aiAudioUrl, setAiAudioUrl] = useState("");
  const [turnResults, setTurnResults] = useState({});
  const [summary, setSummary] = useState(null);

  // Custom AI scenario generator
  const [showGen, setShowGen] = useState(false);
  const [genScenario, setGenScenario] = useState("");
  const [genLang, setGenLang] = useState("en");
  const [genDiff, setGenDiff] = useState("MEDIUM");
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  async function refreshMics(autoPreferExternal = true) {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === "audioinput");
      setMics(inputs);

      if (!inputs.length) return;
      const cur = selectedMicRef.current;
      const curStillPresent = inputs.some((d) => d.deviceId === cur);

      if (autoPreferExternal || !curStillPresent) {
        const nextId = pickPreferredMic(inputs, curStillPresent ? cur : "");
        setSelectedMicId(nextId);
        if (nextId) localStorage.setItem("prepos_mic_id", nextId);
      }
    } catch {
      // Ignore enumeration errors before permission
    }
  }

  useEffect(() => {
    refreshMics(true);
    if (!navigator.mediaDevices?.addEventListener) return;
    const onDeviceChange = () => refreshMics(true);
    navigator.mediaDevices.addEventListener("devicechange", onDeviceChange);
    return () => navigator.mediaDevices.removeEventListener("devicechange", onDeviceChange);
  }, []);

  function handleMicChange(deviceId) {
    setSelectedMicId(deviceId);
    localStorage.setItem("prepos_mic_id", deviceId);
  }

  async function refreshData(selectFirst = false) {
    const [cData, pData] = await Promise.all([
      commApi.getCourses(langFilter),
      commApi.getProgress(),
    ]);
    const list = cData.courses || [];
    setCourses(list);
    setProgress(pData);

    if (selectFirst && !activeLesson && list[0]?.lessons?.[0]) {
      startLesson(list[0].lessons[0], list[0].language, "SCRIPTED");
    }
  }

  useEffect(() => {
    refreshData(true);
  }, [langFilter]);

  async function playAiLine(text, voice = voiceName, rate = speechRate) {
    if (!text) return;
    setTtsBusy(true);
    try {
      const fd = new FormData();
      fd.append("text", text);
      fd.append("voice", voice);
      fd.append("rate", rate);
      const res = await fetch(`${VOICE_URL}/tts`, { method: "POST", body: fd });
      if (!res.ok) throw new Error("TTS failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setAiAudioUrl(url);
      setTimeout(() => {
        aiAudioRef.current?.play().catch(() => {});
      }, 80);
    } catch {
      setErrorMsg("AI voice unavailable — check voice_worker.py on port 8001.");
    } finally {
      setTtsBusy(false);
    }
  }

  async function startLesson(lesson, courseLang, nextStage = "SCRIPTED") {
    setErrorMsg("");
    setSummary(null);
    setTurnResults({});
    setActiveLesson(lesson);
    setActiveCourseLang(courseLang);
    setStage(nextStage);
    const chosenVoice =
      lesson.voiceName || (courseLang === "hi" ? "hi-IN-MadhurNeural" : "en-IN-PrabhatNeural");
    setVoiceName(chosenVoice);

    const turns = Array.isArray(lesson.turnsJson) ? lesson.turnsJson : [];
    const firstUserIdx = turns.findIndex((t) => t.speaker === "user");
    setTurnIdx(firstUserIdx >= 0 ? firstUserIdx : 0);

    const { session: created } = await commApi.startSession({
      lessonId: lesson.id,
      stage: nextStage,
    });
    setSession(created);

    const openingAi = turns[0]?.speaker === "ai" ? turns[0].text : null;
    if (openingAi) {
      playAiLine(openingAi, chosenVoice, speechRate);
    }
  }

  const turns = useMemo(
    () => (Array.isArray(activeLesson?.turnsJson) ? activeLesson.turnsJson : []),
    [activeLesson]
  );

  const userTurnIndices = useMemo(
    () => turns.map((t, i) => (t.speaker === "user" ? i : -1)).filter((i) => i >= 0),
    [turns]
  );

  const currentUserPos = userTurnIndices.indexOf(turnIdx);
  const isFirstUserTurn = currentUserPos <= 0;
  const isLastUserTurn = currentUserPos >= 0 && currentUserPos === userTurnIndices.length - 1;

  const currentUserTurn = turns[turnIdx];
  const prevAiTurn = turnIdx > 0 && turns[turnIdx - 1]?.speaker === "ai" ? turns[turnIdx - 1] : null;
  const currentResult = turnResults[turnIdx];

  async function getAudioStream() {
    const baseConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };

    if (selectedMicId) {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: { ...baseConstraints, deviceId: { exact: selectedMicId } },
        });
      } catch {
        // Fallback if previously selected earphone/headset was unplugged
      }
    }
    return await navigator.mediaDevices.getUserMedia({ audio: baseConstraints });
  }

  async function startRecording() {
    setErrorMsg("");
    try {
      const stream = await getAudioStream();
      // Refresh device labels now that mic permission is guaranteed granted
      refreshMics(false);

      chunksRef.current = [];
      const mr = new MediaRecorder(stream, { mimeType: "audio/webm" });
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const localDurationMs = Date.now() - recordStartRef.current;
        setBusy(true);
        try {
          const blob = new Blob(chunksRef.current, { type: "audio/webm" });
          const localAudioUrl = URL.createObjectURL(blob);

          const fd = new FormData();
          fd.append("file", blob, "roleplay_turn.webm");
          fd.append("purpose", "speaking");
          fd.append("language", activeCourseLang === "bilingual" ? "" : activeCourseLang);

          const sttRes = await fetch(`${VOICE_URL}/stt`, { method: "POST", body: fd });
          if (!sttRes.ok) throw new Error("STT transcription failed");
          const stt = await sttRes.json();

          const scored = await commApi.submitTurn(session.id, {
            turnIdx,
            stage,
            expectedText: currentUserTurn.text,
            transcript: stt.transcript || "",
            durationMs: stt.durationMs || localDurationMs,
            pauseCount: stt.pauseCount || 0,
            maxPauseMs: stt.maxPauseMs || 0,
            audioAsset: stt.audioAsset,
          });

          setTurnResults((prev) => ({
            ...prev,
            [turnIdx]: { ...scored, localAudioUrl },
          }));
          refreshData(false);
          if (onActivityDone) onActivityDone();
        } catch (err) {
          setErrorMsg(err.message || "Error scoring voice turn.");
        } finally {
          setBusy(false);
        }
      };

      recorderRef.current = mr;
      recordStartRef.current = Date.now();
      mr.start();
      setRecording(true);
    } catch {
      setErrorMsg("Microphone permission blocked or unavailable.");
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
    setRecording(false);
  }

  function goPrevTurn() {
    if (currentUserPos > 0) {
      const prevIdx = userTurnIndices[currentUserPos - 1];
      setTurnIdx(prevIdx);
      const prevAi = prevIdx > 0 && turns[prevIdx - 1]?.speaker === "ai" ? turns[prevIdx - 1] : null;
      if (prevAi) playAiLine(prevAi.text);
    }
  }

  async function goNextTurn() {
    if (currentUserPos >= 0 && currentUserPos < userTurnIndices.length - 1) {
      const nextIdx = userTurnIndices[currentUserPos + 1];
      setTurnIdx(nextIdx);
      const nextAi = nextIdx > 0 && turns[nextIdx - 1]?.speaker === "ai" ? turns[nextIdx - 1] : null;
      if (nextAi) playAiLine(nextAi.text);
    } else if (session) {
      const data = await commApi.completeSession(session.id);
      setSummary(data);
      refreshData(false);
    }
  }

  async function handleGenerateScenario(e) {
    e.preventDefault();
    if (!genScenario.trim() || generating) return;
    setGenerating(true);
    setErrorMsg("");
    try {
      const { lesson } = await commApi.generateLesson({
        scenario: genScenario,
        language: genLang,
        difficulty: genDiff,
      });
      setGenScenario("");
      setShowGen(false);
      await refreshData(false);
      await startLesson(lesson, genLang, "SCRIPTED");
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="space-y-3">
      {/* Top Bar: Language Filter + AI Monitor Summary + Custom Generator */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-800 bg-gray-900 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            ["ALL", "All Courses"],
            ["en", "English"],
            ["hi", "हिंदी (Hindi)"],
            ["bilingual", "Hinglish → EN"],
          ].map(([k, label]) => (
            <button
              key={k}
              onClick={() => setLangFilter(k)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                langFilter === k
                  ? "border-blue-500 bg-blue-600 text-white"
                  : "border-gray-700 text-gray-300 hover:bg-gray-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span className="text-gray-400">
            Accuracy: <b className="text-emerald-400">{progress?.overall?.avgAccuracy ?? 0}%</b>
          </span>
          <span className="text-gray-400">
            Avg Pace: <b className="text-blue-300">{progress?.overall?.avgWpm ?? 0} WPM</b>
          </span>
          <span className="text-gray-400">
            Turns: <b className="text-gray-200">{progress?.overall?.turns ?? 0}</b>
          </span>
          <button
            onClick={() => setShowGen((s) => !s)}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            {showGen ? "✕ Close" : "+ AI Custom Scenario"}
          </button>
        </div>
      </div>

      {/* Inline Custom AI Conversation Generator */}
      {showGen && (
        <form
          onSubmit={handleGenerateScenario}
          className="grid grid-cols-1 gap-2 rounded-xl border border-indigo-500/40 bg-indigo-950/20 p-3 md:grid-cols-[1fr_auto_auto_auto]"
        >
          <input
            value={genScenario}
            onChange={(e) => setGenScenario(e.target.value)}
            placeholder="e.g., Calling bank support in polite English / Presenting ML project to professor in Hindi..."
            className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-xs text-gray-100"
          />
          <select
            value={genLang}
            onChange={(e) => setGenLang(e.target.value)}
            className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-xs text-gray-100"
          >
            <option value="en">English</option>
            <option value="hi">Hindi (Devanagari)</option>
            <option value="bilingual">Hinglish → EN</option>
          </select>
          <select
            value={genDiff}
            onChange={(e) => setGenDiff(e.target.value)}
            className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-xs text-gray-100"
          >
            <option value="EASY">EASY</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="HARD">HARD</option>
          </select>
          <button
            type="submit"
            disabled={generating}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {generating ? "Scripting..." : "Generate Script"}
          </button>
        </form>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* MAIN 40% / 60% SPLIT */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-10">
        {/* LEFT 40% (4 cols): Lessons List / AI Agent Monitor */}
        <aside className="flex h-[74vh] flex-col rounded-xl border border-gray-800 bg-gray-900 p-3 lg:col-span-4">
          <div className="mb-3 flex gap-1.5 border-b border-gray-800 pb-2">
            {[
              ["lessons", "Course Curriculum"],
              ["monitor", "AI Agent Monitor"],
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

          {leftTab === "lessons" && (
            <div className="flex-1 space-y-4 overflow-y-auto pr-1">
              {courses.map((course) => (
                <div key={course.id} className="space-y-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${langBadge(
                          course.language
                        )}`}
                      >
                        {course.language}
                      </span>
                      <h4 className="text-xs font-bold text-white">{course.title}</h4>
                    </div>
                    <p className="mt-0.5 text-[11px] text-gray-400">{course.level}</p>
                  </div>

                  <div className="space-y-1.5">
                    {(course.lessons || []).map((l) => {
                      const active = activeLesson?.id === l.id;
                      return (
                        <button
                          key={l.id}
                          onClick={() => startLesson(l, course.language, "SCRIPTED")}
                          className={`w-full rounded-lg border p-2.5 text-left transition ${
                            active
                              ? "border-blue-500 bg-blue-600/15"
                              : "border-gray-800 bg-gray-950 hover:border-gray-700"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-gray-100">{l.title}</span>
                            <span className="shrink-0 rounded bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-300">
                              {l.difficulty}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-1 text-[11px] text-gray-400">{l.scenario}</p>
                          <div className="mt-1.5 flex items-center justify-between text-[10px]">
                            <span className="text-blue-300">
                              Unlocked: {STAGE_LABELS[l.unlockedStage] || "1. Read & Record"}
                            </span>
                            <span className={l.bestAccuracy >= 80 ? "text-emerald-400" : "text-gray-500"}>
                              {l.bestAccuracy !== null ? `Best ${l.bestAccuracy}%` : "Not started"}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {leftTab === "monitor" && (
            <div className="flex-1 space-y-4 overflow-y-auto pr-1 text-xs">
              <div className="space-y-2 rounded-lg border border-gray-800 bg-gray-950 p-3">
                <h4 className="font-semibold text-white">Language Mastery</h4>
                {[
                  ["en", "Spoken English", "bg-blue-500"],
                  ["hi", "Spoken Hindi", "bg-amber-500"],
                  ["bilingual", "Hinglish Bridge", "bg-purple-500"],
                ].map(([key, label, barColor]) => {
                  const s = progress?.byLanguage?.[key] || { turns: 0, avgAccuracy: 0, avgWpm: 0 };
                  return (
                    <div key={key} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-gray-200">{label}</span>
                        <span className="text-gray-400">
                          {s.avgAccuracy}% · {s.avgWpm} WPM ({s.turns} turns)
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-gray-800">
                        <div
                          className={`h-full ${barColor}`}
                          style={{ width: `${Math.min(100, s.avgAccuracy)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2 rounded-lg border border-gray-800 bg-gray-950 p-3">
                <h4 className="font-semibold text-white">Words to Drill (Frequently Missed)</h4>
                {progress?.weakWords?.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {progress.weakWords.map((w) => (
                      <span
                        key={w.word}
                        className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-200"
                      >
                        {w.word} ×{w.count}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-gray-500">
                    Complete a few turns to build your weak-word radar.
                  </p>
                )}
              </div>

              <div className="space-y-2 rounded-lg border border-gray-800 bg-gray-950 p-3">
                <h4 className="font-semibold text-white">Recent Attempts</h4>
                {(progress?.recentAttempts || []).map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between border-b border-gray-800/70 pb-1.5 text-[11px]"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="truncate text-gray-200">{a.lessonTitle}</p>
                      <span className="text-gray-500">
                        {a.stage} · {a.wpm} WPM · {a.pauseCount} pauses
                      </span>
                    </div>
                    <span
                      className={
                        a.wordAccuracy >= 80
                          ? "font-bold text-emerald-400"
                          : "font-bold text-amber-300"
                      }
                    >
                      {a.wordAccuracy}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* RIGHT 60% (6 cols): Guided Roleplay Dialogue Theatre */}
        <section className="flex h-[74vh] flex-col gap-3 rounded-xl border border-gray-800 bg-gray-900 p-4 lg:col-span-6">
          {activeLesson ? (
            <>
              {/* Lesson Header + Stage Switcher + Voice & Mic Controls */}
              <div className="space-y-2 border-b border-gray-800 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-white">{activeLesson.title}</h3>
                    <p className="text-[11px] text-gray-400">{activeLesson.scenario}</p>
                  </div>
                  <span className="text-[11px] text-blue-300">
                    Turn {Math.max(1, currentUserPos + 1)}/{userTurnIndices.length}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1">
                    {["SCRIPTED", "CLOZE", "FREE"].map((st) => (
                      <button
                        key={st}
                        onClick={() => startLesson(activeLesson, activeCourseLang, st)}
                        className={`rounded border px-2 py-1 text-[11px] font-medium ${
                          stage === st
                            ? "border-blue-500 bg-blue-600 text-white"
                            : "border-gray-700 text-gray-400 hover:bg-gray-800"
                        }`}
                      >
                        {STAGE_LABELS[st]}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={voiceName}
                      onChange={(e) => setVoiceName(e.target.value)}
                      className="rounded border border-gray-700 bg-gray-950 px-2 py-1 text-[11px] text-gray-200"
                    >
                      {VOICE_OPTIONS.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={speechRate}
                      onChange={(e) => setSpeechRate(e.target.value)}
                      className="rounded border border-gray-700 bg-gray-950 px-2 py-1 text-[11px] text-gray-200"
                    >
                      <option value="-20%">0.8× Slow</option>
                      <option value="-10%">0.9× Clear</option>
                      <option value="+0%">1.0× Natural</option>
                    </select>
                    <button
                      onClick={() => setShowHint((h) => !h)}
                      className="rounded border border-gray-700 px-2 py-1 text-[11px] text-gray-300 hover:bg-gray-800"
                    >
                      {showHint ? "Hide Meaning" : "Show Meaning"}
                    </button>
                  </div>
                </div>

                {/* Microphone Device Selector (Earphones / Headset / Laptop) */}
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                  <span className="text-gray-400">🎙️ Mic:</span>
                  <select
                    value={selectedMicId}
                    onChange={(e) => handleMicChange(e.target.value)}
                    className="max-w-[280px] flex-1 truncate rounded border border-gray-700 bg-gray-950 px-2 py-1 text-[11px] text-gray-200"
                  >
                    {mics.length === 0 ? (
                      <option value="">System Default Mic</option>
                    ) : (
                      mics.map((m, idx) => (
                        <option key={m.deviceId || idx} value={m.deviceId}>
                          {m.label || `Microphone ${idx + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={() => refreshMics(true)}
                    title="Re-scan connected earphones / mics"
                    className="rounded border border-gray-700 px-2 py-1 text-[11px] text-gray-300 hover:bg-gray-800"
                  >
                    ↻ Detect Earphones
                  </button>
                </div>
              </div>

              <audio ref={aiAudioRef} src={aiAudioUrl || undefined} className="hidden" />

              {/* Dialogue Cards */}
              <div className="flex-1 space-y-3 overflow-y-auto pr-1">
                {summary ? (
                  <div className="space-y-3 rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-5">
                    <h4 className="text-base font-bold text-emerald-300">Session Complete!</h4>
                    <div className="grid grid-cols-3 gap-3 text-center">
                      <div className="rounded-lg bg-gray-950 p-3">
                        <div className="text-[11px] text-gray-400">Avg Accuracy</div>
                        <div className="text-lg font-bold text-emerald-400">
                          {summary.session.avgAccuracy}%
                        </div>
                      </div>
                      <div className="rounded-lg bg-gray-950 p-3">
                        <div className="text-[11px] text-gray-400">Avg Pace</div>
                        <div className="text-lg font-bold text-blue-300">
                          {summary.session.avgWpm} WPM
                        </div>
                      </div>
                      <div className="rounded-lg bg-gray-950 p-3">
                        <div className="text-[11px] text-gray-400">Long Pauses</div>
                        <div className="text-lg font-bold text-amber-300">
                          {summary.session.totalPauses}
                        </div>
                      </div>
                    </div>
                    <p className="text-xs text-gray-200">
                      <b>AI Coach Decision:</b> {summary.nextRecommendation}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => setSummary(null)}
                        className="rounded-lg border border-gray-700 px-3.5 py-2 text-xs text-gray-200 hover:bg-gray-800"
                      >
                        ← Back to Turns
                      </button>
                      {stage === "SCRIPTED" && (
                        <button
                          onClick={() => startLesson(activeLesson, activeCourseLang, "CLOZE")}
                          className="rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white"
                        >
                          Try Stage 2 (Fill Blanks) →
                        </button>
                      )}
                      {stage === "CLOZE" && (
                        <button
                          onClick={() => startLesson(activeLesson, activeCourseLang, "FREE")}
                          className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white"
                        >
                          Try Stage 3 (Unscripted) →
                        </button>
                      )}
                      <button
                        onClick={() => startLesson(activeLesson, activeCourseLang, stage)}
                        className="rounded-lg border border-gray-700 px-3.5 py-2 text-xs text-gray-200 hover:bg-gray-800"
                      >
                        Replay Lesson
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* AI Trainer Turn */}
                    {prevAiTurn && (
                      <div className="mr-8 space-y-1.5 rounded-xl border border-gray-800 bg-gray-950 p-3.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-blue-300">
                            {activeLesson.partnerRole} (AI Trainer)
                          </span>
                          <button
                            onClick={() => playAiLine(prevAiTurn.text)}
                            disabled={ttsBusy}
                            className="rounded border border-blue-500/40 bg-blue-600/15 px-2.5 py-0.5 text-[11px] text-blue-200 hover:bg-blue-600/25 disabled:opacity-50"
                          >
                            {ttsBusy ? "Speaking..." : "🔊 Play Partner Line"}
                          </button>
                        </div>
                        <p className="text-sm leading-relaxed text-gray-100">{prevAiTurn.text}</p>
                        {showHint && prevAiTurn.hinglishHint && (
                          <p className="text-[11px] italic text-gray-400">
                            Meaning: {prevAiTurn.hinglishHint}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Your Turn Script Card */}
                    {currentUserTurn && (
                      <div className="ml-4 space-y-2 rounded-xl border border-emerald-500/40 bg-emerald-950/15 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-emerald-300">
                            {activeLesson.userRole} — Read &amp; Record ({STAGE_LABELS[stage]})
                          </span>
                          {stage !== "FREE" && (
                            <button
                              onClick={() => playAiLine(currentUserTurn.text)}
                              disabled={ttsBusy}
                              className="rounded border border-emerald-500/40 bg-emerald-600/15 px-2.5 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-600/25 disabled:opacity-50"
                            >
                              🎧 Hear Model Voice
                            </button>
                          )}
                        </div>

                        {stage === "SCRIPTED" && (
                          <p className="text-base font-medium leading-relaxed text-white">
                            {currentUserTurn.text}
                          </p>
                        )}
                        {stage === "CLOZE" && (
                          <div className="space-y-1">
                            <p className="text-base font-medium leading-relaxed text-white">
                              {currentUserTurn.clozeText || currentUserTurn.text}
                            </p>
                            {currentUserTurn.clozeHint && (
                              <p className="text-xs text-amber-300">
                                Clue: {currentUserTurn.clozeHint}
                              </p>
                            )}
                          </div>
                        )}
                        {stage === "FREE" && (
                          <div className="space-y-1">
                            <p className="text-sm text-gray-200">
                              Speak your own natural reply! Goal:{" "}
                              <b>{currentUserTurn.clozeHint || currentUserTurn.hinglishHint}</b>
                            </p>
                          </div>
                        )}

                        {showHint && currentUserTurn.hinglishHint && (
                          <p className="text-xs italic text-gray-300">
                            Hinglish Meaning: {currentUserTurn.hinglishHint}
                          </p>
                        )}

                        {currentUserTurn.tip && (
                          <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-200">
                            <b>Delivery Tip:</b> {currentUserTurn.tip}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Instant Word-by-Word Evaluation + Voice Replay */}
                    {currentResult && (
                      <div className="space-y-2.5 rounded-xl border border-gray-700 bg-gray-950 p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-white">
                            AI Pronunciation &amp; Fluency Check
                          </span>
                          <div className="flex gap-3 text-[11px]">
                            <span
                              className={
                                currentResult.metrics.wordAccuracy >= 80
                                  ? "font-bold text-emerald-400"
                                  : "font-bold text-amber-300"
                              }
                            >
                              {currentResult.metrics.wordAccuracy}% match
                            </span>
                            <span className="text-blue-300">{currentResult.metrics.wpm} WPM</span>
                            <span className="text-gray-400">
                              Pauses ≥3.5s: {currentResult.attempt.pauseCount}
                            </span>
                          </div>
                        </div>

                        {Array.isArray(currentResult.metrics.diff) && stage !== "FREE" && (
                          <div className="flex flex-wrap gap-1.5 rounded-lg border border-gray-800 bg-gray-900 p-2.5">
                            {currentResult.metrics.diff.map((tok, i) => (
                              <span
                                key={i}
                                className={`rounded px-1.5 py-0.5 font-medium ${
                                  tok.ok
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : "bg-rose-500/20 text-rose-300 underline decoration-wavy"
                                }`}
                              >
                                {tok.word}
                              </span>
                            ))}
                          </div>
                        )}

                        <p className="text-[11px] text-gray-400">
                          <b>Heard:</b> {currentResult.attempt.transcript || "(silence)"}
                        </p>
                        <p className="rounded-lg border-l-2 border-blue-500 bg-blue-950/30 p-2 text-xs text-blue-100">
                          <b>Coach:</b> {currentResult.coachFeedback}
                        </p>

                        <div className="space-y-1">
                          <span className="text-[10px] text-gray-400">
                            Your Recording (Self-Review):
                          </span>
                          <audio
                            controls
                            src={
                              currentResult.audioAssetId
                                ? prepApi.getAudioStreamUrl(currentResult.audioAssetId)
                                : currentResult.localAudioUrl
                            }
                            className="h-9 w-full"
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Bottom Record & Navigation Dock */}
              {!summary && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-800 pt-3">
                  <div className="flex items-center gap-2">
                    {!recording ? (
                      <button
                        onClick={startRecording}
                        disabled={busy}
                        className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                      >
                        {currentResult ? "● Re-Record Line" : "● Record My Turn"}
                      </button>
                    ) : (
                      <button
                        onClick={stopRecording}
                        className="animate-pulse rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-black"
                      >
                        ■ Stop &amp; Score
                      </button>
                    )}
                    {busy && (
                      <span className="text-xs text-blue-300">Scoring voice + AI coach...</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={goPrevTurn}
                      disabled={isFirstUserTurn || recording || busy}
                      className="rounded-lg border border-gray-700 px-3.5 py-2 text-xs font-semibold text-gray-200 hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      ← Previous
                    </button>
                    <button
                      onClick={goNextTurn}
                      disabled={recording || busy}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                    >
                      {isLastUserTurn ? "Finish & View Report →" : "Next Turn →"}
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-gray-500">
              Left panel se koi English ya Hindi lesson choose kar, ya upar se Custom Scenario generate kar.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}