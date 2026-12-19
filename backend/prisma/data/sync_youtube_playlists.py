"""
Auto-populate ALL real videos, titles, durations, and thumbnails for every playlist
in placement_playlists_seed.json using yt-dlp (zero YouTube API key required).

Usage:
  pip install yt-dlp
  python sync_youtube_playlists.py placement_playlists_seed.json
"""
import json
import subprocess
import sys
from pathlib import Path


def fetch_playlist_entries(playlist_url: str):
    cmd = [
        sys.executable, "-m", "yt_dlp",
        "--flat-playlist",
        "--dump-single-json",
        "--no-warnings",
        playlist_url,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(res.stdout)
    entries = []
    for idx, item in enumerate(data.get("entries") or [], start=1):
        vid = item.get("id")
        if not vid:
            continue
        title = (item.get("title") or f"Lecture {idx}").strip()
        if title in ("[Deleted video]", "[Private video]"):
            continue
        duration = int(item.get("duration") or 0)
        entries.append({
            "youtubeVideoId": vid,
            "title": title,
            "order": idx,
            "durationSec": duration,
            "thumbnailUrl": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "linkedProblemSlug": None,
        })
    return entries


def main():
    json_path = Path(sys.argv[1] if len(sys.argv) > 1 else "placement_playlists_seed.json")
    payload = json.loads(json_path.read_text(encoding="utf-8"))

    for pl in payload.get("playlists", []):
        url = pl.get("playlistUrl")
        if not url:
            continue
        print(f"Syncing {pl['slug']} ({url})...")
        try:
            existing_links = {
                v["youtubeVideoId"]: v.get("linkedProblemSlug")
                for v in pl.get("videos", [])
                if v.get("youtubeVideoId")
            }
            entries = fetch_playlist_entries(url)
            for e in entries:
                if e["youtubeVideoId"] in existing_links:
                    e["linkedProblemSlug"] = existing_links[e["youtubeVideoId"]]
            if entries:
                pl["videos"] = entries
                pl["thumbnailUrl"] = entries[0]["thumbnailUrl"]
                print(f"  -> {len(entries)} videos synced.")
        except Exception as exc:
            print(f"  -> Skipped ({exc})")

    json_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Done! Updated {json_path}")


if __name__ == "__main__":
    main()
