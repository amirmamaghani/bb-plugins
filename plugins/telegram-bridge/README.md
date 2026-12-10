# Telegram Bridge

BB threads reach a private Telegram group: agents post results and ask people questions, and the owner gives tasks by mentioning the bot.

## Setup

1. Create a bot with [@BotFather](https://t.me/BotFather) (`/newbot`) and add it to your private group. Leave privacy mode on.
2. In BB open Settings → Plugins → Telegram Bridge and paste the token. Never paste it into a chat.
3. Run `bb telegram-bridge pair` and send the printed `/pair@yourbot …` line in the group. Whoever sends it becomes the owner.
4. Optional: list Telegram user IDs that may use the bot in private messages. To find an ID, have that person message the bot, then run `bb telegram-bridge status`.

## Use

In a BB thread, in plain words: "when you are done, tell me on Telegram", or "ask Roman on Telegram what is broken and put it into the proposal". The agent uses `bb telegram-bridge send` and `bb telegram-bridge ask --to <username>`. Name a topic ("post it to the mobile app topic") and it passes `--topic`; the bot learns topic names from messages written in them.

In Telegram: `@yourbot in rudoctor fix the login` starts a thread in that project (otherwise in the default project). Further mentions continue the same thread. A new one starts with `@yourbot /new …`, or when you name another project. Reply to a bot message to continue the thread that message came from.

## Private messages

Ask the agent to "message me privately on Telegram" (`--user owner`, or `--user @name` on `send`, `ask` and `file`). Only the owner and the user IDs listed in the settings can receive them, and each has to press Start in the bot's chat first.

## Files

Ask the agent to "send the report to Telegram" (`bb telegram-bridge file <path>`). It can send files up to 50 MB from the thread's workspace and storage, and refuses hidden files, files that look like they hold secrets, and text files containing this computer's paths. Archives are not looked into.

To give the agent a file, send it with a caption that mentions the bot, or reply to a file with a mention (in a private chat just send it). Up to 20 MB. From an album, only the captioned file is read.

To bring an existing BB thread to Telegram, tell its agent "connect this thread to Telegram" (`bb telegram-bridge connect`).

In a group with topics, each topic continues its own thread and replies stay in that topic. Messages the agent sends on its own go to General. Enabling topics changes the group's ID; the bridge follows it without pairing again.

While the agent works on a request from Telegram, the chat shows “typing…” and one message is rewritten every few seconds with the reply so far. The final result replaces it.

## Who may do what

| Who | New task | Answer a question | Follow up on a result |
|---|---|---|---|
| Owner, in the group or privately | yes | yes | yes |
| Listed user ID, privately | yes | yes | yes |
| Other group member | no | only if asked by name, or the question names nobody | no |
| Anyone else, privately | silence | silence | silence |

A person who can give a task can make an agent run commands on your machine. List only people you would give that.

## Other bots

Telegram lets two bots in a group talk if at least one has **Bot-to-Bot Communication Mode** enabled in @BotFather, and the message is a command (`/something@otherbot`) or a reply to the other bot. A plain mention is not delivered ([Telegram docs](https://core.telegram.org/api/bots/bot-to-bot)). 

To let the agent answer another bot, add its username to **Bot usernames the agent answers** in the plugin settings. A listed bot's message gets a 👍 and runs in a thread of its own, where the agent is told to read, review and answer but change nothing; that instruction is a prompt, not a sandbox, so list only bots you trust. The result is sent as a reply, so the other bot receives it. After 6 bot messages in a row in one chat or topic, the bridge waits for a person to write.

## Protection

- **Rules** (a setting) are attached to everything Telegram sends into a thread. A model may not follow them perfectly.
- **Filter**: every outgoing message passes a filter that hides common key and token formats, passwords in URLs, long opaque strings and local file paths. It matches patterns and cannot recognise every secret.

Messages go through Telegram's servers. The bot uses long polling, so no port is opened.

## Develop

```sh
npm install --include=dev
npm run typecheck && npm test
bb plugin build && bb plugin install .
```
