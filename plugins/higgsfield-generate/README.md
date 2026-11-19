# Higgsfield Generate

A [BB](https://getbb.app) plugin that lets agents generate images and videos with [Higgsfield](https://higgsfield.ai), with a price check, limits and a ledger.

## Agent tools

- `higgsfield_models`: list models, or show the parameters and media one model takes.
- `higgsfield_cost`: price a generation; says whether it is within the limits. Spends nothing.
- `higgsfield_generate`: generate (spends credits; refused above the limits). Waits about 18 seconds, saves the result and returns its path.
- `higgsfield_collect`: finish a job that was still running.

## CLI

```sh
bb higgsfield status
bb higgsfield models [--video|--image] [<model>]
bb higgsfield cost --prompt "..." [--model nano_banana_pro] [--aspect 4:5] [--ref a.png]... [--param duration=5]...
bb higgsfield generate --prompt "..." [same options]
bb higgsfield collect <job>
bb higgsfield ledger
```

## Setup

Install the Higgsfield CLI, then sign in on the machine of the bb server:

```sh
higgsfield auth login
bb higgsfield status
```

## Settings

- **Higgsfield CLI**: path of the executable (empty = `higgsfield` from PATH).
- **Account profile**: a name keeps a separate Higgsfield login; empty uses the account signed in on the machine.
- **Workspace id**: billing workspace of the account.
- **Max credits per generation** (default 5) and **Daily budget** (default 40).
- **Results folder** (default `~/Downloads/bb-higgsfield`).

## How the limits work

A generation is priced with `higgsfield generate cost` before it starts. It is refused above the ceiling, or when today's ledger total plus the price would pass the daily budget. Callers can lower the ceiling per call with `maxCredits`, never raise it. The ledger counts every started job, including failed ones.
