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
