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

async function markReadingProgress(prisma, userId) {
  const dateKey = todayKey();
  await prisma.dailyMission.upsert({
    where: { userId_dateKey: { userId, dateKey } },
    create: { userId, dateKey, readingDone: true },
    update: { readingDone: true },
  });

  const streak = await prisma.streakState.upsert({
    where: { userId },
    create: {
      userId,
      currentStreak: 1,
      bestStreak: 1,
      lastActiveDate: dateKey,
    },
    update: {},
  });

  if (streak.lastActiveDate !== dateKey) {
    const yesterday = new Date(Date.now() - 86400000)
      .toISOString()
      .slice(0, 10);
    const nextStreak =
      streak.lastActiveDate === yesterday ? streak.currentStreak + 1 : 1;
    await prisma.streakState.update({
      where: { userId },
      data: {
        currentStreak: nextStreak,
        bestStreak: Math.max(streak.bestStreak, nextStreak),
        lastActiveDate: dateKey,
      },
    });
  }
}

function sanitizeUtf8(str) {
  return String(str || "")
    .replace(/\u0000/g, "")
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

function computeReadingMetrics(
  expectedText,
  transcript,
  durationMs = 0,
  pauseCount = 0,
) {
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

  const diff = exp.map((word, idx) => ({ word, ok: matchedExp.has(idx) }));
  const missedWords = [
    ...new Set(diff.filter((d) => !d.ok).map((d) => d.word)),
  ];
  const accuracyScore =
    m === 0 ? 100 : Math.round((matchedExp.size / m) * 1000) / 10;
  const wpm = durationMs >= 1000 ? Math.round(n / (durationMs / 60000)) : 0;
  const prosodyScore = Math.max(
    0,
    Math.min(100, Math.round(accuracyScore - pauseCount * 8)),
  );

  return { diff, missedWords, accuracyScore, wpm, prosodyScore };
}

function stripJsonFences(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  return first !== -1 && last > first
    ? cleaned.slice(first, last + 1)
    : cleaned;
}

function formatReadingAttempt(a) {
  if (!a) return null;
  const meta =
    a.wordScoresJson && typeof a.wordScoresJson === "object"
      ? a.wordScoresJson
      : {};
  return {
    id: a.id,
    paragraphId: a.paragraphId,
    transcript: a.transcript,
    accuracyScore: a.accuracyScore ?? 0,
    wpm: Math.round(a.fluencyScore ?? 0),
    prosodyScore: a.prosodyScore ?? 0,
    diff: Array.isArray(meta.diff) ? meta.diff : [],
    missedWords: Array.isArray(a.weakWordsJson) ? a.weakWordsJson : [],
    pauseCount: meta.pauseCount ?? 0,
    maxPauseMs: meta.maxPauseMs ?? 0,
    coachFeedback: meta.coachFeedback || "",
    providerUsed: a.providerUsed,
    audioAssetId: a.audioAssetId || null,
    passed: (a.accuracyScore ?? 0) >= PASS_THRESHOLD,
    createdAt: a.createdAt,
  };
}

function summarizeParagraphState(attempts) {
  if (!attempts?.length) {
    return {
      status: "NOT_STARTED",
      passed: false,
      bestAccuracy: null,
      isSame: true,
      best: null,
      latest: null,
    };
  }
  const sorted = [...attempts].sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
  );
  const latest = sorted[0];
  let best = latest;
  for (const item of sorted) {
    if ((item.accuracyScore ?? 0) > (best.accuracyScore ?? 0)) {
      best = item;
    }
  }
  const bestAcc = best.accuracyScore ?? 0;
  const passed = bestAcc >= PASS_THRESHOLD;

  return {
    status: passed ? "PASSED" : "IN_PROGRESS",
    passed,
    bestAccuracy: bestAcc,
    isSame: best.id === latest.id,
    best: formatReadingAttempt(best),
    latest: formatReadingAttempt(latest),
  };
}

