# bb-plugins

Plugins for [BB](https://getbb.app), plus a small marketplace that lists them.

| Plugin | What it does |
|---|---|
| [Readable](plugins/readable) | Themes, light/dark mode, column width, font, text size and line height in one panel. |
| [Model Viewer](plugins/model-viewer) | Opens STL, 3MF and OBJ models in the side panel with orbit, wireframe and dimensions. |
| [Domain Hunter](plugins/domain-hunter) | Finds available domains while the agent proposes names: per-TLD required/bonus rules, a live panel, and a domains.md shortlist. |
| [Social Video Downloader](plugins/social-video-downloader) | Downloads videos, reels and photos from Instagram, TikTok, YouTube and X for agents, anonymously where possible. |
| [Higgsfield Generate](plugins/higgsfield-generate) | Lets agents generate images and videos with Higgsfield, with a price check, credit limits and a spend ledger. |
| [Remotion](plugins/remotion) | Lets agents create and render Remotion video projects, with Remotion Studio on loopback. |
| [Telegram Bridge](plugins/telegram-bridge) | Agents post to a private Telegram group, ask people there, and take tasks by mention. |
| [Code Server](plugins/code-server) | Shows code-server in the side panel, opened on the thread environment's folder so it follows the active project. |
| [Board](plugins/board) | A live board of the tasks agents run: steps, estimates to main, and questions you answer in the side panel. |
| [BB Talk](plugins/bb-talk) | Talk to a thread like a walkie-talkie: on-device dictation, a send word, and the reply read aloud. |

## Install

Add the marketplace once, then install from BB's plugin store:

```sh
bb marketplace add git:github.com/amirmamaghani/bb-plugins@main
bb plugin install readable@amirmamaghani-plugins
```

Or install one plugin straight from the repository:

```sh
bb plugin install git:https://github.com/amirmamaghani/bb-plugins.git@main --plugin readable
```

Plugins run with full trust inside the BB server. Read the source before installing.

## Layout

- `.bb/plugins.json` is the collection manifest that indexes each plugin directory.
- `marketplace.json` is the catalog `bb marketplace add` reads.
- `plugins/<id>/` holds one plugin with its own `package.json`, `PLUGIN_OVERVIEW.md` and `LICENSE`.

## Releasing a plugin

Releases are git tags with the plugin as prefix, for example `readable/v0.1.0`. The catalog entry tracks `^0.1.0` with `tagPrefix: "readable/"`, so a new compatible tag reaches users without a catalog change. Tags are immutable: publish a fix as a new version.

```sh
bb plugin build            # inside plugins/<id>
git tag -a readable/v0.1.0 -m "Release readable v0.1.0"
git push origin readable/v0.1.0
```

## Submitting to the BB Community marketplace

Each plugin is kept ready for the official `bb-community` catalog (https://github.com/get-bb/marketplace): the plugin id matches its entry, `bb.description` is a single hook under 140 characters, `PLUGIN_OVERVIEW.md` follows the store rules, and releases use semver tags. Use BB's `submit-a-plugin` skill to open the pull request.

## License

MIT
