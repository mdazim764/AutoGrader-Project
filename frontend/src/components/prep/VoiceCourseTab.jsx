import { useEffect, useMemo, useRef, useState } from "react";
import { commApi, prepApi } from "../../api/services";

const VOICE_URL = import.meta.env.VITE_VOICE_WORKER_URL || "http://127.0.0.1:8001";
const PASS_MARK = 85;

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

const EXTERNAL_MIC_RE =
  /headset|headphone|earphone|bluetooth|hands-free|buds|airpods|usb|external|jack|aux|wired/i;
const INTERNAL_MIC_RE = /array|internal|built-in|laptop|integrated/i;

function pickPreferredMic(inputs, currentId) {
  if (!inputs.length) return "";
  const external = inputs.find(
    (d) =>
      d.deviceId !== "default" &&
      d.deviceId !== "communications" &&
      EXTERNAL_MIC_RE.test(d.label || "")
  );
  if (external) return external.deviceId;
  if (currentId && inputs.some((d) => d.deviceId === currentId)) return currentId;
  const nonInternal = inputs.find(
    (d) =>
      d.deviceId !== "default" &&
      d.deviceId !== "communications" &&
      !INTERNAL_MIC_RE.test(d.label || "")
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

function statusPill(status, passedTurns, totalTurns) {
  if (status === "PASSED") {
    return (
      <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
        ✓ Passed
      </span>
    );
  }
  if (status === "IN_PROGRESS") {
    return (
      <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
        ◐ In Progress {totalTurns ? `(${passedTurns}/${totalTurns})` : ""}
      </span>
    );
  }
  return (
    <span className="rounded border border-gray-700 bg-gray-800/70 px-1.5 py-0.5 text-[10px] text-gray-400">
      Not Started
    </span>
  );
}

function AttemptCard({ label, badgeTone, record, stage, fallbackLocalUrl }) {
  if (!record) return null;
  const audioSrc = record.audioAssetId
    ? prepApi.getAudioStreamUrl(record.audioAssetId)
    : fallbackLocalUrl || "";

  return (
    <div
      className={`space-y-2 rounded-xl border p-3 text-xs ${
        badgeTone === "best"
          ? "border-emerald-500/40 bg-emerald-950/15"
          : "border-gray-700 bg-gray-950"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
              badgeTone === "best"
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-blue-500/20 text-blue-200"
            }`}
          >
            {label}
          </span>
          <span
            className={`text-[11px] font-bold ${
              record.wordAccuracy >= PASS_MARK ? "text-emerald-400" : "text-amber-300"
            }`}
          >
            {record.wordAccuracy}% {record.wordAccuracy >= PASS_MARK ? "• Passed ✓" : "• In Progress"}
          </span>
        </div>
        <div className="flex gap-2.5 text-[11px] text-gray-400">
          <span className="text-blue-300">{record.wpm} WPM</span>
          <span>Pauses ≥3.5s: {record.pauseCount}</span>
        </div>
      </div>

      {Array.isArray(record.diff) && record.diff.length > 0 && stage !== "FREE" && (
        <div className="flex flex-wrap gap-1.5 rounded-lg border border-gray-800 bg-gray-900 p-2">
          {record.diff.map((tok, i) => (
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
        <b>Heard:</b> {record.transcript || "(silence)"}
      </p>

      {record.coachFeedback && (
        <p className="rounded-lg border-l-2 border-blue-500 bg-blue-950/30 p-2 text-[11px] text-blue-100">
          <b>Coach:</b> {record.coachFeedback}
        </p>
      )}

      {audioSrc && (
        <audio controls preload="metadata" src={audioSrc} className="h-9 w-full" />
      )}
    </div>
  );
}

export default function VoiceCourseTab({ onActivityDone }) {
  const [langFilter, setLangFilter] = useState("ALL");
  const [leftTab, setLeftTab] = useState("lessons"); // "lessons" | "monitor"
  const [courses, setCourses] = useState([]);
  const [openCourses, setOpenCourses] = useState({});
  const [progress, setProgress] = useState(null);

  // Active lesson & session
  const [activeLesson, setActiveLesson] = useState(null);
  const [activeCourseLang, setActiveCourseLang] = useState("en");
  const [session, setSession] = useState(null);
  const [stage, setStage] = useState(
    () => localStorage.getItem("prepos_comm_stage") || "SCRIPTED"
  );
  const [turnIdx, setTurnIdx] = useState(0);
  const [voiceName, setVoiceName] = useState("en-IN-PrabhatNeural");
  const [speechRate, setSpeechRate] = useState("-10%");
  const [showHint, setShowHint] = useState(true);

  // Persisted Best + Latest turn states (survives refresh!)
  const [turnStates, setTurnStates] = useState({});
  const [lessonProgress, setLessonProgress] = useState(null);
  const [localAudioFallback, setLocalAudioFallback] = useState({}); // { [turnIdx]: blobUrl }

  // Microphone selection (auto-switches to earphones/headset)
  const [mics, setMics] = useState([]);
  const [selectedMicId, setSelectedMicId] = useState(
    () => localStorage.getItem("prepos_mic_id") || ""
  );
  const selectedMicRef = useRef(selectedMicId);
  selectedMicRef.current = selectedMicId;

  // Recording & audio playback
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const aiAudioRef = useRef(null);
  const recordStartRef = useRef(0);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [aiAudioUrl, setAiAudioUrl] = useState("");
  const [summary, setSummary] = useState(null);

  // AI Course / Module Generator state
  const [showGen, setShowGen] = useState(false);
  const [genMode, setGenMode] = useState("course"); // "course" | "lesson"
  const [genTargetCourseId, setGenTargetCourseId] = useState("");
  const [genTopic, setGenTopic] = useState("");
  const [genLang, setGenLang] = useState("en");
  const [genFocus, setGenFocus] = useState("DAILY_SENTENCES");
  const [genDiff, setGenDiff] = useState("MEDIUM");
  const [genLessonCount, setGenLessonCount] = useState(3);
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const [importJsonText, setImportJsonText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importSuccess, setImportSuccess] = useState("");
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const jsonPreview = useMemo(() => {
    const raw = importJsonText.trim();
    if (!raw) return null;
    try {
      const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
      const obj = JSON.parse(cleaned);
      const courseList = Array.isArray(obj.courses)
        ? obj.courses
        : Array.isArray(obj.lessons)
        ? [obj]
        : Array.isArray(obj.turns)
        ? [{ title: "Single Lesson", lessons: [obj] }]
        : Array.isArray(obj)
        ? [{ title: "Lesson List", lessons: obj }]
        : null;
      if (!courseList) return { error: "Missing `courses`, `lessons`, or `turns` key." };
      const lessonCount = courseList.reduce((acc, c) => acc + (c.lessons?.length || 0), 0);
      const turnCount = courseList.reduce(
        (acc, c) =>
          acc + (c.lessons || []).reduce((a2, l) => a2 + ((l.turns || l.turnsJson || []).length), 0),
        0
      );
      return {
        valid: true,
        courses: courseList.length,
        lessons: lessonCount,
        turns: turnCount,
        title: courseList[0]?.title || courseList[0]?.courseTitle || "Imported JSON",
      };
    } catch (e) {
      return { error: e.message };
    }
  }, [importJsonText]);

  function buildExternalPrompt() {
    const topicVal = genTopic.trim() || "[WRITE YOUR TOPIC HERE, e.g. System Design Interview / Getting a Train Ticket / DBMS Viva]";
    const langDesc =
      genLang === "hi"
        ? "Polite natural spoken Hindi in Devanagari script (`text`), with Roman-Hindi pronunciation/meaning in `hinglishHint`."
        : genLang === "bilingual"
        ? "AI speaks Hinglish coaching prompts; User speaks crisp natural English (`text`), with Hindi thought in `hinglishHint`."
        : "Natural, humanized Indian/global spoken English (`text`), with Hinglish meaning in `hinglishHint`.";
    const voiceId = genLang === "hi" ? "hi-IN-SwaraNeural" : "en-IN-PrabhatNeural";

    return `Generate a PrepOS Spoken Communication Course as STRICT RAW JSON ONLY (no markdown explanation, no comments).

TOPIC: ${topicVal}
FOCUS: ${genFocus}
LANGUAGE: ${genLang} — ${langDesc}
DIFFICULTY: ${genDiff}
LESSONS COUNT: ${genLessonCount} (each lesson MUST have 6 strictly alternating turns: ai, user, ai, user, ai, user)

REQUIRED JSON SCHEMA:
{
  "courses": [
    {
      "slug": "short-kebab-case-course-slug",
      "title": "Unit: Crisp Course Title",
      "language": "${genLang}",
      "level": "Beginner -> Confident",
      "description": "1-sentence goal of this course.",
      "lessons": [
        {
          "slug": "short-unique-lesson-slug",
          "order": 1,
          "title": "1. Short Lesson Title",
          "category": "${genFocus}",
          "difficulty": "${genDiff}",
          "scenario": "1-sentence real-life setting.",
          "partnerRole": "Role Name (e.g., Interviewer / Ticket Clerk / Mentor)",
          "userRole": "You",
          "voiceName": "${voiceId}",
          "turns": [
            {
              "speaker": "ai",
              "text": "Natural conversational partner line.",
              "hinglishHint": "Simple Hinglish meaning."
            },
            {
              "speaker": "user",
              "text": "Natural 1-2 sentence line the learner reads aloud (12-26 words).",
              "hinglishHint": "Simple Hinglish meaning.",
              "clozeText": "Same user line with 2-3 key phrases replaced by ___.",
              "clozeHint": "Short clue for Stage 2 fill-in-the-blanks.",
              "focusWords": ["word1", "word2", "word3"],
              "tip": "1 crisp pronunciation, pacing, or tone tip."
            }
          ]
        }
      ]
    }
  ]
}`;
  }

  async function handleCopyExternalPrompt() {
    await navigator.clipboard.writeText(buildExternalPrompt());
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2000);
  }

  function handleJsonFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImportJsonText(String(reader.result || ""));
    reader.readAsText(file);
  }

  async function handleImportJson() {
    if (!importJsonText.trim() || importing) return;
    setImporting(true);
    setErrorMsg("");
    setImportSuccess("");
    try {
      const res = await commApi.importJson({
        rawJson: importJsonText,
        targetCourseId: genTargetCourseId,
        defaultLanguage: genLang,
      });
      setImportSuccess(
        `Seeded ${res.coursesUpserted} course(s) & ${res.lessonsUpserted} lesson(s) directly to DB!`
      );
      setImportJsonText("");
      await refreshData(false);
      if (res.course?.id) setOpenCourses((prev) => ({ ...prev, [res.course.id]: true }));
      if (res.firstLesson) {
        await startLesson(res.firstLesson, res.course?.language || genLang, "SCRIPTED", false);
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setImporting(false);
    }
  }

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
      // Ignore before mic permission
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

  async function startLesson(lesson, courseLang, nextStage = "SCRIPTED", autoPlay = true) {
    setErrorMsg("");
    setSummary(null);
    setActiveLesson(lesson);
    setActiveCourseLang(courseLang);
    setStage(nextStage);
    localStorage.setItem("prepos_comm_lesson_id", lesson.id);
    localStorage.setItem("prepos_comm_stage", nextStage);

    const chosenVoice =
      lesson.voiceName || (courseLang === "hi" ? "hi-IN-MadhurNeural" : "en-IN-PrabhatNeural");
    setVoiceName(chosenVoice);

    const turnsArr = Array.isArray(lesson.turnsJson) ? lesson.turnsJson : [];
    const userIdxs = turnsArr
      .map((t, idx) => (t.speaker === "user" ? idx : -1))
      .filter((idx) => idx >= 0);

    const data = await commApi.startSession({
      lessonId: lesson.id,
      stage: nextStage,
    });
    setSession(data.session);
    setTurnStates(data.turnStates || {});
    setLessonProgress(data.lessonProgress || null);

    // Jump to first unpassed turn if resuming, otherwise first turn
    const firstUnpassed = userIdxs.find((idx) => !data.turnStates?.[idx]?.passed);
    const initialTurn = firstUnpassed ?? userIdxs[0] ?? 0;
    setTurnIdx(initialTurn);

    if (autoPlay) {
      const partnerTurn =
        initialTurn > 0 && turnsArr[initialTurn - 1]?.speaker === "ai"
          ? turnsArr[initialTurn - 1]
          : null;
      if (partnerTurn) playAiLine(partnerTurn.text, chosenVoice, speechRate);
    }
  }

  async function refreshData(restoreSelection = false) {
    const [cData, pData] = await Promise.all([
      commApi.getCourses(langFilter),
      commApi.getProgress(),
    ]);
    const list = cData.courses || [];
    setCourses(list);
    setProgress(pData);

    // Auto-open first 2 units + whichever unit holds the saved lesson
    const savedLessonId = localStorage.getItem("prepos_comm_lesson_id");
    setOpenCourses((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const init = {};
      list.slice(0, 2).forEach((c) => (init[c.id] = true));
      if (savedLessonId) {
        const owner = list.find((c) => c.lessons?.some((l) => l.id === savedLessonId));
        if (owner) init[owner.id] = true;
      }
      return init;
    });

    if (restoreSelection && !activeLesson && list.length > 0) {
      let pickedLesson = null;
      let pickedLang = "en";
      if (savedLessonId) {
        for (const c of list) {
          const found = c.lessons?.find((l) => l.id === savedLessonId);
          if (found) {
            pickedLesson = found;
            pickedLang = c.language;
            break;
          }
        }
      }
      if (!pickedLesson && list[0]?.lessons?.[0]) {
        pickedLesson = list[0].lessons[0];
        pickedLang = list[0].language;
      }
      if (pickedLesson) {
        const savedStage = localStorage.getItem("prepos_comm_stage") || "SCRIPTED";
        // autoPlay=false on initial page refresh so browser doesn't block audio
        startLesson(pickedLesson, pickedLang, savedStage, false);
      }
    }
  }

  useEffect(() => {
    refreshData(true);
  }, [langFilter]);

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
  const prevAiTurn =
    turnIdx > 0 && turns[turnIdx - 1]?.speaker === "ai" ? turns[turnIdx - 1] : null;
  const currentTurnState = turnStates[turnIdx] || null;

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
        // Fallback if earphone unplugged
      }
    }
    return await navigator.mediaDevices.getUserMedia({ audio: baseConstraints });
  }

  async function startRecording() {
    setErrorMsg("");
    try {
      const stream = await getAudioStream();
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
          const localUrl = URL.createObjectURL(blob);
          setLocalAudioFallback((prev) => ({ ...prev, [turnIdx]: localUrl }));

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

          if (scored.turnStates) setTurnStates(scored.turnStates);
          if (scored.lessonProgress) setLessonProgress(scored.lessonProgress);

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

  function jumpToTurn(targetIdx) {
    setSummary(null);
    setTurnIdx(targetIdx);
    const partnerAi =
      targetIdx > 0 && turns[targetIdx - 1]?.speaker === "ai" ? turns[targetIdx - 1] : null;
    if (partnerAi) playAiLine(partnerAi.text);
  }

  function goPrevTurn() {
    if (currentUserPos > 0) jumpToTurn(userTurnIndices[currentUserPos - 1]);
  }

  async function goNextTurn() {
    if (currentUserPos >= 0 && currentUserPos < userTurnIndices.length - 1) {
      jumpToTurn(userTurnIndices[currentUserPos + 1]);
    } else if (session) {
      const data = await commApi.completeSession(session.id);
      setSummary(data);
      if (data.lessonProgress) setLessonProgress(data.lessonProgress);
      refreshData(false);
    }
  }

  async function handleGenerateCourseOrModule(e) {
    e.preventDefault();
    if (!genTopic.trim() || generating) return;
    setGenerating(true);
    setErrorMsg("");
    try {
      const res = await commApi.generateCourse({
        mode: genMode,
        targetCourseId: genMode === "lesson" ? genTargetCourseId : "",
        topic: genTopic,
        language: genLang,
        focusType: genFocus,
        difficulty: genDiff,
        lessonCount: genLessonCount,
      });
      setGenTopic("");
      setShowGen(false);
      await refreshData(false);
      if (res.course?.id) {
        setOpenCourses((prev) => ({ ...prev, [res.course.id]: true }));
      }
      if (res.firstLesson) {
        await startLesson(res.firstLesson, res.course?.language || genLang, "SCRIPTED", true);
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="space-y-3">
      {/* Top Bar: Language Filter + Stats + AI Course/Module Generator */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-800 bg-gray-900 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            ["ALL", "All Units"],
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
            Pass Mark: <b className="text-emerald-400">{PASS_MARK}%</b>
          </span>
          <span className="text-gray-400">
            Avg Accuracy: <b className="text-emerald-400">{progress?.overall?.avgAccuracy ?? 0}%</b>
          </span>
          <span className="text-gray-400">
            Pace: <b className="text-blue-300">{progress?.overall?.avgWpm ?? 0} WPM</b>
          </span>
          <button
            onClick={() => setShowGen((s) => !s)}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            {showGen ? "✕ Close Builder" : "✨ AI Generate Course / Module"}
          </button>
        </div>
      </div>

      {/* AI Course & Module Builder Panel */}
      {showGen && (
        <form
          onSubmit={handleGenerateCourseOrModule}
          className="space-y-2.5 rounded-xl border border-indigo-500/40 bg-indigo-950/20 p-3.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setGenMode("course")}
                className={`rounded-lg border px-3 py-1 font-semibold ${
                  genMode === "course"
                    ? "border-indigo-400 bg-indigo-600 text-white"
                    : "border-gray-700 text-gray-300"
                }`}
              >
                Full New Course (Multi-Lesson)
              </button>
              <button
                type="button"
                onClick={() => setGenMode("lesson")}
                className={`rounded-lg border px-3 py-1 font-semibold ${
                  genMode === "lesson"
                    ? "border-indigo-400 bg-indigo-600 text-white"
                    : "border-gray-700 text-gray-300"
                }`}
              >
                Add Lesson to Existing Unit
              </button>
              <button
                type="button"
                onClick={() => setGenMode("import")}
                className={`rounded-lg border px-3 py-1 font-semibold ${
                  genMode === "import"
                    ? "border-emerald-400 bg-emerald-600 text-white"
                    : "border-gray-700 text-gray-300"
                }`}
              >
                📥 Import JSON (External AI)
              </button>
            </div>
            <span className="text-[11px] text-indigo-300">
              AI builds alternating dialogues, blanks, focus words &amp; pronunciation tips
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
            <input
              value={genTopic}
              onChange={(e) => setGenTopic(e.target.value)}
              placeholder="e.g., Daily Office English for Slack & Standups / Reinforcement Learning M.Tech Viva / Travel Hindi..."
              className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-xs text-gray-100 md:col-span-4"
            />

            <select
              value={genFocus}
              onChange={(e) => setGenFocus(e.target.value)}
              className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-xs text-gray-100"
            >
              <option value="DAILY_SENTENCES">Daily Use Sentences</option>
              <option value="VOCAB">Vocabulary Builder</option>
              <option value="PRONUNCIATION">Pronunciation Drills</option>
              <option value="INTERVIEW">Interview / Viva Practice</option>
              <option value="DIALOGUE">Humanized Roleplay</option>
            </select>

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

            {(genMode !== "import" && ( genMode === "course" )) ? (
              <select
                value={genLessonCount}
                onChange={(e) => setGenLessonCount(Number(e.target.value))}
                className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-xs text-gray-100"
              >
                <option value={2}>2 Lessons</option>
                <option value={3}>3 Lessons</option>
                <option value={4}>4 Lessons</option>
              </select>
            ) : (
              <select
                value={genTargetCourseId}
                onChange={(e) => setGenTargetCourseId(e.target.value)}
                className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-xs text-gray-100"
              >
                <option value="">Create / Auto-pick Course</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            )}
            {genMode === "import" && (
            <div className="space-y-2.5 border-t border-indigo-500/30 pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyExternalPrompt}
                    className="rounded-lg border border-blue-500/50 bg-blue-600/20 px-3 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-600/30"
                  >
                    {copiedPrompt ? "✓ Prompt Copied!" : "📋 Copy Ready Prompt (for Gemini / GPT / Claude)"}
                  </button>
                  <label className="cursor-pointer rounded-lg border border-gray-700 bg-gray-900 px-3 py-1.5 text-xs text-gray-200 hover:bg-gray-800">
                    📁 Upload .json
                    <input type="file" accept=".json,application/json" onChange={handleJsonFileUpload} className="hidden" />
                  </label>
                </div>

                <select
                  value={genTargetCourseId}
                  onChange={(e) => setGenTargetCourseId(e.target.value)}
                  className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-1.5 text-xs text-gray-100"
                >
                  <option value="">Create New Course(s) from JSON</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      Append Lessons Into: {c.title}
                    </option>
                  ))}
                </select>
              </div>

              <textarea
                rows={7}
                spellCheck={false}
                value={importJsonText}
                onChange={(e) => setImportJsonText(e.target.value)}
                placeholder='Paste JSON from Gemini / ChatGPT / Claude here (supports { "courses": [...] }, { "title": ..., "lessons": [...] }, or single lesson { "title": ..., "turns": [...] })...'
                className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2.5 font-mono text-[11px] text-emerald-200 focus:border-emerald-500 focus:outline-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px]">
                  {jsonPreview?.valid && (
                    <span className="text-emerald-400">
                      ✓ Valid JSON: <b>{jsonPreview.title}</b> ({jsonPreview.courses} course,{" "}
                      {jsonPreview.lessons} lessons, {jsonPreview.turns} turns)
                    </span>
                  )}
                  {jsonPreview?.error && (
                    <span className="text-rose-400">✗ JSON Error: {jsonPreview.error}</span>
                  )}
                  {importSuccess && <span className="ml-2 font-semibold text-emerald-300">{importSuccess}</span>}
                </div>

                <button
                  type="button"
                  onClick={handleImportJson}
                  disabled={importing || !jsonPreview?.valid}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  {importing ? "Seeding to DB..." : "⚡ Seed JSON Directly to PrepOS"}
                </button>
              </div>
            </div>
          )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={generating || !genTopic.trim()}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {generating
                ? "AI Agent Building Course..."
                : genMode === "course"
                ? `Generate ${genLessonCount}-Lesson Course`
                : "Generate & Add Lesson"}
            </button>
          </div>
        </form>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* MAIN 40% / 60% SPLIT */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-10">
        {/* LEFT 40% (4 cols): Duolingo-Style Unit Path / AI Monitor */}
        <aside className="flex h-[75vh] flex-col rounded-xl border border-gray-800 bg-gray-900 p-3 lg:col-span-4">
          <div className="mb-3 flex gap-1.5 border-b border-gray-800 pb-2">
            {[
              ["lessons", "Course Units"],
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
            <div className="flex-1 space-y-3 overflow-y-auto pr-1">
              {courses.map((course) => {
                const isOpen = openCourses[course.id] ?? false;
                const cp = course.courseProgress || {
                  passedLessons: 0,
                  totalLessons: course.lessons?.length || 0,
                  progressPct: 0,
                };
                return (
                  <div
                    key={course.id}
                    className="overflow-hidden rounded-xl border border-gray-800 bg-gray-950"
                  >
                    <button
                      onClick={() =>
                        setOpenCourses((prev) => ({ ...prev, [course.id]: !isOpen }))
                      }
                      className="w-full space-y-1.5 p-3 text-left hover:bg-gray-900"
                    >
                      <div className="flex items-center justify-between gap-2">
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
                        <span className="text-xs text-gray-400">{isOpen ? "▾" : "▸"}</span>
                      </div>

                      <div className="flex items-center gap-2 text-[10px] text-gray-400">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-800">
                          <div
                            className="h-full bg-emerald-500 transition-all"
                            style={{ width: `${cp.progressPct}%` }}
                          />
                        </div>
                        <span className="shrink-0 font-semibold text-emerald-400">
                          {cp.passedLessons}/{cp.totalLessons} passed
                        </span>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="space-y-1.5 border-t border-gray-800 p-2">
                        {(course.lessons || []).map((l) => {
                          const active = activeLesson?.id === l.id;
                          return (
                            <button
                              key={l.id}
                              onClick={() => startLesson(l, course.language, "SCRIPTED", true)}
                              className={`w-full rounded-lg border p-2.5 text-left transition ${
                                active
                                  ? "border-blue-500 bg-blue-600/15"
                                  : l.status === "PASSED"
                                  ? "border-emerald-500/30 bg-emerald-950/10 hover:border-emerald-500/60"
                                  : "border-gray-800 bg-gray-900 hover:border-gray-700"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-gray-100">
                                  {l.title}
                                </span>
                                {statusPill(l.status, l.passedTurns, l.totalTurns)}
                              </div>
                              <p className="mt-1 line-clamp-1 text-[11px] text-gray-400">
                                {l.scenario}
                              </p>
                              <div className="mt-1.5 flex items-center justify-between text-[10px]">
                                <span className="text-blue-300">
                                  Stage: {STAGE_LABELS[l.unlockedStage] || "1. Read & Record"}
                                </span>
                                <span
                                  className={
                                    l.bestAccuracy >= PASS_MARK
                                      ? "font-semibold text-emerald-400"
                                      : "text-gray-500"
                                  }
                                >
                                  {l.bestAccuracy !== null
                                    ? `Best avg ${l.bestAccuracy}%`
                                    : l.difficulty}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {leftTab === "monitor" && (
            <div className="flex-1 space-y-4 overflow-y-auto pr-1 text-xs">
              <div className="space-y-2 rounded-lg border border-gray-800 bg-gray-950 p-3">
                <h4 className="font-semibold text-white">Language Mastery (Pass ≥ {PASS_MARK}%)</h4>
                {[
                  ["en", "Spoken English", "bg-blue-500"],
                  ["hi", "Spoken Hindi", "bg-amber-500"],
                  ["bilingual", "Hinglish Bridge", "bg-purple-500"],
                ].map(([key, label, barColor]) => {
                  const s = progress?.byLanguage?.[key] || {
                    turns: 0,
                    passedTurns: 0,
                    avgAccuracy: 0,
                    avgWpm: 0,
                  };
                  return (
                    <div key={key} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-gray-200">{label}</span>
                        <span className="text-gray-400">
                          {s.avgAccuracy}% · {s.passedTurns}/{s.turns} passed · {s.avgWpm} WPM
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
                    Record a few turns to build your weak-word radar.
                  </p>
                )}
              </div>

              <div className="space-y-2 rounded-lg border border-gray-800 bg-gray-950 p-3">
                <h4 className="font-semibold text-white">Saved Best &amp; Recent Attempts</h4>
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
                        a.passed ? "font-bold text-emerald-400" : "font-bold text-amber-300"
                      }
                    >
                      {a.wordAccuracy}% {a.passed ? "✓" : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* RIGHT 60% (6 cols): Guided Roleplay Dialogue Theatre */}
        <section className="flex h-[75vh] flex-col gap-3 rounded-xl border border-gray-800 bg-gray-900 p-4 lg:col-span-6">
          {activeLesson ? (
            <>
              {/* Header + Lesson Status + Stage & Mic Controls */}
              <div className="space-y-2 border-b border-gray-800 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-white">{activeLesson.title}</h3>
                      {lessonProgress &&
                        statusPill(
                          lessonProgress.status,
                          lessonProgress.passedTurns,
                          lessonProgress.totalTurns
                        )}
                    </div>
                    <p className="text-[11px] text-gray-400">{activeLesson.scenario}</p>
                  </div>

                  {/* Clickable Turn Progress Pills */}
                  <div className="flex flex-wrap items-center gap-1">
                    {userTurnIndices.map((idx, pos) => {
                      const ts = turnStates[idx];
                      const isCur = idx === turnIdx && !summary;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => jumpToTurn(idx)}
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold transition ${
                            isCur
                              ? "border-blue-400 bg-blue-600 text-white"
                              : ts?.passed
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                              : ts?.status === "IN_PROGRESS"
                              ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                              : "border-gray-700 bg-gray-950 text-gray-400"
                          }`}
                        >
                          T{pos + 1} {ts?.passed ? "✓" : ts?.bestAccuracy !== null && ts?.bestAccuracy !== undefined ? `${Math.round(ts.bestAccuracy)}%` : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1">
                    {["SCRIPTED", "CLOZE", "FREE"].map((st) => (
                      <button
                        key={st}
                        onClick={() => startLesson(activeLesson, activeCourseLang, st, true)}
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

                {/* Microphone Device Selector */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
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
                    className="rounded border border-gray-700 px-2 py-1 text-[11px] text-gray-300 hover:bg-gray-800"
                  >
                    ↻ Detect Earphones
                  </button>
                </div>
              </div>

              <audio ref={aiAudioRef} src={aiAudioUrl || undefined} className="hidden" />

              {/* Dialogue Cards & Persisted Best/Latest Recordings */}
              <div className="flex-1 space-y-3 overflow-y-auto pr-1">
                {summary ? (
                  <div
                    className={`space-y-3 rounded-xl border p-5 ${
                      summary.passedLesson
                        ? "border-emerald-500/40 bg-emerald-950/20"
                        : "border-amber-500/40 bg-amber-950/15"
                    }`}
                  >
                    <h4
                      className={`text-base font-bold ${
                        summary.passedLesson ? "text-emerald-300" : "text-amber-300"
                      }`}
                    >
                      {summary.passedLesson
                        ? "✓ Lesson Passed (All Turns ≥ 85%)!"
                        : "◐ Lesson In Progress"}
                    </h4>
                    <div className="grid grid-cols-3 gap-3 text-center">
                      <div className="rounded-lg bg-gray-950 p-3">
                        <div className="text-[11px] text-gray-400">Best Avg Accuracy</div>
                        <div className="text-lg font-bold text-emerald-400">
                          {summary.session.avgAccuracy}%
                        </div>
                      </div>
                      <div className="rounded-lg bg-gray-950 p-3">
                        <div className="text-[11px] text-gray-400">Turns Passed (≥85%)</div>
                        <div className="text-lg font-bold text-blue-300">
                          {summary.lessonProgress?.passedTurns}/{summary.lessonProgress?.totalTurns}
                        </div>
                      </div>
                      <div className="rounded-lg bg-gray-950 p-3">
                        <div className="text-[11px] text-gray-400">Avg Pace</div>
                        <div className="text-lg font-bold text-amber-300">
                          {summary.session.avgWpm} WPM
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
                      {summary.passedLesson && stage === "SCRIPTED" && (
                        <button
                          onClick={() => startLesson(activeLesson, activeCourseLang, "CLOZE", true)}
                          className="rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white"
                        >
                          Start Stage 2 (Fill Blanks) →
                        </button>
                      )}
                      {summary.passedLesson && stage === "CLOZE" && (
                        <button
                          onClick={() => startLesson(activeLesson, activeCourseLang, "FREE", true)}
                          className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white"
                        >
                          Start Stage 3 (Unscripted) →
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    {/* AI Partner Turn */}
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
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-bold text-emerald-300">
                              {activeLesson.userRole} — Turn {currentUserPos + 1} ({STAGE_LABELS[stage]})
                            </span>
                            {currentTurnState && statusPill(currentTurnState.status)}
                          </div>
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
                          <p className="text-sm text-gray-200">
                            Speak naturally without a script! Goal:{" "}
                            <b>{currentUserTurn.clozeHint || currentUserTurn.hinglishHint}</b>
                          </p>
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

                    {/* Persisted Recordings: 1 Card if Latest == Best, else 2 Cards (Best + Latest) */}
                    {currentTurnState?.best && (
                      <div className="space-y-2.5">
                        {currentTurnState.isSame ? (
                          <AttemptCard
                            label="★ Best & Latest Recording"
                            badgeTone="best"
                            record={currentTurnState.best}
                            stage={stage}
                            fallbackLocalUrl={localAudioFallback[turnIdx]}
                          />
                        ) : (
                          <>
                            <AttemptCard
                              label="★ Highest Accuracy (Saved Best)"
                              badgeTone="best"
                              record={currentTurnState.best}
                              stage={stage}
                            />
                            <AttemptCard
                              label="🕒 Last Recording"
                              badgeTone="latest"
                              record={currentTurnState.latest}
                              stage={stage}
                              fallbackLocalUrl={localAudioFallback[turnIdx]}
                            />
                          </>
                        )}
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
                        {currentTurnState?.best ? "● Re-Record Line" : "● Record My Turn"}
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
                      <span className="text-xs text-blue-300">Scoring voice + saving best...</span>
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
              Left panel se koi unit/lesson choose kar, ya upar se AI Course generate kar.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}