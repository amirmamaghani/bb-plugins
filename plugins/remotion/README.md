# Remotion

A [BB](https://getbb.app) plugin that lets agents create, render and preview [Remotion](https://www.remotion.dev) video projects.

## Setup

```sh
bb remotion setup     # copies the engine to ~/.bb-plugins/remotion/engine and runs npm install there (about 200 MB)
bb remotion status    # is it installed yet
```

**Licence:** Remotion is not open source. It is free for individuals and companies of up to 3 people; larger companies need a Remotion company licence (https://www.remotion.dev/license). H.264 output is not covered by Remotion's patent licence either. That is why the plugin does not install Remotion with itself: the setup is a step you take on purpose.

## Agent tools

- `remotion_projects`: list projects, or create one from the example project (`create`).
- `remotion_compositions`: ids, size, fps, duration and default props of a project's compositions.
- `remotion_render`: an MP4 (`render`) or one PNG frame (`still`). Waits about 18 seconds, then returns a job id.
- `remotion_collect`: finish a render that was still running.
- `remotion_studio`: start or stop Remotion Studio on 127.0.0.1.

## CLI

```sh
bb remotion new <project>
bb remotion projects
bb remotion compositions <project>
bb remotion still <project> [--composition id] [--frame 0] [--props '{"title":"Hi"}']
bb remotion render <project> [--composition id] [--props '{...}'] [--name file]
bb remotion collect <job>
bb remotion studio <project> [--stop]
```

## Settings

- **Engine folder** (default `~/.bb-plugins/remotion/engine`), **Projects folder** (default `~/.bb-plugins/remotion/projects`) and **Renders folder** (default `~/Downloads/bb-remotion`).

## Limits

A render is limited to 120 seconds of video, 60 fps, 4096 px per side and 3840x2160 pixels, and a project folder to 200 MB. At most two renders and two Studios run at once. Props must match the composition's `defaultProps` by name and type; an unknown or mistyped prop is an error, not ignored.
