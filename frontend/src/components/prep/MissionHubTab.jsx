import { useEffect, useMemo, useState } from "react";
import { hubApi } from "../../api/services";
import CodeEditorBox from "./CodeEditorBox";

function formatClock(sec) {
  const abs = Math.abs(Math.round(sec || 0));
  const h = Math.floor(abs / 3600);
  const m = String(Math.floor((abs % 3600) / 60)).padStart(2, "0");
  const s = String(abs % 60).padStart(2, "0");
  return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good Morning";
  if (h < 17) return "Good Afternoon";
  return "Good Evening";
}

function diffPill(d) {
  if (d === "EASY") return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
  if (d === "MEDIUM") return "border-amber-500/40 bg-amber-500/15 text-amber-300";
  return "border-rose-500/40 bg-rose-500/15 text-rose-300";
}

function cleanJsonString(raw) {
  return String(raw || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

const MCQ_SUBJECT_GROUPS = [
  {
    group: "Aptitude & Placement OA",
    items: [
      "Quantitative Aptitude (Number System, P&C, Probability, Time & Work, Percentages)",
      "Logical & Analytical Reasoning (Puzzles, Seating, Syllogisms, Blood Relations)",
      "Verbal Ability & Reading Comprehension (Grammar, Para-jumbles, Vocabulary)",
      "Data Interpretation & Quantitative Puzzles",
      "C / C++ Output Prediction, Pointers & Debugging",
    ],
  },
  {
    group: "M.Tech 2nd Sem & AI/ML (Quizzes / Mid-Sem / End-Sem)",
    items: [
      "CS5202: Theory of Computation & Formal Languages (DFA, NFA, CFG, PDA, TM)",
      "RM6201: Research Methodology & Applied Statistics (p-value, ANOVA, Hypothesis, Regression)",
      "Machine Learning & Statistical Learning Theory",
      "Deep Learning & Neural Networks (MLP, CNN, RNN, LSTM, GRU, Transformers)",
      "Natural Language Processing (NLP) & Large Language Models",
      "Advanced Algorithms & Complexity (NP-Completeness, Approximation, Randomized)",
      "Distributed Systems & Cloud Computing",
      "Information Security & Cryptography",
    ],
  },
  {
    group: "Core CS & SDE Placements",
    items: [
      "Operating Systems (Processes, Threads, Deadlock, Virtual Memory, Scheduling)",
      "DBMS & SQL (Normalization, B+ Trees, Transactions, ACID, Concurrency)",
      "Computer Networks (TCP/IP, Congestion Control, Routing, HTTP/DNS)",
      "DSA & Time/Space Complexity Analysis",
      "System Design & Scalable Backend (Caching, Sharding, Load Balancing, Queues)",
      "OOP & Software Design Patterns (C++ / Java)",
      "Full SDE Placement Mix (Aptitude + OS + DBMS + CN + DSA)",
    ],
  },
  {
    group: "Custom Subject / Course Code",
    items: ["__CUSTOM__"],
  },
];

const EXAM_STYLES = [
  "Mid-Sem / End-Sem Quiz",
  "Placement OA",
  "Aptitude Speed Drill",
  "GATE / Conceptual Deep-Dive",
];

export default function MissionHubTab({
  onNavigateTab,
  onJumpToProblem,
  onLaunchInterviewLesson,
  onActivityDone,
}) {
  const [subTab, setSubTab] = useState("overview"); // "overview" | "contest" | "mocks"
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [copiedKey, setCopiedKey] = useState("");

  // Daily Tasks & AI Brief
  const [newTask, setNewTask] = useState("");
  const [coachBrief, setCoachBrief] = useState("");
  const [briefBusy, setBriefBusy] = useState(false);

  // DSA Contest Builder & JSON Import state
  const [contestMode, setContestMode] = useState("generate"); // "generate" | "import"
  const [selectedModules, setSelectedModules] = useState([]);
  const [easyCount, setEasyCount] = useState(1);
  const [mediumCount, setMediumCount] = useState(2);
  const [hardCount, setHardCount] = useState(0);
  const [strategy, setStrategy] = useState("SMART_REVISION");
  const [contestTitle, setContestTitle] = useState("");
  const [contestPromptHint, setContestPromptHint] = useState("Product-Based SDE OA: Arrays, Binary Search & DP (3 problems)");
  const [contestRawJson, setContestRawJson] = useState("");
  const [creatingContest, setCreatingContest] = useState(false);

  // Live DSA Contest Runner state
  const [activeContest, setActiveContest] = useState(null);
  const [contestProblems, setContestProblems] = useState([]);
  const [activeProbIdx, setActiveProbIdx] = useState(0);
  const [contestLang, setContestLang] = useState("cpp");
  const [codeMap, setCodeMap] = useState({});
  const [probTimeMap, setProbTimeMap] = useState({});
  const [contestElapsed, setContestElapsed] = useState(0);
  const [contestRunning, setContestRunning] = useState(false);
  const [submittingProb, setSubmittingProb] = useState(false);
  const [contestRuns, setContestRuns] = useState({});
  const [contestReport, setContestReport] = useState(null);

  // MCQ Mock Test state
  const [mcqSubject, setMcqSubject] = useState(MCQ_SUBJECT_GROUPS[0].items[0]);
  const [mcqCustomSubject, setMcqCustomSubject] = useState("");
  const [mcqTopicFocus, setMcqTopicFocus] = useState("");
  const [mcqExamStyle, setMcqExamStyle] = useState(EXAM_STYLES[0]);
  const [mcqDiff, setMcqDiff] = useState("MEDIUM");
  const [mcqCount, setMcqCount] = useState(10);
  const [mcqJsonMode, setMcqJsonMode] = useState(false);
  const [mcqRawJson, setMcqRawJson] = useState("");
  const [generatingMcq, setGeneratingMcq] = useState(false);
  const [activeMcq, setActiveMcq] = useState(null);
  const [mcqAnswers, setMcqAnswers] = useState({});
  const [mcqElapsed, setMcqElapsed] = useState(0);
  const [mcqResult, setMcqResult] = useState(null);

  // Mock Interview Generator & JSON Import state
  const [intMode, setIntMode] = useState("generate"); // "generate" | "import"
  const [intRole, setIntRole] = useState("Software Engineer (Backend & Applied AI)");
  const [intRound, setIntRound] = useState("Technical + Project Deep-Dive");
  const [intCompany, setIntCompany] = useState("Product-Based Tech Company");
  const [intResume, setIntResume] = useState("");
  const [intLang, setIntLang] = useState("en");
  const [intRawJson, setIntRawJson] = useState("");
  const [generatingInt, setGeneratingInt] = useState(false);

  async function loadOverview() {
    try {
      const data = await hubApi.getOverview();
      setOverview(data);
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadOverview();
  }, []);

  // Live DSA Contest Clock
  useEffect(() => {
    if (!contestRunning || !activeContest || contestReport) return;
    const curSlug = contestProblems[activeProbIdx]?.slug;
    const id = setInterval(() => {
      setContestElapsed((s) => s + 1);
      if (curSlug) {
        setProbTimeMap((prev) => ({ ...prev, [curSlug]: (prev[curSlug] || 0) + 1 }));
      }
    }, 1000);
    return () => clearInterval(id);
  }, [contestRunning, activeContest, contestReport, activeProbIdx, contestProblems]);

  // Live MCQ Mock Test Clock
  useEffect(() => {
    if (!activeMcq || mcqResult) return;
    const id = setInterval(() => setMcqElapsed((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [activeMcq, mcqResult]);

  // --- LIVE JSON VALIDATORS ---
  const contestJsonPreview = useMemo(() => {
    const raw = cleanJsonString(contestRawJson);
    if (!raw) return null;
    try {
      const obj = JSON.parse(raw);
      if (Array.isArray(obj?.problemSlugs) && obj.problemSlugs.length > 0 && !obj.problems) {
        return { valid: true, title: obj.title || "Slug Contest", count: obj.problemSlugs.length, kind: "existing slugs" };
      }
      const list = Array.isArray(obj) ? obj : Array.isArray(obj?.problems) ? obj.problems : null;
      if (!list || !list.length) return { error: "Missing non-empty `problems` or `problemSlugs` array." };
      return { valid: true, title: obj.title || "Imported DSA Contest", count: list.length, kind: "executable problems" };
    } catch (e) {
      return { error: e.message };
    }
  }, [contestRawJson]);

  const mcqJsonPreview = useMemo(() => {
    const raw = cleanJsonString(mcqRawJson);
    if (!raw) return null;
    try {
      const obj = JSON.parse(raw);
      const qs = Array.isArray(obj) ? obj : Array.isArray(obj?.questions) ? obj.questions : null;
      if (!qs || !qs.length) return { error: "Missing non-empty `questions` array." };
      return { valid: true, title: obj.title || "Imported MCQ Mock Test", count: qs.length };
    } catch (e) {
      return { error: e.message };
    }
  }, [mcqRawJson]);

  const intJsonPreview = useMemo(() => {
    const raw = cleanJsonString(intRawJson);
    if (!raw) return null;
    try {
      const obj = JSON.parse(raw);
      if (Array.isArray(obj?.turns) && obj.turns.length >= 2) {
        return { valid: true, title: obj.title || "Imported Mock Interview", lessons: 1, turns: obj.turns.length };
      }
      if (Array.isArray(obj?.lessons) && obj.lessons.length > 0) {
        const turns = obj.lessons.reduce((a, l) => a + (l.turns?.length || 0), 0);
        return { valid: true, title: obj.title || "Imported Interview Set", lessons: obj.lessons.length, turns };
      }
      if (Array.isArray(obj?.courses) && obj.courses.length > 0) {
        const lessons = obj.courses.reduce((a, c) => a + (c.lessons?.length || 0), 0);
        return { valid: true, title: obj.courses[0]?.title || "Imported Interview Course", lessons, turns: lessons * 6 };
      }
      return { error: "Expected `{ title, turns: [...] }`, `{ lessons: [...] }`, or `{ courses: [...] }`." };
    } catch (e) {
      return { error: e.message };
    }
  }, [intRawJson]);

  // --- DYNAMIC READY-TO-USE EXTERNAL AI PROMPTS ---
  async function copyPrompt(key, text) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 2200);
  }

  function handleJsonFileRead(e, setter) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setter(String(reader.result || ""));
    reader.readAsText(file);
  }

  function buildDsaContestPrompt() {
    return `Generate a PrepOS Timed C++20 DSA Contest as STRICT RAW JSON ONLY (no markdown prose, no comments).

CONTEST GOAL: ${contestPromptHint.trim() || "Product-Based Company OA (3 Problems)"}
DIFFICULTY MIX: ${easyCount} EASY, ${mediumCount} MEDIUM, ${hardCount} HARD

CRITICAL HARNESS RULES:
- PrepOS compiles \`#include <bits/stdc++.h> using namespace std;\` + \`starterCpp\` (with user's code) + \`harnessCpp\` using g++ -std=c++20.
- \`starterCpp\` MUST define \`class Solution { public: ... };\`.
- \`harnessCpp\` MUST define \`int main()\` that reads stdin, calls \`Solution\`, and prints the exact expected stdout (newline terminated).
- Every problem MUST have 2 to 3 verified \`testCasesJson\` entries where \`input\` matches \`harnessCpp\` and \`expected\` matches stdout cleanly.

OUTPUT EXACTLY THIS JSON SCHEMA:
{
  "title": "Contest Title (e.g. Amazon OA Drill)",
  "totalTargetMin": 60,
  "problems": [
    {
      "slug": "unique-kebab-case-slug",
      "title": "Problem Title",
      "difficulty": "MEDIUM",
      "targetMinutes": 20,
      "companyTags": ["Amazon", "Google"],
      "statement": "Full problem statement with constraints and sample input/output.",
      "starterCpp": "class Solution {\\npublic:\\n    int solve(vector<int>& nums) {\\n        \\n    }\\n};",
      "harnessCpp": "int main() {\\n    ios::sync_with_stdio(false); cin.tie(nullptr);\\n    int n; if (!(cin >> n)) return 0;\\n    vector<int> a(n); for (int i = 0; i < n; i++) cin >> a[i];\\n    Solution sol;\\n    cout << sol.solve(a) << \\"\\\\n\\";\\n    return 0;\\n}",
      "testCasesJson": [
        { "input": "4\\n1 2 3 4\\n", "expected": "10" },
        { "input": "3\\n-1 5 2\\n", "expected": "6" }
      ],
      "hintsJson": [
        "Hint 1: Pattern observation",
        "Hint 2: Data structure choice",
        "Hint 3: Optimal complexity"
      ]
    }
  ]
}`;
  }

  function buildMcqPrompt() {
    const subj = mcqSubject === "__CUSTOM__" ? mcqCustomSubject.trim() || "[YOUR SUBJECT / COURSE CODE]" : mcqSubject;
    return `Generate a PrepOS MCQ Mock Test as STRICT RAW JSON ONLY (no markdown prose, no comments).

EXAM STYLE: ${mcqExamStyle}
SUBJECT: ${subj}
SPECIFIC TOPICS / SYLLABUS: ${mcqTopicFocus.trim() || "Cover high-yield exam & interview topics across this subject"}
DIFFICULTY: ${mcqDiff}
QUESTIONS COUNT: ${mcqCount}

RULES:
- Include conceptual, numerical, and trick/debugging MCQs appropriate for ${mcqExamStyle}.
- Every question MUST have exactly 4 distinct options and a 0-based \`correctIndex\` (0, 1, 2, or 3).
- Give a crisp 1-2 sentence \`explanation\` with formula/reasoning.

OUTPUT EXACTLY THIS JSON SCHEMA:
{
  "title": "${subj} — ${mcqExamStyle} (${mcqCount}Q)",
  "subject": "${subj}",
  "questions": [
    {
      "id": 1,
      "topic": "Exact sub-topic",
      "question": "Clear question text",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctIndex": 0,
      "explanation": "Concise explanation of why the answer is correct."
    }
  ]
}`;
  }

  function buildInterviewPrompt() {
    const voiceId = intLang === "hi" ? "hi-IN-SwaraNeural" : "en-IN-PrabhatNeural";
    return `Generate a PrepOS Spoken Mock Interview as STRICT RAW JSON ONLY (no markdown prose, no comments).

TARGET ROLE: ${intRole}
COMPANY STYLE: ${intCompany}
ROUND TYPE: ${intRound}
LANGUAGE: ${intLang} (${intLang === "hi" ? "Natural polite Hindi Devanagari in text, Roman-Hindi in hinglishHint" : "Natural spoken English in text, simple Hinglish meaning in hinglishHint"})
RESUME / PROJECT HIGHLIGHTS:
${intResume.trim() || "M.Tech CSE student at IIT Patna; built AutoGrader/PrepOS (WSL2 C++ sandbox, Express/Prisma/PostgreSQL, FastAPI voice AI), Gate Guide AI (2,200+ PYQs), PyTorch MLP/LSTM/GRU projects, React Native internship."}

RULES:
- Generate 8 strictly alternating turns (4 interviewer questions + 4 strong candidate answers): ai, user, ai, user, ai, user, ai, user.
- Every "user" line should be natural, confident, and speakable in 15-28 words (no robotic essays).
- Include \`clozeText\` (2-3 key phrases replaced with ___), \`clozeHint\`, \`focusWords\`, and 1 delivery \`tip\` on every "user" turn.

OUTPUT EXACTLY THIS JSON SCHEMA:
{
  "title": "Mock Interview: ${intRound} (${intCompany})",
  "language": "${intLang}",
  "difficulty": "HARD",
  "scenario": "1-sentence interview round setting.",
  "partnerRole": "Senior Interviewer",
  "userRole": "Candidate",
  "voiceName": "${voiceId}",
  "turns": [
    {
      "speaker": "ai",
      "text": "Interviewer question grounded in the candidate's resume/role.",
      "hinglishHint": "Simple Hinglish meaning."
    },
    {
      "speaker": "user",
      "text": "Strong, concrete spoken answer with metrics/trade-offs.",
      "hinglishHint": "Simple Hinglish meaning.",
      "clozeText": "Same line with 2-3 key phrases replaced by ___.",
      "clozeHint": "Short cue for Stage 2 fill-in-the-blanks.",
      "focusWords": ["architecture", "latency", "trade-off"],
      "tip": "1 crisp pacing or interview delivery tip."
    }
  ]
}`;
  }

  // --- OVERVIEW ACTIONS ---
  async function handleToggleMission(field) {
    if (!overview) return;
    await hubApi.updateMission({ [field]: !overview.todayMission[field] });
    await loadOverview();
    if (onActivityDone) onActivityDone();
  }

  async function handleTargetMinChange(min) {
    await hubApi.updateMission({ targetMinutes: min });
    await loadOverview();
  }

  async function handleAddCustomTask(e) {
    e.preventDefault();
    if (!newTask.trim() || !overview) return;
    const nextTasks = [
      ...(overview.todayMission.customTasks || []),
      { id: Date.now(), text: newTask.trim(), done: false },
    ];
    setNewTask("");
    await hubApi.updateMission({ customTasks: nextTasks });
    await loadOverview();
  }

  async function handleToggleCustomTask(taskId) {
    const nextTasks = (overview?.todayMission?.customTasks || []).map((t) =>
      t.id === taskId ? { ...t, done: !t.done } : t
    );
    await hubApi.updateMission({ customTasks: nextTasks });
    await loadOverview();
  }

  async function handleDeleteCustomTask(taskId) {
    const nextTasks = (overview?.todayMission?.customTasks || []).filter((t) => t.id !== taskId);
    await hubApi.updateMission({ customTasks: nextTasks });
    await loadOverview();
  }

  async function handleStreakFreeze() {
    setErrorMsg("");
    try {
      await hubApi.useStreakFreeze();
      setInfoMsg("Streak Freeze applied for today!");
      setTimeout(() => setInfoMsg(""), 2500);
      await loadOverview();
      if (onActivityDone) onActivityDone();
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    }
  }

  async function handleCoachBrief() {
    if (!overview || briefBusy) return;
    setBriefBusy(true);
    setErrorMsg("");
    try {
      const res = await hubApi.getCoachBrief({
        streak: overview.streak.currentStreak,
        readinessScore: overview.readinessScore,
        todayMission: overview.todayMission,
        pillars: overview.pillars,
      });
      setCoachBrief(res.brief || "");
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setBriefBusy(false);
    }
  }

  // --- DSA CONTEST HANDLERS ---
  function toggleModule(slug) {
    setSelectedModules((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  }

  function launchContestArena(data) {
    const initCodes = {};
    (data.problems || []).forEach((p) => {
      initCodes[p.slug] = p.starterCpp || "";
    });
    setActiveContest(data.contest);
    setContestProblems(data.problems || []);
    setActiveProbIdx(0);
    setCodeMap(initCodes);
    setProbTimeMap({});
    setContestRuns({});
    setContestElapsed(0);
    setContestRunning(true);
    setContestReport(null);
    setSubTab("contest");
  }

  async function handleStartContest(e) {
    e.preventDefault();
    setCreatingContest(true);
    setErrorMsg("");
    try {
      const data =
        contestMode === "import"
          ? await hubApi.importContestJson(contestRawJson)
          : await hubApi.generateContest({
              title: contestTitle,
              moduleSlugs: selectedModules,
              easyCount,
              mediumCount,
              hardCount,
              strategy,
            });
      if (contestMode === "import") setContestRawJson("");
      launchContestArena(data);
      await loadOverview();
      if (onActivityDone) onActivityDone();
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setCreatingContest(false);
    }
  }

  async function handleResumeContest(contestId) {
    setErrorMsg("");
    setContestReport(null);
    try {
      const data = await hubApi.getContest(contestId);
      const initCodes = {};
      const runs = {};
      (data.problems || []).forEach((p) => {
        const lastSess = (data.sessions || []).find((s) => s.problemId === p.id);
        initCodes[p.slug] = lastSess?.codeSubmitted || p.starterCpp || "";
        if (lastSess) runs[p.slug] = { passed: lastSess.passed, session: lastSess };
      });
      setActiveContest(data.contest);
      setContestProblems(data.problems || []);
      setActiveProbIdx(0);
      setCodeMap(initCodes);
      setContestRuns(runs);
      setContestElapsed(data.contest?.topicsJson?.totalElapsedSec || 0);
      setContestRunning(!data.contest.completedAt);
      setSubTab("contest");
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    }
  }

  async function handleRunContestProblem() {
    const prob = contestProblems[activeProbIdx];
    if (!activeContest || !prob || submittingProb) return;
    setSubmittingProb(true);
    setErrorMsg("");
    try {
      const res = await hubApi.submitContestProblem(activeContest.id, {
        problemSlug: prob.slug,
        language: contestLang,
        code: codeMap[prob.slug] || "",
        actualSec: probTimeMap[prob.slug] || contestElapsed,
      });
      setContestRuns((prev) => ({
        ...prev,
        [prob.slug]: {
          passed: Boolean(res.execResult?.passedAll),
          execResult: res.execResult,
          session: res.session,
        },
      }));
      if (res.execResult?.passedAll && onActivityDone) onActivityDone();
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setSubmittingProb(false);
    }
  }

  async function handleFinishContest() {
    if (!activeContest) return;
    setContestRunning(false);
    try {
      const data = await hubApi.finishContest(activeContest.id, contestElapsed);
      setContestReport(data);
      await loadOverview();
      if (onActivityDone) onActivityDone();
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    }
  }

  // --- MCQ MOCK TEST HANDLERS ---
  async function handleGenerateMcq(e) {
    e.preventDefault();
    setGeneratingMcq(true);
    setErrorMsg("");
    setMcqResult(null);
    try {
      const data = await hubApi.generateMockTest({
        subject: mcqSubject === "__CUSTOM__" ? "Custom Subject" : mcqSubject,
        customSubject: mcqSubject === "__CUSTOM__" ? mcqCustomSubject : "",
        topicFocus: mcqTopicFocus,
        examStyle: mcqExamStyle,
        difficulty: mcqDiff,
        count: mcqCount,
        rawJson: mcqJsonMode ? mcqRawJson : "",
      });
      setActiveMcq(data.mockTest);
      setMcqAnswers({});
      setMcqElapsed(0);
      setMcqRawJson("");
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setGeneratingMcq(false);
    }
  }

  async function handleReopenMockTest(testId) {
    setErrorMsg("");
    try {
      const data = await hubApi.getMockTest(testId);
      setActiveMcq(data.mockTest);
      setMcqAnswers({});
      setMcqElapsed(0);
      setMcqResult(null);
      setSubTab("mocks");
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    }
  }

  async function handleSubmitMcq() {
    if (!activeMcq) return;
    try {
      const res = await hubApi.submitMockTest(activeMcq.id, {
        answers: mcqAnswers,
        timeTakenSec: mcqElapsed,
      });
      setMcqResult(res);
      await loadOverview();
      if (onActivityDone) onActivityDone();
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    }
  }

  // --- MOCK INTERVIEW HANDLER (AI OR JSON IMPORT) ---
  async function handleLaunchMockInterview(e) {
    e.preventDefault();
    setGeneratingInt(true);
    setErrorMsg("");
    try {
      const res =
        intMode === "import"
          ? await hubApi.importMockInterviewJson({ rawJson: intRawJson, defaultLanguage: intLang })
          : await hubApi.generateMockInterview({
              role: intRole,
              roundType: intRound,
              company: intCompany,
              resumeHighlights: intResume,
              language: intLang,
            });
      if (intMode === "import") setIntRawJson("");
      setInfoMsg(`Mock Interview "${res.lesson.title}" ready — launching Voice Mirror!`);
      await loadOverview();
      if (onLaunchInterviewLesson && res.lesson?.id) {
        onLaunchInterviewLesson(res.lesson.id);
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || err.message);
    } finally {
      setGeneratingInt(false);
    }
  }

  const coreDoneCount = useMemo(() => {
    const m = overview?.todayMission;
    if (!m) return 0;
    return (m.dsaDone ? 1 : 0) + (m.speakingDone ? 1 : 0) + (m.readingDone ? 1 : 0);
  }, [overview]);

  const currentContestProb = contestProblems[activeProbIdx];
  const contestRemaining = (activeContest?.totalTargetSec || 0) - contestElapsed;
  const contestOvertime = contestRemaining < 0;

  if (loading) {
    return (
      <div className="rounded-xl border border-gray-800 bg-gray-900 p-8 text-center text-sm text-gray-400">
        Loading your PrepOS Command Center...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Sub-Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-800 bg-gray-900 p-2.5">
        <div className="flex flex-wrap gap-1.5">
          {[
            ["overview", "🏠 Home & Daily Missions"],
            ["contest", `⚡ DSA Revision Contest${activeContest && !contestReport ? " (Live)" : ""}`],
            ["mocks", "🎯 Quizzes, Aptitude & Mock Interviews"],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setSubTab(key)}
              className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
                subTab === key
                  ? "border-blue-500 bg-blue-600 text-white"
                  : "border-gray-700 text-gray-300 hover:bg-gray-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 font-semibold text-amber-300">
            ⚡ {overview?.totalXp ?? 0} XP
          </span>
          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-300">
            Readiness: {overview?.readinessScore ?? 0}%
          </span>
        </div>
      </div>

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

      {/* ==================== SUB-TAB 1: HOME COMMAND CENTER ==================== */}
      {subTab === "overview" && overview && (
        <div className="space-y-4">
          {/* Hero Motivation Banner + 7-Day Consistency */}
          <div className="grid grid-cols-1 gap-4 rounded-2xl border border-blue-500/30 bg-gradient-to-br from-gray-900 via-gray-900 to-blue-950/40 p-5 lg:grid-cols-[1.3fr_1fr]">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-blue-500/40 bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-blue-300">
                  {overview.dateKey}
                </span>
                <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                  🔥 {overview.streak.currentStreak}d Streak (Best {overview.streak.bestStreak}d)
                </span>
              </div>

              <div>
                <h2 className="text-xl font-bold text-white">
                  {getGreeting()}, Azim —{" "}
                  {coreDoneCount === 3
                    ? "All 3 Core Missions Crushed! 🏆"
                    : `${3 - coreDoneCount} Core Mission(s) Left Today`}
                </h2>
                <p className="mt-1 text-xs text-gray-300">
                  Daily consistency beats weekend cramming. Complete your DSA, Voice, and Book targets to keep your chain alive.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  onClick={handleCoachBrief}
                  disabled={briefBusy}
                  className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {briefBusy ? "Thinking..." : "✨ Get AI Daily Battle Plan"}
                </button>
                <button
                  onClick={() => setSubTab("contest")}
                  className="rounded-lg border border-blue-500/50 bg-blue-600/20 px-3.5 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-600/30"
                >
                  ⚡ Start Revision Contest
                </button>
                <button
                  onClick={() => setSubTab("mocks")}
                  className="rounded-lg border border-emerald-500/50 bg-emerald-600/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-600/25"
                >
                  🎯 Quiz / Aptitude / Mock Interview
                </button>
                {overview.streak.freezesLeft > 0 && (
                  <button
                    onClick={handleStreakFreeze}
                    className="rounded-lg border border-cyan-500/40 bg-cyan-950/30 px-3 py-1.5 text-xs text-cyan-200 hover:bg-cyan-900/40"
                  >
                    ❄️ Use Freeze ({overview.streak.freezesLeft})
                  </button>
                )}
              </div>

              {coachBrief && (
                <div className="whitespace-pre-wrap rounded-xl border border-indigo-500/30 bg-gray-950/80 p-3 text-xs leading-relaxed text-indigo-100">
                  {coachBrief}
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-xl border border-gray-800 bg-gray-950/80 p-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-200">Placement Readiness Index</span>
                  <span className="font-bold text-emerald-400">{overview.readinessScore}%</span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-gray-800">
                  <div
                    className="h-full bg-gradient-to-r from-blue-500 to-emerald-400 transition-all"
                    style={{ width: `${Math.max(4, overview.readinessScore)}%` }}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-gray-400">
                  <span className="font-semibold text-gray-300">Last 7 Days Consistency</span>
                  <span>Today: {coreDoneCount}/3</span>
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {overview.weekStrip.map((day) => {
                    const tone =
                      day.score >= 3
                        ? "border-emerald-500/60 bg-emerald-500/25 text-emerald-200"
                        : day.score >= 1
                        ? "border-amber-500/50 bg-amber-500/20 text-amber-200"
                        : "border-gray-800 bg-gray-900 text-gray-500";
                    return (
                      <div
                        key={day.dateKey}
                        title={`${day.dateKey}: DSA=${day.dsaDone ? "✓" : "–"} Voice=${day.speakingDone ? "✓" : "–"} Book=${day.readingDone ? "✓" : "–"}`}
                        className={`flex flex-col items-center rounded-lg border py-2 text-[10px] ${tone}`}
                      >
                        <span>{day.label}</span>
                        <b className="mt-0.5 text-xs">{day.score}/3</b>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* 4-Pillar Live Progress Cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="flex flex-col justify-between space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-blue-300">DSA &amp; Overtime</span>
                  <span className="text-xs font-bold text-white">
                    {overview.pillars.dsa.solved}/{overview.pillars.dsa.total}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-gray-800">
                  <div
                    className="h-full bg-blue-500"
                    style={{
                      width: `${overview.pillars.dsa.total ? Math.round((overview.pillars.dsa.solved / overview.pillars.dsa.total) * 100) : 0}%`,
                    }}
                  />
                </div>
                <p className="pt-1 text-[11px] text-gray-400">
                  E {overview.pillars.dsa.byDiff.EASY[0]}/{overview.pillars.dsa.byDiff.EASY[1]} · M{" "}
                  {overview.pillars.dsa.byDiff.MEDIUM[0]}/{overview.pillars.dsa.byDiff.MEDIUM[1]} · H{" "}
                  {overview.pillars.dsa.byDiff.HARD[0]}/{overview.pillars.dsa.byDiff.HARD[1]} · Overtime:{" "}
                  {overview.pillars.dsa.totalOvertimeMin}m
                </p>
              </div>
              <button
                onClick={() =>
                  overview.pillars.dsa.nextUnsolved
                    ? onJumpToProblem(overview.pillars.dsa.nextUnsolved.slug)
                    : onNavigateTab("dsa")
                }
                className="w-full rounded-lg border border-blue-500/40 bg-blue-600/15 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-600/25"
              >
                Solve Next Problem →
              </button>
            </div>

            <div className="flex flex-col justify-between space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-purple-300">Voice &amp; Spoken Coach</span>
                  <span className="text-xs font-bold text-white">
                    {overview.pillars.voice.practicedLessons}/{overview.pillars.voice.totalLessons}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-gray-800">
                  <div
                    className="h-full bg-purple-500"
                    style={{
                      width: `${overview.pillars.voice.totalLessons ? Math.round((overview.pillars.voice.practicedLessons / overview.pillars.voice.totalLessons) * 100) : 0}%`,
                    }}
                  />
                </div>
                <p className="pt-1 text-[11px] text-gray-400">
                  Avg Clarity: <b className="text-emerald-400">{overview.pillars.voice.avgAccuracy}%</b> · Pace:{" "}
                  {overview.pillars.voice.avgWpm} WPM
                </p>
              </div>
              <button
                onClick={() => onNavigateTab("voice")}
                className="w-full rounded-lg border border-purple-500/40 bg-purple-600/15 py-1.5 text-xs font-semibold text-purple-200 hover:bg-purple-600/25"
              >
                Practice Speaking →
              </button>
            </div>

            <div className="flex flex-col justify-between space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-300">Book Reading Studio</span>
                  <span className="text-xs font-bold text-white">
                    {overview.pillars.books.bookCount} Books
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-gray-800">
                  <div
                    className="h-full bg-emerald-500"
                    style={{ width: `${Math.min(100, overview.pillars.books.passedParagraphs * 5)}%` }}
                  />
                </div>
                <p className="pt-1 text-[11px] text-gray-400">
                  Passed: <b className="text-emerald-400">{overview.pillars.books.passedParagraphs}</b> paras · Speed:{" "}
                  {overview.pillars.books.avgWpm} WPM
                </p>
              </div>
              <button
                onClick={() => onNavigateTab("books")}
                className="w-full rounded-lg border border-emerald-500/40 bg-emerald-600/15 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-600/25"
              >
                Read Daily Paragraph →
              </button>
            </div>

            <div className="flex flex-col justify-between space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-amber-300">Video Hub (DSA + CS)</span>
                  <span className="text-xs font-bold text-white">
                    {overview.pillars.videos.watched}/{overview.pillars.videos.total}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-gray-800">
                  <div
                    className="h-full bg-amber-500"
                    style={{
                      width: `${overview.pillars.videos.total ? Math.min(100, Math.round((overview.pillars.videos.watched / overview.pillars.videos.total) * 100)) : 0}%`,
                    }}
                  />
                </div>
                <p className="pt-1 text-[11px] text-gray-400">
                  Bookmarks: {overview.pillars.videos.bookmarked} · OS, DBMS, CN, Striver A2Z
                </p>
              </div>
              <button
                onClick={() => onNavigateTab("videos")}
                className="w-full rounded-lg border border-amber-500/40 bg-amber-600/15 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-600/25"
              >
                Open Video Hub →
              </button>
            </div>
          </div>

          {/* 50/50 Split: Today's Checklist + Custom Goals | Upcoming Missions & Recent Tests */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
                <h3 className="text-sm font-bold text-white">Today&apos;s Mission Checklist</h3>
                <div className="flex items-center gap-1.5 text-[11px] text-gray-400">
                  <span>Daily Target:</span>
                  {[25, 45, 60, 90].map((m) => (
                    <button
                      key={m}
                      onClick={() => handleTargetMinChange(m)}
                      className={`rounded border px-2 py-0.5 ${
                        overview.todayMission.targetMinutes === m
                          ? "border-blue-500 bg-blue-600 text-white"
                          : "border-gray-700 text-gray-400 hover:bg-gray-800"
                      }`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 text-xs">
                {[
                  ["dsaDone", "Solve at least 1 DSA Problem (C++20 / Python / JS)"],
                  ["speakingDone", "Complete 1 Spoken English / Hindi Voice Turn"],
                  ["readingDone", "Read & Score 1 Daily Book Paragraph"],
                ].map(([field, label]) => {
                  const checked = overview.todayMission[field];
                  return (
                    <label
                      key={field}
                      className={`flex cursor-pointer items-center justify-between rounded-lg border p-2.5 transition ${
                        checked
                          ? "border-emerald-500/40 bg-emerald-950/20 text-emerald-200"
                          : "border-gray-800 bg-gray-950 text-gray-200 hover:border-gray-700"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleMission(field)}
                          className="h-4 w-4 accent-emerald-500"
                        />
                        <span className={checked ? "line-through opacity-80" : ""}>{label}</span>
                      </div>
                      <span className="text-[10px] font-semibold">
                        {checked ? "✓ Done" : "Pending"}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="space-y-2 border-t border-gray-800 pt-3">
                <span className="text-xs font-semibold text-gray-300">Personal Study Goals</span>
                <form onSubmit={handleAddCustomTask} className="flex gap-2">
                  <input
                    value={newTask}
                    onChange={(e) => setNewTask(e.target.value)}
                    placeholder="Add custom goal (e.g., CS5202 Mid-Sem Quiz, Quant Aptitude drill)..."
                    className="flex-1 rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-xs text-gray-100"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                  >
                    + Add
                  </button>
                </form>

                <div className="space-y-1.5">
                  {(overview.todayMission.customTasks || []).map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between rounded-lg border border-gray-800 bg-gray-950 px-3 py-2 text-xs"
                    >
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={t.done}
                          onChange={() => handleToggleCustomTask(t.id)}
                          className="accent-blue-500"
                        />
                        <span className={t.done ? "text-gray-500 line-through" : "text-gray-200"}>
                          {t.text}
                        </span>
                      </label>
                      <button
                        onClick={() => handleDeleteCustomTask(t.id)}
                        className="text-gray-500 hover:text-rose-400"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div className="space-y-2.5 rounded-xl border border-gray-800 bg-gray-900 p-4">
                <h3 className="text-sm font-bold text-white">Upcoming Recommended Missions</h3>
                {overview.upcomingMissions.length === 0 ? (
                  <p className="text-xs text-emerald-400">
                    All daily missions done! Launch a Contest, Aptitude Quiz, or Mock Interview to level up faster.
                  </p>
                ) : (
                  overview.upcomingMissions.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-gray-800 bg-gray-950 p-3"
                    >
                      <div className="min-w-0">
                        <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-bold text-blue-300">
                          {m.pillar}
                        </span>
                        <p className="mt-1 text-xs font-semibold text-gray-100">{m.title}</p>
                        <p className="text-[11px] text-gray-400">{m.subtitle}</p>
                      </div>
                      <button
                        onClick={() => {
                          if (m.actionType === "problem") onJumpToProblem(m.target);
                          else if (m.actionType === "tab") onNavigateTab(m.target);
                          else if (m.actionType === "subtab") setSubTab(m.target);
                        }}
                        className="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                      >
                        {m.actionLabel}
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-gray-800 bg-gray-900 p-4 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">Recent Contests &amp; Mock Tests</h3>
                  <button
                    onClick={() => setSubTab("contest")}
                    className="text-[11px] text-blue-400 underline"
                  >
                    + New Contest
                  </button>
                </div>
                {overview.recentContests.length === 0 && overview.recentMockTests.length === 0 ? (
                  <p className="text-gray-500">
                    No contests or mock tests run yet — launch your first one above!
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {overview.recentContests.slice(0, 4).map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between rounded-lg border border-gray-800 bg-gray-950 px-3 py-2"
                      >
                        <div>
                          <p className="font-semibold text-gray-100">{c.title}</p>
                          <p className="text-[11px] text-gray-400">
                            DSA · {c.solvedCount}/{c.totalProblems} solved · Overtime{" "}
                            {Math.round((c.overtimeSec || 0) / 60)}m
                          </p>
                        </div>
                        <button
                          onClick={() => handleResumeContest(c.id)}
                          className="rounded border border-gray-700 px-2.5 py-1 text-[11px] text-blue-300 hover:bg-gray-800"
                        >
                          {c.completedAt ? "Review" : "Resume"}
                        </button>
                      </div>
                    ))}
                    {overview.recentMockTests.slice(0, 4).map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between rounded-lg border border-gray-800 bg-gray-950 px-3 py-2"
                      >
                        <div className="min-w-0 pr-2">
                          <p className="truncate font-semibold text-gray-100">{t.title}</p>
                          <p className="text-[11px] text-gray-400">
                            MCQ · {t.subject} {t.score !== null ? `· Last: ${t.score}/${t.totalQuestions}` : ""}
                          </p>
                        </div>
                        <button
                          onClick={() => handleReopenMockTest(t.id)}
                          className="shrink-0 rounded border border-gray-700 px-2.5 py-1 text-[11px] text-emerald-300 hover:bg-gray-800"
                        >
                          Retake
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SUB-TAB 2: DYNAMIC DSA CONTEST (AI OR DIRECT JSON) ==================== */}
      {subTab === "contest" && (
        <div className="space-y-4">
          {!activeContest ? (
            <form
              onSubmit={handleStartContest}
              className="space-y-4 rounded-xl border border-gray-800 bg-gray-900 p-5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-white">
                    Dynamic DSA Revision Contest &amp; JSON OA Importer
                  </h3>
                  <p className="text-gray-400">
                    Generate from your Striver A2Z sheet OR paste custom OA problems directly from Gemini / GPT / Claude.
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setContestMode("generate")}
                    className={`rounded-lg border px-3 py-1.5 font-semibold ${
                      contestMode === "generate"
                        ? "border-blue-500 bg-blue-600 text-white"
                        : "border-gray-700 text-gray-300 hover:bg-gray-800"
                    }`}
                  >
                    ⚡ Smart Generate
                  </button>
                  <button
                    type="button"
                    onClick={() => setContestMode("import")}
                    className={`rounded-lg border px-3 py-1.5 font-semibold ${
                      contestMode === "import"
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : "border-gray-700 text-gray-300 hover:bg-gray-800"
                    }`}
                  >
                    📥 Import Contest JSON
                  </button>
                </div>
              </div>

              {contestMode === "generate" ? (
                <>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-gray-400">Contest Name (optional)</label>
                      <input
                        value={contestTitle}
                        onChange={(e) => setContestTitle(e.target.value)}
                        placeholder="e.g., Sunday Amazon OA Drill"
                        className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-gray-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-gray-400">Selection Strategy</label>
                      <select
                        value={strategy}
                        onChange={(e) => setStrategy(e.target.value)}
                        className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-gray-100"
                      >
                        <option value="SMART_REVISION">Smart Revision (Weak Confidence + Unsolved First)</option>
                        <option value="UNSOLVED_FIRST">Brand New Unsolved Problems First</option>
                        <option value="RANDOM">Pure Random Mix</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    {[
                      ["Easy Questions", easyCount, setEasyCount, "text-emerald-300"],
                      ["Medium Questions", mediumCount, setMediumCount, "text-amber-300"],
                      ["Hard Questions", hardCount, setHardCount, "text-rose-300"],
                    ].map(([label, val, setter, color]) => (
                      <div key={label} className="rounded-lg border border-gray-800 bg-gray-950 p-3">
                        <label className={`block font-semibold ${color}`}>{label}</label>
                        <input
                          type="number"
                          min={0}
                          max={4}
                          value={val}
                          onChange={(e) => setter(Number(e.target.value) || 0)}
                          className="mt-1.5 w-full rounded border border-gray-700 bg-gray-900 px-2.5 py-1.5 text-sm font-bold text-white"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-gray-300">
                        Filter Topics (leave unselected for ALL Modules)
                      </span>
                      {selectedModules.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedModules([])}
                          className="text-blue-400 underline"
                        >
                          Clear ({selectedModules.length})
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(overview?.modules || []).map((m) => {
                        const picked = selectedModules.includes(m.slug);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => toggleModule(m.slug)}
                            className={`rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                              picked
                                ? "border-blue-500 bg-blue-600/25 font-semibold text-blue-200"
                                : "border-gray-800 bg-gray-950 text-gray-300 hover:border-gray-700"
                            }`}
                          >
                            {m.title} ({m.solvedCount}/{m.problemCount})
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={creatingContest || easyCount + mediumCount + hardCount === 0}
                    className="rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-40"
                  >
                    {creatingContest ? "Building Contest..." : "⚡ Launch Timed Contest Arena"}
                  </button>
                </>
              ) : (
                /* DIRECT DSA CONTEST JSON IMPORT */
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_auto_auto]">
                    <input
                      value={contestPromptHint}
                      onChange={(e) => setContestPromptHint(e.target.value)}
                      placeholder="Prompt goal (e.g., Google OA: Graphs + Trees, 3 problems)"
                      className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-gray-100"
                    />
                    <button
                      type="button"
                      onClick={() => copyPrompt("dsa", buildDsaContestPrompt())}
                      className="rounded-lg border border-blue-500/50 bg-blue-600/20 px-3 py-2 font-semibold text-blue-200 hover:bg-blue-600/30"
                    >
                      {copiedKey === "dsa" ? "✓ Prompt Copied!" : "📋 Copy Ready DSA Prompt"}
                    </button>
                    <label className="cursor-pointer rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-center text-gray-200 hover:bg-gray-800">
                      📁 Upload .json
                      <input
                        type="file"
                        accept=".json,application/json"
                        onChange={(e) => handleJsonFileRead(e, setContestRawJson)}
                        className="hidden"
                      />
                    </label>
                  </div>

                  <textarea
                    rows={8}
                    spellCheck={false}
                    value={contestRawJson}
                    onChange={(e) => setContestRawJson(e.target.value)}
                    placeholder='Paste JSON from Gemini / ChatGPT / Claude here: { "title": "Amazon OA", "problems": [{ "title": "...", "difficulty": "MEDIUM", "statement": "...", "starterCpp": "...", "harnessCpp": "...", "testCasesJson": [...] }] }'
                    className="w-full rounded-lg border border-gray-700 bg-gray-950 p-3 font-mono text-[11px] text-emerald-200 focus:border-emerald-500 focus:outline-none"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px]">
                      {contestJsonPreview?.valid && (
                        <span className="text-emerald-400">
                          ✓ Valid JSON: <b>{contestJsonPreview.title}</b> ({contestJsonPreview.count}{" "}
                          {contestJsonPreview.kind})
                        </span>
                      )}
                      {contestJsonPreview?.error && (
                        <span className="text-rose-400">✗ JSON Error: {contestJsonPreview.error}</span>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={creatingContest || !contestJsonPreview?.valid}
                      className="rounded-lg bg-emerald-600 px-5 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
                    >
                      {creatingContest ? "Seeding & Launching..." : "⚡ Seed Problems & Launch Contest"}
                    </button>
                  </div>
                </div>
              )}
            </form>
          ) : (
            /* LIVE CONTEST ARENA (40% Left Statement | 60% Right Editor + Bottom Output) */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/40 bg-gray-900 px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-white">{activeContest.title}</span>
                  <div className="flex gap-1">
                    {contestProblems.map((p, i) => {
                      const passed = contestRuns[p.slug]?.passed;
                      return (
                        <button
                          key={p.slug}
                          onClick={() => setActiveProbIdx(i)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                            activeProbIdx === i
                              ? "border-blue-400 bg-blue-600 text-white"
                              : passed
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                              : "border-gray-700 bg-gray-950 text-gray-300"
                          }`}
                        >
                          Q{i + 1} {passed ? "✓" : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <span
                    className={`rounded-lg border px-3 py-1 font-mono text-xs font-bold ${
                      contestOvertime
                        ? "border-rose-500/50 bg-rose-950/50 text-rose-300"
                        : "border-emerald-500/40 bg-emerald-950/30 text-emerald-300"
                    }`}
                  >
                    {contestOvertime
                      ? `OVERTIME +${formatClock(contestElapsed - activeContest.totalTargetSec)}`
                      : `LEFT ${formatClock(contestRemaining)}`}
                  </span>
                  {!contestReport && (
                    <button
                      onClick={() => setContestRunning((r) => !r)}
                      className="rounded border border-gray-700 px-2.5 py-1 text-xs text-gray-200 hover:bg-gray-800"
                    >
                      {contestRunning ? "Pause" : "Resume"}
                    </button>
                  )}
                  <button
                    onClick={handleFinishContest}
                    className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    Finish &amp; Report
                  </button>
                  <button
                    onClick={() => {
                      setActiveContest(null);
                      setContestReport(null);
                    }}
                    className="rounded border border-gray-700 px-2.5 py-1 text-xs text-gray-400 hover:bg-gray-800"
                  >
                    Exit
                  </button>
                </div>
              </div>

              {contestReport && (
                <div className="space-y-2 rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-emerald-300">
                      Contest Complete: {contestReport.solvedCount}/{contestReport.totalProblems} Solved
                    </h4>
                    <span className="text-amber-300">
                      Overtime: {Math.round((contestReport.totalOvertimeSec || 0) / 60)} min
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap rounded-lg border border-gray-800 bg-gray-950 p-3 text-gray-200">
                    {contestReport.aiReview}
                  </div>
                </div>
              )}

              {currentContestProb && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-10">
                  <div className="h-[68vh] space-y-3 overflow-y-auto rounded-xl border border-gray-800 bg-gray-900 p-4 lg:col-span-4">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-white">
                        Q{activeProbIdx + 1}. {currentContestProb.title}
                      </h4>
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-bold ${diffPill(
                          currentContestProb.difficulty
                        )}`}
                      >
                        {currentContestProb.difficulty}
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-400">
                      Target: {currentContestProb.targetMinutes}m · Spent on Q{activeProbIdx + 1}:{" "}
                      {formatClock(probTimeMap[currentContestProb.slug] || 0)}
                    </p>
                    <div className="whitespace-pre-wrap rounded-lg border border-gray-800 bg-gray-950 p-3 text-xs leading-relaxed text-gray-200">
                      {currentContestProb.statement}
                    </div>
                  </div>

                  <div className="flex h-[68vh] flex-col gap-2.5 rounded-xl border border-gray-800 bg-gray-900 p-3 lg:col-span-6">
                    <div className="flex items-center justify-between border-b border-gray-800 pb-2">
                      <select
                        value={contestLang}
                        onChange={(e) => setContestLang(e.target.value)}
                        className="rounded border border-gray-700 bg-gray-950 px-2.5 py-1 text-xs text-gray-100"
                      >
                        <option value="cpp">C++20 (g++ Harness)</option>
                        <option value="python">Python 3</option>
                        <option value="javascript">JavaScript (Node)</option>
                      </select>
                      <button
                        onClick={handleRunContestProblem}
                        disabled={submittingProb}
                        className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {submittingProb ? "Testing..." : `▶ Submit Q${activeProbIdx + 1} (Ctrl+Enter)`}
                      </button>
                    </div>

                    <CodeEditorBox
                      value={codeMap[currentContestProb.slug] || ""}
                      onChange={(val) =>
                        setCodeMap((prev) => ({ ...prev, [currentContestProb.slug]: val }))
                      }
                      onRun={handleRunContestProblem}
                      language={contestLang}
                    />

                    {contestRuns[currentContestProb.slug]?.execResult && (
                      <div className="max-h-36 overflow-y-auto rounded-lg border border-gray-800 bg-gray-950 p-2.5 font-mono text-xs">
                        {contestRuns[currentContestProb.slug].execResult.compileError ? (
                          <pre className="whitespace-pre-wrap text-rose-400">
                            {contestRuns[currentContestProb.slug].execResult.compileError}
                          </pre>
                        ) : (
                          <div className="space-y-1">
                            <span
                              className={`font-bold ${
                                contestRuns[currentContestProb.slug].passed
                                  ? "text-emerald-400"
                                  : "text-rose-400"
                              }`}
                            >
                              {contestRuns[currentContestProb.slug].passed
                                ? "✓ ALL TEST CASES ACCEPTED"
                                : "✗ SOME TEST CASES FAILED"}
                            </span>
                            {(contestRuns[currentContestProb.slug].execResult.results || []).map(
                              (r, idx) => (
                                <div key={idx} className="text-[11px] text-gray-300">
                                  Case {idx + 1}:{" "}
                                  <b className={r.passed ? "text-emerald-400" : "text-rose-400"}>
                                    {r.status}
                                  </b>{" "}
                                  (got: {r.actual} | expected: {r.expected})
                                </div>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 3: QUIZZES, APTITUDE, 2ND SEM & MOCK INTERVIEWS ==================== */}
      {subTab === "mocks" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* LEFT: Aptitude, 2nd Sem & Placement MCQ Mock Test */}
          <div className="space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4 text-xs">
            <div className="flex items-center justify-between border-b border-gray-800 pb-2">
              <div>
                <h3 className="text-sm font-bold text-white">
                  📝 Aptitude, 2nd Sem &amp; CS MCQ Mock Tests
                </h3>
                <p className="text-[11px] text-gray-400">
                  Quizzes, Mid-Sem / End-Sem, Quant/Reasoning, Core CS + Direct JSON Import
                </p>
              </div>
              {activeMcq && (
                <button
                  onClick={() => {
                    setActiveMcq(null);
                    setMcqResult(null);
                  }}
                  className="rounded border border-gray-700 px-2.5 py-1 text-[11px] text-gray-300 hover:bg-gray-800"
                >
                  New Test
                </button>
              )}
            </div>

            {!activeMcq ? (
              <form onSubmit={handleGenerateMcq} className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMcqJsonMode(false)}
                    className={`rounded-lg border px-3 py-1 font-semibold ${
                      !mcqJsonMode ? "border-blue-500 bg-blue-600 text-white" : "border-gray-700 text-gray-400"
                    }`}
                  >
                    AI Generate Test
                  </button>
                  <button
                    type="button"
                    onClick={() => setMcqJsonMode(true)}
                    className={`rounded-lg border px-3 py-1 font-semibold ${
                      mcqJsonMode ? "border-emerald-500 bg-emerald-600 text-white" : "border-gray-700 text-gray-400"
                    }`}
                  >
                    📥 Import MCQ JSON (External AI)
                  </button>
                </div>

                {/* Shared Subject / Exam Style / Syllabus controls (power BOTH AI Generator and Copy Prompt!) */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select
                    value={mcqSubject}
                    onChange={(e) => setMcqSubject(e.target.value)}
                    className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-gray-100 sm:col-span-3"
                  >
                    {MCQ_SUBJECT_GROUPS.map((g) => (
                      <optgroup key={g.group} label={g.group}>
                        {g.items.map((item) => (
                          <option key={item} value={item}>
                            {item === "__CUSTOM__" ? "➕ Custom Subject / 2nd Sem Course Code..." : item}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>

                  {mcqSubject === "__CUSTOM__" && (
                    <input
                      value={mcqCustomSubject}
                      onChange={(e) => setMcqCustomSubject(e.target.value)}
                      placeholder="Enter subject / course code (e.g., CS5205 Compiler Design)"
                      className="rounded-lg border border-blue-500/50 bg-gray-950 px-3 py-2 text-gray-100 sm:col-span-3"
                    />
                  )}

                  <input
                    value={mcqTopicFocus}
                    onChange={(e) => setMcqTopicFocus(e.target.value)}
                    placeholder="Specific syllabus topics for quiz/mid-sem (optional, e.g., Pumping Lemma, PDA, CFG)..."
                    className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-gray-100 sm:col-span-3"
                  />

                  <select
                    value={mcqExamStyle}
                    onChange={(e) => setMcqExamStyle(e.target.value)}
                    className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-gray-100"
                  >
                    {EXAM_STYLES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>

                  <select
                    value={mcqDiff}
                    onChange={(e) => setMcqDiff(e.target.value)}
                    className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-gray-100"
                  >
                    <option value="EASY">EASY</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HARD">HARD</option>
                  </select>

                  <select
                    value={mcqCount}
                    onChange={(e) => setMcqCount(Number(e.target.value))}
                    className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-gray-100"
                  >
                    <option value={5}>5 Questions</option>
                    <option value={10}>10 Questions</option>
                    <option value={15}>15 Questions</option>
                    <option value={20}>20 Questions</option>
                  </select>
                </div>

                {!mcqJsonMode ? (
                  <button
                    type="submit"
                    disabled={generatingMcq || (mcqSubject === "__CUSTOM__" && !mcqCustomSubject.trim())}
                    className="w-full rounded-lg bg-blue-600 py-2 font-bold text-white hover:bg-blue-500 disabled:opacity-40"
                  >
                    {generatingMcq ? "Generating Quiz..." : `⚡ Generate & Start ${mcqCount}Q Test →`}
                  </button>
                ) : (
                  <div className="space-y-2 border-t border-gray-800 pt-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => copyPrompt("mcq", buildMcqPrompt())}
                        className="rounded-lg border border-blue-500/50 bg-blue-600/20 px-3 py-1.5 font-semibold text-blue-200 hover:bg-blue-600/30"
                      >
                        {copiedKey === "mcq" ? "✓ MCQ Prompt Copied!" : "📋 Copy Ready MCQ Prompt"}
                      </button>
                      <label className="cursor-pointer rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-gray-200 hover:bg-gray-800">
                        📁 Upload .json
                        <input
                          type="file"
                          accept=".json,application/json"
                          onChange={(e) => handleJsonFileRead(e, setMcqRawJson)}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <textarea
                      rows={6}
                      spellCheck={false}
                      value={mcqRawJson}
                      onChange={(e) => setMcqRawJson(e.target.value)}
                      placeholder='Paste JSON from Gemini / GPT / Claude (supports `questions: [{ question / questionText, options, correctIndex / correctAnswer, explanation }]`)...'
                      className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2.5 font-mono text-[11px] text-emerald-200"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px]">
                        {mcqJsonPreview?.valid && (
                          <span className="text-emerald-400">
                            ✓ Valid JSON: <b>{mcqJsonPreview.title}</b> ({mcqJsonPreview.count} Qs)
                          </span>
                        )}
                        {mcqJsonPreview?.error && (
                          <span className="text-rose-400">✗ {mcqJsonPreview.error}</span>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={generatingMcq || !mcqJsonPreview?.valid}
                        className="rounded-lg bg-emerald-600 px-4 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
                      >
                        {generatingMcq ? "Importing..." : "⚡ Seed & Start MCQ Test"}
                      </button>
                    </div>
                  </div>
                )}
              </form>
            ) : (
              /* Active MCQ Quiz Player */
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-lg bg-gray-950 px-3 py-2">
                  <span className="font-bold text-blue-300">{activeMcq.title}</span>
                  <span className="font-mono text-amber-300">⏱ {formatClock(mcqElapsed)}</span>
                </div>

                {mcqResult && (
                  <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/20 p-3">
                    <p className="text-sm font-bold text-emerald-300">
                      Score: {mcqResult.score}/{mcqResult.total} ({mcqResult.accuracyPct}%)
                    </p>
                    {mcqResult.weakTopics?.length > 0 && (
                      <p className="mt-1 text-[11px] text-amber-200">
                        Topics to revise: {mcqResult.weakTopics.join(", ")}
                      </p>
                    )}
                  </div>
                )}

                <div className="max-h-[46vh] space-y-3 overflow-y-auto pr-1">
                  {(mcqResult ? mcqResult.graded : activeMcq.questions).map((q, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded-lg border border-gray-800 bg-gray-950 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase text-indigo-300">
                          Q{idx + 1} · {q.topic}
                        </span>
                        {mcqResult && (
                          <span className={q.isCorrect ? "text-emerald-400" : "text-rose-400"}>
                            {q.isCorrect ? "✓ Correct" : "✗ Incorrect"}
                          </span>
                        )}
                      </div>
                      <p className="whitespace-pre-wrap text-xs font-medium text-gray-100">{q.question}</p>
                      <div className="space-y-1.5">
                        {q.options.map((opt, oIdx) => {
                          const selected = mcqAnswers[idx] === oIdx;
                          let cls = "border-gray-800 bg-gray-900 text-gray-300 hover:border-gray-700";
                          if (mcqResult) {
                            if (oIdx === q.correctIndex)
                              cls = "border-emerald-500 bg-emerald-500/20 text-emerald-200 font-semibold";
                            else if (selected)
                              cls = "border-rose-500 bg-rose-500/20 text-rose-200";
                          } else if (selected) {
                            cls = "border-blue-500 bg-blue-600/25 text-white font-semibold";
                          }
                          return (
                            <button
                              key={oIdx}
                              type="button"
                              disabled={Boolean(mcqResult)}
                              onClick={() => setMcqAnswers((prev) => ({ ...prev, [idx]: oIdx }))}
                              className={`block w-full rounded border px-2.5 py-1.5 text-left text-[11px] transition ${cls}`}
                            >
                              {String.fromCharCode(65 + oIdx)}. {opt}
                            </button>
                          );
                        })}
                      </div>
                      {mcqResult && q.explanation && (
                        <p className="rounded bg-blue-950/30 p-2 text-[11px] text-blue-200">
                          <b>Explanation:</b> {q.explanation}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                {!mcqResult && (
                  <button
                    onClick={handleSubmitMcq}
                    className="w-full rounded-lg bg-emerald-600 py-2 font-bold text-white hover:bg-emerald-500"
                  >
                    Submit &amp; Grade Mock Test
                  </button>
                )}
              </div>
            )}
          </div>

          {/* RIGHT: Resume-Aware Spoken Mock Interview (AI Generator + Direct JSON Import) */}
          <form
            onSubmit={handleLaunchMockInterview}
            className="space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
              <div>
                <h3 className="text-sm font-bold text-white">
                  🎙️ Personalized Spoken Mock Interview
                </h3>
                <p className="text-[11px] text-gray-400">
                  Generate with AI or paste Resume-tailored JSON from Gemini / GPT / Claude → launches in Voice Mirror!
                </p>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setIntMode("generate")}
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${
                    intMode === "generate" ? "border-indigo-500 bg-indigo-600 text-white" : "border-gray-700 text-gray-400"
                  }`}
                >
                  AI Generate
                </button>
                <button
                  type="button"
                  onClick={() => setIntMode("import")}
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${
                    intMode === "import" ? "border-emerald-500 bg-emerald-600 text-white" : "border-gray-700 text-gray-400"
                  }`}
                >
                  📥 Import JSON
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-gray-400">Target Role</label>
                <input
                  value={intRole}
                  onChange={(e) => setIntRole(e.target.value)}
                  className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-gray-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-gray-400">Company / Bar</label>
                <input
                  value={intCompany}
                  onChange={(e) => setIntCompany(e.target.value)}
                  className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-gray-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-gray-400">Interview Round</label>
                <select
                  value={intRound}
                  onChange={(e) => setIntRound(e.target.value)}
                  className="w-full rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-gray-100"
                >
                  <option value="Technical + Project Deep-Dive">Technical + Project Deep-Dive</option>
                  <option value="DSA Approach & Complexity Walkthrough">DSA Walkthrough</option>
                  <option value="System Design & Backend Scalability">System Design &amp; Backend</option>
                  <option value="HR & Behavioral (STAR Method)">HR &amp; Behavioral (STAR)</option>
                  <option value="M.Tech 2nd Sem Viva / Research Defense">M.Tech 2nd Sem Viva / Defense</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-gray-400">Language</label>
                <select
                  value={intLang}
                  onChange={(e) => setIntLang(e.target.value)}
                  className="w-full rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-gray-100"
                >
                  <option value="en">English (Global Tech)</option>
                  <option value="hi">Hindi (Professional)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-gray-400">
                Resume / Project Highlights (used by BOTH AI Generator &amp; Copy Prompt)
              </label>
              <textarea
                rows={intMode === "import" ? 3 : 5}
                value={intResume}
                onChange={(e) => setIntResume(e.target.value)}
                placeholder="Paste key projects (e.g., PrepOS/AutoGrader WSL2 Sandbox, Gate Guide AI, PyTorch LSTM/GRU, React Native internship)..."
                className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2.5 text-xs leading-relaxed text-gray-100"
              />
            </div>

            {intMode === "import" ? (
              <div className="space-y-2 border-t border-gray-800 pt-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyPrompt("interview", buildInterviewPrompt())}
                    className="rounded-lg border border-blue-500/50 bg-blue-600/20 px-3 py-1.5 font-semibold text-blue-200 hover:bg-blue-600/30"
                  >
                    {copiedKey === "interview" ? "✓ Interview Prompt Copied!" : "📋 Copy Ready Interview Prompt"}
                  </button>
                  <label className="cursor-pointer rounded-lg border border-gray-700 bg-gray-950 px-3 py-1.5 text-gray-200 hover:bg-gray-800">
                    📁 Upload .json
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={(e) => handleJsonFileRead(e, setIntRawJson)}
                      className="hidden"
                    />
                  </label>
                </div>

                <textarea
                  rows={5}
                  spellCheck={false}
                  value={intRawJson}
                  onChange={(e) => setIntRawJson(e.target.value)}
                  placeholder='Paste Mock Interview JSON from Gemini / GPT / Claude ({ "title": "...", "turns": [...] })...'
                  className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2.5 font-mono text-[11px] text-emerald-200"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px]">
                    {intJsonPreview?.valid && (
                      <span className="text-emerald-400">
                        ✓ Valid JSON: <b>{intJsonPreview.title}</b> ({intJsonPreview.turns} turns)
                      </span>
                    )}
                    {intJsonPreview?.error && (
                      <span className="text-rose-400">✗ {intJsonPreview.error}</span>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={generatingInt || !intJsonPreview?.valid}
                    className="rounded-lg bg-emerald-600 px-4 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    {generatingInt ? "Importing..." : "⚡ Import & Launch in Voice Mirror →"}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="submit"
                disabled={generatingInt}
                className="w-full rounded-lg bg-indigo-600 py-2.5 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {generatingInt
                  ? "AI Generating Personalized Interview..."
                  : "🎙️ Generate & Launch Spoken Mock Interview →"}
              </button>
            )}
          </form>
        </div>
      )}
    </div>
  );
}