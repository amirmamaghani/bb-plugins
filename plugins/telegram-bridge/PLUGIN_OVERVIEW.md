## What you get

Your BB threads reach a private Telegram group. Tell an agent to report there when it finishes, or to ask a colleague a question and use the answer. Mention the bot in the group to start a new thread, and reply to its messages to continue one.

## How it works

Agents use `bb telegram-bridge send` and `bb telegram-bridge ask`. A question does not block the agent: it ends its turn, and the reply arrives later as a new message in the same thread. Tasks you start from Telegram get their final reply posted back to the same chat. Failures and waiting agents are reported for those threads, or for every thread if you turn that on.

## Who may do what

The owner, set by a one-time pairing code, gives tasks in the group. Other members can only answer questions the agent asked. Private messages are answered only for the owner and the user IDs you list, and those people can give tasks.

## Protection

You write your own rules, such as never sharing secrets or file structure, and they travel with every message into the agent. A filter also hides common key formats, passwords and local file paths from outgoing messages. It works by pattern, so it cannot catch every secret.

## Requirements

Your own Telegram bot and outbound access to api.telegram.org. Message contents pass through Telegram's servers. No port is opened.