// Keep ONLY 1 record if latest == best, else keep EXACTLY 2 (best + latest) & cleanup old audio
async function pruneReadingAttempts(prisma, { userId, paragraphId }) {
  const all = await prisma.readingAttempt.findMany({
    where: { userId, paragraphId },
    orderBy: { createdAt: "desc" },
  });
  if (all.length <= 1) return all;

  const latest = all[0];
  let best = latest;
  for (const item of all) {
    if ((item.accuracyScore ?? 0) > (best.accuracyScore ?? 0)) {
      best = item;
    }
  }

  const keepIds = new Set([latest.id, best.id]);
  const keepAudioIds = new Set(
    [latest.audioAssetId, best.audioAssetId].filter(Boolean),
  );
  const toDelete = all.filter((a) => !keepIds.has(a.id));

  if (toDelete.length > 0) {
    // Delete ReadingAttempt rows FIRST to free @unique FK to AudioAsset
    await prisma.readingAttempt.deleteMany({
      where: { id: { in: toDelete.map((a) => a.id) } },
    });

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

// 1. GET /api/prep/books — All stored books with progress stats
router.get("/", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);

  const books = await prisma.bookSource.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      paragraphs: {
        select: {
          id: true,
          index: true,
          usedAt: true,
          attempts: {
            where: { userId },
            select: { accuracyScore: true },
          },
        },
        orderBy: { index: "asc" },
      },
    },
  });

  const enriched = books.map((b) => {
    const totalParagraphs = b.paragraphs.length;
    let passedCount = 0;
    let inProgressCount = 0;
    let nextUnreadIndex = 1;
    let foundNext = false;

    for (const p of b.paragraphs) {
      const bestAcc = p.attempts.length
        ? Math.max(...p.attempts.map((a) => a.accuracyScore ?? 0))
        : null;
      const isPassed = bestAcc !== null && bestAcc >= PASS_THRESHOLD;
      if (isPassed) passedCount++;
      else if (bestAcc !== null) inProgressCount++;

      if (!foundNext && !isPassed) {
        nextUnreadIndex = p.index;
        foundNext = true;
      }
    }

    const progressPct = totalParagraphs
      ? Math.round((passedCount / totalParagraphs) * 100)
      : 0;
    return {
      id: b.id,
      title: b.title,
      totalPages: b.totalPages,
      createdAt: b.createdAt,
      totalParagraphs,
      passedCount,
      inProgressCount,
      nextUnreadIndex,
      progressPct,
    };
  });

  res.json({ books: enriched, passThreshold: PASS_THRESHOLD });
});

// 2. POST /api/prep/books — Save extracted PDF book & bulk-insert paragraphs
router.post("/", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const { title, filePath, totalPages, paragraphs } = req.body;

  if (!title || !Array.isArray(paragraphs) || paragraphs.length === 0) {
    return res
      .status(400)
      .json({ error: "Book title and extracted paragraphs are required." });
  }

  let createdBookId = null;
  try {
    const cleanRows = paragraphs
      .map((p, idx) => {
        const cleanText = sanitizeUtf8(p.text);
        if (!cleanText) return null;
        return {
          index: Number(p.index) || idx + 1,
          text: cleanText,
          vocabJson: {
            page: Number(p.page) || 1,
            wordCount: Number(p.wordCount) || cleanText.split(/\s+/).length,
          },
        };
      })
      .filter(Boolean);

    if (!cleanRows.length) {
      return res
        .status(400)
        .json({ error: "No valid UTF-8 paragraphs found in PDF." });
    }

    const book = await prisma.bookSource.create({
      data: {
        title: sanitizeUtf8(title),
        filePath: sanitizeUtf8(filePath),
        totalPages: Number(totalPages) || null,
      },
    });
    createdBookId = book.id;

    // Re-number sequentially & batch insert cleanly
    const rows = cleanRows.map((r, i) => ({
      bookId: book.id,
      index: i + 1,
      text: r.text,
      vocabJson: r.vocabJson,
    }));

    for (let i = 0; i < rows.length; i += 400) {
      await prisma.bookParagraph.createMany({
        data: rows.slice(i, i + 400),
        skipDuplicates: true,
      });
    }

    res.json({ ok: true, book, paragraphCount: rows.length });
  } catch (err) {
    // Rollback half-created book so no broken/empty book remains in Library
    if (createdBookId) {
      await prisma.bookSource
        .delete({ where: { id: createdBookId } })
        .catch(() => {});
    }
    res.status(500).json({ error: `Failed to save book: ${err.message}` });
  }
});

