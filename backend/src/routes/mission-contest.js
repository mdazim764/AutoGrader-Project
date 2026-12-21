const express = require("express");
const router = express.Router();
const { generateWithFallback } = require("../services/llm-router");
const sandbox = require("../sandbox/cpp-harness");

const runCodeHarness = sandbox.runHarness || sandbox.runCppLeetCodeHarness;
const PASS_MARK = 85;

function todayKey(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000)
    .toISOString()
    .slice(0, 10);
}

async function resolveUserId(req) {
  const prisma = req.app.locals.prisma;
  if (req.user?.id) return req.user.id;
  const u = await prisma.user.findFirst({
    where: { email: "azim@iitp.ac.in" },
  });
  return u?.id;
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

async function touchDailyStreak(prisma, userId, missionField = null) {
  const dateKey = todayKey();
  if (missionField) {
    await prisma.dailyMission.upsert({
      where: { userId_dateKey: { userId, dateKey } },
      create: { userId, dateKey, [missionField]: true },
      update: { [missionField]: true },
    });
  }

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
    const yesterday = todayKey(-1);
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

// 1. GET /api/prep/hub/overview — Unified Home Screen Dashboard (All 4 Modules + 7-Day History + Upcoming Queue)
router.get("/overview", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const today = todayKey();
  const last7Keys = Array.from({ length: 7 }, (_, i) => todayKey(i - 6));

  try {
    const [
      todayMission,
      recentMissions,
      streak,
      modules,
      problems,
      solvedSessions,
      allSessions,
      lowConfNotes,
      totalVideos,
      watchedVideos,
      bookmarkedVideos,
      books,
      readingAttempts,
      commCourses,
      commAttempts,
      contests,
    ] = await Promise.all([
      prisma.dailyMission.findUnique({
        where: { userId_dateKey: { userId, dateKey: today } },
      }),
      prisma.dailyMission.findMany({
        where: { userId, dateKey: { in: last7Keys } },
      }),
      prisma.streakState.findUnique({ where: { userId } }),
      prisma.dsaModule.findMany({
        orderBy: { order: "asc" },
        include: {
          problems: {
            select: {
              id: true,
              slug: true,
              title: true,
              difficulty: true,
              targetMinutes: true,
            },
          },
        },
      }),
      prisma.dsaProblem.findMany({
        select: {
          id: true,
          slug: true,
          title: true,
          difficulty: true,
          targetMinutes: true,
          moduleId: true,
        },
      }),
      prisma.solveSession.findMany({
        where: { userId, passed: true },
        select: { problemId: true },
        distinct: ["problemId"],
      }),
      prisma.solveSession.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.problemNote.findMany({
        where: { userId, confidence: { lte: 3 } },
        include: {
          problem: { select: { slug: true, title: true, difficulty: true } },
        },
        orderBy: { updatedAt: "asc" },
        take: 3,
      }),
      prisma.learningVideo.count(),
      prisma.videoProgressNote.count({ where: { userId, watched: true } }),
      prisma.videoProgressNote.count({ where: { userId, bookmarked: true } }),
      prisma.bookSource.findMany({
        include: { _count: { select: { paragraphs: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.readingAttempt.findMany({
        where: { userId },
        select: { paragraphId: true, accuracyScore: true, fluencyScore: true },
      }),
      prisma.commCourse.findMany({
        include: {
          lessons: {
            select: {
              id: true,
              title: true,
              difficulty: true,
              turnsJson: true,
            },
          },
        },
      }),
      prisma.commTurnAttempt.findMany({
        where: { session: { userId } },
        select: {
          wordAccuracy: true,
          wpm: true,
          session: { select: { lessonId: true } },
        },
      }),
      prisma.contest.findMany({
        where: { userId },
        orderBy: { startedAt: "desc" },
        take: 15,
        include: { sessions: true },
      }),
    ]);

    // DSA Stats
    const solvedIdSet = new Set(solvedSessions.map((s) => s.problemId));
    const byDiff = { EASY: [0, 0], MEDIUM: [0, 0], HARD: [0, 0] };
    for (const p of problems) {
      const b = byDiff[p.difficulty] || byDiff.MEDIUM;
      b[1] += 1;
      if (solvedIdSet.has(p.id)) b[0] += 1;
    }
    const totalOvertimeSec = allSessions.reduce(
      (acc, s) => acc + (s.overtimeSec || 0),
      0,
    );
    const nextUnsolved =
      problems.find((p) => !solvedIdSet.has(p.id)) || problems[0] || null;

    // Book Stats
    const totalParagraphs = books.reduce(
      (acc, b) => acc + (b._count?.paragraphs || 0),
      0,
    );
    const passedParaIds = new Set(
      readingAttempts
        .filter((a) => (a.accuracyScore ?? 0) >= PASS_MARK)
        .map((a) => a.paragraphId),
    );
    const readingWpmVals = readingAttempts
      .map((a) => a.fluencyScore ?? 0)
      .filter((w) => w > 0);
    const avgReadingWpm = readingWpmVals.length
      ? Math.round(
          readingWpmVals.reduce((a, b) => a + b, 0) / readingWpmVals.length,
        )
      : 0;

    // Voice / Comm Stats
    const totalLessons = commCourses.reduce(
      (acc, c) => acc + (c.lessons?.length || 0),
      0,
    );
    const avgVoiceAcc = commAttempts.length
      ? Math.round(
          (commAttempts.reduce((a, x) => a + (x.wordAccuracy || 0), 0) /
            commAttempts.length) *
            10,
        ) / 10
      : 0;
    const voiceWpmVals = commAttempts
      .map((a) => a.wpm || 0)
      .filter((w) => w > 0);
    const avgVoiceWpm = voiceWpmVals.length
      ? Math.round(
          voiceWpmVals.reduce((a, b) => a + b, 0) / voiceWpmVals.length,
        )
      : 0;
    const practicedLessonIds = new Set(
      commAttempts.map((a) => a.session?.lessonId).filter(Boolean),
    );

    // 7-Day Consistency Strip
    const missionMap = Object.fromEntries(
      recentMissions.map((m) => [m.dateKey, m]),
    );
    const weekStrip = last7Keys.map((dk) => {
      const m = missionMap[dk];
      const score =
        (m?.dsaDone ? 1 : 0) +
        (m?.speakingDone ? 1 : 0) +
        (m?.readingDone ? 1 : 0);
      return {
        dateKey: dk,
        label: new Date(`${dk}T00:00:00`).toLocaleDateString("en-IN", {
          weekday: "short",
        }),
        dsaDone: Boolean(m?.dsaDone),
        speakingDone: Boolean(m?.speakingDone),
        readingDone: Boolean(m?.readingDone),
        score,
      };
    });

    // Contests & Mock Tests Summary
    const dsaContests = [];
    const mockTests = [];
    for (const c of contests) {
      const meta =
        c.topicsJson && typeof c.topicsJson === "object" ? c.topicsJson : {};
      if (meta.kind === "MOCK_TEST") {
        mockTests.push({
          id: c.id,
          title: c.title,
          subject: meta.subject || "CS Core",
          totalQuestions: Array.isArray(meta.questions)
            ? meta.questions.length
            : 0,
          score: meta.submission?.score ?? null,
          completedAt: c.completedAt,
          startedAt: c.startedAt,
        });
      } else {
        const problemSlugs = Array.isArray(meta.problemSlugs)
          ? meta.problemSlugs
          : [];
        const passedUnique = new Set(
          c.sessions.filter((s) => s.passed).map((s) => s.problemId),
        ).size;
        const overtimeSec = c.sessions.reduce(
          (acc, s) => acc + (s.overtimeSec || 0),
          0,
        );
        dsaContests.push({
          id: c.id,
          title: c.title,
          totalProblems: problemSlugs.length || c.sessions.length,
          solvedCount: passedUnique,
          totalTargetSec: c.totalTargetSec,
          overtimeSec,
          startedAt: c.startedAt,
          completedAt: c.completedAt,
        });
      }
    }

    // Placement Readiness Score (0-100) + XP
    const dsaPct = problems.length
      ? (solvedIdSet.size / problems.length) * 100
      : 0;
    const voicePct = totalLessons
      ? (practicedLessonIds.size / totalLessons) * 100
      : 0;
    const bookPct = Math.min(100, passedParaIds.size * 5); // 20 passed paragraphs = 100% reading fluency milestone
    const videoPct = totalVideos
      ? Math.min(100, (watchedVideos / Math.min(totalVideos, 100)) * 100)
      : 0;
    const readinessScore = Math.round(
      dsaPct * 0.4 + voicePct * 0.25 + bookPct * 0.2 + videoPct * 0.15,
    );
    const totalXp =
      solvedIdSet.size * 50 +
      practicedLessonIds.size * 30 +
      passedParaIds.size * 20 +
      watchedVideos * 10 +
      dsaContests.filter((c) => c.completedAt).length * 80 +
      mockTests.filter((m) => m.completedAt).length * 40;

    // Smart Upcoming Missions Queue
    const upcomingMissions = [];
    if (!todayMission?.dsaDone && nextUnsolved) {
      upcomingMissions.push({
        id: "m-dsa",
        pillar: "DSA",
        title: `Solve "${nextUnsolved.title}" (${nextUnsolved.difficulty})`,
        subtitle: `Target ${nextUnsolved.targetMinutes}m — complete today's DSA mission`,
        actionLabel: "Solve Now",
        actionType: "problem",
        target: nextUnsolved.slug,
      });
    }
    if (!todayMission?.speakingDone) {
      upcomingMissions.push({
        id: "m-voice",
        pillar: "VOICE",
        title: "Complete 1 Guided Roleplay Lesson (≥ 85%)",
        subtitle: `Current avg clarity ${avgVoiceAcc}% · ${avgVoiceWpm} WPM`,
        actionLabel: "Open Voice Mirror",
        actionType: "tab",
        target: "voice",
      });
    }
    if (!todayMission?.readingDone) {
      upcomingMissions.push({
        id: "m-book",
        pillar: "BOOK",
        title: books.length
          ? `Read Today's Paragraph (${books[0].title})`
          : "Upload your first E-Book PDF",
        subtitle: `${passedParaIds.size} paragraphs mastered · ${avgReadingWpm} WPM`,
        actionLabel: "Read Now",
        actionType: "tab",
        target: "books",
      });
    }
    if (lowConfNotes.length > 0) {
      const rev = lowConfNotes[0];
      upcomingMissions.push({
        id: "m-rev",
        pillar: "REVISION",
        title: `Revise "${rev.problem.title}" (Confidence ${rev.confidence}/5)`,
        subtitle: "Spaced repetition check before your next weekly contest",
        actionLabel: "Revise",
        actionType: "problem",
        target: rev.problem.slug,
      });
    }
    if (
      dsaContests.length === 0 ||
      Date.now() - new Date(dsaContests[0].startedAt).getTime() > 5 * 86400000
    ) {
      upcomingMissions.push({
        id: "m-contest",
        pillar: "CONTEST",
        title: "Run Weekly Timed DSA Revision Contest",
        subtitle:
          "Simulate OA pressure with Overtime tracking across your weak topics",
        actionLabel: "Start Contest",
        actionType: "subtab",
        target: "contest",
      });
    }

    const customTasks = Array.isArray(todayMission?.notesJson?.customTasks)
      ? todayMission.notesJson.customTasks
      : [];

    res.json({
      dateKey: today,
      streak: streak || {
        currentStreak: 0,
        bestStreak: 0,
        freezesLeft: 1,
        lastActiveDate: null,
      },
      todayMission: {
        dsaDone: Boolean(todayMission?.dsaDone),
        speakingDone: Boolean(todayMission?.speakingDone),
        readingDone: Boolean(todayMission?.readingDone),
        targetMinutes: todayMission?.targetMinutes || 45,
        customTasks,
      },
      weekStrip,
      readinessScore,
      totalXp,
      pillars: {
        dsa: {
          solved: solvedIdSet.size,
          total: problems.length,
          byDiff,
          totalOvertimeMin: Math.round(totalOvertimeSec / 60),
          nextUnsolved,
        },
        voice: {
          practicedLessons: practicedLessonIds.size,
          totalLessons,
          avgAccuracy: avgVoiceAcc,
          avgWpm: avgVoiceWpm,
        },
        books: {
          bookCount: books.length,
          passedParagraphs: passedParaIds.size,
          totalParagraphs,
          avgWpm: avgReadingWpm,
        },
        videos: {
          watched: watchedVideos,
          total: totalVideos,
          bookmarked: bookmarkedVideos,
        },
      },
      modules: modules.map((m) => ({
        id: m.id,
        slug: m.slug || m.id,
        title: m.title,
        problemCount: m.problems.length,
        solvedCount: m.problems.filter((p) => solvedIdSet.has(p.id)).length,
      })),
      upcomingMissions,
      recentContests: dsaContests.slice(0, 8),
      recentMockTests: mockTests.slice(0, 8),
    });
  } catch (err) {
    res
      .status(500)
      .json({ error: `Failed to load hub overview: ${err.message}` });
  }
});

// 2. PUT /api/prep/hub/mission — Update targetMinutes, toggle mission/custom tasks
router.put("/mission", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const dateKey = todayKey();
  const { targetMinutes, customTasks, dsaDone, speakingDone, readingDone } =
    req.body;

  const existing = await prisma.dailyMission.findUnique({
    where: { userId_dateKey: { userId, dateKey } },
  });
  const mergedNotes = {
    ...(existing?.notesJson && typeof existing.notesJson === "object"
      ? existing.notesJson
      : {}),
    ...(Array.isArray(customTasks) ? { customTasks } : {}),
  };

  const record = await prisma.dailyMission.upsert({
    where: { userId_dateKey: { userId, dateKey } },
    create: {
      userId,
      dateKey,
      targetMinutes: Number(targetMinutes) || 45,
      dsaDone: Boolean(dsaDone),
      speakingDone: Boolean(speakingDone),
      readingDone: Boolean(readingDone),
      notesJson: mergedNotes,
    },
    update: {
      ...(targetMinutes !== undefined
        ? { targetMinutes: Number(targetMinutes) }
        : {}),
      ...(dsaDone !== undefined ? { dsaDone: Boolean(dsaDone) } : {}),
      ...(speakingDone !== undefined
        ? { speakingDone: Boolean(speakingDone) }
        : {}),
      ...(readingDone !== undefined
        ? { readingDone: Boolean(readingDone) }
        : {}),
      notesJson: mergedNotes,
    },
  });

  if (dsaDone || speakingDone || readingDone) {
    await touchDailyStreak(prisma, userId);
  }

  res.json({ mission: record });
});

// 3. POST /api/prep/hub/streak/freeze — Protect streak for today using 1 freeze token
router.post("/streak/freeze", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const dateKey = todayKey();

  const streak = await prisma.streakState.findUnique({ where: { userId } });
  if (!streak || streak.freezesLeft <= 0) {
    return res.status(400).json({ error: "No streak freezes remaining." });
  }

  const updated = await prisma.streakState.update({
    where: { userId },
    data: {
      freezesLeft: streak.freezesLeft - 1,
      lastActiveDate: dateKey,
    },
  });

  res.json({ streak: updated });
});

// 4. POST /api/prep/hub/coach-brief — Personalized Motivational Daily Brief
router.post("/coach-brief", async (req, res) => {
  const { summary } = req.body;
  try {
    const out = await generateWithFallback({
      mode: "voice",
      maxTokens: 260,
      messages: [
        {
          role: "system",
          content:
            "You are PrepOS Mentor — an energetic, grounded M.Tech CSE placement & communication coach. Give concise, motivating, action-oriented advice in friendly English/Hinglish (3 short bullets max, no generic fluff).",
        },
        {
          role: "user",
          content: `Student live PrepOS stats:\n${JSON.stringify(summary || {})}\nGive: 1) Quick honest pulse check, 2) Exact 45-minute battle plan for today, 3) One motivating push line.`,
        },
      ],
    });
    res.json({ brief: out.content, provider: out.provider });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// 5. POST /api/prep/hub/contests/generate — Dynamic Weekly AI Revision Contest (DSA)
router.post("/contests/generate", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const {
    title = "",
    moduleSlugs = [],
    easyCount = 1,
    mediumCount = 2,
    hardCount = 0,
    strategy = "SMART_REVISION", // "SMART_REVISION" | "UNSOLVED_FIRST" | "RANDOM"
  } = req.body;

  try {
    const [allProblems, solvedSessions, lowNotes] = await Promise.all([
      prisma.dsaProblem.findMany({
        include: { module: true },
      }),
      prisma.solveSession.findMany({
        where: { userId, passed: true },
        select: { problemId: true },
        distinct: ["problemId"],
      }),
      prisma.problemNote.findMany({
        where: { userId },
        select: { problemId: true, confidence: true, updatedAt: true },
      }),
    ]);

    const solvedSet = new Set(solvedSessions.map((s) => s.problemId));
    const confMap = Object.fromEntries(
      lowNotes.map((n) => [n.problemId, n.confidence]),
    );

    let pool = allProblems;
    if (Array.isArray(moduleSlugs) && moduleSlugs.length > 0) {
      const slugSet = new Set(moduleSlugs);
      const filtered = allProblems.filter(
        (p) => slugSet.has(p.module?.slug) || slugSet.has(p.moduleId),
      );
      if (filtered.length > 0) pool = filtered;
    }

    function scoreProblem(p) {
      const rand = Math.random() * 15;
      if (strategy === "RANDOM") return rand;
      const isSolved = solvedSet.has(p.id);
      const conf = confMap[p.id] ?? (isSolved ? 3 : 1);
      if (strategy === "UNSOLVED_FIRST") {
        return (isSolved ? 50 : 0) + rand;
      }
      // SMART_REVISION: prioritize low-confidence (<=3) and unsolved problems
      return conf * 12 + (isSolved ? 8 : 0) + rand;
    }

    function pickByDiff(diff, count) {
      const candidates = pool
        .filter((p) => p.difficulty === diff)
        .sort((a, b) => scoreProblem(a) - scoreProblem(b));
      return candidates.slice(0, Math.max(0, Number(count) || 0));
    }

    let picked = [
      ...pickByDiff("EASY", easyCount),
      ...pickByDiff("MEDIUM", mediumCount),
      ...pickByDiff("HARD", hardCount),
    ];

    // If requested mix exceeded available in filtered modules, top up from remaining pool
    const desiredTotal = Math.max(
      1,
      (Number(easyCount) || 0) +
        (Number(mediumCount) || 0) +
        (Number(hardCount) || 0),
    );
    if (picked.length < desiredTotal) {
      const pickedIds = new Set(picked.map((p) => p.id));
      const extras = pool
        .filter((p) => !pickedIds.has(p.id))
        .sort((a, b) => scoreProblem(a) - scoreProblem(b))
        .slice(0, desiredTotal - picked.length);
      picked = [...picked, ...extras];
    }

    if (picked.length === 0) {
      return res
        .status(400)
        .json({ error: "No DSA problems available in database." });
    }

    const totalTargetSec = picked.reduce(
      (acc, p) => acc + (p.targetMinutes || 20) * 60,
      0,
    );
    const contestTitle =
      title.trim() ||
      `Weekly Revision Contest (${picked.length}Q · ${Math.round(totalTargetSec / 60)}m)`;

    const contest = await prisma.contest.create({
      data: {
        userId,
        title: contestTitle,
        topicsJson: {
          kind: "DSA_CONTEST",
          strategy,
          moduleSlugs,
          problemSlugs: picked.map((p) => p.slug),
        },
        difficultyMix: {
          EASY: Number(easyCount) || 0,
          MEDIUM: Number(mediumCount) || 0,
          HARD: Number(hardCount) || 0,
        },
        totalTargetSec,
      },
    });

    res.json({
      contest,
      problems: picked.map((p) => ({
        id: p.id,
        slug: p.slug,
        title: p.title,
        difficulty: p.difficulty,
        statement: p.statement,
        companyTags: p.companyTags,
        targetMinutes: p.targetMinutes,
        starterCpp: p.starterCpp,
        starterPy: p.starterPy,
        moduleTitle: p.module?.title,
      })),
    });
  } catch (err) {
    res
      .status(500)
      .json({ error: `Failed to generate contest: ${err.message}` });
  }
});

function slugify(str, prefix = "custom") {
  const base = String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

// 5b. POST /api/prep/hub/contests/import-json — Direct JSON Contest Seeder (External AI)
router.post("/contests/import-json", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const { rawJson } = req.body;

  let parsed;
  try {
    parsed =
      typeof rawJson === "string"
        ? JSON.parse(stripJsonFences(rawJson))
        : rawJson;
  } catch (e) {
    return res.status(400).json({ error: `Invalid JSON syntax: ${e.message}` });
  }

  try {
    let contestProblems = [];

    // Shape 1: Reference existing DB problem slugs
    if (
      Array.isArray(parsed?.problemSlugs) &&
      parsed.problemSlugs.length > 0 &&
      !Array.isArray(parsed?.problems)
    ) {
      const found = await prisma.dsaProblem.findMany({
        where: { slug: { in: parsed.problemSlugs.map(String) } },
        include: { module: true },
      });
      const bySlug = Object.fromEntries(found.map((p) => [p.slug, p]));
      contestProblems = parsed.problemSlugs
        .map((s) => bySlug[s])
        .filter(Boolean);
    } else {
      // Shape 2: Full new problems JSON ({ title, problems: [...] } or direct array [...])
      const rawList = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.problems)
          ? parsed.problems
          : [];

      if (!rawList.length) {
        return res.status(400).json({
          error: "Expected a `problems` array or `problemSlugs` array in JSON.",
        });
      }

      // Ensure track + "Custom & Imported Contests" module exist
      let track = await prisma.dsaTrack.findFirst({ orderBy: { id: "asc" } });
      if (!track) {
        track = await prisma.dsaTrack.create({
          data: {
            slug: "striver-a2z-placement-master",
            title: "DSA Placement Master",
          },
        });
      }

      const customMod = await prisma.dsaModule.upsert({
        where: { slug: "custom-imported-contests" },
        create: {
          slug: "custom-imported-contests",
          title: "Custom & Imported Contests",
          order: 99,
          trackId: track.id,
        },
        update: {},
      });

      for (let i = 0; i < rawList.length; i++) {
        const p = rawList[i];
        if (!p || !String(p.title || "").trim()) continue;

        const diff = ["EASY", "MEDIUM", "HARD"].includes(
          String(p.difficulty || "").toUpperCase(),
        )
          ? String(p.difficulty).toUpperCase()
          : "MEDIUM";
        const pSlug = p.slug
          ? slugify(p.slug, "prob")
          : `custom-dsa-${slugify(p.title, "q")}-${Date.now()}-${i}`;

        const starterCpp =
          String(p.starterCpp || "").trim() ||
          "class Solution {\npublic:\n    // Write your solution\n};\n";
        const harnessCpp =
          String(p.harnessCpp || "").trim() ||
          "int main() {\n    ios::sync_with_stdio(false); cin.tie(nullptr);\n    return 0;\n}";
        const testCasesJson =
          Array.isArray(p.testCasesJson || p.testCases) &&
          (p.testCasesJson || p.testCases).length > 0
            ? (p.testCasesJson || p.testCases).map((tc) => ({
                input: String(tc.input ?? ""),
                expected: String(tc.expected ?? ""),
              }))
            : [{ input: "", expected: "" }];
        const hintsJson = Array.isArray(p.hintsJson || p.hints)
          ? (p.hintsJson || p.hints).map(String)
          : ["Break down the brute-force approach first, then optimize."];

        const saved = await prisma.dsaProblem.upsert({
          where: { slug: pSlug },
          create: {
            slug: pSlug,
            title: String(p.title).trim(),
            statement: String(p.statement || "").trim(),
            companyTags: Array.isArray(p.companyTags)
              ? p.companyTags.map(String)
              : ["Custom OA"],
            moduleId: customMod.id,
            difficulty: diff,
            leetcodeUrl: p.leetcodeUrl || null,
            tufUrl: p.tufUrl || null,
            targetMinutes:
              Number(p.targetMinutes) ||
              (diff === "EASY" ? 15 : diff === "HARD" ? 35 : 25),
            starterCpp,
            starterPy: p.starterPy || null,
            harnessCpp,
            harnessPy: p.harnessPy || null,
            testCasesJson,
            hintsJson,
          },
          update: {
            title: String(p.title).trim(),
            statement: String(p.statement || "").trim(),
            companyTags: Array.isArray(p.companyTags)
              ? p.companyTags.map(String)
              : ["Custom OA"],
            difficulty: diff,
            targetMinutes:
              Number(p.targetMinutes) ||
              (diff === "EASY" ? 15 : diff === "HARD" ? 35 : 25),
            starterCpp,
            starterPy: p.starterPy || null,
            harnessCpp,
            harnessPy: p.harnessPy || null,
            testCasesJson,
            hintsJson,
          },
          include: { module: true },
        });
        contestProblems.push(saved);
      }
    }

    if (!contestProblems.length) {
      return res
        .status(400)
        .json({ error: "No valid problems could be imported from JSON." });
    }

    const difficultyMix = { EASY: 0, MEDIUM: 0, HARD: 0 };
    for (const p of contestProblems) {
      difficultyMix[p.difficulty] = (difficultyMix[p.difficulty] || 0) + 1;
    }
    const totalTargetSec =
      Number(parsed?.totalTargetMin) > 0
        ? Number(parsed.totalTargetMin) * 60
        : contestProblems.reduce(
            (acc, p) => acc + (p.targetMinutes || 20) * 60,
            0,
          );

    const contestTitle =
      String(parsed?.title || "").trim() ||
      `Imported Contest (${contestProblems.length}Q · ${Math.round(totalTargetSec / 60)}m)`;

    const contest = await prisma.contest.create({
      data: {
        userId,
        title: contestTitle,
        topicsJson: {
          kind: "DSA_CONTEST",
          strategy: "JSON_IMPORT",
          problemSlugs: contestProblems.map((p) => p.slug),
        },
        difficultyMix,
        totalTargetSec,
      },
    });

    res.json({
      contest,
      problems: contestProblems.map((p) => ({
        id: p.id,
        slug: p.slug,
        title: p.title,
        difficulty: p.difficulty,
        statement: p.statement,
        companyTags: p.companyTags,
        targetMinutes: p.targetMinutes,
        starterCpp: p.starterCpp,
        starterPy: p.starterPy,
        moduleTitle: p.module?.title,
      })),
    });
  } catch (err) {
    res
      .status(500)
      .json({ error: `Contest JSON import failed: ${err.message}` });
  }
});

// 6. GET /api/prep/hub/contests/:contestId — Load/Resume a Contest with its problems & sessions
router.get("/contests/:contestId", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const contest = await prisma.contest.findUnique({
    where: { id: req.params.contestId },
    include: { sessions: { orderBy: { createdAt: "desc" } } },
  });
  if (!contest) return res.status(404).json({ error: "Contest not found" });

  const meta =
    contest.topicsJson && typeof contest.topicsJson === "object"
      ? contest.topicsJson
      : {};
  const slugs = Array.isArray(meta.problemSlugs) ? meta.problemSlugs : [];
  const rawProblems = await prisma.dsaProblem.findMany({
    where: { slug: { in: slugs } },
    include: { module: true },
  });
  // Preserve original contest order
  const bySlug = Object.fromEntries(rawProblems.map((p) => [p.slug, p]));
  const ordered = slugs.map((s) => bySlug[s]).filter(Boolean);

  res.json({
    contest,
    problems: ordered.map((p) => ({
      id: p.id,
      slug: p.slug,
      title: p.title,
      difficulty: p.difficulty,
      statement: p.statement,
      companyTags: p.companyTags,
      targetMinutes: p.targetMinutes,
      starterCpp: p.starterCpp,
      starterPy: p.starterPy,
      moduleTitle: p.module?.title,
    })),
    sessions: contest.sessions,
  });
});

// 7. POST /api/prep/hub/contests/:contestId/submit — Run & record contest submission with Overtime
router.post("/contests/:contestId/submit", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const { problemSlug, language = "cpp", code = "", actualSec = 0 } = req.body;

  const [contest, problem] = await Promise.all([
    prisma.contest.findUnique({ where: { id: req.params.contestId } }),
    prisma.dsaProblem.findUnique({ where: { slug: problemSlug } }),
  ]);
  if (!contest || !problem)
    return res.status(404).json({ error: "Contest or problem not found" });

  const driverCode =
    language === "python"
      ? problem.harnessPy || ""
      : language === "javascript"
        ? ""
        : problem.harnessCpp || "";

  const execResult = await runCodeHarness({
    language,
    sourceCode: code,
    driverCode,
    testCases: Array.isArray(problem.testCasesJson)
      ? problem.testCasesJson
      : [],
    timeLimitSec: 2,
  });

  const allocatedSec = (problem.targetMinutes || 20) * 60;
  const cleanActual = Math.max(0, Number(actualSec) || 0);
  const overtimeSec = Math.max(0, cleanActual - allocatedSec);
  const passed = Boolean(execResult?.compiled && execResult?.passedAll);

  const session = await prisma.solveSession.create({
    data: {
      userId,
      problemId: problem.id,
      contestId: contest.id,
      language,
      codeSubmitted: code,
      passed,
      allocatedSec,
      actualSec: cleanActual,
      overtimeSec,
    },
  });

  if (passed) {
    await touchDailyStreak(prisma, userId, "dsaDone");
  }

  res.json({ session, execResult });
});

// 8. POST /api/prep/hub/contests/:contestId/finish — Finalize Contest + AI Post-Mortem Analytics
router.post("/contests/:contestId/finish", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const { totalElapsedSec = 0 } = req.body;

  const contest = await prisma.contest.findUnique({
    where: { id: req.params.contestId },
    include: { sessions: { include: { problem: true } } },
  });
  if (!contest) return res.status(404).json({ error: "Contest not found" });

  const meta =
    contest.topicsJson && typeof contest.topicsJson === "object"
      ? contest.topicsJson
      : {};
  const slugs = Array.isArray(meta.problemSlugs) ? meta.problemSlugs : [];
  const passedIds = new Set(
    contest.sessions.filter((s) => s.passed).map((s) => s.problemId),
  );
  const totalOvertimeSec = Math.max(
    0,
    Number(totalElapsedSec) - contest.totalTargetSec,
  );

  let aiReview = "";
  try {
    const breakdown = contest.sessions.map((s) => ({
      problem: s.problem.title,
      difficulty: s.problem.difficulty,
      passed: s.passed,
      actualMin: Math.round(s.actualSec / 60),
      overtimeMin: Math.round(s.overtimeSec / 60),
    }));
    const out = await generateWithFallback({
      mode: "dsa",
      maxTokens: 240,
      messages: [
        {
          role: "system",
          content:
            "You are a concise DSA OA coach. Give 3 sharp bullet points on speed, overtime, and next revision focus.",
        },
        {
          role: "user",
          content: `Contest: ${contest.title}\nSolved: ${passedIds.size}/${slugs.length}\nTotal Elapsed: ${Math.round(totalElapsedSec / 60)}m vs Target ${Math.round(contest.totalTargetSec / 60)}m (Overtime ${Math.round(totalOvertimeSec / 60)}m).\nAttempts: ${JSON.stringify(breakdown)}`,
        },
      ],
    });
    aiReview = out.content || "";
  } catch {
    aiReview = `Solved ${passedIds.size}/${slugs.length} problems. Review any overtime questions and log edge cases in Revision Notes.`;
  }

  const updated = await prisma.contest.update({
    where: { id: contest.id },
    data: {
      completedAt: new Date(),
      topicsJson: {
        ...meta,
        totalElapsedSec: Number(totalElapsedSec) || 0,
        totalOvertimeSec,
        aiReview,
      },
    },
  });

  res.json({
    contest: updated,
    solvedCount: passedIds.size,
    totalProblems: slugs.length,
    totalOvertimeSec,
    aiReview,
  });
});

function resolveCorrectIndex(q, options) {
  if (
    typeof q.correctIndex === "number" &&
    q.correctIndex >= 0 &&
    q.correctIndex < options.length
  ) {
    return q.correctIndex;
  }
  const ans = q.correctAnswer ?? q.answer ?? q.correctOption;
  if (typeof ans === "number" && ans >= 0 && ans < options.length) return ans;
  if (typeof ans === "string") {
    const trimmed = ans.trim();
    if (/^[A-Da-d]$/.test(trimmed))
      return trimmed.toUpperCase().charCodeAt(0) - 65;
    if (/^[0-3]$/.test(trimmed)) return Number(trimmed);
    const exactIdx = options.findIndex(
      (o) => o.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (exactIdx !== -1) return exactIdx;
  }
  return 0;
}

// 9. POST /api/prep/hub/mock-tests/generate — Aptitude, CS Core & 2nd Sem Quiz/Mid-Sem/End-Sem Mock Test (AI or JSON)
router.post("/mock-tests/generate", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const {
    subject = "Operating Systems",
    customSubject = "",
    topicFocus = "",
    examStyle = "Placement OA", // "Placement OA" | "Mid-Sem / End-Sem Quiz" | "Aptitude Speed Drill" | "GATE Conceptual"
    difficulty = "MEDIUM",
    count = 5,
    rawJson = "",
  } = req.body;

  const finalSubject = customSubject.trim() || subject;
  let parsed = null;

  if (rawJson && String(rawJson).trim()) {
    try {
      const cleaned = String(rawJson)
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();
      parsed = JSON.parse(cleaned);
    } catch (e) {
      return res.status(400).json({ error: `Invalid JSON: ${e.message}` });
    }
  } else {
    const qCount = Math.min(20, Math.max(3, Number(count) || 5));
    const prompt = [
      `Generate a high-quality MCQ test for an M.Tech CSE student.`,
      `Exam Style: ${examStyle}`,
      `Subject: ${finalSubject}`,
      topicFocus.trim()
        ? `Specific Topics / Syllabus: ${topicFocus.trim()}`
        : "",
      `Difficulty: ${difficulty}`,
      `Number of Questions: ${qCount}`,
      `Return ONLY raw valid JSON (no markdown fences, no commentary):`,
      `{`,
      `  "title": "Short crisp test title",`,
      `  "subject": "${finalSubject}",`,
      `  "questions": [`,
      `    {`,
      `      "id": 1,`,
      `      "topic": "Specific sub-topic name",`,
      `      "question": "Clear, unambiguous MCQ question (include numerical/code/formula where appropriate)",`,
      `      "options": ["Option A", "Option B", "Option C", "Option D"],`,
      `      "correctIndex": 0,`,
      `      "explanation": "1-2 crisp sentences explaining the exact step/reason."`,
      `    }`,
      `  ]`,
      `}`,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const out = await generateWithFallback({
        mode: "dsa",
        maxTokens: qCount > 10 ? 3200 : 2200,
        messages: [
          {
            role: "system",
            content:
              "You design accurate university quiz, mid-sem/end-sem, aptitude, and SDE placement MCQ mock tests. Output strict valid JSON only.",
          },
          { role: "user", content: prompt },
        ],
      });
      parsed = JSON.parse(stripJsonFences(out.content));
    } catch (err) {
      return res
        .status(502)
        .json({ error: `Mock test generation failed: ${err.message}` });
    }
  }

  const rawQuestions = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.questions)
      ? parsed.questions
      : [];

  if (!rawQuestions.length) {
    return res
      .status(400)
      .json({ error: "No valid `questions` array found in JSON." });
  }

  const normalized = rawQuestions
    .map((q, i) => {
      const text = String(
        q.question || q.questionText || q.prompt || "",
      ).trim();
      if (!text) return null;
      const options = Array.isArray(q.options || q.choices)
        ? (q.options || q.choices).map(String)
        : ["Option A", "Option B", "Option C", "Option D"];
      return {
        id: q.id ?? i + 1,
        topic: String(q.topic || q.topicId || finalSubject),
        question: text,
        options,
        correctIndex: resolveCorrectIndex(q, options),
        explanation: String(q.explanation || q.solution || ""),
      };
    })
    .filter(Boolean);

  if (!normalized.length) {
    return res
      .status(400)
      .json({ error: "Questions array had no readable question text." });
  }

  const targetSec = normalized.length * 90;
  const resolvedSubject = parsed?.subject || parsed?.subjectId || finalSubject;
  const testRecord = await prisma.contest.create({
    data: {
      userId,
      title:
        parsed?.title ||
        `${resolvedSubject} — ${examStyle} (${normalized.length}Q)`,
      topicsJson: {
        kind: "MOCK_TEST",
        subject: resolvedSubject,
        examStyle,
        topicFocus: topicFocus.trim(),
        questions: normalized,
      },
      difficultyMix: { [difficulty]: normalized.length },
      totalTargetSec: targetSec,
    },
  });

  res.json({
    mockTest: {
      id: testRecord.id,
      title: testRecord.title,
      subject: resolvedSubject,
      totalTargetSec: targetSec,
      questions: normalized,
    },
  });
});

// 9b. GET /api/prep/hub/mock-tests/:testId — Reopen / Retake any past MCQ Mock Test
router.get("/mock-tests/:testId", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const record = await prisma.contest.findUnique({
    where: { id: req.params.testId },
  });
  if (!record) return res.status(404).json({ error: "Mock test not found" });

  const meta =
    record.topicsJson && typeof record.topicsJson === "object"
      ? record.topicsJson
      : {};
  res.json({
    mockTest: {
      id: record.id,
      title: record.title,
      subject: meta.subject || "CS Core",
      totalTargetSec: record.totalTargetSec,
      questions: Array.isArray(meta.questions) ? meta.questions : [],
      previousSubmission: meta.submission || null,
    },
  });
});

