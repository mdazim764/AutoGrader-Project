const express = require("express");
const router = express.Router();
const { generateWithFallback } = require("../services/llm-router");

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

  // Backtrack matched expected indices
  const matchedExp = new Set();
  let i = m,
    j = n;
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
  return String(raw || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

// 1. GET /api/prep/comm/courses — Courses, lessons & user mastery badges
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
            where: { userId, status: "COMPLETED" },
            orderBy: { completedAt: "desc" },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const enriched = courses.map((c) => ({
    ...c,
    lessons: c.lessons.map((l) => {
      const done = l.sessions || [];
      const bestAcc = done.length
        ? Math.max(...done.map((s) => s.avgAccuracy || 0))
        : null;
      const unlockedStage = done.some(
        (s) => s.stage === "CLOZE" && (s.avgAccuracy || 0) >= 75,
      )
        ? "FREE"
        : done.some((s) => s.stage === "SCRIPTED" && (s.avgAccuracy || 0) >= 80)
          ? "CLOZE"
          : "SCRIPTED";
      const { sessions, ...rest } = l;
      return {
        ...rest,
        completedCount: done.length,
        bestAccuracy: bestAcc,
        unlockedStage,
      };
    }),
  }));

  res.json({ courses: enriched });
});

// 2. POST /api/prep/comm/lessons/generate — AI Custom Conversation Generator
router.post("/lessons/generate", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const {
    scenario = "",
    language = "en",
    difficulty = "MEDIUM",
    partnerRole = "",
    voiceName = "",
  } = req.body;

  if (!scenario.trim())
    return res.status(400).json({ error: "Scenario is required." });

  const targetSlug =
    language === "hi"
      ? "spoken-hindi-professional-and-social"
      : language === "bilingual"
        ? "hinglish-to-english-bridge"
        : "spoken-english-core-to-interview";

  let course = await prisma.commCourse.findUnique({
    where: { slug: targetSlug },
  });
  if (!course) {
    course = await prisma.commCourse.findFirst();
  }

  const chosenVoice =
    voiceName ||
    (language === "hi" ? "hi-IN-SwaraNeural" : "en-IN-PrabhatNeural");

  const langRule =
    language === "hi"
      ? "Write dialogue `text` in natural, polite spoken Hindi (Devanagari script). Put Roman-Hindi pronunciation/meaning in `hinglishHint`."
      : language === "bilingual"
        ? "AI speaks Hinglish prompt coaching; user line `text` must be crisp natural English, with `hinglishHint` showing the Hindi thought."
        : "Write natural, humanized Indian/global spoken English (not robotic textbook phrasing). Put natural Hinglish meaning in `hinglishHint`.";

  const prompt = [
    `Generate a realistic 6-turn roleplay dialogue (strictly alternating: ai, user, ai, user, ai, user).`,
    `Scenario: ${scenario}`,
    `Difficulty: ${difficulty}`,
    `Partner role: ${partnerRole || (language === "hi" ? "वरिष्ठ सहकर्मी" : "Hiring Manager / Peer")}`,
    langRule,
    `Return ONLY raw valid JSON (no markdown, no explanation) matching this exact shape:`,
    `{`,
    `  "title": "Short title",`,
    `  "partnerRole": "Role name",`,
    `  "userRole": "You",`,
    `  "turns": [`,
    `    { "speaker": "ai", "text": "...", "hinglishHint": "..." },`,
    `    { "speaker": "user", "text": "...", "hinglishHint": "...", "clozeText": "same line with 2-3 ___ blanks", "clozeHint": "short clue", "focusWords": ["word1", "word2"], "tip": "1-sentence pronunciation/delivery tip" }`,
    `  ]`,
    `}`,
  ].join("\n");

  try {
    const out = await generateWithFallback({
      mode: "voice",
      maxTokens: 1100,
      messages: [
        {
          role: "system",
          content:
            "You are a humanized spoken English & Hindi dialogue scriptwriter. Return strict JSON only.",
        },
        { role: "user", content: prompt },
      ],
    });
    const parsed = JSON.parse(stripJsonFences(out.content));
    if (!Array.isArray(parsed.turns) || parsed.turns.length < 2) {
      throw new Error("Generated script had too few turns.");
    }

    const slug = `custom-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const lesson = await prisma.commLesson.create({
      data: {
        slug,
        courseId: course.id,
        order: 99,
        title: `Custom: ${parsed.title || scenario.slice(0, 40)}`,
        category: "CUSTOM",
        difficulty,
        scenario,
        partnerRole: parsed.partnerRole || partnerRole || "AI Partner",
        userRole: parsed.userRole || "You",
        voiceName: chosenVoice,
        isCustom: true,
        turnsJson: parsed.turns,
      },
    });

    res.json({ lesson });
  } catch (err) {
    res
      .status(502)
      .json({ error: `Failed to generate scenario: ${err.message}` });
  }
});

// 3. POST /api/prep/comm/sessions/start
router.post("/sessions/start", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const { lessonId, stage = "SCRIPTED" } = req.body;

  const session = await prisma.commSession.create({
    data: { userId, lessonId, stage, currentTurnIdx: 0, status: "IN_PROGRESS" },
    include: { lesson: { include: { course: true } } },
  });

  res.json({ session });
});

// 4. POST /api/prep/comm/sessions/:sessionId/turn — Score user's spoken line + AI coach feedback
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

  // Persist audio metadata if FastAPI saved a file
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
    } catch {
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
        ? `Stage: Unscripted ${langLabel} reply.\nReference intent: "${expectedText}"\nStudent said: "${transcript}"\nPauses >=3.5s: ${pauseCount}, WPM: ${metrics.wpm}.\nGive 2 crisp bullets: (1) What worked well (2) One natural upgraded way to say it.`
        : `Stage: ${stage} (${langLabel} reading/roleplay).\nTarget line: "${expectedText}"\nStudent spoke: "${transcript}"\nAccuracy: ${metrics.wordAccuracy}%, Missed words: ${metrics.missedWords.join(", ") || "none"}, WPM: ${metrics.wpm}, Pauses >=3.5s: ${pauseCount}.\nGive 2 short encouraging coach sentences: mention exact missed word(s) to retry if any, plus 1 pacing/tone tip.`;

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
      : "Clean delivery! Keep that steady pace on the next turn.";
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

  // Update DailyMission.speakingDone so streak counts this practice!
  const dateKey = todayKey();
  await prisma.dailyMission.upsert({
    where: { userId_dateKey: { userId, dateKey } },
    create: { userId, dateKey, speakingDone: true },
    update: { speakingDone: true },
  });

  res.json({
    attempt,
    metrics,
    coachFeedback,
    audioAssetId: savedAudioAssetId,
  });
});

// 5. POST /api/prep/comm/sessions/:sessionId/complete — Aggregate session & mastery unlock
router.post("/sessions/:sessionId/complete", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const session = await prisma.commSession.findUnique({
    where: { id: req.params.sessionId },
    include: { attempts: true },
  });
  if (!session) return res.status(404).json({ error: "Session not found" });

  const attempts = session.attempts || [];
  const avgAccuracy = attempts.length
    ? Math.round(
        (attempts.reduce((s, a) => s + a.wordAccuracy, 0) / attempts.length) *
          10,
      ) / 10
    : 0;
  const wpmList = attempts.map((a) => a.wpm).filter((w) => w > 0);
  const avgWpm = wpmList.length
    ? Math.round(wpmList.reduce((s, w) => s + w, 0) / wpmList.length)
    : 0;
  const totalPauses = attempts.reduce((s, a) => s + a.pauseCount, 0);

  const updated = await prisma.commSession.update({
    where: { id: session.id },
    data: {
      status: "COMPLETED",
      avgAccuracy,
      avgWpm,
      totalPauses,
      completedAt: new Date(),
    },
  });

  let nextRecommendation = "Repeat Stage 1 once more to hit 80%+ clarity.";
  if (session.stage === "SCRIPTED" && avgAccuracy >= 80) {
    nextRecommendation =
      "Unlocked Stage 2 (Fill Blanks)! Try it without reading the full line.";
  } else if (session.stage === "CLOZE" && avgAccuracy >= 75) {
    nextRecommendation =
      "Unlocked Stage 3 (Real Turn)! Ready to speak without a script.";
  } else if (session.stage === "FREE") {
    nextRecommendation =
      "Lesson mastered! Move to the next lesson or generate a harder custom scenario.";
  }

  res.json({ session: updated, nextRecommendation });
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
    take: 150,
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
    if (!list.length) return { turns: 0, avgAccuracy: 0, avgWpm: 0, pauses: 0 };
    const avgAcc =
      Math.round(
        (list.reduce((s, x) => s + x.wordAccuracy, 0) / list.length) * 10,
      ) / 10;
    const validWpm = list.map((x) => x.wpm).filter((w) => w > 0);
    const avgWpm = validWpm.length
      ? Math.round(validWpm.reduce((s, w) => s + w, 0) / validWpm.length)
      : 0;
    const pauses = list.reduce((s, x) => s + x.pauseCount, 0);
    return { turns: list.length, avgAccuracy: avgAcc, avgWpm, pauses };
  };

  const weakWords = Object.entries(weakFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([word, count]) => ({ word, count }));

  res.json({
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
      wpm: a.wpm,
      pauseCount: a.pauseCount,
      createdAt: a.createdAt,
    })),
  });
});

module.exports = router;