// 3. DELETE /api/prep/books/:bookId — Delete a book + its PDF file
router.delete("/:bookId", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const book = await prisma.bookSource.findUnique({
    where: { id: req.params.bookId },
  });
  if (!book) return res.status(404).json({ error: "Book not found" });

  // Collect audio assets tied to this book's reading attempts before cascading delete
  const attempts = await prisma.readingAttempt.findMany({
    where: { paragraph: { bookId: book.id }, audioAssetId: { not: null } },
    select: { audioAssetId: true },
  });
  const audioIds = [
    ...new Set(attempts.map((a) => a.audioAssetId).filter(Boolean)),
  ];

  await prisma.bookSource.delete({ where: { id: book.id } });

  for (const audioId of audioIds) {
    try {
      const asset = await prisma.audioAsset.findUnique({
        where: { id: audioId },
      });
      if (asset?.storagePath && fs.existsSync(asset.storagePath))
        fs.unlinkSync(asset.storagePath);
      if (asset)
        await prisma.audioAsset
          .delete({ where: { id: audioId } })
          .catch(() => {});
    } catch {
      // Ignore cleanup errors
    }
  }

  if (book.filePath && fs.existsSync(book.filePath)) {
    try {
      fs.unlinkSync(book.filePath);
    } catch {
      // Ignore file removal error
    }
  }
  res.json({ ok: true });
});

// 4. GET /api/prep/books/daily?bookId=... — Daily AI Reading Pick (auto-next unread paragraph)
router.get("/daily", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const { bookId } = req.query;

  const books = await prisma.bookSource.findMany({
    orderBy: { createdAt: "asc" },
  });
  if (!books.length)
    return res.json({ book: null, paragraph: null, readingState: null });

  // Pick requested book, OR rotate daily across stored books based on day-of-year
  let chosenBook = bookId ? books.find((b) => b.id === bookId) : null;
  if (!chosenBook) {
    const daySeed = Math.floor(Date.now() / 86400000);
    chosenBook = books[daySeed % books.length];
  }

  const allParas = await prisma.bookParagraph.findMany({
    where: { bookId: chosenBook.id },
    orderBy: { index: "asc" },
    include: {
      attempts: {
        where: { userId },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  // First paragraph not yet passed (>= 85%), or fallback to last paragraph
  const targetPara =
    allParas.find((p) => {
      const best = p.attempts.length
        ? Math.max(...p.attempts.map((a) => a.accuracyScore ?? 0))
        : 0;
      return best < PASS_THRESHOLD;
    }) || allParas[allParas.length - 1];

  if (!targetPara)
    return res.json({ book: chosenBook, paragraph: null, readingState: null });

  res.json({
    book: {
      id: chosenBook.id,
      title: chosenBook.title,
      totalPages: chosenBook.totalPages,
      totalParagraphs: allParas.length,
    },
    paragraph: {
      id: targetPara.id,
      bookId: targetPara.bookId,
      index: targetPara.index,
      text: targetPara.text,
      meta: targetPara.vocabJson || {},
      usedAt: targetPara.usedAt,
    },
    readingState: summarizeParagraphState(targetPara.attempts),
  });
});

// 5. GET /api/prep/books/:bookId/paragraph/:index — Fetch any paragraph + persisted recordings
router.get("/:bookId/paragraph/:index", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const idx = Math.max(1, Number(req.params.index) || 1);

  const [book, totalParagraphs, para] = await Promise.all([
    prisma.bookSource.findUnique({ where: { id: req.params.bookId } }),
    prisma.bookParagraph.count({ where: { bookId: req.params.bookId } }),
    prisma.bookParagraph.findUnique({
      where: { bookId_index: { bookId: req.params.bookId, index: idx } },
      include: {
        attempts: { where: { userId }, orderBy: { createdAt: "desc" } },
      },
    }),
  ]);

  if (!book || !para)
    return res.status(404).json({ error: "Paragraph not found" });

  res.json({
    book: {
      id: book.id,
      title: book.title,
      totalPages: book.totalPages,
      totalParagraphs,
    },
    paragraph: {
      id: para.id,
      bookId: para.bookId,
      index: para.index,
      text: para.text,
      meta: para.vocabJson || {},
      usedAt: para.usedAt,
    },
    readingState: summarizeParagraphState(para.attempts),
  });
});

// 6. POST /api/prep/books/paragraphs/:paragraphId/explain — Hinglish Meaning + Difficult Words (Cached in DB!)

router.post("/paragraphs/:paragraphId/explain", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const forceRefresh = Boolean(req.body?.force);

  async function fetchParaWithRetry() {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await prisma.bookParagraph.findUnique({
          where: { id: req.params.paragraphId },
          include: { book: true },
        });
      } catch (e) {
        if (
          attempt === 0 &&
          (e.code === "P1001" || /Can't reach database/i.test(e.message))
        ) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        throw e;
      }
    }
  }

  let para;
  try {
    para = await fetchParaWithRetry();
  } catch (err) {
    return res.status(503).json({
      error: `Database temporarily unreachable (${err.code || "DB"}). Check internet/Supabase and retry.`,
    });
  }

  if (!para) return res.status(404).json({ error: "Paragraph not found" });

  const existingMeta =
    para.vocabJson && typeof para.vocabJson === "object" ? para.vocabJson : {};
  if (
    !forceRefresh &&
    existingMeta.hinglishSummary &&
    Array.isArray(existingMeta.difficultWords)
  ) {
    return res.json({ cached: true, explanation: existingMeta });
  }

  const prompt = [
    `Book: "${para.book.title}"`,
    `Paragraph to explain:`,
    `"${para.text}"`,
    ``,
    `Explain this paragraph to an Indian M.Tech student in natural, easy-to-understand Hinglish (Roman script, NEVER Devanagari).`,
    `Return ONLY raw valid JSON (no markdown fences, no extra prose):`,
    `{`,
    `  "hinglishSummary": "3-4 simple sentences in Hinglish explaining what the author is actually saying here.",`,
    `  "keyTakeaway": "1 crisp practical lesson or mindset takeaway in Hinglish.",`,
    `  "readingTip": "1 practical voice/pacing tip for reading this paragraph aloud (where to pause or stress).",`,
    `  "difficultWords": [`,
    `    { "word": "exact word from paragraph", "pronunciation": "easy phonetic guide like pur-suh-VEER-uhns", "hinglishMeaning": "simple Hinglish meaning + 1 short usage example" }`,
    `  ]`,
    `}`,
    `Pick 4 to 6 most useful/tricky words from the paragraph for difficultWords.`,
  ].join("\n");

  try {
    const out = await generateWithFallback({
      mode: "voice",
      maxTokens: 700,
      messages: [
        {
          role: "system",
          content:
            "You are a warm Indian English reading & vocabulary coach. Return strict valid JSON only.",
        },
        { role: "user", content: prompt },
      ],
    });

    const parsed = JSON.parse(stripJsonFences(out.content));
    const mergedMeta = {
      ...existingMeta,
      hinglishSummary: parsed.hinglishSummary || "",
      keyTakeaway: parsed.keyTakeaway || "",
      readingTip: parsed.readingTip || "",
      difficultWords: Array.isArray(parsed.difficultWords)
        ? parsed.difficultWords
        : [],
      explainedAt: new Date().toISOString(),
    };

    await prisma.bookParagraph.update({
      where: { id: para.id },
      data: { vocabJson: mergedMeta },
    });

    res.json({
      cached: false,
      provider: out.provider,
      explanation: mergedMeta,
    });
  } catch (err) {
    res
      .status(502)
      .json({
        error: `Failed to generate Hinglish explanation: ${err.message}`,
      });
  }
});

