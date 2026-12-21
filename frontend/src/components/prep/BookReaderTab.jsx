import { useEffect, useMemo, useRef, useState } from "react";
import { bookApi, prepApi } from "../../api/services";

const VOICE_URL = import.meta.env.VITE_VOICE_WORKER_URL || "http://127.0.0.1:8001";
const PASS_MARK = 85;

const VOICE_OPTIONS = [
  { id: "en-IN-PrabhatNeural", label: "Prabhat (EN-IN Male)" },
  { id: "en-IN-NeerjaNeural", label: "Neerja (EN-IN Female)" },
];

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

function splitIntoSentences(text) {
  const clean = String(text || "").trim();
  if (!clean) return [];
  const raw = clean.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [clean];
  return raw.map((s) => s.trim()).filter(Boolean);
}

function cleanWordKey(w) {
  return String(w || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Map edge-tts WordBoundary timings onto displayed paragraph/sentence words (with weighted fallback)
function alignWordTimings(displayWords, serverTimings, totalDurationMs) {
  const n = displayWords.length;
  if (n === 0) return [];

  if (Array.isArray(serverTimings) && serverTimings.length > 0) {
    const mapped = new Array(n).fill(null);
    let tIdx = 0;

    for (let i = 0; i < n; i++) {
      const target = cleanWordKey(displayWords[i]);
      if (!target) continue;

      // Search a small window ahead for exact/prefix match
      let matchedPos = -1;
      for (let look = tIdx; look < Math.min(serverTimings.length, tIdx + 5); look++) {
        const cand = cleanWordKey(serverTimings[look].text);
        if (!cand) continue;
        if (cand === target || target.startsWith(cand) || cand.startsWith(target)) {
          matchedPos = look;
          break;
        }
      }

      if (matchedPos !== -1) {
        mapped[i] = {
          startMs: serverTimings[matchedPos].startMs,
          endMs: serverTimings[matchedPos].endMs,
        };
        tIdx = matchedPos + 1;
      }
    }

    // Fill any unmapped punctuation/hyphen words by interpolating from neighbors
    const fallbackEnd =
      totalDurationMs > 0
        ? totalDurationMs
        : serverTimings[serverTimings.length - 1]?.endMs || n * 350;
    for (let i = 0; i < n; i++) {
      if (!mapped[i]) {
        const prevEnd = i > 0 && mapped[i - 1] ? mapped[i - 1].endMs : 0;
        let nextStart = fallbackEnd;
        for (let k = i + 1; k < n; k++) {
          if (mapped[k]) {
            nextStart = mapped[k].startMs;
            break;
          }
        }
        mapped[i] = { startMs: prevEnd, endMs: Math.max(prevEnd + 80, nextStart) };
      }
    }
    return mapped;
  }

  // Fallback when WordBoundary is unavailable: character-length weighted timing
  const dur = totalDurationMs > 0 ? totalDurationMs : n * 420;
  const weights = displayWords.map((w) => {
    const base = Math.max(2, cleanWordKey(w).length);
    const pauseBonus = /[.!?]$/.test(w) ? 5 : /[,;:]$/.test(w) ? 2.5 : 0;
    return base + pauseBonus;
  });
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  return weights.map((w) => {
    const slice = (w / totalW) * dur;
    const item = { startMs: cursor, endMs: cursor + slice };
    cursor += slice;
    return item;
  });
}

function formatClock(ms) {
  const sec = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function ReadingAttemptCard({ label, tone, record, onSpeakWord, fallbackLocalUrl }) {
  if (!record) return null;
  const audioSrc = record.audioAssetId
    ? prepApi.getAudioStreamUrl(record.audioAssetId)
    : fallbackLocalUrl || "";

  return (
    <div
      className={`space-y-2.5 rounded-xl border p-3.5 text-xs ${
        tone === "best"
          ? "border-emerald-500/40 bg-emerald-950/15"
          : "border-gray-700 bg-gray-950"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
              tone === "best"
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-blue-500/20 text-blue-200"
            }`}
          >
            {label}
          </span>
          <span
            className={`font-bold ${
              record.accuracyScore >= PASS_MARK ? "text-emerald-400" : "text-amber-300"
            }`}
          >
            {record.accuracyScore}%{" "}
            {record.accuracyScore >= PASS_MARK ? "• Passed ✓" : "• In Progress"}
          </span>
        </div>

        <div className="flex flex-wrap gap-3 text-[11px] text-gray-400">
          <span className="font-semibold text-blue-300">{record.wpm} WPM</span>
          <span>Pauses ≥3.5s: {record.pauseCount}</span>
        </div>
      </div>

      {Array.isArray(record.diff) && record.diff.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] text-gray-400">
            Red words = missed/mispronounced (click any red word to hear correct pronunciation):
          </div>
          <div className="flex max-h-36 flex-wrap gap-1 overflow-y-auto rounded-lg border border-gray-800 bg-gray-900 p-2.5 leading-relaxed">
            {record.diff.map((tok, i) =>
              tok.ok ? (
                <span key={i} className="rounded bg-emerald-500/10 px-1 py-0.5 text-emerald-300">
                  {tok.word}
                </span>
              ) : (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSpeakWord(tok.word)}
                  title={`Click to hear "${tok.word}"`}
                  className="rounded bg-rose-500/20 px-1.5 py-0.5 font-semibold text-rose-300 underline decoration-wavy hover:bg-rose-500/35"
                >
                  {tok.word}
                </button>
              )
            )}
          </div>
        </div>
      )}

      {record.coachFeedback && (
        <div className="rounded-lg border-l-2 border-blue-500 bg-blue-950/30 p-2.5 text-xs leading-relaxed text-blue-100">
          <b>AI Reading Coach:</b> {record.coachFeedback}
        </div>
      )}

      {audioSrc && (
        <audio controls preload="metadata" src={audioSrc} className="h-9 w-full" />
      )}
    </div>
  );
}

