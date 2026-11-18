# Domain Hunter

A BB plugin that finds available domains while the agent proposes candidate names.

The LLM generates names that fit a prompt (for this project: single-word male first names like
`albert`, `norbert`); the plugin checks their availability and collects the free ones in `domains.md`.

- **LLM-guided** — the agent calls the `domain_hunt` tool with a batch of bare names; the plugin
  decides which are free and tells the agent which to skip, so it keeps proposing new ones.
- **Per-TLD rules** — every *required* TLD must be free for a name to qualify (e.g. `albert.sk`
  **and** `albert.cz`). *Bonus* TLDs (e.g. `.com`, `.ai`) are checked and recorded, never required.
- **Ranking** — every found name gets a brandability score (0–100) from length, hyphens/digits,
  pronounceability and .com availability; results are ranked by it. A transparent heuristic, not a
  market appraisal.
- **Shortlist** — a curated, cross-hunt favourites list you build by talking to the agent ("add
  borivoj to the shortlist", via the `domain_shortlist` tool) or with the ⭐ toggle in the panel.
- **domains.md** — rebuilt on every change in the thread's workspace root: a ⭐ Shortlist section on
  top, then one scored ✅/❌ table per hunt.
- **Panel** — a "Domains" panel in the sidebar: start/stop, edit the prompt and TLD rules, and
  watch free domains land live.
- **Reusable** — change the prompt and TLDs for a different product; nothing name-specific is
  hard-coded.

## How availability is checked

RDAP first (`rdap.org`, authoritative for most gTLDs/ccTLDs): `404` = free, `200` = taken. When
RDAP has no server for a TLD (e.g. `.sk`), it falls back to a DNS-over-HTTPS `NS` lookup —
`NXDOMAIN` = free. The DNS fallback is a **heuristic**: a registered-but-undelegated domain can
read as free, so confirm a shortlisted name with a registrar before buying.

## Use

1. Open the **Domains** panel, set the prompt and the required/bonus TLDs, press **Start hunting**.
2. Tell the agent to hunt. It calls `domain_hunt` in a loop, proposing names, until you press
   **Stop** (or tell it to stop). Free names appear in the panel and in `domains.md`.

CLI: `bb domains status | start | stop | clear`.

## Develop

```sh
npm install --include=dev
npm run typecheck
bb plugin build
bb plugin install .       # from this directory; bb plugin dev rebuilds on save
```

## License

MIT
