require("dotenv").config();
const { Pool } = require("pg");
const { PrismaPg } = require("@prisma/adapter-pg");
const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");

const connectionString = process.env.DATABASE_URL;
const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log("🌱 Starting PrepOS + AutoGrader Fresh Database Seeding...");

  // 1. Wipe old data (PrepOS + AutoGrader)
  await prisma.readingAttempt.deleteMany({});
  await prisma.bookParagraph.deleteMany({});
  await prisma.bookSource.deleteMany({});
  await prisma.speakingTurn.deleteMany({});
  await prisma.solveSession.deleteMany({});
  await prisma.contest.deleteMany({});
  await prisma.problemNote.deleteMany({});
  await prisma.audioAsset.deleteMany({});
  await prisma.dailyMission.deleteMany({});
  await prisma.streakState.deleteMany({});
  await prisma.dsaProblem.deleteMany({});
  await prisma.dsaModule.deleteMany({});
  await prisma.dsaTrack.deleteMany({});

  await prisma.submission.deleteMany({});
  await prisma.problem.deleteMany({});
  await prisma.course.deleteMany({});
  await prisma.user.deleteMany({});
  console.log("🧹 Cleared old data.");

  const defaultPassword = await bcrypt.hash("password123", 10);

  // 2. Users
  const instructor = await prisma.user.create({
    data: {
      name: "Dr. Alan Turing",
      email: "alan@iitp.ac.in",
      password: defaultPassword,
      role: "INSTRUCTOR",
    },
  });

  const azim = await prisma.user.create({
    data: {
      name: "Azim Khairdi",
      email: "azim@iitp.ac.in",
      password: defaultPassword,
      role: "STUDENT",
    },
  });

  const rahul = await prisma.user.create({
    data: {
      name: "Rahul Sharma",
      email: "rahul@iitp.ac.in",
      password: defaultPassword,
      role: "STUDENT",
    },
  });

  // 3. Course & 4 Demo AutoGrader Programs
  const course = await prisma.course.create({
    data: {
      name: "CS5101: Design and Analysis of Algorithms",
      code: "CS5101",
      instructorId: instructor.id,
      students: { connect: [{ id: azim.id }, { id: rahul.id }] },
    },
  });

  const demoProblemsData = [
    {
      title: "Add Two Integers Safely",
      statement:
        "Read two integers separated by space. Print their sum avoiding overflow.",
      timeLimitSec: 1,
      memoryLimitMb: 64,
      rules: {
        metrics: [
          { name: "logical", weight: 0.5 },
          { name: "complexity", weight: 0.5 },
        ],
      },
    },
    {
      title: "Reverse Array In-Place",
      statement: "Read N and N integers. Print the array in reverse order.",
      timeLimitSec: 1,
      memoryLimitMb: 64,
      rules: {
        metrics: [
          { name: "logical", weight: 0.6 },
          { name: "complexity", weight: 0.4 },
        ],
      },
    },
    {
      title: "Palindrome String Check",
      statement: "Read a lowercase string and print YES if palindrome else NO.",
      timeLimitSec: 1,
      memoryLimitMb: 64,
      rules: {
        metrics: [
          { name: "logical", weight: 0.7 },
          { name: "complexity", weight: 0.3 },
        ],
      },
    },
    {
      title: "Max Subarray Sum (Kadane)",
      statement:
        "Read N and N integers. Print the maximum contiguous subarray sum.",
      timeLimitSec: 1,
      memoryLimitMb: 64,
      rules: {
        metrics: [
          { name: "logical", weight: 0.5 },
          { name: "complexity", weight: 0.5 },
        ],
      },
    },
  ];

  const createdLegacyProblems = [];
  for (const p of demoProblemsData) {
    const rec = await prisma.problem.create({
      data: {
        ...p,
        instructorId: instructor.id,
        courseId: course.id,
      },
    });
    createdLegacyProblems.push(rec);
  }

  await prisma.submission.createMany({
    data: [
      {
        studentId: azim.id,
        problemId: createdLegacyProblems[0].id,
        status: "COMPLETED",
        finalScore: 100,
        attemptNumber: 1,
        code: `#include <stdio.h>\nint main(){long long a,b;if(scanf("%lld %lld",&a,&b)==2)printf("%lld\\n",a+b);return 0;}`,
        report: { feedback: "Clean overflow-safe C submission." },
      },
      {
        studentId: azim.id,
        problemId: createdLegacyProblems[1].id,
        status: "COMPLETED",
        finalScore: 95,
        attemptNumber: 1,
        code: `#include <stdio.h>\nint main(){int n;scanf("%d",&n);int a[1000];for(int i=0;i<n;i++)scanf("%d",&a[i]);for(int i=n-1;i>=0;i--)printf("%d ",a[i]);return 0;}`,
        report: { feedback: "Good; consider dynamic allocation for large N." },
      },
      {
        studentId: rahul.id,
        problemId: createdLegacyProblems[2].id,
        status: "COMPLETED",
        finalScore: 90,
        attemptNumber: 1,
        code: `#include <stdio.h>\n#include <string.h>\nint main(){char s[1005];scanf("%1004s",s);int l=0,r=strlen(s)-1,ok=1;while(l<r){if(s[l++]!=s[r--]){ok=0;break;}}printf("%s\\n",ok?"YES":"NO");return 0;}`,
        report: { feedback: "Optimal two-pointer check." },
      },
      {
        studentId: rahul.id,
        problemId: createdLegacyProblems[3].id,
        status: "FAILED",
        finalScore: 45,
        attemptNumber: 1,
        code: `#include <stdio.h>\nint main(){printf("0\\n");return 0;}`,
        report: { error: "Failed hidden cases: Kadane logic missing." },
      },
    ],
  });

  // 4. PrepOS DSA Track + 4 Starter LeetCode-Style C++20 Problems
  const track = await prisma.dsaTrack.create({
    data: {
      slug: "striver-a2z-core",
      title: "Striver A2Z Core (PrepOS)",
      sourceUrl: "https://takeuforward.org/dashboard",
      modules: {
        create: [
          {
            title: "Arrays & Hashing",
            order: 1,
            problems: {
              create: [
                {
                  slug: "two-sum",
                  title: "Two Sum",
                  difficulty: "EASY",
                  leetcodeUrl: "https://leetcode.com/problems/two-sum/",
                  tufUrl:
                    "https://takeuforward.org/data-structure/two-sum-check-if-a-pair-with-given-sum-exists-in-array/",
                  targetMinutes: 20,
                  starterCpp: `class Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        \n    }\n};`,
                  starterPy: `class Solution:\n    def twoSum(self, nums: list[int], target: int) -> list[int]:\n        pass`,
                  harnessCpp: `#include <bits/stdc++.h>\nusing namespace std;\nint main(){\n    int n, target; if(!(cin>>n>>target)) return 0;\n    vector<int> nums(n); for(int i=0;i<n;i++) cin>>nums[i];\n    Solution s; auto ans = s.twoSum(nums, target);\n    if(ans.size()==2){ if(ans[0]>ans[1]) swap(ans[0],ans[1]); cout<<ans[0]<<" "<<ans[1]<<"\\n"; }\n    return 0;\n}`,
                  testCasesJson: [
                    { input: "4 9\n2 7 11 15\n", expected: "0 1" },
                    { input: "3 6\n3 2 4\n", expected: "1 2" },
                  ],
                  hintsJson: [
                    "Think about what value you need for each element `x`: `target - x`.",
                    "Use a hash map (`unordered_map<int, int>`) for O(1) lookup.",
                    "Check map before inserting current index to avoid reusing same element.",
                  ],
                },
                {
                  slug: "maximum-subarray",
                  title: "Maximum Subarray",
                  difficulty: "MEDIUM",
                  leetcodeUrl:
                    "https://leetcode.com/problems/maximum-subarray/",
                  tufUrl:
                    "https://takeuforward.org/data-structure/kadanes-algorithm-maximum-subarray-sum-in-an-array/",
                  targetMinutes: 25,
                  starterCpp: `class Solution {\npublic:\n    int maxSubArray(vector<int>& nums) {\n        \n    }\n};`,
                  starterPy: `class Solution:\n    def maxSubArray(self, nums: list[int]) -> int:\n        pass`,
                  harnessCpp: `#include <bits/stdc++.h>\nusing namespace std;\nint main(){\n    int n; if(!(cin>>n)) return 0;\n    vector<int> nums(n); for(int i=0;i<n;i++) cin>>nums[i];\n    Solution s; cout<<s.maxSubArray(nums)<<"\\n"; return 0;\n}`,
                  testCasesJson: [
                    { input: "9\n-2 1 -3 4 -1 2 1 -5 4\n", expected: "6" },
                    { input: "1\n1\n", expected: "1" },
                  ],
                  hintsJson: [
                    "Kadane's algorithm tracks current subarray sum vs starting fresh at `nums[i]`.",
                    "Initialize `best` to `nums[0]` (not 0) to handle all-negative arrays.",
                  ],
                },
              ],
            },
          },
          {
            title: "Binary Search",
            order: 2,
            problems: {
              create: [
                {
                  slug: "binary-search",
                  title: "Binary Search",
                  difficulty: "EASY",
                  leetcodeUrl: "https://leetcode.com/problems/binary-search/",
                  tufUrl:
                    "https://takeuforward.org/data-structure/binary-search-explained/",
                  targetMinutes: 15,
                  starterCpp: `class Solution {\npublic:\n    int search(vector<int>& nums, int target) {\n        \n    }\n};`,
                  starterPy: `class Solution:\n    def search(self, nums: list[int], target: int) -> int:\n        pass`,
                  harnessCpp: `#include <bits/stdc++.h>\nusing namespace std;\nint main(){\n    int n, target; if(!(cin>>n>>target)) return 0;\n    vector<int> nums(n); for(int i=0;i<n;i++) cin>>nums[i];\n    Solution s; cout<<s.search(nums, target)<<"\\n"; return 0;\n}`,
                  testCasesJson: [
                    { input: "6 9\n-1 0 3 5 9 12\n", expected: "4" },
                    { input: "6 2\n-1 0 3 5 9 12\n", expected: "-1" },
                  ],
                  hintsJson: [
                    "Maintain `lo = 0`, `hi = n - 1`.",
                    "Use `mid = lo + (hi - lo) / 2` to avoid overflow.",
                  ],
                },
              ],
            },
          },
          {
            title: "Sliding Window",
            order: 3,
            problems: {
              create: [
                {
                  slug: "longest-substring-without-repeating-characters",
                  title: "Longest Substring Without Repeating Characters",
                  difficulty: "MEDIUM",
                  leetcodeUrl:
                    "https://leetcode.com/problems/longest-substring-without-repeating-characters/",
                  tufUrl:
                    "https://takeuforward.org/data-structure/length-of-longest-substring-without-any-repeating-character/",
                  targetMinutes: 30,
                  starterCpp: `class Solution {\npublic:\n    int lengthOfLongestSubstring(string s) {\n        \n    }\n};`,
                  starterPy: `class Solution:\n    def lengthOfLongestSubstring(self, s: str) -> int:\n        pass`,
                  harnessCpp: `#include <bits/stdc++.h>\nusing namespace std;\nint main(){\n    string s; if(!getline(cin, s)) return 0;\n    Solution sol; cout<<sol.lengthOfLongestSubstring(s)<<"\\n"; return 0;\n}`,
                  testCasesJson: [
                    { input: "abcabcbb\n", expected: "3" },
                    { input: "bbbbb\n", expected: "1" },
                  ],
                  hintsJson: [
                    "Maintain a sliding window `[left, right]` with last-seen character indices.",
                    "Move `left = max(left, lastPos[c] + 1)` on duplicate.",
                  ],
                },
              ],
            },
          },
        ],
      },
    },
  });

  // 5. Initial Streak & Today's Daily Mission for Azim
  const todayKey = new Date().toISOString().slice(0, 10);
  await prisma.streakState.create({
    data: {
      userId: azim.id,
      currentStreak: 0,
      bestStreak: 0,
      freezesLeft: 1,
    },
  });

  await prisma.dailyMission.create({
    data: {
      userId: azim.id,
      dateKey: todayKey,
      targetMinutes: 25,
      speakingDone: false,
      readingDone: false,
      dsaDone: false,
    },
  });

  console.log(
    `✅ Seeded track "${track.slug}" + 4 legacy demo programs + Azim's mission (${todayKey}).`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
