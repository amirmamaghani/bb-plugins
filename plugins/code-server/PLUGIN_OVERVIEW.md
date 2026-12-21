## What you get

A **Code** tab in the side panel of every thread that opens code-server on the folder of the thread's environment. Switch to a thread in another project, or to a worktree thread, and the editor opens that folder; the header shows the folder, its branch and whether it is a worktree. **Reload** reopens the editor, **Open in tab** pops it out into the browser.

## Setup

Open the plugin's settings in BB:

1. **Start code-server for me** and **code-server password**: BB runs code-server while the plugin is loaded, restarts it if it stops, and stops it when you turn the setting off. It always binds to `127.0.0.1` (not a setting) and always requires the password. The password is kept in a private file on the server; type it once into code-server's sign-in page in the panel. **code-server command** is the executable (default `code-server`, a full path works).
2. **Expose the port on my tailnet**: BB runs `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`, so your tailnet's devices reach code-server through the same host name BB is open on. Never Funnel. If you reach BB another way, leave it off and set **code-server URL** (scheme and host, no path) to the address your browser should use.

Prefer to run code-server yourself? Leave auto-start off and start it with `--bind-addr 127.0.0.1:<port> --auth password`; the panel embeds whatever answers on that port. The panel also checks the port: if it listens on anything but loopback (for example `0.0.0.0`), it shows a warning instead of the editor.

## How it works

The server side reads the thread's environment (folder, branch, host) and checks `http://127.0.0.1:<port>/healthz`; the panel embeds `<code-server>/?folder=<folder>` in an iframe. Nothing leaves the machine and no code-server settings are changed.

## Requirements and limits

The loopback check uses `lsof`, so it works on macOS and Linux; on Windows the panel still embeds code-server but cannot warn about a wide bind. code-server serves only the machine BB runs on, so an environment on another machine shows a note instead. The sign-in cookie must work inside an iframe, which holds when code-server and BB share a host name (different ports are fine). The panel opens folders; it does not open a particular file from BB's file list.
