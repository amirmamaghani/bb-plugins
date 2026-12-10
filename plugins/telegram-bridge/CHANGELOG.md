# Changelog

## 0.1.0

- First release: group pairing, send and ask from threads, tasks by mention, private messages for listed user IDs, owner rules and outgoing secret filter.
- Typing indicator while the agent works, with its reply streamed into one message that the final result replaces.
- A chat's tasks continue one thread; `/new` starts another, and `bb telegram-bridge connect` attaches an existing thread.
- Fixed streaming, which asked bb for more events than it returns.
- Markdown is rendered in Telegram: bold, italics, headings, lists, links, quotes, code blocks, and tables as aligned text.
- `/help` in Telegram, and the agent skill explains how to ask for notifications.
- An accepted instruction gets a 👍 reaction instead of a confirmation message.
- `bb telegram-bridge members` lists known group members and tells bots from people.
- Help explains Telegram's Bot-to-Bot Communication Mode.
- Works with group topics, one thread per topic, and follows a group that migrates to a supergroup.
- Listed bots can ask and answer in the group, with their own thread and a loop limit.
- `send` and `ask` can post into a named group topic (`--topic`).
- A message that starts with a known topic name in brackets goes into that topic.
- Files both ways: agents send files with `bb telegram-bridge file`, and read files sent or replied to on Telegram.
- Agents can write privately to the owner and listed users (`--user`).
