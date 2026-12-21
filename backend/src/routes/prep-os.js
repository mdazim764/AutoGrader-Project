const express = require("express");
const fs = require("fs");
const path = require("path");
const { runCppLeetCodeHarness } = require("../sandbox/cpp-harness");
const { generateWithFallback } = require("../services/llm-router");

const router = express.Router();

// Helper: today's YYYY-MM-DD key
function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

// Helper: update streak & daily mission
async function markDailyProgress(prisma, userId, field) {
  const dateKey = todayKey();
  await prisma.dailyMission.upsert({
    where: { userId_dateKey: { userId, dateKey } },
    create: { userId, dateKey, [field]: true },
    update: { [field]: true },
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

// // 1. GET /api/prep/dashboard — Today's mission, streak, recent sessions
// router.get("/dashboard", async (req, res) => {
//   const prisma = req.app.locals.prisma;
//   const userId =
//     req.user?.id ||
//     (await prisma.user.findFirst({ where: { email: "azim@iitp.ac.in" } }))?.id;
//   const dateKey = todayKey();

//   const [mission, streak, tracks, recentSpeaking] = await Promise.all([
//     prisma.dailyMission.findUnique({
//       where: { userId_dateKey: { userId, dateKey } },
//     }),
//     prisma.streakState.findUnique({ where: { userId } }),
//     prisma.dsaTrack.findMany({
//       include: {
//         modules: {
//           orderBy: { order: "asc" },
//           include: {
//             problems: {
//               select: {
//                 id: true,
//                 slug: true,
//                 title: true,
//                 difficulty: true,
//                 targetMinutes: true,
//                 leetcodeUrl: true,
//               },
//             },
//           },
//         },
//       },
//     }),
//     prisma.speakingTurn.findMany({
//       where: { userId },
//       orderBy: { createdAt: "desc" },
//       take: 5,
//     }),
//   ]);

//   res.json({ userId, dateKey, mission, streak, tracks, recentSpeaking });
// });

// 2. GET /api/prep/problems/:slug — Problem details + starter code + saved note
router.get("/problems/:slug", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId =
    req.user?.id ||
    (await prisma.user.findFirst({ where: { email: "azim@iitp.ac.in" } }))?.id;

  const problem = await prisma.dsaProblem.findUnique({
    where: { slug: req.params.slug },
    include: { module: true },
  });
  if (!problem) return res.status(404).json({ error: "Problem not found" });

  const note = await prisma.problemNote.findUnique({
    where: { userId_problemId: { userId, problemId: problem.id } },
  });

  res.json({ problem, note });
});

// 3. POST /api/prep/problems/:slug/run — Compile & run C++20 LeetCode harness + Overtime log
router.post("/problems/:slug/run", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId =
    req.user?.id ||
    (await prisma.user.findFirst({ where: { email: "azim@iitp.ac.in" } }))?.id;
  const { code, actualSec = 0, language = "cpp" } = req.body;

  const problem = await prisma.dsaProblem.findUnique({
    where: { slug: req.params.slug },
  });
  if (!problem) return res.status(404).json({ error: "Problem not found" });

  const allocatedSec = problem.targetMinutes * 60;
  const overtimeSec = Math.max(0, actualSec - allocatedSec);

  //   const execResult = await runCppLeetCodeHarness({
  //     sourceCode: code,
  //     driverCode: problem.harnessCpp,
  //     testCases: problem.testCasesJson,
  //   });
  const execResult = await runHarness({
    language,
    sourceCode: code,
    driverCode: problem.harnessCpp,
    testCases: problem.testCasesJson,
  });

  const session = await prisma.solveSession.create({
    data: {
      userId,
      problemId: problem.id,
      language,
      codeSubmitted: code,
      passed: Boolean(execResult.passedAll),
      allocatedSec,
      actualSec,
      overtimeSec,
    },
  });

  if (execResult.passedAll) {
    await markDailyProgress(prisma, userId, "dsaDone");
  }

  res.json({ session, execResult });
});

// 4. POST /api/prep/problems/:slug/hint — Socratic AI hint ladder (no spoon-feeding)
router.post("/problems/:slug/hint", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const { code = "", hintLevel = 1, lastError = "" } = req.body;

  const problem = await prisma.dsaProblem.findUnique({
    where: { slug: req.params.slug },
  });
  if (!problem) return res.status(404).json({ error: "Problem not found" });

  const out = await generateWithFallback({
    mode: "dsa",
    maxTokens: 350,
    messages: [
      {
        role: "system",
        content: `You are a Socratic DSA coach. Give ONLY Hint Level ${hintLevel} (1=observation, 2=data structure/pattern, 3=edge case, 4=pseudocode). Do NOT dump full final C++ code unless hintLevel is 4.`,
      },
      {
        role: "user",
        content: `Problem: ${problem.title} (${problem.difficulty})\nUser code:\n${code}\nLast error: ${lastError}`,
      },
    ],
  });

  res.json(out);
});

