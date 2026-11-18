# Changelog

## Unreleased

- Brandability score (0–100) per domain, from length, hyphens/digits, pronounceability and .com
  availability; hunt tables and domains.md are ranked by it.
- Shortlist: a curated cross-hunt favourites list the agent edits via the `domain_shortlist` tool
  ("add X to the shortlist") or the ⭐ toggle in the panel; shown at the top of domains.md.

## 0.1.0

- First release: LLM-guided domain hunt with the `domain_hunt` tool, per-TLD required/bonus rules,
  RDAP + DNS availability checks, a live "Domains" panel, `domains.md` output, and `bb domains`
  status/start/stop/clear.
