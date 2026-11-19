// Social Video Downloader: videos, reels and photos from Instagram, TikTok, YouTube and X, for agents (tools) and people (`bb social-video`).
// Public Instagram content is read anonymously with Instaloader; yt-dlp is the tool for everything else and the fallback for Instagram,
// gallery-dl the fallback for Instagram photos. A browser session (setting) is used only by those fallbacks and only if the user picked one.
// Everything runs on the machine of the bb server, spawned without a shell, with a time limit per call.
import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { cliCommand, defineCli, PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const HOSTS = ["instagram.com", "tiktok.com", "youtube.com", "youtu.be", "x.com", "twitter.com"];
const BROWSERS = ["none", "chrome", "safari", "firefox", "brave", "edge"];
const MAX_VIDEOS = 12;
const MAX_PHOTOS = 40;
const hostEnv = (): NodeJS.ProcessEnv => ({ ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Info = { uploader?: unknown; title?: unknown; description?: unknown; durationSeconds?: unknown; likes?: unknown; url?: unknown };
type Saved = { file: string; info: Info };

function exec(bin: string, args: string[], opts: { timeout: number; env?: NodeJS.ProcessEnv }): Promise<{ out: string; err: string }> {
  return new Promise((resolve, reject) =>
    cp.execFile(bin, args, { env: opts.env ?? hostEnv(), timeout: opts.timeout, maxBuffer: 8 << 20 }, (e, out, err) => {
      if (!e) return resolve({ out, err });
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return reject(new Error(`${bin} is not installed on this machine (macOS: brew install ${bin === "sh" ? "instaloader" : bin})`));
      reject(Object.assign(new Error(String(err || e.message).trim().split("\n").slice(-2).join(" ")), { out }));
    }),
  );
}

/** Instaloader is a Python program; its CLI cannot cap the posts of a profile, so these snippets use the library of the same install. */
const IL = (code: string, args: string[], timeout: number) =>
  exec("sh", ["-c", 'py="$(head -1 "$(command -v instaloader)" | sed "s/^#!//")"; exec "$py" -c "$IL_CODE" "$@"', "sh", ...args], { timeout, env: { ...hostEnv(), IL_CODE: code } });
const PY_COMMON = [
  "import itertools, json, sys, instaloader",
  'def loader(out, videos, pictures):',
  '    return instaloader.Instaloader(dirname_pattern=out, filename_pattern="{shortcode}", download_videos=videos, download_pictures=pictures, download_video_thumbnails=False,',
  '                                   download_geotags=False, download_comments=False, save_metadata=False, post_metadata_txt_pattern="", quiet=True)',
  'def info(p, code):',
  '    return {"code": code, "uploader": p.owner_username, "description": p.caption, "duration": p.video_duration, "like_count": p.likes}',
].join("\n");
const PY_POST_VIDEO = `${PY_COMMON}
code, out = sys.argv[1], sys.argv[2]
L = loader(out, True, False)
p = instaloader.Post.from_shortcode(L.context, code)
if not p.is_video: raise SystemExit("this post has no video")
L.download_post(p, target="")
print(json.dumps(info(p, code)))`;
const PY_PROFILE_VIDEOS = `${PY_COMMON}
name, limit, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
L = loader(out, True, False)
n = 0
for p in itertools.islice(instaloader.Profile.from_username(L.context, name).get_posts(), limit * 4):
    if not p.is_video: continue
    L.download_post(p, target="")
    print(json.dumps(info(p, p.shortcode)), flush=True)
    n += 1
    if n >= limit: break`;
const PY_PHOTOS = `${PY_COMMON}
kind, name, limit, out = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
L = loader(out, False, True)
posts = itertools.islice(instaloader.Profile.from_username(L.context, name).get_posts(), limit) if kind == "profile" else [instaloader.Post.from_shortcode(L.context, name)]
for p in posts: L.download_post(p, target="")`;

const IG_POST = /^\/(?:[A-Za-z0-9._]{1,30}\/)?(?:p|reel|reels|tv)\/([\w-]{5,30})/;
const IG_PROFILE = /^\/([A-Za-z0-9._]{1,30})\/?$/;
const IG_RESERVED = /^(?:p|reel|reels|tv|explore|accounts|stories)$/;

function parseUrl(link: string): URL {
  let u: URL;
  try { u = new URL(link); } catch { throw new Error(`Not a URL: ${link}`); }
  if (u.protocol !== "https:" || !HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) throw new Error(`Only https links to ${HOSTS.join(", ")} are allowed`);
  return u;
}
const isInstagram = (u: URL) => u.hostname === "instagram.com" || u.hostname.endsWith(".instagram.com");

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    outputDir: { type: "string", label: "Download folder", description: "Where files are saved, in one sub-folder per site. Empty = ~/Downloads/bb-social-video.", default: "" },
    cookiesBrowser: {
      type: "select", label: "Browser session (fallback)", options: BROWSERS, default: "none",
      description: "Instagram and some posts show their content to signed-in sessions only. Pick the browser you are signed in with and the yt-dlp and gallery-dl fallbacks use its session (macOS may ask for Keychain access). Anonymous downloads never use it. Only you set this; agents cannot.",
    },
  });
  const db = bb.storage.database();
  bb.storage.migrate(db, [
    `CREATE TABLE IF NOT EXISTS download (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, source TEXT NOT NULL, file TEXT NOT NULL, info TEXT NOT NULL, tool TEXT NOT NULL, at INTEGER NOT NULL)`,
  ]);
  const record = db.prepare("INSERT INTO download (kind, source, file, info, tool, at) VALUES (?,?,?,?,?,?)");

  const outDir = async (...sub: string[]) => {
    const base = (await settings.get()).outputDir.trim() || path.join(os.homedir(), "Downloads", "bb-social-video");
    const dir = path.join(base, ...sub);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const cookieArgs = async () => {
    const b = (await settings.get()).cookiesBrowser;
    return b === "none" ? [] : ["--cookies-from-browser", b];
  };
  const infoOf = (raw: Record<string, unknown>): Info => ({
    uploader: raw.uploader, title: raw.title ?? null, description: raw.description, durationSeconds: raw.duration, likes: raw.like_count,
    url: raw.code ? `https://www.instagram.com/p/${raw.code}/` : raw.webpage_url,
  });
  const keep = (kind: string, source: string, saved: Saved, tool: string) => record.run(kind, source, saved.file, JSON.stringify(saved.info), tool, Date.now());

  async function viaYtDlp(link: string): Promise<Saved> {
    const dir = await outDir();
    const { out } = await exec("yt-dlp", [
      "--no-playlist", "--quiet", "--no-warnings", "--write-info-json", "--restrict-filenames", "-S", "vcodec:h264,res,acodec:m4a", "--merge-output-format", "mp4",
      "-o", path.join(dir, "%(extractor)s", "%(id)s.%(ext)s"), "--print", "after_move:filepath", ...(await cookieArgs()), "--", link,
    ], { timeout: 180_000 }).catch((e) => {
      const why = message(e);
      throw new Error(`${why}${/login|cookie|rate-limit|sign in/i.test(why) ? " (the content needs a signed-in session: the user can pick a browser in this plugin's settings)" : ""}`);
    });
    const file = out.trim().split("\n").pop() ?? "";
    if (file === "" || !fs.existsSync(file)) throw new Error("Download finished but no file was produced");
    const raw = JSON.parse(fs.readFileSync(file.replace(/\.[^.]+$/, ".info.json"), "utf8")) as Record<string, unknown>;
    return { file, info: infoOf(raw) };
  }

  async function downloadVideo(link: string): Promise<Saved & { tool: string }> {
    const u = parseUrl(link);
    const post = isInstagram(u) ? IG_POST.exec(u.pathname) : null;
    if (post) {
      try {
        const dir = await outDir("instagram");
        const { out } = await IL(PY_POST_VIDEO, [post[1], dir], 180_000);
        const file = path.join(dir, `${post[1]}.mp4`);
        if (!fs.existsSync(file)) throw new Error("no video file was produced");
        return { file, info: infoOf(JSON.parse(out.trim().split("\n").pop() ?? "{}")), tool: "instaloader" };
      } catch (first) {
        try { return { ...(await viaYtDlp(link)), tool: "yt-dlp" }; } catch (second) { throw new Error(`Instaloader (anonymous): ${message(first)}. yt-dlp: ${message(second)}`); }
      }
    }
    return { ...(await viaYtDlp(link)), tool: "yt-dlp" };
  }

  async function profileVideos(link: string, limit: number): Promise<Saved[]> {
    const u = parseUrl(link);
    const m = isInstagram(u) ? IG_PROFILE.exec(u.pathname) : null;
    if (!m || IG_RESERVED.test(m[1])) throw new Error("Only an Instagram profile link (https://www.instagram.com/<user>/) works here");
    const dir = await outDir("instagram");
    const n = Math.min(Math.max(Math.floor(limit) || 5, 1), MAX_VIDEOS);
    // a failure half way (rate limit, a private post) still leaves the videos printed so far
    const out: string = await IL(PY_PROFILE_VIDEOS, [m[1], String(n), dir], 600_000).then((r) => r.out, (e: Error & { out?: string }) => (e.out ? e.out : Promise.reject(e)));
    const videos = out.trim().split("\n").filter(Boolean).map((l: string) => JSON.parse(l) as Record<string, unknown>)
      .map((raw: Record<string, unknown>) => ({ file: path.join(dir, `${raw.code}.mp4`), info: infoOf(raw) })).filter((v: Saved) => fs.existsSync(v.file));
    if (videos.length === 0) throw new Error("No videos among the latest posts, or the profile needs a login (private profiles cannot be read anonymously)");
    return videos;
  }

  async function photos(link: string, limit: number): Promise<{ files: string[]; tool: string }> {
    const u = parseUrl(link);
    if (!isInstagram(u)) throw new Error("Photos are supported for Instagram profiles and posts");
    const post = IG_POST.exec(u.pathname);
    const profile = IG_PROFILE.exec(u.pathname);
    if (!post && (!profile || IG_RESERVED.test(profile[1]))) throw new Error("Pass an Instagram profile (instagram.com/<user>) or post (instagram.com/p/<id>) link");
    const n = Math.min(Math.max(Math.floor(limit) || 12, 1), MAX_PHOTOS);
    const dir = await outDir("instagram-photos", (post ? post[1] : profile![1]).replace(/[^\w.-]/g, "_"));
    const list = () => fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort().reverse().slice(0, n).map((f) => path.join(dir, f));
    try {
      await IL(PY_PHOTOS, [post ? "post" : "profile", post ? post[1] : profile![1], String(n), dir], 180_000);
      const files = list();
      if (files.length > 0) return { files, tool: "instaloader" };
      throw new Error("no photos found");
    } catch (first) {
      const target = post ? `https://www.instagram.com${u.pathname}` : `https://www.instagram.com/${profile![1]}/posts/`;
      try {
        await exec("gallery-dl", ["--range", `1-${n}`, "-D", dir, "--filter", "extension in ('jpg', 'jpeg', 'png', 'webp')", ...(await cookieArgs()), "--", target], { timeout: 180_000 });
        const files = list();
        if (files.length === 0) throw new Error("no photos found (or the profile is private)");
        return { files, tool: "gallery-dl" };
      } catch (second) {
        throw new Error(`Instaloader (anonymous): ${message(first)}. gallery-dl fallback: ${message(second)}`);
      }
    }
  }

  async function doctor() {
    const has = (bin: string) => exec("sh", ["-c", `command -v ${bin}`], { timeout: 5000 }).then(() => true, () => false);
    const tools = await Promise.all(["yt-dlp", "instaloader", "gallery-dl", "ffmpeg"].map(async (b) => [b, await has(b)] as const));
    return tools.map(([b, ok]) => `${ok ? "ok     " : "missing"} ${b}`).join("\n") + `\nfolder: ${await outDir()}\nbrowser session: ${(await settings.get()).cookiesBrowser}`;
  }

  const describe = (s: Saved) => `${s.file}${s.info.uploader ? `  (${s.info.uploader}${s.info.likes != null ? `, ${s.info.likes} likes` : ""})` : ""}`;

  bb.agents.registerTool({
    name: "social_video_download",
    description:
      "Download one video or reel from an Instagram, TikTok, YouTube or X link to a local file and return its path, caption, author and likes. " +
      "Instagram posts are read anonymously first. Third-party content: reference only, never republish it. Analyse the file with ffmpeg if needed.",
    presentation: { label: { pending: "Downloading video", completed: "Downloaded video" } },
    parameters: z.object({ url: z.string().describe("https link to the post, reel or video") }),
    async execute({ url }) {
      const r = await downloadVideo(url);
      keep("video", url, r, r.tool);
      return `${describe(r)}\ntool: ${r.tool}\n${String(r.info.description ?? "").replace(/\s+/g, " ").slice(0, 300)}`;
    },
  });
  bb.agents.registerTool({
    name: "social_profile_videos",
    description: `Download the latest videos and reels of a public Instagram profile (max ${MAX_VIDEOS}) and return their paths with likes. Private profiles fail: say so, do not work around it.`,
    presentation: { label: { pending: "Downloading profile videos", completed: "Downloaded profile videos" } },
    parameters: z.object({ profileUrl: z.string().describe("https://www.instagram.com/<user>/"), limit: z.number().int().min(1).max(MAX_VIDEOS).optional() }),
    async execute({ profileUrl, limit }) {
      const vs = await profileVideos(profileUrl, limit ?? 5);
      vs.forEach((v) => keep("video", String(v.info.url ?? profileUrl), v, "instaloader"));
      return `${vs.length} video(s):\n${vs.map(describe).join("\n")}`;
    },
  });
  bb.agents.registerTool({
    name: "social_photos_download",
    description: `Download photos of an Instagram profile (latest posts) or of one post, max ${MAX_PHOTOS}, and return their paths. A post with only a video has no photos.`,
    presentation: { label: { pending: "Downloading photos", completed: "Downloaded photos" } },
    parameters: z.object({ url: z.string().describe("Instagram profile or post link"), limit: z.number().int().min(1).max(MAX_PHOTOS).optional() }),
    async execute({ url, limit }) {
      const r = await photos(url, limit ?? 12);
      r.files.forEach((f) => keep("photo", url, { file: f, info: {} }, r.tool));
      return `${r.files.length} photo(s) via ${r.tool}:\n${r.files.join("\n")}`;
    },
  });

  const fail = (e: unknown): never => { throw new PluginCliError(message(e), { code: "download_failed", hint: "Run `bb social-video doctor` to check the tools." }); };
  bb.cli.register(
    defineCli({
      name: "social-video",
      summary: "Download videos, reels and photos from Instagram, TikTok, YouTube and X.",
      commands: {
        video: cliCommand({
          summary: "Download one video or reel.",
          positionals: [{ name: "url", description: "https link to the post, reel or video", required: true }],
          async run(input) {
            const r = await downloadVideo(input.positionals.url).catch(fail) as Saved & { tool: string };
            keep("video", input.positionals.url, r, r.tool);
            return { exitCode: 0, stdout: `${describe(r)}\ntool: ${r.tool}` };
          },
        }),
        profile: cliCommand({
          summary: `Download the latest videos of a public Instagram profile (max ${MAX_VIDEOS}).`,
          positionals: [{ name: "url", description: "https://www.instagram.com/<user>/", required: true }],
          options: { limit: { type: "integer", min: 1, max: MAX_VIDEOS, default: 5, description: `How many videos (1-${MAX_VIDEOS})` } },
          async run(input) {
            const vs = await profileVideos(input.positionals.url, input.options.limit).catch(fail) as Saved[];
            vs.forEach((v) => keep("video", String(v.info.url ?? input.positionals.url), v, "instaloader"));
            return { exitCode: 0, stdout: vs.map(describe).join("\n") };
          },
        }),
        photos: cliCommand({
          summary: `Download photos of an Instagram profile or post (max ${MAX_PHOTOS}).`,
          positionals: [{ name: "url", description: "Instagram profile or post link", required: true }],
          options: { limit: { type: "integer", min: 1, max: MAX_PHOTOS, default: 12, description: `How many photos (1-${MAX_PHOTOS})` } },
          async run(input) {
            const r = await photos(input.positionals.url, input.options.limit).catch(fail) as { files: string[]; tool: string };
            r.files.forEach((f) => keep("photo", input.positionals.url, { file: f, info: {} }, r.tool));
            return { exitCode: 0, stdout: r.files.join("\n") };
          },
        }),
        list: cliCommand({
          summary: "Recent downloads.",
          options: { limit: { type: "integer", min: 1, max: 200, default: 20, description: "How many rows" } },
          async run(input) {
            const rows = db.prepare("SELECT kind, file, tool, at FROM download ORDER BY id DESC LIMIT ?").all(Math.min(Math.max(input.options.limit, 1), 200)) as { kind: string; file: string; tool: string; at: number }[];
            return { exitCode: 0, stdout: rows.map((r) => `${new Date(r.at).toISOString()}  ${r.kind.padEnd(5)} ${r.tool.padEnd(11)} ${r.file}`).join("\n") || "No downloads yet." };
          },
        }),
        doctor: cliCommand({
          summary: "Check that yt-dlp, instaloader, gallery-dl and ffmpeg are installed.",
          async run() { return { exitCode: 0, stdout: await doctor() }; },
        }),
      },
    }),
  );
}