// 10. POST /api/prep/hub/mock-tests/:testId/submit — Grade MCQ Mock Test & Save Result
router.post("/mock-tests/:testId/submit", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const userId = await resolveUserId(req);
  const { answers = {}, timeTakenSec = 0 } = req.body;

  const record = await prisma.contest.findUnique({
    where: { id: req.params.testId },
  });
  if (!record) return res.status(404).json({ error: "Mock test not found" });

  const meta =
    record.topicsJson && typeof record.topicsJson === "object"
      ? record.topicsJson
      : {};
  const questions = Array.isArray(meta.questions) ? meta.questions : [];

  let score = 0;
  const weakTopics = [];
  const graded = questions.map((q, idx) => {
    const selected = answers[idx] !== undefined ? Number(answers[idx]) : -1;
    const isCorrect = selected === Number(q.correctIndex);
    if (isCorrect) score++;
    else weakTopics.push(q.topic);
    return { ...q, selectedIndex: selected, isCorrect };
  });

  const accuracyPct = questions.length
    ? Math.round((score / questions.length) * 100)
    : 0;

  await prisma.contest.update({
    where: { id: record.id },
    data: {
      completedAt: new Date(),
      topicsJson: {
        ...meta,
        submission: {
          score,
          total: questions.length,
          accuracyPct,
          timeTakenSec: Number(timeTakenSec) || 0,
          weakTopics: [...new Set(weakTopics)],
          answers,
        },
      },
    },
  });

  await touchDailyStreak(prisma, userId);
  res.json({
    score,
    total: questions.length,
    accuracyPct,
    weakTopics: [...new Set(weakTopics)],
    graded,
  });
});

