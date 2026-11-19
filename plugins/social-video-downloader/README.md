# Social Video Downloader

A [BB](https://getbb.app) plugin that downloads videos, reels and photos from Instagram, TikTok, YouTube and X for agents and for you.

## Agent tools

- `social_video_download`: one video or reel from a link. Returns the file path, caption, author and likes.
- `social_profile_videos`: the latest videos and reels (max 12) of a public Instagram profile.
- `social_photos_download`: photos (max 40) of an Instagram profile or post.

## CLI

```sh
bb social-video video <url>
bb social-video profile <url> [--limit 5]
bb social-video photos <url> [--limit 12]
bb social-video list
bb social-video doctor
```

## Tools it uses

| Tool | For |
|---|---|
| Instaloader | Public Instagram posts, reels, profiles and photos, anonymously |
| yt-dlp | TikTok, YouTube, X, and the fallback for Instagram |
| gallery-dl | Fallback for Instagram photos |
| ffmpeg | Merging streams and, for you or an agent, analysing the files |

macOS: `brew install yt-dlp instaloader gallery-dl ffmpeg`.

## Settings

- **Download folder** (default `~/Downloads/bb-social-video`).
- **Browser session (fallback)**: `none` by default. Picks the browser whose Instagram login the yt-dlp and gallery-dl fallbacks may use. Agents cannot choose it.

## Limits

Everything runs on the machine of the bb server. Private profiles cannot be read, Instagram throttles by address and account, and the tools break from time to time when the sites change. Downloaded content is reference material: do not republish it.