// 7. POST /api/prep/books/paragraphs/:paragraphId/attempt — Score Reading Recording + Best/Latest Retention
router.post("/paragraphs/:paragraphId/attempt", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const {
    transcript = "",
    durationMs = 0,
    pauseCount = 0,
    maxPauseMs = 0,
    providerUsed = "groq_whisper",
    audioAsset,
  } = req.body;

  const para = await prisma.bookParagraph.findUnique({
    where: { id: req.params.paragraphId },
    include: { book: true },
  });
  if (!para) return res.status(404).json({ error: "Paragraph not found" });

  let savedAudioAssetId = null;
  if (audioAsset?.storagePath && prisma.audioAsset) {
    try {
      const a = await prisma.audioAsset.create({
        data: {
          userId,
          purpose: "READING",
          storagePath: audioAsset.storagePath,
          mimeType: audioAsset.mimeType || "audio/webm",
          durationMs: audioAsset.durationMs || durationMs || 0,
          sizeBytes: audioAsset.sizeBytes || 0,
          sha256: audioAsset.sha256 || "unknown",
        },
      });
      savedAudioAssetId = a.id;
    } catch (e) {
      console.error("[Reading AudioAsset error]", e.message);
    }
  }

  const metrics = computeReadingMetrics(
    para.text,
    transcript,
    durationMs,
    Number(pauseCount) || 0,
  );

  let coachFeedback = "";
  try {
    const prompt = [
      `The student read a paragraph from "${para.book.title}" aloud.`,
      `Accuracy: ${metrics.accuracyScore}% (Pass mark: ${PASS_THRESHOLD}%), Speed: ${metrics.wpm} WPM (ideal clear reading: 120-150 WPM), Long pauses >=3.5s: ${pauseCount}.`,
      `Missed / mispronounced words: ${metrics.missedWords.slice(0, 10).join(", ") || "none"}.`,
      `Give 2-3 short, encouraging coaching sentences in simple Hinglish (Roman script):`,
      `1) Praise pacing/clarity or suggest slowing down/speeding up based on WPM.`,
      `2) Point out the top 2-3 mispronounced words with simple pronunciation cues so they can retry cleanly.`,
    ].join("\n");

    const out = await generateWithFallback({
      mode: "voice",
      maxTokens: 200,
      messages: [
        {
          role: "system",
          content:
            "You are a warm Indian reading & pronunciation coach. Write natural Hinglish (Latin letters only).",
        },
        { role: "user", content: prompt },
      ],
    });
    coachFeedback = out.content || "";
  } catch {
    coachFeedback = metrics.missedWords.length
      ? `Achha attempt! In words ko clear bol kar retry karein: ${metrics.missedWords.slice(0, 5).join(", ")}.`
      : "Zabardast clear reading! Speed aur pronunciation dono solid hain.";
  }

  await prisma.readingAttempt.create({
    data: {
      userId,
      paragraphId: para.id,
      transcript,
      accuracyScore: metrics.accuracyScore,
      fluencyScore: metrics.wpm,
      prosodyScore: metrics.prosodyScore,
      wordScoresJson: {
        diff: metrics.diff,
        pauseCount: Number(pauseCount) || 0,
        maxPauseMs: Number(maxPauseMs) || 0,
        durationMs: Number(durationMs) || 0,
        coachFeedback,
      },
      weakWordsJson: metrics.missedWords,
      providerUsed,
      audioAssetId: savedAudioAssetId,
    },
  });

  // Enforce 1-or-2 Best & Latest recording retention
  const kept = await pruneReadingAttempts(prisma, {
    userId,
    paragraphId: para.id,
  });
  const readingState = summarizeParagraphState(kept);

  // Mark paragraph usedAt & daily mission readingDone + streak!
  if (metrics.accuracyScore >= PASS_THRESHOLD && !para.usedAt) {
    await prisma.bookParagraph.update({
      where: { id: para.id },
      data: { usedAt: new Date() },
    });
  }
  await markReadingProgress(prisma, userId);

  res.json({ readingState, metrics, coachFeedback });
});