// 5. PUT /api/prep/problems/:slug/note — Save learnings, intuition, complexity, confidence
router.put("/problems/:slug/note", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId =
    req.user?.id ||
    (await prisma.user.findFirst({ where: { email: "azim@iitp.ac.in" } }))?.id;
  const { intuition, complexity, mistakes, confidence = 3 } = req.body;

  const problem = await prisma.dsaProblem.findUnique({
    where: { slug: req.params.slug },
  });
  if (!problem) return res.status(404).json({ error: "Problem not found" });

  const nextReviewDays = confidence >= 4 ? 7 : confidence === 3 ? 3 : 1;
  const nextReviewAt = new Date(Date.now() + nextReviewDays * 86400000);

  const note = await prisma.problemNote.upsert({
    where: { userId_problemId: { userId, problemId: problem.id } },
    create: {
      userId,
      problemId: problem.id,
      intuition,
      complexity,
      mistakes,
      confidence,
      nextReviewAt,
    },
    update: {
      intuition,
      complexity,
      mistakes,
      confidence,
      nextReviewAt,
      reviewCount: { increment: 1 },
    },
  });

  res.json({ note });
});

// 6. POST /api/prep/voice/turn — Save AudioAsset metadata + AI coach reply (supports Hinglish→English)
router.post("/voice/turn", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId =
    req.user?.id ||
    (await prisma.user.findFirst({ where: { email: "azim@iitp.ac.in" } }))?.id;
  const {
    topic,
    courseTag,
    promptText,
    transcript,
    hinglishDraft,
    pauseCount = 0,
    maxPauseMs = 0,
    audioAsset,
  } = req.body;

  let savedAudio = null;
  if (audioAsset?.storagePath) {
    savedAudio = await prisma.audioAsset.create({
      data: {
        userId,
        purpose: "SPEAKING",
        storagePath: audioAsset.storagePath,
        mimeType: audioAsset.mimeType || "audio/webm",
        durationMs: audioAsset.durationMs || 0,
        sizeBytes: audioAsset.sizeBytes || 0,
        sha256: audioAsset.sha256 || "",
      },
    });
  }

  const out = await generateWithFallback({
    mode: "voice",
    maxTokens: 280,
    messages: [
      {
        role: "system",
        content:
          "You are a warm, confidence-building English communication coach for an M.Tech CS student. Reply in 2-3 short, natural sentences: (1) encourage and answer their point, (2) give 1 crisp polished phrasing upgrade, (3) ask 1 easy follow-up question.",
      },
      {
        role: "user",
        content: `Topic: ${topic}\nTranscript: ${transcript}\nHinglish draft (if any): ${hinglishDraft || "none"}`,
      },
    ],
  });

  const words = transcript.trim() ? transcript.trim().split(/\s+/).length : 0;
  const turn = await prisma.speakingTurn.create({
    data: {
      userId,
      topic,
      courseTag,
      promptText,
      transcript,
      hinglishDraft,
      pauseCount,
      maxPauseMs,
      wordsPerTurn: words,
      coachReply: out.content,
      providerUsed: out.provider,
      audioAssetId: savedAudio?.id || null,
    },
  });

  await markDailyProgress(prisma, userId, "speakingDone");
  res.json({
    turn,
    coachReply: out.content,
    provider: out.provider,
    audioAssetId: savedAudio?.id || null,
  });
});

// 7. GET /api/prep/audio/:id — Voice Mirror HTTP 206 Range Streaming
router.get("/audio/:id", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const asset = await prisma.audioAsset.findUnique({
    where: { id: req.params.id },
  });
  if (!asset || asset.deletedAt || !fs.existsSync(asset.storagePath)) {
    return res.status(404).json({ error: "Audio not found" });
  }

  const stat = fs.statSync(asset.storagePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": asset.mimeType || "audio/webm",
    });
    fs.createReadStream(asset.storagePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": asset.mimeType || "audio/webm",
    });
    fs.createReadStream(asset.storagePath).pipe(res);
  }
});

