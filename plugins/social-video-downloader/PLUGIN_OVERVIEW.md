## What you get

Agents and you can pull videos, reels and photos from Instagram, TikTok, YouTube and X to local files, with the caption, author and like count next to each. Public Instagram content is read anonymously, so most downloads need no login at all.

## How it works

The agent calls `social_video_download` for one link, `social_profile_videos` for the latest videos of a public Instagram profile (up to 12), or `social_photos_download` for photos (up to 40). The same actions are available as `bb social-video video`, `profile`, `photos`, `list` and `doctor`. Instagram posts go through Instaloader first; yt-dlp is the tool for everything else and the fallback, gallery-dl is the fallback for photos. Files land in `~/Downloads/bb-social-video` by default, and every download is recorded so `bb social-video list` shows what was fetched.

## Requirements and limits

The tools run on the machine of the bb server and must be installed there: `yt-dlp`, `instaloader`, `gallery-dl` and `ffmpeg` (macOS: `brew install yt-dlp instaloader gallery-dl ffmpeg`). `bb social-video doctor` shows what is missing. Private profiles cannot be read. Instagram limits requests by address and account, so keep batches small. You can pick a browser session in the settings; it is used only by the fallbacks, and agents cannot choose it. Downloaded content belongs to its owners: use it as reference, do not republish it.