export default function BookReaderTab({ onActivityDone }) {
  const [leftTab, setLeftTab] = useState("guide"); // "guide" | "library" | "monitor"
  const [books, setBooks] = useState([]);
  const [analytics, setAnalytics] = useState(null);

  // Active book & paragraph state
  const [activeBook, setActiveBook] = useState(null);
  const [paragraph, setParagraph] = useState(null);
  const [readingState, setReadingState] = useState(null);
  const [jumpInput, setJumpInput] = useState("1");

  // Reading scope: "paragraph" | "sentence"
  const [readMode, setReadMode] = useState("paragraph");
  const [sentenceIdx, setSentenceIdx] = useState(0);

  // Upload PDF panel
  const [showUpload, setShowUpload] = useState(false);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadStartPage, setUploadStartPage] = useState(1);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  // Messages
  const [explaining, setExplaining] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  // Voice & Mic controls
  const [voiceName, setVoiceName] = useState("en-IN-PrabhatNeural");
  const [speechRate, setSpeechRate] = useState("-10%");
  const [mics, setMics] = useState([]);
  const [selectedMicId, setSelectedMicId] = useState(
    () => localStorage.getItem("prepos_mic_id") || ""
  );
  const selectedMicRef = useRef(selectedMicId);
  selectedMicRef.current = selectedMicId;

  // Timed Model Audio Player state (Live Word Highlighter + Pause/Resume/Restart)
  const modelAudioRef = useRef(null);
  const wordAudioRef = useRef(null);
  const rafRef = useRef(null);
  const [modelAudioUrl, setModelAudioUrl] = useState("");
  const [modelCacheKey, setModelCacheKey] = useState("");
  const [rawTimings, setRawTimings] = useState([]);
  const [audioDurationMs, setAudioDurationMs] = useState(0);
  const [audioCurrentMs, setAudioCurrentMs] = useState(0);
  const [modelStatus, setModelStatus] = useState("idle"); // "idle" | "loading" | "playing" | "paused"

  // Recording refs
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const recordStartRef = useRef(0);
  const [recording, setRecording] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [localFallbackUrl, setLocalFallbackUrl] = useState("");

  const sentences = useMemo(() => splitIntoSentences(paragraph?.text || ""), [paragraph?.text]);
  const activeReadText = useMemo(() => {
    if (!paragraph?.text) return "";
    if (readMode === "sentence" && sentences.length > 0) {
      return sentences[Math.min(sentenceIdx, sentences.length - 1)] || paragraph.text;
    }
    return paragraph.text;
  }, [paragraph?.text, readMode, sentences, sentenceIdx]);

  const displayWords = useMemo(
    () => activeReadText.split(/\s+/).filter(Boolean),
    [activeReadText]
  );

  const alignedTimings = useMemo(
    () => alignWordTimings(displayWords, rawTimings, audioDurationMs),
    [displayWords, rawTimings, audioDurationMs]
  );

  const activeWordIdx = useMemo(() => {
    if ((modelStatus !== "playing" && modelStatus !== "paused") || alignedTimings.length === 0) {
      return -1;
    }
    const ms = audioCurrentMs;
    for (let i = 0; i < alignedTimings.length; i++) {
      if (ms >= alignedTimings[i].startMs && ms <= alignedTimings[i].endMs) {
        return i;
      }
    }
    // Keep last started word highlighted between gaps
    let last = -1;
    for (let i = 0; i < alignedTimings.length; i++) {
      if (ms >= alignedTimings[i].startMs) last = i;
      else break;
    }
    return last;
  }, [modelStatus, alignedTimings, audioCurrentMs]);

  function stopModelAudio(clearLoaded = false) {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const el = modelAudioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setAudioCurrentMs(0);
    setModelStatus("idle");
    if (clearLoaded) {
      setModelAudioUrl("");
      setModelCacheKey("");
      setRawTimings([]);
      setAudioDurationMs(0);
    }
  }

  // Stop audio cleanly on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      modelAudioRef.current?.pause();
    };
  }, []);

  // Reset loaded audio when active text, voice, or speed changes
  useEffect(() => {
    stopModelAudio(true);
  }, [activeReadText, voiceName, speechRate]);

  // 60fps highlighter sync loop while playing
  useEffect(() => {
    if (modelStatus !== "playing") {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }
    let active = true;
    const tick = () => {
      if (!active) return;
      const el = modelAudioRef.current;
      if (el && !el.paused) {
        setAudioCurrentMs(el.currentTime * 1000);
        if (el.duration && Number.isFinite(el.duration)) {
          setAudioDurationMs(el.duration * 1000);
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      active = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [modelStatus]);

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

  async function loadAll(initial = false) {
    try {
      const [bRes, aRes] = await Promise.all([bookApi.listBooks(), bookApi.getAnalytics()]);
      const list = bRes.books || [];
      setBooks(list);
      setAnalytics(aRes);

      if (initial && list.length > 0) {
        const savedBookId = localStorage.getItem("prepos_book_id") || "";
        const savedIdx = Number(localStorage.getItem("prepos_book_para_idx") || "0");
        const savedBook = list.find((b) => b.id === savedBookId && b.totalParagraphs > 0);
        if (savedBook && savedIdx > 0) {
          await openParagraph(savedBook.id, Math.min(savedIdx, savedBook.totalParagraphs));
        } else {
          const validBook = list.find((b) => b.totalParagraphs > 0);
          if (validBook) await openDailyPick(validBook.id);
        }
      } else if (initial && list.length === 0) {
        setShowUpload(true);
        setLeftTab("library");
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    }
  }

  useEffect(() => {
    loadAll(true);
  }, []);

  async function openDailyPick(bookId = "") {
    stopModelAudio(true);
    setErrorMsg("");
    setLocalFallbackUrl("");
    setSentenceIdx(0);
    try {
      const data = await bookApi.getDailyPick(bookId);
      if (data.book && data.paragraph) {
        setActiveBook(data.book);
        setParagraph(data.paragraph);
        setReadingState(data.readingState);
        setJumpInput(String(data.paragraph.index));
        localStorage.setItem("prepos_book_id", data.book.id);
        localStorage.setItem("prepos_book_para_idx", String(data.paragraph.index));
      } else {
        setErrorMsg("Is book me koi readable paragraph nahi mila — delete karke dobara upload karein.");
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    }
  }

  async function openParagraph(bookId, index) {
    stopModelAudio(true);
    setErrorMsg("");
    setLocalFallbackUrl("");
    setSentenceIdx(0);
    try {
      const data = await bookApi.getParagraph(bookId, index);
      setActiveBook(data.book);
      setParagraph(data.paragraph);
      setReadingState(data.readingState);
      setJumpInput(String(data.paragraph.index));
      localStorage.setItem("prepos_book_id", data.book.id);
      localStorage.setItem("prepos_book_para_idx", String(data.paragraph.index));
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    }
  }

  async function ensureAndPlayModelAudio(startAtMs = null) {
    if (!activeReadText) return;
    setErrorMsg("");
    const key = `${voiceName}|${speechRate}|${activeReadText}`;

    // Already loaded for this exact text + voice + speed
    if (modelAudioUrl && modelCacheKey === key && modelAudioRef.current) {
      if (startAtMs !== null) {
        modelAudioRef.current.currentTime = startAtMs / 1000;
        setAudioCurrentMs(startAtMs);
      }
      await modelAudioRef.current.play().catch(() => {});
      setModelStatus("playing");
      return;
    }

    setModelStatus("loading");
    try {
      const fd = new FormData();
      fd.append("text", activeReadText);
      fd.append("voice", voiceName);
      fd.append("rate", speechRate);
      const res = await fetch(`${VOICE_URL}/tts-timed`, { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Timed TTS failed");

      const fullUrl = `${VOICE_URL}${data.audioPath}`;
      setRawTimings(Array.isArray(data.timings) ? data.timings : []);
      setModelAudioUrl(fullUrl);
      setModelCacheKey(key);

      setTimeout(async () => {
        const el = modelAudioRef.current;
        if (!el) return;
        el.currentTime = startAtMs !== null ? startAtMs / 1000 : 0;
        try {
          await el.play();
          setModelStatus("playing");
        } catch {
          setModelStatus("paused");
        }
      }, 80);
    } catch (err) {
      setModelStatus("idle");
      setErrorMsg(err.message || "TTS unavailable — check voice_worker.py on port 8001.");
    }
  }

  function togglePauseResume() {
    const el = modelAudioRef.current;
    if (!el || !modelAudioUrl) {
      ensureAndPlayModelAudio(0);
      return;
    }
    if (modelStatus === "playing") {
      el.pause();
      setModelStatus("paused");
    } else {
      el.play().catch(() => {});
      setModelStatus("playing");
    }
  }

  function handleRestartModelAudio() {
    ensureAndPlayModelAudio(0);
  }

  function handleSeekSlider(e) {
    const nextMs = Number(e.target.value) || 0;
    setAudioCurrentMs(nextMs);
    if (modelAudioRef.current) {
      modelAudioRef.current.currentTime = nextMs / 1000;
    }
  }

  // Click any single word in Vocab / Red-Words / idle paragraph to hear pronunciation
  async function speakSingleWord(word) {
    if (!word) return;
    try {
      const fd = new FormData();
      fd.append("text", word);
      fd.append("voice", voiceName);
      fd.append("rate", "-15%");
      const res = await fetch(`${VOICE_URL}/tts`, { method: "POST", body: fd });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (wordAudioRef.current) {
        wordAudioRef.current.src = url;
        wordAudioRef.current.play().catch(() => {});
      }
    } catch {
      // Ignore single-word preview error
    }
  }

  function handleWordClick(idx, word) {
    // If model reading is loaded, jump audio right to this word!
    if (modelAudioUrl && alignedTimings[idx]) {
      ensureAndPlayModelAudio(alignedTimings[idx].startMs);
    } else {
      speakSingleWord(word.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, ""));
    }
  }

  async function handleUploadPdf(e) {
    e.preventDefault();
    if (!uploadFile || uploading) return;
    setUploading(true);
    setErrorMsg("");
    setInfoMsg("Extracting clean paragraphs from PDF (skipping copyright & null bytes)...");

    try {
      const fd = new FormData();
      fd.append("file", uploadFile);
      fd.append("title", uploadTitle.trim());
      fd.append("start_page", String(uploadStartPage || 1));

      const extRes = await fetch(`${VOICE_URL}/books/extract`, { method: "POST", body: fd });
      const extData = await extRes.json();
      if (!extRes.ok) throw new Error(extData.detail || "PDF extraction failed");

      setInfoMsg(`Saving "${extData.title}" (${extData.paragraphCount} paragraphs) to database...`);
      const saved = await bookApi.saveBook({
        title: extData.title,
        filePath: extData.filePath,
        totalPages: extData.totalPages,
        paragraphs: extData.paragraphs,
      });

      setUploadFile(null);
      setUploadTitle("");
      setUploadStartPage(1);
      setShowUpload(false);
      setInfoMsg(`Added "${saved.book.title}" (${saved.paragraphCount} clean paragraphs)!`);
      setTimeout(() => setInfoMsg(""), 3500);

      await loadAll(false);
      await openParagraph(saved.book.id, 1);
      setLeftTab("guide");
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
      setInfoMsg("");
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteBook(bookId, title) {
    if (!window.confirm(`Delete "${title}" and its reading history?`)) return;
    stopModelAudio(true);
    await bookApi.deleteBook(bookId);
    if (activeBook?.id === bookId) {
      setActiveBook(null);
      setParagraph(null);
      setReadingState(null);
    }
    await loadAll(false);
  }

  async function handleExplainHinglish(force = false) {
    if (!paragraph || explaining) return;
    setExplaining(true);
    setErrorMsg("");
    try {
      const res = await bookApi.explainParagraph(paragraph.id, force);
      setParagraph((prev) => (prev ? { ...prev, meta: res.explanation } : prev));
      setLeftTab("guide");
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setExplaining(false);
    }
  }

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
        // Fallback if earphones disconnected
      }
    }
    return await navigator.mediaDevices.getUserMedia({ audio: baseConstraints });
  }

  async function startRecording() {
    if (!paragraph) return;
    // Auto-pause model speaker so mic doesn't record TTS output
    if (modelStatus === "playing") togglePauseResume();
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
        setScoring(true);
        try {
          const blob = new Blob(chunksRef.current, { type: "audio/webm" });
          if (localFallbackUrl) URL.revokeObjectURL(localFallbackUrl);
          setLocalFallbackUrl(URL.createObjectURL(blob));

          const fd = new FormData();
          fd.append("file", blob, "book_reading.webm");
          fd.append("purpose", "reading");
          fd.append("language", "en");

          const sttRes = await fetch(`${VOICE_URL}/stt`, { method: "POST", body: fd });
          if (!sttRes.ok) throw new Error("STT transcription failed");
          const stt = await sttRes.json();

          const scored = await bookApi.submitAttempt(paragraph.id, {
            transcript: stt.transcript || "",
            durationMs: stt.durationMs || localDurationMs,
            pauseCount: stt.pauseCount || 0,
            maxPauseMs: stt.maxPauseMs || 0,
            providerUsed: stt.providerUsed || "groq_whisper",
            audioAsset: stt.audioAsset,
          });

          setReadingState(scored.readingState);
          await loadAll(false);
          if (onActivityDone) onActivityDone();
        } catch (err) {
          setErrorMsg(err?.response?.data?.error || err.message);
        } finally {
          setScoring(false);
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

  const meta = paragraph?.meta || {};
  const totalParas = activeBook?.totalParagraphs || 1;
  const currentIdx = paragraph?.index || 1;

  return (
    <div className="space-y-3">
      {/* Hidden audio elements for timed karaoke playback + single word pronunciation */}
      <audio
        ref={modelAudioRef}
        src={modelAudioUrl || undefined}
        onLoadedMetadata={(e) => {
          if (e.currentTarget.duration && Number.isFinite(e.currentTarget.duration)) {
            setAudioDurationMs(e.currentTarget.duration * 1000);
          }
        }}
        onEnded={() => {
          setModelStatus("idle");
          setAudioCurrentMs(0);
        }}
        className="hidden"
      />
      <audio ref={wordAudioRef} className="hidden" />

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-800 bg-gray-900 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => openDailyPick("")}
            disabled={books.length === 0}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
          >
            ✨ Today&apos;s Daily Paragraph
          </button>
          <button
            onClick={() => setShowUpload((s) => !s)}
            className="rounded-lg border border-indigo-500/50 bg-indigo-600/20 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-600/30"
          >
            {showUpload ? "✕ Close Upload" : "+ Upload E-Book PDF"}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span className="text-gray-400">
            Books: <b className="text-white">{books.length}</b>
          </span>
          <span className="text-gray-400">
            Passed Paras: <b className="text-emerald-400">{analytics?.passedParagraphs ?? 0}</b>
          </span>
          <span className="text-gray-400">
            Avg Accuracy: <b className="text-emerald-400">{analytics?.avgAccuracy ?? 0}%</b>
          </span>
          <span className="text-gray-400">
            Avg Speed: <b className="text-blue-300">{analytics?.avgWpm ?? 0} WPM</b>
          </span>
        </div>
      </div>

      {/* PDF Uploader Panel */}
      {showUpload && (
        <form
          onSubmit={handleUploadPdf}
          className="grid grid-cols-1 gap-2.5 rounded-xl border border-indigo-500/40 bg-indigo-950/20 p-3.5 text-xs md:grid-cols-[1fr_1fr_130px_auto]"
        >
          <input
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              setUploadFile(f);
              if (f && !uploadTitle) {
                setUploadTitle(f.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " "));
              }
            }}
            className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-1.5 text-xs text-gray-200 file:mr-2 file:rounded file:border-0 file:bg-indigo-600 file:px-2.5 file:py-1 file:text-xs file:text-white"
          />
          <input
            value={uploadTitle}
            onChange={(e) => setUploadTitle(e.target.value)}
            placeholder="Book title (e.g., Word Power Made Easy...)"
            className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-xs text-gray-100"
          />
          <input
            type="number"
            min={1}
            value={uploadStartPage}
            onChange={(e) => setUploadStartPage(Number(e.target.value) || 1)}
            title="Start page (skip cover/TOC pages)"
            placeholder="Start page"
            className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-xs text-gray-100"
          />
          <button
            type="submit"
            disabled={!uploadFile || uploading}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            {uploading ? "Extracting..." : "Upload & Chunk PDF"}
          </button>
          <p className="text-[11px] text-indigo-300 md:col-span-4">
            Auto-strips invalid PDF bytes &amp; copyright boilerplate. Tip: Chapter 1 ke page number se start karne ke liye <b>Start page</b> set kar sakte hain.
          </p>
        </form>
      )}

      {infoMsg && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
          {infoMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* MAIN 40% / 60% SPLIT */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-10">
        {/* LEFT 40% (4 cols): Hinglish Guide / Library / Reading Monitor */}
        <aside className="flex h-[75vh] flex-col rounded-xl border border-gray-800 bg-gray-900 p-3 lg:col-span-4">
          <div className="mb-3 flex gap-1.5 border-b border-gray-800 pb-2">
            {[
              ["guide", "Hinglish Guide"],
              ["library", `Library (${books.length})`],
              ["monitor", "Reading Monitor"],
            ].map(([k, label]) => (
              <button
                key={k}
                onClick={() => setLeftTab(k)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  leftTab === k
                    ? "bg-blue-600 text-white"
                    : "text-gray-400 hover:bg-gray-800 hover:text-gray-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {leftTab === "guide" && (
            <div className="flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
              {!paragraph ? (
                <p className="text-gray-500">Upload or select a book to see its Hinglish guide.</p>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-blue-300">
                      AI Hinglish Meaning &amp; Vocab
                    </span>
                    <button
                      onClick={() => handleExplainHinglish(Boolean(meta.hinglishSummary))}
                      disabled={explaining}
                      className="rounded-lg bg-indigo-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {explaining
                        ? "Explaining..."
                        : meta.hinglishSummary
                        ? "↻ Refresh"
                        : "✨ Explain in Hinglish"}
                    </button>
                  </div>

                  {!meta.hinglishSummary ? (
                    <div className="rounded-xl border border-dashed border-gray-700 bg-gray-950 p-4 text-center text-gray-400">
                      <p className="mb-2">
                        Is paragraph ka easy Hinglish meaning, key takeaway, aur difficult words pronunciation dekhne ke liye click karein.
                      </p>
                      <button
                        onClick={() => handleExplainHinglish(false)}
                        disabled={explaining}
                        className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                      >
                        {explaining ? "AI Analyzing..." : "✨ Generate Hinglish Guide"}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-1.5 rounded-xl border border-gray-800 bg-gray-950 p-3">
                        <h4 className="text-[11px] font-bold uppercase text-emerald-300">
                          Hinglish Meaning
                        </h4>
                        <p className="leading-relaxed text-gray-200">{meta.hinglishSummary}</p>
                      </div>

                      {meta.keyTakeaway && (
                        <div className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-950/15 p-3">
                          <h4 className="text-[11px] font-bold uppercase text-amber-300">
                            Key Takeaway
                          </h4>
                          <p className="text-amber-100">{meta.keyTakeaway}</p>
                        </div>
                      )}

                      {meta.readingTip && (
                        <div className="rounded-lg border border-blue-500/30 bg-blue-950/20 p-2.5 text-[11px] text-blue-200">
                          <b>Voice Tip:</b> {meta.readingTip}
                        </div>
                      )}

                      {Array.isArray(meta.difficultWords) && meta.difficultWords.length > 0 && (
                        <div className="space-y-2">
                          <h4 className="text-[11px] font-bold uppercase text-gray-400">
                            Difficult Words &amp; Pronunciation
                          </h4>
                          {meta.difficultWords.map((w, idx) => (
                            <div
                              key={idx}
                              className="rounded-lg border border-gray-800 bg-gray-950 p-2.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <span className="font-bold text-white">{w.word}</span>{" "}
                                  <span className="text-[11px] text-indigo-300">
                                    ({w.pronunciation})
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => speakSingleWord(w.word)}
                                  className="rounded border border-gray-700 px-2 py-0.5 text-[10px] text-blue-300 hover:bg-gray-800"
                                >
                                  🔊 Hear
                                </button>
                              </div>
                              <p className="mt-1 text-[11px] text-gray-300">{w.hinglishMeaning}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {leftTab === "library" && (
            <div className="flex-1 space-y-2.5 overflow-y-auto pr-1 text-xs">
              {books.length === 0 ? (
                <p className="text-gray-500">
                  Abhi koi book uploaded nahi hai. Upar <b>+ Upload E-Book PDF</b> se apni PDFs add karein.
                </p>
              ) : (
                books.map((b) => {
                  const isActive = activeBook?.id === b.id;
                  return (
                    <div
                      key={b.id}
                      className={`space-y-2 rounded-xl border p-3 transition ${
                        isActive
                          ? "border-blue-500 bg-blue-600/15"
                          : "border-gray-800 bg-gray-950 hover:border-gray-700"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          onClick={() => openParagraph(b.id, b.nextUnreadIndex || 1)}
                          className="flex-1 text-left"
                        >
                          <div className="font-bold text-white">{b.title}</div>
                          <div className="mt-0.5 text-[11px] text-gray-400">
                            {b.totalPages ? `${b.totalPages} pages · ` : ""}
                            {b.totalParagraphs} paragraphs · Next: #{b.nextUnreadIndex}
                          </div>
                        </button>
                        <button
                          onClick={() => handleDeleteBook(b.id, b.title)}
                          title="Delete book"
                          className="rounded border border-gray-800 px-2 py-0.5 text-[10px] text-gray-500 hover:border-rose-500 hover:text-rose-300"
                        >
                          🗑
                        </button>
                      </div>

                      <div className="flex items-center gap-2 text-[10px]">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-800">
                          <div
                            className="h-full bg-emerald-500"
                            style={{ width: `${b.progressPct}%` }}
                          />
                        </div>
                        <span className="font-semibold text-emerald-400">
                          {b.passedCount}/{b.totalParagraphs} passed ({b.progressPct}%)
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {leftTab === "monitor" && (
            <div className="flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-gray-800 bg-gray-950 p-3">
                  <div className="text-[10px] text-gray-400">Avg Reading Speed</div>
                  <div className="text-lg font-bold text-blue-300">{analytics?.avgWpm ?? 0} WPM</div>
                  <div className="text-[10px] text-gray-500">Target: 120–150 WPM</div>
                </div>
                <div className="rounded-lg border border-gray-800 bg-gray-950 p-3">
                  <div className="text-[10px] text-gray-400">Avg Clarity</div>
                  <div className="text-lg font-bold text-emerald-400">
                    {analytics?.avgAccuracy ?? 0}%
                  </div>
                  <div className="text-[10px] text-gray-500">Pass mark: {PASS_MARK}%</div>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-gray-800 bg-gray-950 p-3">
                <h4 className="font-semibold text-white">Weak Words to Drill (Click to Hear)</h4>
                {analytics?.weakWords?.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {analytics.weakWords.map((w) => (
                      <button
                        key={w.word}
                        type="button"
                        onClick={() => speakSingleWord(w.word)}
                        className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-200 hover:bg-rose-500/25"
                      >
                        🔊 {w.word} ×{w.count}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-gray-500">
                    Record your first book paragraph to populate pronunciation insights.
                  </p>
                )}
              </div>

              <div className="space-y-2 rounded-lg border border-gray-800 bg-gray-950 p-3">
                <h4 className="font-semibold text-white">Recent Reading Sessions</h4>
                {(analytics?.recent || []).map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between border-b border-gray-800/70 pb-1.5 text-[11px]"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="truncate text-gray-200">
                        {r.bookTitle} · Para #{r.paragraphIndex}
                      </p>
                      <span className="text-gray-500">{r.wpm} WPM</span>
                    </div>
                    <span
                      className={
                        r.passed ? "font-bold text-emerald-400" : "font-bold text-amber-300"
                      }
                    >
                      {r.accuracyScore}% {r.passed ? "✓" : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* RIGHT 60% (6 cols): Live Karaoke Reading & Pronunciation Studio */}
        <section className="flex h-[75vh] flex-col gap-3 rounded-xl border border-gray-800 bg-gray-900 p-4 lg:col-span-6">
          {paragraph ? (
            <>
              {/* Studio Header */}
              <div className="space-y-2 border-b border-gray-800 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-white">{activeBook?.title}</h3>
                      {readingState?.passed ? (
                        <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                          ✓ Passed
                        </span>
                      ) : readingState?.status === "IN_PROGRESS" ? (
                        <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                          ◐ In Progress
                        </span>
                      ) : (
                        <span className="rounded border border-gray-700 bg-gray-800 px-2 py-0.5 text-[10px] text-gray-400">
                          Unread
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-gray-400">
                      Page {meta.page || 1} · Paragraph {currentIdx} of {totalParas} ·{" "}
                      {meta.wordCount || displayWords.length} words
                    </p>
                  </div>

                  {/* Jump to Paragraph */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const target = Math.max(1, Math.min(totalParas, Number(jumpInput) || 1));
                      openParagraph(activeBook.id, target);
                    }}
                    className="flex items-center gap-1 text-xs"
                  >
                    <span className="text-[11px] text-gray-400">Para #</span>
                    <input
                      type="number"
                      min={1}
                      max={totalParas}
                      value={jumpInput}
                      onChange={(e) => setJumpInput(e.target.value)}
                      className="w-16 rounded border border-gray-700 bg-gray-950 px-2 py-1 text-xs text-gray-100"
                    />
                    <button
                      type="submit"
                      className="rounded border border-gray-700 px-2 py-1 text-[11px] text-gray-200 hover:bg-gray-800"
                    >
                      Go
                    </button>
                  </form>
                </div>

                {/* Reading Scope Toggle (Full vs Sentence-by-Sentence) + Voice & Mic */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex overflow-hidden rounded border border-gray-700">
                      <button
                        type="button"
                        onClick={() => setReadMode("paragraph")}
                        className={`px-2 py-1 font-medium ${
                          readMode === "paragraph"
                            ? "bg-blue-600 text-white"
                            : "bg-gray-950 text-gray-400 hover:bg-gray-800"
                        }`}
                      >
                        Full Paragraph
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReadMode("sentence");
                          setSentenceIdx(0);
                        }}
                        className={`px-2 py-1 font-medium ${
                          readMode === "sentence"
                            ? "bg-blue-600 text-white"
                            : "bg-gray-950 text-gray-400 hover:bg-gray-800"
                        }`}
                      >
                        Sentence ({sentences.length})
                      </button>
                    </div>

                    <select
                      value={voiceName}
                      onChange={(e) => setVoiceName(e.target.value)}
                      className="rounded border border-gray-700 bg-gray-950 px-2 py-1 text-gray-200"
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
                      className="rounded border border-gray-700 bg-gray-950 px-2 py-1 text-gray-200"
                    >
                      <option value="-20%">0.8× Slow</option>
                      <option value="-10%">0.9× Clear</option>
                      <option value="+0%">1.0× Natural</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-gray-400">🎙️</span>
                    <select
                      value={selectedMicId}
                      onChange={(e) => {
                        setSelectedMicId(e.target.value);
                        localStorage.setItem("prepos_mic_id", e.target.value);
                      }}
                      className="max-w-[180px] truncate rounded border border-gray-700 bg-gray-950 px-2 py-1 text-gray-200"
                    >
                      {mics.length === 0 ? (
                        <option value="">System Default Mic</option>
                      ) : (
                        mics.map((m, i) => (
                          <option key={m.deviceId || i} value={m.deviceId}>
                            {m.label || `Mic ${i + 1}`}
                          </option>
                        ))
                      )}
                    </select>
                    <button
                      type="button"
                      onClick={() => refreshMics(true)}
                      title="Detect earphones"
                      className="rounded border border-gray-700 px-2 py-1 text-gray-300 hover:bg-gray-800"
                    >
                      ↻
                    </button>
                  </div>
                </div>

                {/* Model Reading Audio Player Bar (Play / Pause / Restart / Stop + Progress Scrubber) */}
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/15 px-3 py-2 text-[11px]">
                  <button
                    type="button"
                    onClick={togglePauseResume}
                    disabled={modelStatus === "loading"}
                    className="rounded-md bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {modelStatus === "loading"
                      ? "Loading..."
                      : modelStatus === "playing"
                      ? "⏸ Pause"
                      : modelStatus === "paused"
                      ? "▶ Resume"
                      : "🎧 Listen Model Reading"}
                  </button>

                  {(modelStatus === "playing" || modelStatus === "paused" || modelAudioUrl) && (
                    <>
                      <button
                        type="button"
                        onClick={handleRestartModelAudio}
                        className="rounded border border-gray-700 bg-gray-950 px-2.5 py-1 text-gray-200 hover:bg-gray-800"
                      >
                        ↺ Restart
                      </button>
                      <button
                        type="button"
                        onClick={() => stopModelAudio(false)}
                        className="rounded border border-gray-700 bg-gray-950 px-2.5 py-1 text-gray-300 hover:bg-gray-800"
                      >
                        ■ Stop
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(100, Math.round(audioDurationMs))}
                        value={Math.round(audioCurrentMs)}
                        onChange={handleSeekSlider}
                        className="h-1.5 flex-1 cursor-pointer accent-emerald-500"
                      />
                      <span className="shrink-0 font-mono text-[10px] text-gray-300">
                        {formatClock(audioCurrentMs)} / {formatClock(audioDurationMs)}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Scrollable Live-Highlighted Reading Card + Best/Latest Recordings */}
              <div className="flex-1 space-y-3 overflow-y-auto pr-1">
                <div className="space-y-2.5 rounded-xl border border-blue-500/30 bg-gray-950 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold uppercase tracking-wide text-blue-300">
                      {readMode === "sentence"
                        ? `Sentence ${sentenceIdx + 1} of ${sentences.length}`
                        : "Read Aloud Clearly"}{" "}
                      <span className="font-normal normal-case text-gray-500">
                        (click any word to {modelAudioUrl ? "jump audio here" : "hear it"})
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleExplainHinglish(false)}
                      disabled={explaining}
                      className="text-indigo-300 underline hover:text-indigo-200"
                    >
                      {explaining ? "Loading..." : "Explain in Hinglish →"}
                    </button>
                  </div>

                  {/* Interactive Word-by-Word Highlighted Text */}
                  <p className="flex flex-wrap gap-x-1.5 gap-y-1 text-base leading-8 tracking-wide text-gray-100">
                    {displayWords.map((word, idx) => {
                      const isCurrent = idx === activeWordIdx;
                      const isSpoken = activeWordIdx >= 0 && idx < activeWordIdx;
                      return (
                        <span
                          key={idx}
                          onClick={() => handleWordClick(idx, word)}
                          className={`cursor-pointer rounded px-1 transition-colors duration-75 ${
                            isCurrent
                              ? "bg-amber-400 font-bold text-black shadow-sm shadow-amber-400/50"
                              : isSpoken
                              ? "text-emerald-300"
                              : "text-gray-100 hover:bg-gray-800"
                          }`}
                        >
                          {word}
                        </span>
                      );
                    })}
                  </p>

                  {/* Sentence Navigation Controls when in Sentence-by-Sentence Mode */}
                  {readMode === "sentence" && sentences.length > 1 && (
                    <div className="flex items-center justify-between border-t border-gray-800 pt-2.5 text-xs">
                      <button
                        type="button"
                        disabled={sentenceIdx <= 0}
                        onClick={() => setSentenceIdx((i) => Math.max(0, i - 1))}
                        className="rounded border border-gray-700 px-2.5 py-1 text-gray-300 hover:bg-gray-800 disabled:opacity-40"
                      >
                        ← Prev Sentence
                      </button>
                      <span className="text-[11px] text-gray-400">
                        Shadow 1 sentence at a time, then switch to Full Paragraph to record &amp; pass!
                      </span>
                      <button
                        type="button"
                        disabled={sentenceIdx >= sentences.length - 1}
                        onClick={() => setSentenceIdx((i) => Math.min(sentences.length - 1, i + 1))}
                        className="rounded border border-gray-700 px-2.5 py-1 text-gray-300 hover:bg-gray-800 disabled:opacity-40"
                      >
                        Next Sentence →
                      </button>
                    </div>
                  )}
                </div>

                {/* Persisted Best & Latest Recording Cards */}
                {readingState?.best && (
                  <div className="space-y-2.5">
                    {readingState.isSame ? (
                      <ReadingAttemptCard
                        label="★ Best & Latest Recording"
                        tone="best"
                        record={readingState.best}
                        onSpeakWord={(w) => speakSingleWord(w)}
                        fallbackLocalUrl={localFallbackUrl}
                      />
                    ) : (
                      <>
                        <ReadingAttemptCard
                          label="★ Highest Accuracy (Saved Best)"
                          tone="best"
                          record={readingState.best}
                          onSpeakWord={(w) => speakSingleWord(w)}
                        />
                        <ReadingAttemptCard
                          label="🕒 Last Recording"
                          tone="latest"
                          record={readingState.latest}
                          onSpeakWord={(w) => speakSingleWord(w)}
                          fallbackLocalUrl={localFallbackUrl}
                        />
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Bottom Record & Navigation Dock */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-800 pt-3">
                <div className="flex items-center gap-2">
                  {!recording ? (
                    <button
                      onClick={startRecording}
                      disabled={scoring}
                      className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                    >
                      {readingState?.best ? "● Re-Record Paragraph" : "● Record Reading"}
                    </button>
                  ) : (
                    <button
                      onClick={stopRecording}
                      className="animate-pulse rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-black"
                    >
                      ■ Stop &amp; Analyze
                    </button>
                  )}
                  {scoring && (
                    <span className="text-xs text-blue-300">
                      Analyzing pronunciation &amp; WPM...
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => openParagraph(activeBook.id, currentIdx - 1)}
                    disabled={currentIdx <= 1 || recording || scoring}
                    className="rounded-lg border border-gray-700 px-3.5 py-2 text-xs font-semibold text-gray-200 hover:bg-gray-800 disabled:opacity-40"
                  >
                    ← Previous
                  </button>
                  <button
                    onClick={() => openParagraph(activeBook.id, currentIdx + 1)}
                    disabled={currentIdx >= totalParas || recording || scoring}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
                  >
                    Next Paragraph →
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm text-gray-400">
              <p>Apni koi bhi e-book PDF upload karein (Wings of Fire, Word Power Made Easy, How to Win Friends, Attitude Is Everything).</p>
              <button
                onClick={() => setShowUpload(true)}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                + Upload Your First Book PDF
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}