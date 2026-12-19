require("dotenv").config();
const fs = require("fs");
const path = require("path");
const prisma = require("../src/db");

async function main() {
  const dataDir = path.join(__dirname, "data");
  const dsaData = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dsa_sheet_seed.json"), "utf8"),
  );
  const plData = JSON.parse(
    fs.readFileSync(
      path.join(dataDir, "placement_playlists_seed.json"),
      "utf8",
    ),
  );

  // 1. Upsert DSA Track, Modules & Problems
  const track = await prisma.dsaTrack.upsert({
    where: { slug: dsaData.track.slug },
    create: {
      slug: dsaData.track.slug,
      title: dsaData.track.title,
      sourceUrl: dsaData.track.sourceUrl,
    },
    update: {
      title: dsaData.track.title,
      sourceUrl: dsaData.track.sourceUrl,
    },
  });

  let problemCount = 0;
  for (const mod of dsaData.modules) {
    const dbMod = await prisma.dsaModule.upsert({
      where: { slug: mod.slug },
      create: {
        slug: mod.slug,
        title: mod.title,
        order: mod.order,
        playlistSlug: mod.playlistSlug || null,
        trackId: track.id,
      },
      update: {
        title: mod.title,
        order: mod.order,
        playlistSlug: mod.playlistSlug || null,
      },
    });

    for (const p of mod.problems) {
      await prisma.dsaProblem.upsert({
        where: { slug: p.slug },
        create: {
          slug: p.slug,
          title: p.title,
          statement: p.statement || "",
          companyTags: p.companyTags || [],
          playlistSlug: mod.playlistSlug || null,
          moduleId: dbMod.id,
          difficulty: p.difficulty,
          leetcodeUrl: p.leetcodeUrl || null,
          tufUrl: p.tufUrl || null,
          targetMinutes: p.targetMinutes || 25,
          starterCpp: p.starterCpp,
          harnessCpp: p.harnessCpp,
          testCasesJson: p.testCasesJson,
          hintsJson: p.hintsJson,
        },
        update: {
          title: p.title,
          statement: p.statement || "",
          companyTags: p.companyTags || [],
          playlistSlug: mod.playlistSlug || null,
          moduleId: dbMod.id, // <-- purane 4 problems ko naye modules me move karega bina session delete kiye
          difficulty: p.difficulty,
          leetcodeUrl: p.leetcodeUrl || null,
          tufUrl: p.tufUrl || null,
          targetMinutes: p.targetMinutes || 25,
          starterCpp: p.starterCpp,
          harnessCpp: p.harnessCpp,
          testCasesJson: p.testCasesJson,
          hintsJson: p.hintsJson,
        },
      });
      problemCount++;
    }
  }

  // Clean up old demo track (its 4 problems are now moved to striver-a2z-placement-master)
  await prisma.dsaTrack.deleteMany({ where: { slug: "striver-a2z-core" } });

  // 2. Upsert YouTube Playlists & Videos
  let videoCount = 0;
  for (const pl of plData.playlists) {
    const dbPl = await prisma.learningPlaylist.upsert({
      where: { slug: pl.slug },
      create: {
        slug: pl.slug,
        title: pl.title,
        category: pl.category,
        channel: pl.channel,
        youtubePlaylistId: pl.youtubePlaylistId,
        playlistUrl: pl.playlistUrl,
        thumbnailUrl: pl.thumbnailUrl || null,
        order: pl.order || 0,
      },
      update: {
        title: pl.title,
        category: pl.category,
        channel: pl.channel,
        thumbnailUrl: pl.thumbnailUrl || null,
        order: pl.order || 0,
      },
    });

    // 2. Upsert YouTube Playlists & Bulk-Insert Videos
    let videoCount = 0;
    for (const pl of plData.playlists) {
      const dbPl = await prisma.learningPlaylist.upsert({
        where: { slug: pl.slug },
        create: {
          slug: pl.slug,
          title: pl.title,
          category: pl.category,
          channel: pl.channel,
          youtubePlaylistId: pl.youtubePlaylistId,
          playlistUrl: pl.playlistUrl,
          thumbnailUrl: pl.thumbnailUrl || null,
          order: pl.order || 0,
        },
        update: {
          title: pl.title,
          category: pl.category,
          channel: pl.channel,
          thumbnailUrl: pl.thumbnailUrl || null,
          order: pl.order || 0,
        },
      });

      const videoRows = (pl.videos || []).map((v) => ({
        playlistId: dbPl.id,
        youtubeVideoId: v.youtubeVideoId,
        title: v.title,
        order: v.order,
        durationSec: v.durationSec || 0,
        thumbnailUrl:
          v.thumbnailUrl ||
          `https://i.ytimg.com/vi/${v.youtubeVideoId}/hqdefault.jpg`,
        linkedProblemSlug: v.linkedProblemSlug || null,
      }));

      if (videoRows.length > 0) {
        const inserted = await prisma.learningVideo.createMany({
          data: videoRows,
          skipDuplicates: true,
        });
        videoCount += inserted.count;
      }
    }
  }

  console.log(
    `✅ Seeded ${problemCount} DSA problems + ${plData.playlists.length} playlists (${videoCount} videos).`,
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
