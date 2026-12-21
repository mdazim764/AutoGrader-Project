const express = require("express");
const fs = require("fs");
const router = express.Router();
const { generateWithFallback } = require("../services/llm-router");

const PASS_THRESHOLD = 85;

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

async function resolveUserId(req) {
  const prisma = req.app.locals.prisma;
  if (req.user?.id) return req.user.id;
  const u = await prisma.user.findFirst({
    where: { email: "azim@iitp.ac.in" },
  });
  return u?.id;
}

// Preserves Latin letters/digits AND Devanagari letters + matras (\p{M})
function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

// LCS-based word diff for fair English & Hindi pronunciation scoring
function computeSpeechMetrics(expectedText, transcript, durationMs = 0) {
  const exp = tokenize(expectedText);
  const got = tokenize(transcript);
  const m = exp.length;
  const n = got.length;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (exp[i - 1] === got[j - 1]) dp[i][j] = dp[i - 1][j - 1] + 1;
      else dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }

  const matchedExp = new Set();
  let i = m;
  let j = n;
  while (i > 0 && j > 0) {
    if (exp[i - 1] === got[j - 1]) {
      matchedExp.add(i - 1);
      i--;
      j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      i--;
    } else {
      j--;
    }
  }

  const diff = exp.map((w, idx) => ({ word: w, ok: matchedExp.has(idx) }));
  const missedWords = diff.filter((d) => !d.ok).map((d) => d.word);
  const wordAccuracy =
    m === 0 ? 100 : Math.round((matchedExp.size / m) * 1000) / 10;
  const wpm = durationMs >= 1000 ? Math.round(n / (durationMs / 60000)) : 0;

  return { diff, missedWords, wordAccuracy, wpm };
}

function stripJsonFences(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

function formatAttemptRecord(a) {
  if (!a) return null;
  return {
    id: a.id,
    turnIdx: a.turnIdx,
    stage: a.stage,
    expectedText: a.expectedText,
    transcript: a.transcript,
    wordAccuracy: a.wordAccuracy,
    diff: Array.isArray(a.diffJson) ? a.diffJson : [],
    missedWords: Array.isArray(a.missedWordsJson) ? a.missedWordsJson : [],
    wpm: a.wpm || 0,
    pauseCount: a.pauseCount || 0,
    maxPauseMs: a.maxPauseMs || 0,
    audioAssetId: a.audioAssetId || null,
    coachFeedback: a.coachFeedback || "",
    passed: (a.wordAccuracy || 0) >= PASS_THRESHOLD,
    createdAt: a.createdAt,
  };
}

// Compute turn-level Best + Latest map AND lesson-level 85% progress for a given (lesson, stage)
function computeStageState(turnsJson, attempts) {
  const turns = Array.isArray(turnsJson) ? turnsJson : [];
  const userTurnIndices = turns
    .map((t, idx) => (t.speaker === "user" ? idx : -1))
    .filter((idx) => idx >= 0);

  // Group attempts by turnIdx, sorted newest first
  const grouped = {};
  const sorted = [...attempts].sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
  );
  for (const a of sorted) {
    if (!grouped[a.turnIdx]) grouped[a.turnIdx] = [];
    grouped[a.turnIdx].push(a);
  }

  const turnStates = {};
  let passedTurns = 0;
  let attemptedTurns = 0;
  let bestSum = 0;

  for (const idx of userTurnIndices) {
    const list = grouped[idx] || [];
    if (!list.length) {
      turnStates[idx] = {
        turnIdx: idx,
        status: "NOT_STARTED",
        passed: false,
        bestAccuracy: null,
        isSame: true,
        best: null,
        latest: null,
      };
      continue;
    }

    attemptedTurns++;
    const latest = list[0];
    // Highest accuracy; ties keep the newer recording (`>` not `>=`)
    let best = latest;
    for (const item of list) {
      if (item.wordAccuracy > best.wordAccuracy) {
        best = item;
      }
    }

    const passed = best.wordAccuracy >= PASS_THRESHOLD;
    if (passed) passedTurns++;
    bestSum += best.wordAccuracy;

    turnStates[idx] = {
      turnIdx: idx,
      status: passed ? "PASSED" : "IN_PROGRESS",
      passed,
      bestAccuracy: best.wordAccuracy,
      isSame: best.id === latest.id,
      best: formatAttemptRecord(best),
      latest: formatAttemptRecord(latest),
    };
  }

  const totalTurns = userTurnIndices.length;
  const status =
    totalTurns > 0 && passedTurns >= totalTurns
      ? "PASSED"
      : attemptedTurns > 0
        ? "IN_PROGRESS"
        : "NOT_STARTED";
  const avgBest =
    attemptedTurns > 0
      ? Math.round((bestSum / attemptedTurns) * 10) / 10
      : null;

  return {
    turnStates,
    progress: { passedTurns, attemptedTurns, totalTurns, status, avgBest },
  };
}

