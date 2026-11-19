## What you get

Agents can build videos as code: they create a Remotion project, edit its React compositions, render stills to look at the result and render the final MP4. You can open Remotion Studio on your own machine to adjust the same project by hand. Projects are ordinary Remotion folders, so anything you know about Remotion applies.

## How it works

The plugin carries a small engine and an example project. Run `bb remotion setup` once: it copies the engine to a folder you own and installs Remotion there, in the background. After that the agent uses `remotion_projects` to list or create a project, `remotion_compositions` to read sizes, durations and default props, `remotion_render` for an MP4 or a PNG still, `remotion_collect` for a render that is still running, and `remotion_studio` to start Studio on `127.0.0.1` and give you the address. The same actions exist as `bb remotion`. Renders are saved to `~/Downloads/bb-remotion` by default, limited to 120 seconds, 60 fps and 4K.

## Requirements and limits

The engine install downloads about 200 MB, including a headless Chrome that Remotion uses to render. Remotion is not open source: it is free for individuals and companies of up to three people, and larger companies need a Remotion licence (https://www.remotion.dev/license). H.264 output is not covered by Remotion's patent licence either. Studio listens on loopback only. At most two renders and two Studios run at once.
