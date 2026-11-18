## What you get

A domain-name finder where the agent does the naming and the plugin does the checking. You set a
prompt (for example "single-word male first names") and a list of top-level domains; the agent
proposes candidate names in a loop; the plugin checks each one's availability and collects the free
ones in `domains.md`, with a live "Domains" panel in the sidebar to steer and watch the hunt.

Names are checked against your TLD rules: every *required* TLD must be free for a name to qualify
(so you can demand the same name on `.sk` and `.cz` at once), while *bonus* TLDs like `.com` and
`.ai` are checked and recorded but never required.

## How it works

The agent calls the plugin's `domain_hunt` tool with a batch of bare names. The plugin checks each
name — RDAP where a registry supports it, a DNS fallback where it does not — records the result,
rewrites `domains.md` in the thread's workspace, and tells the agent which names were already seen
so it keeps proposing new ones. Start and Stop in the panel flip a flag the agent reads between
batches, so the hunt runs until you stop it.

## Requirements and limits

Availability for TLDs without RDAP (such as `.sk`) is inferred from DNS and is a heuristic: a
registered-but-undelegated domain can read as available, so confirm a shortlisted name with a
registrar before buying. Checks reach `rdap.org` and `dns.google` over the network. The agent is
the loop, so it uses model tokens while hunting.