// 8. GET /api/prep/playlists?category=DSA|OS|DBMS|CN — Playlists with progress counts
router.get("/playlists", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId =
    req.user?.id ||
    (await prisma.user.findFirst({ where: { email: "azim@iitp.ac.in" } }))?.id;
  const where =
    req.query.category && req.query.category !== "ALL"
      ? { category: req.query.category }
      : {};

  const playlists = await prisma.learningPlaylist.findMany({
    where,
    orderBy: { order: "asc" },
    include: {
      videos: {
        orderBy: { order: "asc" },
        include: {
          progressNotes: { where: { userId } },
        },
      },
    },
  });

  res.json({ playlists });
});

// 9. PUT /api/prep/videos/:videoId/note — Save video notes, watched toggle, bookmark, timestamps
router.put("/videos/:videoId/note", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId =
    req.user?.id ||
    (await prisma.user.findFirst({ where: { email: "azim@iitp.ac.in" } }))?.id;
  const { watched, bookmarked, notesMd, timestamps } = req.body;

  const record = await prisma.videoProgressNote.upsert({
    where: { userId_videoId: { userId, videoId: req.params.videoId } },
    create: {
      userId,
      videoId: req.params.videoId,
      watched: Boolean(watched),
      bookmarked: Boolean(bookmarked),
      notesMd: notesMd || "",
      timestamps: timestamps || [],
    },
    update: {
      ...(watched !== undefined ? { watched: Boolean(watched) } : {}),
      ...(bookmarked !== undefined ? { bookmarked: Boolean(bookmarked) } : {}),
      ...(notesMd !== undefined ? { notesMd } : {}),
      ...(timestamps !== undefined ? { timestamps } : {}),
    },
  });

  res.json({ record });
});

