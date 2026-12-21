require("dotenv").config();
const express = require("express");
const cors = require("cors");
const prisma = require("./db");
const authRoutes = require("./routes/auth.routes");
const problemRoutes = require("./routes/problem.routes");
const submissionRoutes = require("./routes/submission.routes");
const prepOsRouter = require("./routes/prep-os");

const app = express();

app.use(cors());
app.use(express.json({ limit: "256kb" }));
app.use("/api/auth", authRoutes);
app.use("/api/problems", problemRoutes);
app.use("/api/submissions", submissionRoutes);
app.locals.prisma = prisma;
app.use("/api/prep", prepOsRouter);
app.use("/api/prep/comm", require("./routes/comm-coach"));

module.exports = app;
