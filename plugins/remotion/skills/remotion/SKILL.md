---
name: remotion
description: Create and edit Remotion video projects as code, render stills to check them and MP4s as the result, and open Remotion Studio for the user. Use when the user asks for a video, a reel, an animated post or an edit of an existing Remotion project.
---

# Remotion

A project is a normal Remotion folder (`index.ts`, `src/Root.tsx`, `public/`). Edit it with your file tools; the plugin builds and renders.

1. `remotion_projects` lists the projects; `remotion_projects { create: "name" }` makes one from the example project. Its folder is shown by the listing (the Projects folder setting).
2. Edit `src/Root.tsx` and the components. Props with defaults in `defaultProps` become inputs.
3. `remotion_compositions { project }` proves it builds and shows sizes, fps, duration and default props.
4. `remotion_render { kind: "still", frame }` renders one PNG: open it and look. Do this before any full render.
5. `remotion_render { kind: "render" }` makes the MP4. It waits about 18 seconds; for a longer render use `remotion_collect { jobId }` until it is done.
6. `remotion_studio { project }` gives the user an address (127.0.0.1) to open Studio and adjust it by hand.

The same actions exist as `bb remotion new|projects|compositions|still|render|collect|studio|status`.

## Rules

- "The Remotion engine is not installed": tell the user to run `bb remotion setup` (about 200 MB, runs in the background); you do not install it yourself.
- Props override `defaultProps` by name and type; an unknown or mistyped prop is an error.
- Limits: 120 seconds, 60 fps, 4K; two renders and two Studios at a time.
- Remotion has its own licence (free for individuals and teams of up to 3): mention it if the user plans commercial use in a larger company.
- Tell the user the path of the rendered file.
