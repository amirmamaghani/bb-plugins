---
name: social-video-downloader
description: Download videos, reels or photos from Instagram, TikTok, YouTube or X links, or the latest videos of a public Instagram profile, and get the caption, author and likes. Use when the user gives such a link or profile and wants it saved, analysed, transcribed or used as a reference.
---

# Social Video Downloader

Use the tools, not yt-dlp or a browser yourself.

- `social_video_download { url }`: one video or reel. Returns the file path and the caption, author and likes.
- `social_profile_videos { profileUrl, limit }`: the latest videos of a public Instagram profile (max 12).
- `social_photos_download { url, limit }`: photos of an Instagram profile or post (max 40). A post that is only a video has no photos.

The same actions exist as `bb social-video video|profile|photos|list|doctor`.

## Rules

- Public Instagram content needs no login. If a profile fails with "private" or "login", say so and stop; never try to work around it, and never ask for or pass a session: the user chooses a browser session in the plugin settings.
- A failure that names a missing program (yt-dlp, instaloader, gallery-dl, ffmpeg): run `bb social-video doctor` and tell the user what to install.
- Keep requests small (a few videos at a time); Instagram throttles.
- Downloaded content is third-party material: use it as reference (analyse it with ffmpeg: length, hooks, captions), never republish it.
- Tell the user the file paths; the files are on the machine of the bb server.
