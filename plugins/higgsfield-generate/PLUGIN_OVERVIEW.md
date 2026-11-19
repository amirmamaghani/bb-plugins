## What you get

Agents can generate images and videos with Higgsfield from a prompt, and you stay in control of what it costs. Every generation is priced first and refused when it is above a per-generation ceiling or would push today's spend over a daily budget. Finished results are saved to a folder, and every started job is written to a ledger, failed ones included, because they cost credits too.

## How it works

The agent uses `higgsfield_models` to see the models and what each one takes, `higgsfield_cost` to price a request, `higgsfield_generate` to run it and `higgsfield_collect` to finish a job that was still running. The same actions exist as `bb higgsfield status`, `models`, `cost`, `generate`, `collect` and `ledger`. Reference images, start and end frames and any other model parameter are passed by name; file paths are checked to be media files before they go anywhere. If Higgsfield has a temporary outage, reads are repeated and a job that spends is started again only after the job list shows the first attempt did not create one.

## Requirements and limits

You need the Higgsfield CLI installed and signed in on the machine of the bb server (`higgsfield auth login`; `bb higgsfield status` prints the command). Generation spends real credits from your Higgsfield account. The ceiling defaults to 5 credits per generation and the daily budget to 40; both are settings. The daily total counts what this plugin started, not spend made elsewhere on the same account. Results are saved to `~/Downloads/bb-higgsfield` unless you change the folder.