// 8. GET /api/prep/books/analytics — Reading Speed (WPM), Accuracy & Weak Words Radar
router.get("/analytics", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);

  const attempts = await prisma.readingAttempt.findMany({
    where: { userId },
    include: { paragraph: { include: { book: true } } },
    orderBy: { createdAt: "desc" },
    take: 150,
  });

  const weakFreq = {};
  for (const a of attempts) {
    const missed = Array.isArray(a.weakWordsJson) ? a.weakWordsJson : [];
    for (const w of missed) {
      if (w.length >= 3) weakFreq[w] = (weakFreq[w] || 0) + 1;
    }
  }

  const avgAccuracy = attempts.length
    ? Math.round(
        (attempts.reduce((s, a) => s + (a.accuracyScore ?? 0), 0) /
          attempts.length) *
          10,
      ) / 10
    : 0;
  const wpmVals = attempts.map((a) => a.fluencyScore ?? 0).filter((w) => w > 0);
  const avgWpm = wpmVals.length
    ? Math.round(wpmVals.reduce((s, w) => s + w, 0) / wpmVals.length)
    : 0;

  // Unique passed paragraphs
  const passedParaIds = new Set(
    attempts
      .filter((a) => (a.accuracyScore ?? 0) >= PASS_THRESHOLD)
      .map((a) => a.paragraphId),
  );

  const weakWords = Object.entries(weakFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([word, count]) => ({ word, count }));

  res.json({
    totalAttempts: attempts.length,
    passedParagraphs: passedParaIds.size,
    avgAccuracy,
    avgWpm,
    weakWords,
    recent: attempts.slice(0, 10).map((a) => ({
      id: a.id,
      bookTitle: a.paragraph.book.title,
      paragraphIndex: a.paragraph.index,
      accuracyScore: a.accuracyScore ?? 0,
      wpm: Math.round(a.fluencyScore ?? 0),
      passed: (a.accuracyScore ?? 0) >= PASS_THRESHOLD,
      createdAt: a.createdAt,
    })),
  });
});

module.exports = router;
