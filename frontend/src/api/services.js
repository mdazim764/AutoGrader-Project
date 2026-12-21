import api from "./axios";

export const authAPI = {
  login: (credentials) => api.post("/auth/login", credentials),
};

export const problemAPI = {
  getAll: () => api.get("/problems"),
  create: (data) => api.post("/problems", data),
  update: (id, data) => api.put(`/problems/${id}`, data),
};

export const submissionAPI = {
  submitCode: (data) => api.post("/submissions", data),
  getLatest: (problemId) =>
    api.get("/submissions/latest", { params: { problemId } }),
  getReport: (id) => api.get(`/submissions/${id}`),
  getAll: () => api.get("/submissions"),
};

export const prepApi = {
  getDashboard: () => api.get("/prep/dashboard").then((r) => r.data),
  getProblem: (slug) => api.get(`/prep/problems/${slug}`).then((r) => r.data),
  runProblem: (slug, payload) =>
    api.post(`/prep/problems/${slug}/run`, payload).then((r) => r.data),
  getHint: (slug, payload) =>
    api.post(`/prep/problems/${slug}/hint`, payload).then((r) => r.data),
  saveNote: (slug, payload) =>
    api.put(`/prep/problems/${slug}/note`, payload).then((r) => r.data),
  submitVoiceTurn: (payload) =>
    api.post("/prep/voice/turn", payload).then((r) => r.data),
  getAudioStreamUrl: (audioAssetId) => {
    const base = (api.defaults.baseURL || "http://127.0.0.1:5000/api").replace(
      /\/+$/,
      "",
    );
    return `${base}/prep/audio/${audioAssetId}`;
  },
  getPlaylists: (category = "ALL") =>
    api.get(`/prep/playlists?category=${category}`).then((r) => r.data),
  saveVideoNote: (videoId, payload) =>
    api.put(`/prep/videos/${videoId}/note`, payload).then((r) => r.data),
  pushToGithub: (slug, payload) =>
    api.post(`/prep/problems/${slug}/github-push`, payload).then((r) => r.data),

  mentorChat: (payload) =>
    api.post("/prep/mentor/chat", payload).then((r) => r.data),
  runPlayground: (payload) =>
    api.post("/prep/playground/run", payload).then((r) => r.data),
};

export const commApi = {
  getCourses: (language = "ALL") =>
    api.get(`/prep/comm/courses?language=${language}`).then((r) => r.data),
  generateCourse: (payload) =>
    api.post("/prep/comm/courses/generate", payload).then((r) => r.data),
  generateLesson: (payload) =>
    api.post("/prep/comm/lessons/generate", payload).then((r) => r.data),
  startSession: (payload) =>
    api.post("/prep/comm/sessions/start", payload).then((r) => r.data),
  submitTurn: (sessionId, payload) =>
    api
      .post(`/prep/comm/sessions/${sessionId}/turn`, payload)
      .then((r) => r.data),
  completeSession: (sessionId) =>
    api.post(`/prep/comm/sessions/${sessionId}/complete`).then((r) => r.data),
  getProgress: () => api.get("/prep/comm/progress").then((r) => r.data),
  importJson: (payload) =>
    api.post("/prep/comm/import-json", payload).then((r) => r.data),
};

export const bookApi = {
  listBooks: () => api.get("/prep/books").then((r) => r.data),
  saveBook: (payload) => api.post("/prep/books", payload).then((r) => r.data),
  deleteBook: (bookId) =>
    api.delete(`/prep/books/${bookId}`).then((r) => r.data),
  getDailyPick: (bookId = "") =>
    api
      .get(`/prep/books/daily${bookId ? `?bookId=${bookId}` : ""}`)
      .then((r) => r.data),
  getParagraph: (bookId, index) =>
    api.get(`/prep/books/${bookId}/paragraph/${index}`).then((r) => r.data),
  explainParagraph: (paragraphId, force = false) =>
    api
      .post(`/prep/books/paragraphs/${paragraphId}/explain`, { force })
      .then((r) => r.data),
  submitAttempt: (paragraphId, payload) =>
    api
      .post(`/prep/books/paragraphs/${paragraphId}/attempt`, payload)
      .then((r) => r.data),
  getAnalytics: () => api.get("/prep/books/analytics").then((r) => r.data),
};
