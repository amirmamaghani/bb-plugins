# BB Talk

Talk to a BB thread like a walkie-talkie.

1. Click the microphone in the thread's composer. Talk mode is on.
2. Dictate. Your words appear in the draft while you speak, recognised on your own device.
3. Say the send word (default **davaj**) at the end. The text is sent to the thread.
4. The reply is read aloud sentence by sentence while it is written. When it ends, the microphone listens again.

The microphone is ignored while the agent works or reads, so noise around you never interrupts it. Click the button while it reads to skip the rest and talk straight away, or click it at any other time to stop talking.

It uses BB's own look: the button sits with the other composer actions, and the draft is the normal draft, so you can still fix it by hand.

## Settings

Settings → Plugins → BB Talk:

- **Send word.** One or several words, any case or accent. It only counts at the end of what you said, and only after a short pause, so "davaj" inside a sentence is kept.
- **Speech language code.** `sk`, `cs`, `en`, and so on (75 languages). The model for it, about 35 MB, downloads the first time you start.
- **Voice.** Optional part of a voice name. Otherwise the best voice for the language that your browser offers.

## How it works

- Speech recognition is [TinyASR](https://github.com/dkaraush/tinyasr) in a WebAssembly worker in your browser; audio is never uploaded. The capture and recognition code comes from [bb-plugin-tinyasr-live](https://github.com/KarimovDev/bb-plugin-tinyasr-live) (MIT), without its interface.
- The reply is read with your browser's speech synthesis (on a Mac these are the system voices).
- The server side only streams the agent's reply text to the browser.

## Limits

- It is turn-taking, not full duplex: you cannot interrupt the agent by speaking.
- It works in a thread's composer, not on the new-thread screen, and stops when you leave the thread.
- Needs a browser with microphone access on HTTPS or localhost.
- A send word the recogniser hears wrongly will not send; the draft stays for you to send by hand.

## Develop

```sh
npm install --include=dev
npx tsc --noEmit
npm test
bb plugin build
bb plugin install .
```

## License

MIT. Includes code from bb-plugin-tinyasr-live (MIT); the TinyASR models are Apache-2.0 and voice activity detection is Silero VAD (MIT). Licences are in `licenses/`.