// 10. POST /api/prep/problems/:slug/github-push — Push accepted solution.cpp + notes.md to GitHub
router.post("/problems/:slug/github-push", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId =
    req.user?.id ||
    (await prisma.user.findFirst({ where: { email: "azim@iitp.ac.in" } }))?.id;
  const { code } = req.body;
  const pat = (process.env.GITHUB_PAT || "").trim();
  const owner = process.env.GITHUB_REPO_OWNER || "mdazim764";
  const repo = process.env.GITHUB_REPO_NAME || "dsa-placement-journal";
  const branch = process.env.GITHUB_BRANCH || "main";

  if (!pat)
    return res
      .status(400)
      .json({ error: "GITHUB_PAT missing in backend .env" });

  const problem = await prisma.dsaProblem.findUnique({
    where: { slug: req.params.slug },
    include: { module: true },
  });
  if (!problem) return res.status(404).json({ error: "Problem not found" });

  const note = await prisma.problemNote.findUnique({
    where: { userId_problemId: { userId, problemId: problem.id } },
  });

  const folder = `${problem.module.slug}/${problem.difficulty.toLowerCase()}-${problem.slug}`;
  const notesContent = [
    `# ${problem.title} (${problem.difficulty})`,
    problem.leetcodeUrl ? `- **LeetCode:** ${problem.leetcodeUrl}` : "",
    `- **Intuition:** ${note?.intuition || "N/A"}`,
    `- **Complexity:** ${note?.complexity || "N/A"}`,
    `- **Mistakes / Edge Cases:** ${note?.mistakes || "N/A"}`,
    `- **Confidence:** ${note?.confidence || 3}/5`,
  ]
    .filter(Boolean)
    .join("\n");

  async function upsertGithubFile(filePath, content, message) {
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`;
    const headers = {
      Authorization: `Bearer ${pat}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    };
    let sha;
    const check = await fetch(`${apiUrl}?ref=${branch}`, { headers });
    if (check.ok) {
      const existing = await check.json();
      sha = existing.sha;
    }
    const put = await fetch(apiUrl, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        message,
        content: Buffer.from(content, "utf8").toString("base64"),
        branch,
        ...(sha ? { sha } : {}),
      }),
    });
    const out = await put.json();
    if (!put.ok) throw new Error(out.message || "GitHub API error");
    return out.commit?.html_url || out.content?.html_url;
  }

  try {
    const codeUrl = await upsertGithubFile(
      `${folder}/solution.cpp`,
      code,
      `feat(dsa): solve ${problem.slug}`,
    );
    await upsertGithubFile(
      `${folder}/notes.md`,
      notesContent,
      `docs(dsa): notes for ${problem.slug}`,
    );
    res.json({ ok: true, commitUrl: codeUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 11. GET /api/dashboard — Today's mission, streak, recent sessions (duplicate for /prep)
router.get("/dashboard", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId =
    req.user?.id ||
    (await prisma.user.findFirst({ where: { email: "azim@iitp.ac.in" } }))?.id;
  const dateKey = todayKey();

  const [mission, streak, tracks, recentSpeaking, solvedSessions] =
    await Promise.all([
      prisma.dailyMission.findUnique({
        where: { userId_dateKey: { userId, dateKey } },
      }),
      prisma.streakState.findUnique({ where: { userId } }),
      prisma.dsaTrack.findMany({
        include: {
          modules: {
            orderBy: { order: "asc" },
            include: {
              problems: {
                select: {
                  id: true,
                  slug: true,
                  title: true,
                  difficulty: true,
                  targetMinutes: true,
                  leetcodeUrl: true,
                  companyTags: true,
                  playlistSlug: true,
                },
              },
            },
          },
        },
      }),
      prisma.speakingTurn.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
      prisma.solveSession.findMany({
        where: { userId, passed: true },
        select: { problemId: true },
        distinct: ["problemId"],
      }),
    ]);

  const solvedProblemIds = solvedSessions.map((s) => s.problemId);
  res.json({
    userId,
    dateKey,
    mission,
    streak,
    tracks,
    recentSpeaking,
    solvedProblemIds,
  });
});

// POST /api/prep/mentor/chat — Problem-aware syntax & logic mentor
router.post("/mentor/chat", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const {
    mode = "sheet",
    slug,
    customTitle = "",
    customStatement = "",
    customUrl = "",
    language = "cpp",
    code = "",
    lastError = "",
    history = [],
    question = "",
  } = req.body;

  let problemContext = "";
  if (mode === "sheet" && slug) {
    const p = await prisma.dsaProblem.findUnique({ where: { slug } });
    if (p) {
      problemContext = `Problem: ${p.title} (${p.difficulty})\nLink: ${p.leetcodeUrl || "N/A"}\nStatement:\n${p.statement}`;
    }
  } else {
    problemContext = `Custom Practice: ${customTitle || "Untitled"}\nLink: ${customUrl || "N/A"}\nStatement:\n${customStatement || "General concept/algorithm exploration."}`;
  }

  const trimmedHistory = Array.isArray(history) ? history.slice(-6) : [];
  const messages = [
    {
      role: "system",
      content:
        "You are PrepOS AI Mentor — a sharp C++/DSA/interview coach for an M.Tech CSE student. Ground every answer in the active problem statement, language, user code, and latest execution error. Teach syntax/logic with concise dry runs and complexity trade-offs; give hints first, and only write full code if explicitly requested.",
    },
    {
      role: "user",
      content: `${problemContext}\nLanguage: ${language}\nLatest Error/Output:\n${lastError || "None"}\nCurrent Code:\n${code}`,
    },
    ...trimmedHistory.map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || ""),
    })),
    {
      role: "user",
      content: question || "Explain the logic and edge cases for this problem.",
    },
  ];

  try {
    const out = await generateWithFallback({
      mode: "dsa",
      maxTokens: 600,
      messages,
    });
    res.json(out);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// POST /api/prep/playground/run — Out-of-sheet compiler with optional problem/link
router.post("/playground/run", async (req, res) => {
  const {
    language = "cpp",
    code = "",
    stdin = "",
    expectedOutput = "",
  } = req.body;
  const driverCode =
    language === "cpp" && !/\bint\s+main\s*\(/.test(code)
      ? "int main(){ ios::sync_with_stdio(false); cin.tie(nullptr); return 0; }"
      : "";

  const testCases = [
    {
      input: stdin,
      expected: expectedOutput.trim() ? expectedOutput.trim() : null,
    },
  ];

  const execResult = await runHarness({
    language,
    sourceCode: code,
    driverCode,
    testCases,
    timeLimitSec: 3,
  });

  res.json({ execResult });
});

function dsaSlugify(str, prefix = "dsa") {
  const base = String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function cleanDsaText(str) {
  return String(str || "")
    .replace(/\u0000/g, "")
    .trim();
}

// POST /api/prep/dsa/import-json — Bulk seed Striver 400+ batches, Company-wise, or Topic-wise DSA JSON
router.post("/dsa/import-json", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const {
    rawJson,
    targetTrackId = "",
    targetModuleId = "",
    defaultCompanyTag = "",
  } = req.body;

  let parsed;
  try {
    const cleaned =
      typeof rawJson === "string"
        ? rawJson
            .trim()
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/, "")
            .trim()
        : rawJson;
    parsed = typeof cleaned === "string" ? JSON.parse(cleaned) : cleaned;
  } catch (err) {
    return res
      .status(400)
      .json({ error: `Invalid JSON syntax: ${err.message}` });
  }

  if (!parsed || typeof parsed !== "object") {
    return res
      .status(400)
      .json({ error: "JSON must be an object or an array of problems." });
  }

  // Normalize all 4 supported shapes -> { trackMeta, modules: [{ slug, title, order, playlistSlug, problems }] }
  let trackMeta = null;
  let incomingModules = [];

  if (Array.isArray(parsed.modules)) {
    trackMeta = parsed.track || {
      slug: parsed.slug,
      title: parsed.title,
      sourceUrl: parsed.sourceUrl,
    };
    incomingModules = parsed.modules;
  } else if (Array.isArray(parsed.problems)) {
    const modMeta = parsed.module || {
      slug: parsed.moduleSlug || parsed.slug,
      title: parsed.moduleTitle || parsed.title || "Imported DSA Problems",
      order: parsed.order,
      playlistSlug: parsed.playlistSlug,
    };
    trackMeta = parsed.track || null;
    incomingModules = [{ ...modMeta, problems: parsed.problems }];
  } else if (Array.isArray(parsed)) {
    incomingModules = [
      {
        title: defaultCompanyTag
          ? `${defaultCompanyTag} Practice Set`
          : "Imported DSA Problems",
        problems: parsed,
      },
    ];
  } else {
    return res.status(400).json({
      error:
        "Unrecognized JSON shape. Expected { track, modules: [...] }, { module, problems: [...] }, or a problems array [...].",
    });
  }

  try {
    // 1. Resolve or create target DsaTrack
    let dbTrack = null;
    if (targetTrackId) {
      dbTrack = await prisma.dsaTrack.findUnique({
        where: { id: targetTrackId },
      });
    }
    if (!dbTrack && trackMeta?.title) {
      const tSlug = trackMeta.slug
        ? dsaSlugify(trackMeta.slug, "track")
        : dsaSlugify(trackMeta.title, "track");
      dbTrack = await prisma.dsaTrack.upsert({
        where: { slug: tSlug },
        create: {
          slug: tSlug,
          title: cleanDsaText(trackMeta.title),
          sourceUrl: trackMeta.sourceUrl
            ? cleanDsaText(trackMeta.sourceUrl)
            : null,
        },
        update: {
          title: cleanDsaText(trackMeta.title),
          ...(trackMeta.sourceUrl
            ? { sourceUrl: cleanDsaText(trackMeta.sourceUrl) }
            : {}),
        },
      });
    }
    if (!dbTrack) {
      dbTrack = await prisma.dsaTrack.findFirst({ orderBy: { id: "asc" } });
    }
    if (!dbTrack) {
      dbTrack = await prisma.dsaTrack.create({
        data: {
          slug: "striver-a2z-placement-master",
          title: "Striver A2Z DSA Sheet",
        },
      });
    }

    let modulesUpserted = 0;
    let problemsUpserted = 0;
    let firstProblemSlug = null;

    // 2. Resolve/Upsert Modules & Problems
    const existingModCount = await prisma.dsaModule.count({
      where: { trackId: dbTrack.id },
    });

    for (let mIdx = 0; mIdx < incomingModules.length; mIdx++) {
      const mod = incomingModules[mIdx];
      const rawProblems = Array.isArray(mod?.problems) ? mod.problems : [];
      if (!rawProblems.length) continue;

      let dbMod = null;
      if (incomingModules.length === 1 && targetModuleId) {
        dbMod = await prisma.dsaModule.findUnique({
          where: { id: targetModuleId },
        });
      }

      if (!dbMod) {
        const modTitle =
          cleanDsaText(mod.title) || `Module ${existingModCount + mIdx + 1}`;
        // Scope slug cleanly so different sheets can have same topic name (e.g. Arrays in Striver & Amazon)
        const baseModSlug = mod.slug
          ? dsaSlugify(mod.slug, "mod")
          : dsaSlugify(`${dbTrack.slug}-${modTitle}`, "mod");

        dbMod = await prisma.dsaModule.upsert({
          where: { slug: baseModSlug },
          create: {
            slug: baseModSlug,
            title: modTitle,
            order: Number(mod.order) || existingModCount + mIdx + 1,
            playlistSlug: mod.playlistSlug
              ? cleanDsaText(mod.playlistSlug)
              : null,
            trackId: dbTrack.id,
          },
          update: {
            title: modTitle,
            ...(mod.order ? { order: Number(mod.order) } : {}),
            ...(mod.playlistSlug
              ? { playlistSlug: cleanDsaText(mod.playlistSlug) }
              : {}),
          },
        });
        modulesUpserted++;
      }

      for (let pIdx = 0; pIdx < rawProblems.length; pIdx++) {
        const p = rawProblems[pIdx];
        const title = cleanDsaText(p?.title);
        if (!title) continue;

        const rawDiff = String(p.difficulty || "MEDIUM").toUpperCase();
        const difficulty = ["EASY", "MEDIUM", "HARD"].includes(rawDiff)
          ? rawDiff
          : "MEDIUM";
        const slug = p.slug
          ? dsaSlugify(p.slug, "prob")
          : dsaSlugify(title, "prob");

        const rawTags = Array.isArray(p.companyTags)
          ? p.companyTags.map((t) => cleanDsaText(t)).filter(Boolean)
          : [];
        if (
          defaultCompanyTag.trim() &&
          !rawTags.includes(defaultCompanyTag.trim())
        ) {
          rawTags.push(defaultCompanyTag.trim());
        }

        const rawCases = Array.isArray(p.testCasesJson || p.testCases)
          ? p.testCasesJson || p.testCases
          : [];
        const testCasesJson =
          rawCases.length > 0
            ? rawCases.map((tc) => ({
                input: String(tc?.input ?? ""),
                expected: String(tc?.expected ?? ""),
              }))
            : [{ input: "", expected: "" }];

        const rawHints = Array.isArray(p.hintsJson || p.hints)
          ? p.hintsJson || p.hints
          : [];
        const hintsJson =
          rawHints.length > 0
            ? rawHints.map((h) => cleanDsaText(h)).filter(Boolean)
            : [
                "Start with brute force, identify repeated work, then optimize time/space.",
              ];

        const starterCpp =
          cleanDsaText(p.starterCpp) ||
          "class Solution {\npublic:\n    // Write your C++20 solution here\n};\n";
        const harnessCpp =
          cleanDsaText(p.harnessCpp) ||
          "int main() {\n    ios::sync_with_stdio(false); cin.tie(nullptr);\n    return 0;\n}";

        const dataPayload = {
          title,
          statement: cleanDsaText(p.statement),
          companyTags: rawTags.length ? rawTags : ["Interview"],
          playlistSlug: p.playlistSlug
            ? cleanDsaText(p.playlistSlug)
            : dbMod.playlistSlug || null,
          moduleId: dbMod.id,
          difficulty,
          leetcodeUrl: p.leetcodeUrl ? cleanDsaText(p.leetcodeUrl) : null,
          tufUrl: p.tufUrl ? cleanDsaText(p.tufUrl) : null,
          targetMinutes:
            Number(p.targetMinutes) ||
            (difficulty === "EASY" ? 15 : difficulty === "HARD" ? 35 : 25),
          starterCpp,
          starterPy: p.starterPy ? cleanDsaText(p.starterPy) : null,
          harnessCpp,
          harnessPy: p.harnessPy ? cleanDsaText(p.harnessPy) : null,
          testCasesJson,
          hintsJson,
        };

        await prisma.dsaProblem.upsert({
          where: { slug },
          create: { slug, ...dataPayload },
          update: dataPayload,
        });

        if (!firstProblemSlug) firstProblemSlug = slug;
        problemsUpserted++;
      }
    }

    if (problemsUpserted === 0) {
      return res.status(400).json({
        error:
          "No valid problems found. Make sure each problem has a `title` inside `problems`.",
      });
    }

    res.json({
      ok: true,
      track: { id: dbTrack.id, slug: dbTrack.slug, title: dbTrack.title },
      modulesUpserted,
      problemsUpserted,
      firstProblemSlug,
    });
  } catch (err) {
    res.status(500).json({ error: `DSA JSON import failed: ${err.message}` });
  }
});

module.exports = router;
