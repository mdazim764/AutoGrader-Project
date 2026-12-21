require("dotenv").config();
const fs = require("fs");
const path = require("path");
const prisma = require("../src/db");

async function main() {
  const filePath = path.join(__dirname, "data", "comm_course_seed.json");
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));

  let lessonCount = 0;
  for (const c of data.courses) {
    const course = await prisma.commCourse.upsert({
      where: { slug: c.slug },
      create: {
        slug: c.slug,
        title: c.title,
        language: c.language,
        level: c.level,
        description: c.description || "",
      },
      update: {
        title: c.title,
        language: c.language,
        level: c.level,
        description: c.description || "",
      },
    });

    for (const l of c.lessons) {
      await prisma.commLesson.upsert({
        where: { slug: l.slug },
        create: {
          slug: l.slug,
          courseId: course.id,
          order: l.order,
          title: l.title,
          category: l.category,
          difficulty: l.difficulty,
          scenario: l.scenario,
          partnerRole: l.partnerRole,
          userRole: l.userRole,
          voiceName: l.voiceName,
          turnsJson: l.turns,
        },
        update: {
          order: l.order,
          title: l.title,
          category: l.category,
          difficulty: l.difficulty,
          scenario: l.scenario,
          partnerRole: l.partnerRole,
          userRole: l.userRole,
          voiceName: l.voiceName,
          turnsJson: l.turns,
        },
      });
      lessonCount++;
    }
  }

  console.log(
    `Seeded ${data.courses.length} communication courses and ${lessonCount} lessons.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