// 11. POST /api/prep/hub/mock-interviews/generate — Resume-Aware Spoken Mock Interview -> Opens directly in Voice Mirror!
router.post("/mock-interviews/generate", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const {
    role = "Software Development Engineer (Backend & AI)",
    roundType = "Technical + Project Deep-Dive",
    company = "Product-Based Tech Company",
    resumeHighlights = "",
    language = "en",
  } = req.body;

  const courseSlug = "ai-mock-interviews-hub";
  const course = await prisma.commCourse.upsert({
    where: { slug: courseSlug },
    create: {
      slug: courseSlug,
      title: "Unit 7: Personalized AI Mock Interviews",
      language,
      level: "Resume-Tailored Interview Simulator",
      description:
        "Custom spoken mock interviews generated from your target role and resume projects.",
    },
    update: {},
  });

  const prompt = [
    `Create a realistic 4-question (8 strictly alternating turns: ai, user, ai, user, ai, user, ai, user) spoken mock interview.`,
    `Target Role: ${role}`,
    `Company Style: ${company}`,
    `Round Type: ${roundType}`,
    resumeHighlights.trim()
      ? `Candidate Resume / Projects:\n${resumeHighlights.trim().slice(0, 1200)}`
      : `Candidate Profile: M.Tech CSE student at IIT Patna, experienced in C++, Python, Node.js, Express, PostgreSQL, Prisma, React Native, PyTorch, and AutoGrader/PrepOS projects.`,
    `Make interviewer ("ai") ask crisp realistic follow-ups, and candidate ("user") lines strong, natural, speakable in 15-28 words with concrete impact.`,
    `Return ONLY raw valid JSON (no markdown, no comments):`,
    `{`,
    `  "title": "Mock Interview: Short Title",`,
    `  "partnerRole": "Interviewer Name & Title",`,
    `  "scenario": "1-sentence interview round setting",`,
    `  "turns": [`,
    `    { "speaker": "ai", "text": "...", "hinglishHint": "..." },`,
    `    { "speaker": "user", "text": "...", "hinglishHint": "...", "clozeText": "same line with 2-3 ___ blanks", "clozeHint": "key points to cover", "focusWords": ["w1","w2"], "tip": "1 crisp interview delivery tip" }`,
    `  ]`,
    `}`,
  ].join("\n");

  try {
    const out = await generateWithFallback({
      mode: "voice",
      maxTokens: 1600,
      messages: [
        {
          role: "system",
          content:
            "You are a senior FAANG/product-company interviewer. Return strict valid JSON only.",
        },
        { role: "user", content: prompt },
      ],
    });

    const parsed = JSON.parse(stripJsonFences(out.content));
    const turns = Array.isArray(parsed.turns) ? parsed.turns : [];
    if (turns.length < 2)
      throw new Error("Generated mock interview had too few turns.");

    const existingCount = await prisma.commLesson.count({
      where: { courseId: course.id },
    });
    const lesson = await prisma.commLesson.create({
      data: {
        slug: `mock-interview-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        courseId: course.id,
        order: existingCount + 1,
        title: parsed.title || `Mock: ${role} (${roundType})`,
        category: "INTERVIEW",
        difficulty: "HARD",
        scenario: parsed.scenario || `${roundType} for ${role} at ${company}`,
        partnerRole: parsed.partnerRole || "Senior Interviewer",
        userRole: "Candidate",
        voiceName:
          language === "hi" ? "hi-IN-SwaraNeural" : "en-IN-PrabhatNeural",
        isCustom: true,
        turnsJson: turns,
      },
    });

    res.json({ ok: true, course, lesson });
  } catch (err) {
    res
      .status(502)
      .json({ error: `Mock interview generation failed: ${err.message}` });
  }
});

// 12. POST /api/prep/hub/mock-interviews/import-json — Direct JSON Mock Interview Importer -> Voice Mirror
router.post("/mock-interviews/import-json", async (req, res) => {
  const prisma = req.app.locals.prisma;
  const { rawJson, defaultLanguage = "en" } = req.body;

  let parsed;
  try {
    const cleaned = String(rawJson || "")
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    parsed = typeof rawJson === "string" ? JSON.parse(cleaned) : rawJson;
  } catch (e) {
    return res.status(400).json({ error: `Invalid JSON syntax: ${e.message}` });
  }

  let incomingLessons = [];
  if (Array.isArray(parsed?.courses)) {
    incomingLessons = parsed.courses.flatMap((c) =>
      (c.lessons || []).map((l) => ({
        ...l,
        language: l.language || c.language || defaultLanguage,
      })),
    );
  } else if (Array.isArray(parsed?.lessons)) {
    incomingLessons = parsed.lessons.map((l) => ({
      ...l,
      language: l.language || parsed.language || defaultLanguage,
    }));
  } else if (Array.isArray(parsed?.turns)) {
    incomingLessons = [
      { ...parsed, language: parsed.language || defaultLanguage },
    ];
  } else if (Array.isArray(parsed)) {
    incomingLessons = parsed;
  } else {
    return res.status(400).json({
      error:
        "Expected { title, turns: [...] }, { lessons: [...] }, or { courses: [...] }.",
    });
  }

  try {
    const course = await prisma.commCourse.upsert({
      where: { slug: "ai-mock-interviews-hub" },
      create: {
        slug: "ai-mock-interviews-hub",
        title: "Unit 7: Personalized AI Mock Interviews",
        language: defaultLanguage,
        level: "Resume-Tailored Interview Simulator",
        description:
          "Custom spoken mock interviews generated from your target role and resume projects.",
      },
      update: {},
    });

    const baseCount = await prisma.commLesson.count({
      where: { courseId: course.id },
    });
    let firstLesson = null;
    let importedCount = 0;

    for (let i = 0; i < incomingLessons.length; i++) {
      const l = incomingLessons[i];
      const rawTurns = Array.isArray(l.turns || l.turnsJson)
        ? l.turns || l.turnsJson
        : [];
      const turns = rawTurns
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

      if (turns.length < 2 || !turns.some((t) => t.speaker === "user"))
        continue;

      const lang = l.language || defaultLanguage;
      const slug = l.slug
        ? slugify(l.slug, "mock-int")
        : `mock-interview-${slugify(l.title, "round")}-${Date.now()}-${i}`;

      const saved = await prisma.commLesson.upsert({
        where: { slug },
        create: {
          slug,
          courseId: course.id,
          order: baseCount + i + 1,
          title: String(
            l.title || `Mock Interview ${baseCount + i + 1}`,
          ).trim(),
          category: "INTERVIEW",
          difficulty: ["EASY", "MEDIUM", "HARD"].includes(
            String(l.difficulty || "").toUpperCase(),
          )
            ? String(l.difficulty).toUpperCase()
            : "HARD",
          scenario: String(
            l.scenario || l.title || "Personalized mock interview round",
          ).trim(),
          partnerRole: String(l.partnerRole || "Senior Interviewer").trim(),
          userRole: String(l.userRole || "Candidate").trim(),
          voiceName:
            l.voiceName ||
            (lang === "hi" ? "hi-IN-SwaraNeural" : "en-IN-PrabhatNeural"),
          isCustom: true,
          turnsJson: turns,
        },
        update: {
          title: String(
            l.title || `Mock Interview ${baseCount + i + 1}`,
          ).trim(),
          scenario: String(
            l.scenario || l.title || "Personalized mock interview round",
          ).trim(),
          partnerRole: String(l.partnerRole || "Senior Interviewer").trim(),
          turnsJson: turns,
        },
      });

      if (!firstLesson) firstLesson = saved;
      importedCount++;
    }

    if (!firstLesson) {
      return res
        .status(400)
        .json({ error: "No valid interview turns found in JSON." });
    }

    res.json({ ok: true, course, lesson: firstLesson, importedCount });
  } catch (err) {
    res
      .status(500)
      .json({ error: `Mock interview JSON import failed: ${err.message}` });
  }
});

module.exports = router;
