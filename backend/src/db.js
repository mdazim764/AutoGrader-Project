// src/db.js
const { Pool } = require("pg");
const { PrismaPg } = require("@prisma/adapter-pg");
const { PrismaClient } = require("@prisma/client");

const connectionString = process.env.DATABASE_URL;

const pool = new Pool({
  connectionString,
  max: 5,
  idleTimeoutMillis: 20000, // Supabase idle drop se pehle khud release kare
  connectionTimeoutMillis: 15000, // Slow network par 15s tak wait kare
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  ssl: /supabase\.com/i.test(connectionString || "")
    ? { rejectUnauthorized: false }
    : undefined,
});

// Idle client drop hone par Node crash na ho
pool.on("error", (err) => {
  console.error("[PG Pool idle error]", err.message);
});

const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

module.exports = prisma;