// Retention Policy:
// - If latest recording has highest (or equal) accuracy -> keep ONLY 1 record (latest/best)
// - If latest recording has lower accuracy -> keep EXACTLY 2 records (best + latest)
// - Delete all older redundant attempts + unused audio files from DB & disk
async function pruneTurnAttempts(prisma, { userId, lessonId, stage, turnIdx }) {
  const all = await prisma.commTurnAttempt.findMany({
    where: {
      turnIdx: Number(turnIdx),
      stage,
      session: { userId, lessonId },
    },
    orderBy: { createdAt: "desc" },
  });

  if (all.length <= 1) return all;

  const latest = all[0];
  let best = latest;
  for (const item of all) {
    if (item.wordAccuracy > best.wordAccuracy) {
      best = item;
    }
  }

  const keepIds = new Set([latest.id, best.id]);
  const keepAudioIds = new Set(
    [latest.audioAssetId, best.audioAssetId].filter(Boolean),
  );

  const toDelete = all.filter((a) => !keepIds.has(a.id));
  if (toDelete.length > 0) {
    await prisma.commTurnAttempt.deleteMany({
      where: { id: { in: toDelete.map((a) => a.id) } },
    });

    // Clean up orphaned audio assets & files on disk
    const orphanAudioIds = [
      ...new Set(
        toDelete
          .map((a) => a.audioAssetId)
          .filter((id) => id && !keepAudioIds.has(id)),
      ),
    ];

    for (const audioId of orphanAudioIds) {
      try {
        const asset = await prisma.audioAsset.findUnique({
          where: { id: audioId },
        });
        if (asset?.storagePath && fs.existsSync(asset.storagePath)) {
          fs.unlinkSync(asset.storagePath);
        }
        if (asset) {
          await prisma.audioAsset
            .delete({ where: { id: audioId } })
            .catch(() => {});
        }
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  return all.filter((a) => keepIds.has(a.id));
}

// 1. GET /api/prep/comm/courses — Courses, lessons & 85% progress tracking
router.get("/courses", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const langFilter =
    req.query.language && req.query.language !== "ALL"
      ? { language: req.query.language }
      : {};

  const courses = await prisma.commCourse.findMany({
    where: langFilter,
    include: {
      lessons: {
        orderBy: [{ isCustom: "asc" }, { order: "asc" }, { createdAt: "desc" }],
        include: {
          sessions: {
            where: { userId },
            include: { attempts: true },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const enriched = courses.map((c) => {
    let passedLessons = 0;
    let inProgressLessons = 0;

    const lessons = c.lessons.map((l) => {
      const allAttempts = (l.sessions || []).flatMap((s) => s.attempts || []);
      const stageProgress = {};
      for (const st of ["SCRIPTED", "CLOZE", "FREE"]) {
        const stAttempts = allAttempts.filter((a) => a.stage === st);
        stageProgress[st] = computeStageState(l.turnsJson, stAttempts).progress;
      }

      const scripted = stageProgress.SCRIPTED;
      const cloze = stageProgress.CLOZE;
      const free = stageProgress.FREE;

      const lessonStatus =
        scripted.status === "PASSED" ||
        cloze.status === "PASSED" ||
        free.status === "PASSED"
          ? "PASSED"
          : scripted.status === "IN_PROGRESS" ||
              cloze.status === "IN_PROGRESS" ||
              free.status === "IN_PROGRESS"
            ? "IN_PROGRESS"
            : "NOT_STARTED";

      if (lessonStatus === "PASSED") passedLessons++;
      else if (lessonStatus === "IN_PROGRESS") inProgressLessons++;

      const unlockedStage =
        cloze.status === "PASSED"
          ? "FREE"
          : scripted.status === "PASSED"
            ? "CLOZE"
            : "SCRIPTED";

      const bestScores = [scripted.avgBest, cloze.avgBest, free.avgBest].filter(
        (x) => x !== null,
      );
      const bestAccuracy = bestScores.length ? Math.max(...bestScores) : null;

      const { sessions, ...rest } = l;
      return {
        ...rest,
        status: lessonStatus,
        bestAccuracy,
        unlockedStage,
        stageProgress,
        passedTurns: scripted.passedTurns,
        totalTurns: scripted.totalTurns,
      };
    });

    const totalLessons = lessons.length;
    const progressPct = totalLessons
      ? Math.round((passedLessons / totalLessons) * 100)
      : 0;

    return {
      ...c,
      isCustomCourse: c.slug.startsWith("custom-course-"),
      lessons,
      courseProgress: {
        passedLessons,
        inProgressLessons,
        totalLessons,
        progressPct,
      },
    };
  });

  res.json({ courses: enriched, passThreshold: PASS_THRESHOLD });
});

// 2. POST /api/prep/comm/courses/generate — AI Agent generates a FULL Course OR adds a Module/Lesson
router.post("/courses/generate", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const {
    mode = "course", // "course" | "lesson"
    targetCourseId = "",
    topic = "",
    language = "en",
    difficulty = "MEDIUM",
    focusType = "DIALOGUE", // "DAILY_SENTENCES" | "VOCAB" | "PRONUNCIATION" | "INTERVIEW" | "DIALOGUE"
    lessonCount = 3,
  } = req.body;

  if (!topic.trim())
    return res
      .status(400)
      .json({ error: "Topic / request prompt is required." });

  const safeLessonCount =
    mode === "lesson" ? 1 : Math.min(5, Math.max(2, Number(lessonCount) || 3));
  const chosenVoice =
    language === "hi" ? "hi-IN-SwaraNeural" : "en-IN-PrabhatNeural";

  const langRule =
    language === "hi"
      ? "Write all dialogue `text` in natural, polite spoken Hindi (Devanagari script). Put Roman-Hindi pronunciation/meaning in `hinglishHint`."
      : language === "bilingual"
        ? "AI speaks Hinglish coaching prompts; user `text` must be crisp natural global English, with `hinglishHint` showing the Hindi thought."
        : "Write natural, humanized spoken English (concise, real-world phrasing). Put helpful Hinglish meaning in `hinglishHint`.";

  const focusRule =
    {
      DAILY_SENTENCES:
        "Focus on high-frequency daily life sentences the user can reuse immediately.",
      VOCAB:
        "Teach 3-4 practical power vocabulary words per lesson inside natural spoken sentences.",
      PRONUNCIATION:
        "Focus on tricky pronunciation, silent letters, rhythm, and syllable stress tips.",
      INTERVIEW:
        "Simulate realistic software engineering placement / M.Tech viva Q&A.",
      DIALOGUE:
        "Create realistic, warm back-and-forth humanized roleplay dialogues.",
    }[focusType] || "Create practical humanized spoken communication practice.";

  const prompt = [
    `You are an expert Duolingo-style spoken communication curriculum designer.`,
    `User request: "${topic.trim()}"`,
    `Mode: ${mode === "course" ? `Full course with ${safeLessonCount} progressive lessons` : "1 focused lesson/module"}`,
    `Difficulty: ${difficulty} | Focus: ${focusType}`,
    focusRule,
    langRule,
    `Each lesson MUST have 6 strictly alternating turns: ai, user, ai, user, ai, user.`,
    `Return ONLY raw valid JSON matching this exact structure (no markdown, no comments):`,
    `{`,
    `  "courseTitle": "Short crisp course title",`,
    `  "level": "e.g. Beginner -> Fluent",`,
    `  "description": "1-sentence course goal",`,
    `  "lessons": [`,
    `    {`,
    `      "title": "1. Short Lesson Title",`,
    `      "scenario": "1-sentence context",`,
    `      "partnerRole": "Role name",`,
    `      "userRole": "You",`,
    `      "turns": [`,
    `        { "speaker": "ai", "text": "...", "hinglishHint": "..." },`,
    `        { "speaker": "user", "text": "...", "hinglishHint": "...", "clozeText": "same line with 2-3 ___ blanks", "clozeHint": "short clue", "focusWords": ["word1", "word2"], "tip": "1-sentence pronunciation/delivery tip" }`,
    `      ]`,
    `    }`,
    `  ]`,
    `}`,
  ].join("\n");

  try {
    const out = await generateWithFallback({
      mode: "voice",
      maxTokens: safeLessonCount > 2 ? 2800 : 1400,
      messages: [
        {
          role: "system",
          content:
            "You design structured spoken English & Hindi courses. Output strict valid JSON only.",
        },
        { role: "user", content: prompt },
      ],
    });

    const parsed = JSON.parse(stripJsonFences(out.content));
    const generatedLessons = Array.isArray(parsed.lessons)
      ? parsed.lessons
      : [];
    if (!generatedLessons.length) throw new Error("AI returned 0 lessons.");

    let course;
    if (mode === "lesson" && targetCourseId) {
      course = await prisma.commCourse.findUnique({
        where: { id: targetCourseId },
        include: { lessons: true },
      });
    }

    if (!course) {
      const courseSlug = `custom-course-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      course = await prisma.commCourse.create({
        data: {
          slug: courseSlug,
          title: `AI Course: ${parsed.courseTitle || topic.slice(0, 45)}`,
          language,
          level: parsed.level || `${difficulty} · AI Generated`,
          description: parsed.description || topic,
        },
        include: { lessons: true },
      });
    }

    const baseOrder = (course.lessons?.length || 0) + 1;
    const createdLessons = [];

    for (let idx = 0; idx < generatedLessons.length; idx++) {
      const l = generatedLessons[idx];
      if (!Array.isArray(l.turns) || l.turns.length < 2) continue;
      const slug = `custom-lesson-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`;
      const created = await prisma.commLesson.create({
        data: {
          slug,
          courseId: course.id,
          order: baseOrder + idx,
          title: l.title || `${baseOrder + idx}. ${topic.slice(0, 36)}`,
          category: focusType,
          difficulty,
          scenario: l.scenario || topic,
          partnerRole:
            l.partnerRole || (language === "hi" ? "एआई कोच" : "AI Coach"),
          userRole: l.userRole || "You",
          voiceName: chosenVoice,
          isCustom: true,
          turnsJson: l.turns,
        },
      });
      createdLessons.push(created);
    }

    if (!createdLessons.length) throw new Error("No valid lessons generated.");
    res.json({
      course,
      lessons: createdLessons,
      firstLesson: createdLessons[0],
    });
  } catch (err) {
    res.status(502).json({ error: `AI generator failed: ${err.message}` });
  }
});

// Backward-compatible single scenario endpoint
router.post("/lessons/generate", async (req, res) => {
  req.body = {
    mode: "lesson",
    topic: req.body.scenario || req.body.topic || "",
    language: req.body.language || "en",
    difficulty: req.body.difficulty || "MEDIUM",
    focusType: "DIALOGUE",
    lessonCount: 1,
  };
  return router.handle(req, res);
});

// 3. POST /api/prep/comm/sessions/start — Reuse/create session AND return persisted Best + Latest turnStates
router.post("/sessions/start", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const { lessonId, stage = "SCRIPTED" } = req.body;

  const lesson = await prisma.commLesson.findUnique({
    where: { id: lessonId },
    include: { course: true },
  });
  if (!lesson) return res.status(404).json({ error: "Lesson not found" });

  let session = await prisma.commSession.findFirst({
    where: { userId, lessonId, stage },
    orderBy: { createdAt: "desc" },
    include: { lesson: { include: { course: true } } },
  });

  if (!session) {
    session = await prisma.commSession.create({
      data: {
        userId,
        lessonId,
        stage,
        currentTurnIdx: 0,
        status: "IN_PROGRESS",
      },
      include: { lesson: { include: { course: true } } },
    });
  }

  // Load persisted Best + Latest attempts for this (user, lesson, stage) so refresh keeps recordings!
  const persistedAttempts = await prisma.commTurnAttempt.findMany({
    where: {
      stage,
      session: { userId, lessonId },
    },
    orderBy: { createdAt: "desc" },
  });

  const { turnStates, progress } = computeStageState(
    lesson.turnsJson,
    persistedAttempts,
  );

  res.json({
    session,
    turnStates,
    lessonProgress: progress,
    passThreshold: PASS_THRESHOLD,
  });
});

// 4. POST /api/prep/comm/sessions/:sessionId/turn — Score turn + enforce Best & Latest retention policy
router.post("/sessions/:sessionId/turn", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const {
    turnIdx,
    expectedText,
    transcript = "",
    durationMs = 0,
    pauseCount = 0,
    maxPauseMs = 0,
    audioAsset,
    stage = "SCRIPTED",
  } = req.body;

  const session = await prisma.commSession.findUnique({
    where: { id: req.params.sessionId },
    include: { lesson: { include: { course: true } } },
  });
  if (!session) return res.status(404).json({ error: "Session not found" });

  // Persist audio metadata with all required schema fields
  let savedAudioAssetId = null;
  if (audioAsset?.storagePath && prisma.audioAsset) {
    try {
      const a = await prisma.audioAsset.create({
        data: {
          userId,
          purpose: "SPEAKING",
          storagePath: audioAsset.storagePath,
          mimeType: audioAsset.mimeType || "audio/webm",
          durationMs: audioAsset.durationMs || durationMs || 0,
          sizeBytes: audioAsset.sizeBytes || 0,
          sha256: audioAsset.sha256 || "unknown",
        },
      });
      savedAudioAssetId = a.id;
    } catch (e) {
      console.error("[AudioAsset create error]", e.message);
      savedAudioAssetId = null;
    }
  }

  const metrics = computeSpeechMetrics(expectedText, transcript, durationMs);
  const langLabel =
    session.lesson.course.language === "hi"
      ? "Hindi"
      : session.lesson.course.language === "bilingual"
        ? "Hinglish-to-English"
        : "English";

  let coachFeedback = "";
  try {
    const prompt =
      stage === "FREE"
        ? `Stage: Unscripted ${langLabel} reply.\nReference intent: "${expectedText}"\nStudent said: "${transcript}"\nPauses >=3.5s: ${pauseCount}, WPM: ${metrics.wpm}.\nGive 2 crisp sentences: what worked well + 1 natural upgraded phrasing.`
        : `Stage: ${stage} (${langLabel} roleplay).\nTarget line: "${expectedText}"\nStudent spoke: "${transcript}"\nAccuracy: ${metrics.wordAccuracy}% (Pass mark: ${PASS_THRESHOLD}%), Missed words: ${metrics.missedWords.join(", ") || "none"}, WPM: ${metrics.wpm}, Pauses >=3.5s: ${pauseCount}.\nGive 2 short encouraging coach sentences: point out exact missed word(s) to retry if any, plus 1 pacing/pronunciation tip.`;

    const out = await generateWithFallback({
      mode: "voice",
      maxTokens: 160,
      messages: [
        {
          role: "system",
          content:
            "You are a warm, practical spoken English & Hindi trainer monitoring pronunciation, pauses, and pacing.",
        },
        { role: "user", content: prompt },
      ],
    });
    coachFeedback = out.content || "";
  } catch {
    coachFeedback = metrics.missedWords.length
      ? `Good effort! Re-try clearly saying: ${metrics.missedWords.slice(0, 4).join(", ")}.`
      : "Clean delivery! Passed above 85% — keep that steady pace.";
  }

  const attempt = await prisma.commTurnAttempt.create({
    data: {
      sessionId: session.id,
      turnIdx: Number(turnIdx),
      stage,
      expectedText,
      transcript,
      wordAccuracy: metrics.wordAccuracy,
      diffJson: metrics.diff,
      missedWordsJson: metrics.missedWords,
      wpm: metrics.wpm,
      pauseCount: Number(pauseCount) || 0,
      maxPauseMs: Number(maxPauseMs) || 0,
      audioAssetId: savedAudioAssetId,
      coachFeedback,
    },
  });

  // Enforce 1-or-2 recording retention rule (Best + Latest only)
  await pruneTurnAttempts(prisma, {
    userId,
    lessonId: session.lessonId,
    stage,
    turnIdx,
  });

  // Recompute updated turnStates + lessonProgress (85% threshold)
  const persistedAttempts = await prisma.commTurnAttempt.findMany({
    where: { stage, session: { userId, lessonId: session.lessonId } },
    orderBy: { createdAt: "desc" },
  });
  const { turnStates, progress } = computeStageState(
    session.lesson.turnsJson,
    persistedAttempts,
  );

  // Sync session status if all turns passed >= 85%
  if (progress.status === "PASSED" && session.status !== "COMPLETED") {
    await prisma.commSession.update({
      where: { id: session.id },
      data: {
        status: "COMPLETED",
        avgAccuracy: progress.avgBest,
        completedAt: new Date(),
      },
    });
  }

  // Mark DailyMission.speakingDone so streak updates
  const dateKey = todayKey();
  await prisma.dailyMission.upsert({
    where: { userId_dateKey: { userId, dateKey } },
    create: { userId, dateKey, speakingDone: true },
    update: { speakingDone: true },
  });

  res.json({
    attempt: formatAttemptRecord(attempt),
    metrics,
    coachFeedback,
    audioAssetId: savedAudioAssetId,
    turnState: turnStates[Number(turnIdx)],
    turnStates,
    lessonProgress: progress,
  });
});

// 5. POST /api/prep/comm/sessions/:sessionId/complete — Finalize & check 85% mastery unlock
router.post("/sessions/:sessionId/complete", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const session = await prisma.commSession.findUnique({
    where: { id: req.params.sessionId },
    include: { lesson: true },
  });
  if (!session) return res.status(404).json({ error: "Session not found" });

  const persistedAttempts = await prisma.commTurnAttempt.findMany({
    where: {
      stage: session.stage,
      session: { userId, lessonId: session.lessonId },
    },
    orderBy: { createdAt: "desc" },
  });
  const { turnStates, progress } = computeStageState(
    session.lesson.turnsJson,
    persistedAttempts,
  );

  const bestList = Object.values(turnStates)
    .map((ts) => ts.best)
    .filter(Boolean);
  const avgAccuracy = progress.avgBest || 0;
  const wpmList = bestList.map((a) => a.wpm).filter((w) => w > 0);
  const avgWpm = wpmList.length
    ? Math.round(wpmList.reduce((s, w) => s + w, 0) / wpmList.length)
    : 0;
  const totalPauses = bestList.reduce((s, a) => s + (a.pauseCount || 0), 0);

  const passedLesson = progress.status === "PASSED";
  const updated = await prisma.commSession.update({
    where: { id: session.id },
    data: {
      status: passedLesson ? "COMPLETED" : "IN_PROGRESS",
      avgAccuracy,
      avgWpm,
      totalPauses,
      completedAt: passedLesson ? new Date() : null,
    },
  });

  let nextRecommendation = `In Progress (${progress.passedTurns}/${progress.totalTurns} turns passed). Re-record turns below ${PASS_THRESHOLD}% to complete this lesson!`;
  if (passedLesson && session.stage === "SCRIPTED") {
    nextRecommendation = `Passed (${avgAccuracy}%)! Stage 2 (Fill Blanks) is now unlocked — try speaking without the full script.`;
  } else if (passedLesson && session.stage === "CLOZE") {
    nextRecommendation = `Passed (${avgAccuracy}%)! Stage 3 (Real Turn) is now unlocked — speak naturally without prompts.`;
  } else if (passedLesson && session.stage === "FREE") {
    nextRecommendation = `Lesson Mastered (${avgAccuracy}%)! Move to the next lesson or generate a custom AI course.`;
  }

  res.json({
    session: updated,
    lessonProgress: progress,
    passedLesson,
    nextRecommendation,
  });
});

// 6. GET /api/prep/comm/progress — AI Agent Monitoring Dashboard stats
router.get("/progress", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);

  const attempts = await prisma.commTurnAttempt.findMany({
    where: { session: { userId } },
    include: {
      session: { include: { lesson: { include: { course: true } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  const byLang = { en: [], hi: [], bilingual: [] };
  const weakFreq = {};
  for (const a of attempts) {
    const lang = a.session?.lesson?.course?.language || "en";
    if (!byLang[lang]) byLang[lang] = [];
    byLang[lang].push(a);
    const missed = Array.isArray(a.missedWordsJson) ? a.missedWordsJson : [];
    for (const w of missed) {
      if (w.length >= 2) weakFreq[w] = (weakFreq[w] || 0) + 1;
    }
  }

  const summarize = (list) => {
    if (!list.length)
      return { turns: 0, passedTurns: 0, avgAccuracy: 0, avgWpm: 0, pauses: 0 };
    const avgAcc =
      Math.round(
        (list.reduce((s, x) => s + x.wordAccuracy, 0) / list.length) * 10,
      ) / 10;
    const validWpm = list.map((x) => x.wpm).filter((w) => w > 0);
    const avgWpm = validWpm.length
      ? Math.round(validWpm.reduce((s, w) => s + w, 0) / validWpm.length)
      : 0;
    const pauses = list.reduce((s, x) => s + x.pauseCount, 0);
    const passedTurns = list.filter(
      (x) => x.wordAccuracy >= PASS_THRESHOLD,
    ).length;
    return {
      turns: list.length,
      passedTurns,
      avgAccuracy: avgAcc,
      avgWpm,
      pauses,
    };
  };

  const weakWords = Object.entries(weakFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([word, count]) => ({ word, count }));

  res.json({
    passThreshold: PASS_THRESHOLD,
    overall: summarize(attempts),
    byLanguage: {
      en: summarize(byLang.en),
      hi: summarize(byLang.hi),
      bilingual: summarize(byLang.bilingual),
    },
    weakWords,
    recentAttempts: attempts.slice(0, 10).map((a) => ({
      id: a.id,
      lessonTitle: a.session.lesson.title,
      language: a.session.lesson.course.language,
      stage: a.stage,
      wordAccuracy: a.wordAccuracy,
      passed: a.wordAccuracy >= PASS_THRESHOLD,
      wpm: a.wpm,
      pauseCount: a.pauseCount,
      createdAt: a.createdAt,
    })),
  });
});

function slugify(str, prefix = "custom") {
  const base = String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function normalizeTurns(rawTurns) {
  if (!Array.isArray(rawTurns)) return [];
  return rawTurns
    .filter(
      (t) =>
        t &&
        (t.speaker === "ai" || t.speaker === "user") &&
        String(t.text || "").trim(),
    )
    .map((t) => ({
      speaker: t.speaker,
      text: String(t.text).trim(),
      ...(t.hinglishHint
        ? { hinglishHint: String(t.hinglishHint).trim() }
        : {}),
      ...(t.clozeText ? { clozeText: String(t.clozeText).trim() } : {}),
      ...(t.clozeHint ? { clozeHint: String(t.clozeHint).trim() } : {}),
      ...(Array.isArray(t.focusWords)
        ? { focusWords: t.focusWords.map(String) }
        : {}),
      ...(t.tip ? { tip: String(t.tip).trim() } : {}),
    }));
}

// 7. POST /api/prep/comm/import-json — Direct Frontend JSON Seeder (Gemini/GPT/Claude output)
router.post("/import-json", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const { rawJson, targetCourseId = "", defaultLanguage = "en" } = req.body;

  let parsed;
  try {
    parsed =
      typeof rawJson === "string"
        ? JSON.parse(stripJsonFences(rawJson))
        : rawJson;
  } catch (err) {
    return res
      .status(400)
      .json({ error: `Invalid JSON syntax: ${err.message}` });
  }

  if (!parsed || typeof parsed !== "object") {
    return res
      .status(400)
      .json({ error: "JSON must be an object or array of lessons." });
  }

  // Normalize all 4 supported input shapes into a list of courses
  let incomingCourses = [];
  if (Array.isArray(parsed.courses)) {
    incomingCourses = parsed.courses;
  } else if (Array.isArray(parsed.lessons)) {
    incomingCourses = [
      {
        slug: parsed.slug,
        title: parsed.courseTitle || parsed.title || "Imported AI Course",
        language: parsed.language || defaultLanguage,
        level: parsed.level || "Custom Imported",
        description: parsed.description || "",
        lessons: parsed.lessons,
      },
    ];
  } else if (Array.isArray(parsed.turns)) {
    incomingCourses = [
      {
        attachToCourseId: targetCourseId || null,
        title: parsed.courseTitle || "Imported AI Lessons",
        language: parsed.language || defaultLanguage,
        level: "Custom Imported",
        description: "",
        lessons: [parsed],
      },
    ];
  } else if (Array.isArray(parsed)) {
    incomingCourses = [
      {
        attachToCourseId: targetCourseId || null,
        title: "Imported AI Course",
        language: defaultLanguage,
        level: "Custom Imported",
        description: "",
        lessons: parsed,
      },
    ];
  } else {
    return res.status(400).json({
      error:
        "Unrecognized JSON shape. Expected { courses: [...] }, { title, lessons: [...] }, or { title, turns: [...] }.",
    });
  }

  let coursesUpserted = 0;
  let lessonsUpserted = 0;
  let firstCourse = null;
  let firstLesson = null;

  try {
    for (const c of incomingCourses) {
      const lang = ["en", "hi", "bilingual"].includes(c.language)
        ? c.language
        : defaultLanguage;
      const defaultVoice =
        lang === "hi" ? "hi-IN-SwaraNeural" : "en-IN-PrabhatNeural";

      let dbCourse = null;
      const attachId =
        c.attachToCourseId ||
        (incomingCourses.length === 1 && targetCourseId
          ? targetCourseId
          : null);

      if (attachId) {
        dbCourse = await prisma.commCourse.findUnique({
          where: { id: attachId },
          include: { lessons: true },
        });
      }

      if (!dbCourse) {
        const courseSlug = c.slug
          ? slugify(c.slug, "course")
          : `custom-course-${slugify(c.title, "unit")}-${Date.now()}`;
        dbCourse = await prisma.commCourse.upsert({
          where: { slug: courseSlug },
          create: {
            slug: courseSlug,
            title: String(c.title || "Imported Course").trim(),
            language: lang,
            level: String(c.level || "AI Imported").trim(),
            description: String(c.description || "").trim(),
          },
          update: {
            title: String(c.title || "Imported Course").trim(),
            language: lang,
            level: String(c.level || "AI Imported").trim(),
            description: String(c.description || "").trim(),
          },
          include: { lessons: true },
        });
        coursesUpserted++;
      }

      if (!firstCourse) firstCourse = dbCourse;

      const rawLessons = Array.isArray(c.lessons) ? c.lessons : [];
      const baseOrder = (dbCourse.lessons?.length || 0) + 1;

      for (let idx = 0; idx < rawLessons.length; idx++) {
        const l = rawLessons[idx];
        const turns = normalizeTurns(l.turns || l.turnsJson);
        if (turns.length < 2 || !turns.some((t) => t.speaker === "user"))
          continue;

        const lessonSlug = l.slug
          ? slugify(l.slug, "lesson")
          : `custom-lesson-${slugify(l.title, "mod")}-${Date.now()}-${idx}`;

        const saved = await prisma.commLesson.upsert({
          where: { slug: lessonSlug },
          create: {
            slug: lessonSlug,
            courseId: dbCourse.id,
            order: Number(l.order) || baseOrder + idx,
            title: String(l.title || `Lesson ${baseOrder + idx}`).trim(),
            category: String(l.category || "CUSTOM").toUpperCase(),
            difficulty: ["EASY", "MEDIUM", "HARD"].includes(
              String(l.difficulty || "").toUpperCase(),
            )
              ? String(l.difficulty).toUpperCase()
              : "MEDIUM",
            scenario: String(
              l.scenario || l.title || "Guided spoken practice",
            ).trim(),
            partnerRole: String(
              l.partnerRole || (lang === "hi" ? "एआई कोच" : "AI Trainer"),
            ).trim(),
            userRole: String(l.userRole || "You").trim(),
            voiceName: l.voiceName || defaultVoice,
            isCustom: true,
            turnsJson: turns,
          },
          update: {
            order: Number(l.order) || baseOrder + idx,
            title: String(l.title || `Lesson ${baseOrder + idx}`).trim(),
            category: String(l.category || "CUSTOM").toUpperCase(),
            difficulty: ["EASY", "MEDIUM", "HARD"].includes(
              String(l.difficulty || "").toUpperCase(),
            )
              ? String(l.difficulty).toUpperCase()
              : "MEDIUM",
            scenario: String(
              l.scenario || l.title || "Guided spoken practice",
            ).trim(),
            partnerRole: String(
              l.partnerRole || (lang === "hi" ? "एआई कोच" : "AI Trainer"),
            ).trim(),
            userRole: String(l.userRole || "You").trim(),
            voiceName: l.voiceName || defaultVoice,
            turnsJson: turns,
          },
        });

        if (!firstLesson) firstLesson = saved;
        lessonsUpserted++;
      }
    }

    if (lessonsUpserted === 0) {
      return res.status(400).json({
        error:
          "No valid lessons found. Each lesson needs a `turns` array with at least one `user` turn.",
      });
    }

    res.json({
      ok: true,
      coursesUpserted,
      lessonsUpserted,
      course: firstCourse,
      firstLesson,
    });
  } catch (err) {
    res.status(500).json({ error: `Import failed: ${err.message}` });
  }
});

module.exports = router;
