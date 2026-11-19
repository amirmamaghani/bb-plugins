---
name: higgsfield-generate
description: Generate images or videos with Higgsfield (nano_banana_pro, Veo, Kling, Seedance and others), price them first and respect the credit limits. Use when the user asks for an image, a video clip, a poster or a creative to be generated.
---

# Higgsfield Generate

Always in this order: models, cost, generate.

1. `higgsfield_models { kind }` lists the models; `higgsfield_models { model }` shows the parameters and the media one model takes. They differ: image models and Seedance take reference images (`refs`), Veo and Kling take a start image (`startImage`) and not `refs`.
2. `higgsfield_cost` prices the request and says whether it is within the limits. Spends nothing.
3. `higgsfield_generate` runs it. It waits about 18 seconds; if the job is still running it returns the job id: finish with `higgsfield_collect { jobId }` (repeat until done).

The same actions exist as `bb higgsfield status|models|cost|generate|collect|ledger`.

## Rules

- A refusal ("above the ceiling", "exceeds today's budget") is final: tell the user, do not retry with a trick. Only the user changes the limits (plugin settings).
- Never generate in a loop or "to see what comes out". One deliberate request, then look at the result.
- Speech in a video clip goes into the prompt in quotes, with the language named.
- Not signed in: run `bb higgsfield status` and give the user the sign-in command it prints; you never sign in.
- Photos of a real person are reference only: do not generate that person's likeness without their written consent.
- Tell the user the path of the saved file and about what it cost.
