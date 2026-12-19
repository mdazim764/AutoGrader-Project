import { useEffect, useState } from "react";
import { prepApi } from "../../api/services";

const CATEGORIES = ["ALL", "DSA", "OS", "DBMS", "CN"];

export default function VideoLibraryTab({ onJumpToProblem }) {
  const [category, setCategory] = useState("ALL");
  const [playlists, setPlaylists] = useState([]);
  const [activePl, setActivePl] = useState(null);
  const [activeVideo, setActiveVideo] = useState(null);
  const [notesMd, setNotesMd] = useState("");
  const [watched, setWatched] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");

  async function load(cat) {
    const data = await prepApi.getPlaylists(cat);
    const list = data.playlists || [];
    setPlaylists(list);
    if (list.length > 0) {
      const pl = list[0];
      setActivePl(pl);
      selectVideo(pl.videos?.[0] || null);
    } else {
      setActivePl(null);
      setActiveVideo(null);
    }
  }

  function selectVideo(v) {
    setActiveVideo(v);
    const pn = v?.progressNotes?.[0];
    setNotesMd(pn?.notesMd || "");
    setWatched(Boolean(pn?.watched));
    setBookmarked(Boolean(pn?.bookmarked));
    setSavedMsg("");
  }

  useEffect(() => {
    load(category);
  }, [category]);

  async function saveNote(overrides = {}) {
    if (!activeVideo) return;
    const payload = {
      notesMd: overrides.notesMd ?? notesMd,
      watched: overrides.watched ?? watched,
      bookmarked: overrides.bookmarked ?? bookmarked,
    };
    await prepApi.saveVideoNote(activeVideo.id, payload);
    setSavedMsg("Saved!");
    setTimeout(() => setSavedMsg(""), 1500);
    // Refresh local watched count
    const data = await prepApi.getPlaylists(category);
    const updatedPl = (data.playlists || []).find((p) => p.id === activePl?.id);
    setPlaylists(data.playlists || []);
    if (updatedPl) setActivePl(updatedPl);
  }

  return (
    <div className="space-y-4">
      {/* Category filter bar */}
      <div className="flex flex-wrap items-center gap-2">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
              category === c
                ? "border-blue-500 bg-blue-600 text-white"
                : "border-gray-700 text-gray-300 hover:bg-gray-800"
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      {/* Playlist thumbnail cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {playlists.map((pl) => {
          const total = pl.videos?.length || 0;
          const done = (pl.videos || []).filter((v) => v.progressNotes?.[0]?.watched).length;
          return (
            <button
              key={pl.id}
              onClick={() => {
                setActivePl(pl);
                selectVideo(pl.videos?.[0] || null);
              }}
              className={`overflow-hidden rounded-xl border text-left transition ${
                activePl?.id === pl.id
                  ? "border-blue-500 bg-blue-600/15"
                  : "border-gray-800 bg-gray-900 hover:border-gray-700"
              }`}
            >
              {pl.thumbnailUrl && (
                <img src={pl.thumbnailUrl} alt={pl.title} className="h-28 w-full object-cover" />
              )}
              <div className="p-3">
                <div className="flex items-center justify-between text-xs text-blue-400">
                  <span>{pl.category}</span>
                  <span>{done}/{total} watched</span>
                </div>
                <p className="mt-1 line-clamp-2 text-sm font-semibold text-gray-100">{pl.title}</p>
                <p className="text-xs text-gray-400">{pl.channel}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Player + Side-by-side Notes + Video Queue */}
      {activePl && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_340px]">
          <div className="space-y-3">
            {activeVideo ? (
              <>
                <div className="aspect-video w-full overflow-hidden rounded-xl border border-gray-800 bg-black">
                  <iframe
                    className="h-full w-full"
                    src={`https://www.youtube.com/embed/${activeVideo.youtubeVideoId}?rel=0&modestbranding=1`}
                    title={activeVideo.title}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-white">{activeVideo.title}</h3>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => {
                        const next = !watched;
                        setWatched(next);
                        saveNote({ watched: next });
                      }}
                      className={`rounded border px-3 py-1 text-xs font-medium ${
                        watched ? "border-green-500 bg-green-600/20 text-green-300" : "border-gray-700 text-gray-300"
                      }`}
                    >
                      {watched ? "✓ Watched" : "Mark Watched"}
                    </button>
                    <button
                      onClick={() => {
                        const next = !bookmarked;
                        setBookmarked(next);
                        saveNote({ bookmarked: next });
                      }}
                      className={`rounded border px-3 py-1 text-xs font-medium ${
                        bookmarked ? "border-amber-500 bg-amber-500/20 text-amber-300" : "border-gray-700 text-gray-300"
                      }`}
                    >
                      {bookmarked ? "★ Revision" : "☆ Bookmark"}
                    </button>
                    {activeVideo.linkedProblemSlug && onJumpToProblem && (
                      <button
                        onClick={() => onJumpToProblem(activeVideo.linkedProblemSlug)}
                        className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white"
                      >
                        Solve Linked Problem →
                      </button>
                    )}
                  </div>
                </div>

                {/* Lecture Notes box */}
                <div className="space-y-2 rounded-xl border border-gray-800 bg-gray-900 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-gray-200">Lecture Notes (Markdown)</span>
                    <span className="text-xs text-green-400">{savedMsg}</span>
                  </div>
                  <textarea
                    rows={6}
                    value={notesMd}
                    onChange={(e) => setNotesMd(e.target.value)}
                    placeholder="Key formulas, edge cases, interview points, timestamps (e.g. [12:40] dry run)..."
                    className="w-full rounded border border-gray-700 bg-gray-950 p-2.5 text-sm text-gray-100"
                  />
                  <button
                    onClick={() => saveNote()}
                    className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
                  >
                    Save Lecture Notes
                  </button>
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-gray-800 bg-gray-900 p-6 text-sm text-gray-400">
                Is playlist ke videos load karne ke liye <code>sync_youtube_playlists.py</code> run karke <code>node prisma\seed-prep-content.js</code> chala de, ya directly{" "}
                <a href={activePl.playlistUrl} target="_blank" rel="noreferrer" className="text-blue-400 underline">
                  YouTube par open kar
                </a>.
              </div>
            )}
          </div>

          {/* Right sidebar: Video queue with thumbnails */}
          <aside className="max-h-[680px] space-y-2 overflow-y-auto rounded-xl border border-gray-800 bg-gray-900 p-3">
            <h4 className="text-sm font-semibold text-gray-200">
              Lectures ({activePl.videos?.length || 0})
            </h4>
            {(activePl.videos || []).map((v) => {
              const isDone = v.progressNotes?.[0]?.watched;
              return (
                <button
                  key={v.id}
                  onClick={() => selectVideo(v)}
                  className={`flex w-full items-center gap-2.5 rounded-lg border p-2 text-left text-xs transition ${
                    activeVideo?.id === v.id
                      ? "border-blue-500 bg-blue-600/20 text-white"
                      : "border-gray-800 bg-gray-950 text-gray-300 hover:border-gray-700"
                  }`}
                >
                  <img src={v.thumbnailUrl} alt={v.title} className="h-12 w-20 shrink-0 rounded object-cover" />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 font-medium">{v.order}. {v.title}</p>
                    <span className={isDone ? "text-green-400" : "text-gray-500"}>
                      {isDone ? "✓ Watched" : "Pending"}
                    </span>
                  </div>
                </button>
              );
            })}
          </aside>
        </div>
      )}
    </div>
  );
}