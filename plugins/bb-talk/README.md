# BB Talk

Talk to a BB thread like a walkie-talkie.

1. Click the microphone in the thread's composer. Talk mode is on.
2. Dictate. Your words appear in the draft while you speak, recognised on your own device.
3. Say the send word (default **davaj**) at the end. The text is sent to the thread. Say **zmaž** instead to empty the input, or **koniec** to leave talk mode. All three words can be changed.
4. The reply is read aloud sentence by sentence while it is written. When it ends, the microphone listens again.

You can open other threads while talk mode is on: it keeps listening for the thread you started it in, which is marked with a microphone in the thread list. Open that thread to see the state or to stop it.

You can fix the draft by hand at any time, also while dictating: what you typed stays, and only new words are added after it.

The microphone is ignored while the agent works or reads, so noise around you never interrupts it. While the reply is read, tap the button (it says **Tap to talk**) to interrupt it and dictate straight away; the agent keeps working. Tap it at any other time to switch talk mode off: nothing is heard or read after that. Interrupting is by tap on purpose, so noise around you never cuts the reply.

It uses BB's own look: the button sits with the other composer actions, and the draft is the normal draft, so you can still fix it by hand.

## Settings

Settings → Plugins → BB Talk:

- **Send word.** One or several words, any case or accent. It only counts at the end of what you said, and only after a short pause, so "davaj" inside a sentence is kept.
- **Clear word.** Default **zmaž**. Say it at the end and the whole input is emptied, and you carry on dictating. Leave empty to turn it off.
- **Undo word.** Default **dubel**. Say it at the end to remove the last sentence you dictated (the dictation needs a sentence end to cut at; otherwise it removes what you dictated since the last send). Leave empty to turn it off.
- **Stop word.** Default **koniec**. Say it at the end to leave talk mode; the input stays as it was before that dictation. Leave empty to turn it off.
- **Speech language code.** `sk`, `cs`, `en`, and so on (75 languages). The model for it, about 35 MB, downloads the first time you start.
- **Reading engine.** `supertonic` (default) or `browser`. See below.
- **Supertonic voice.** A list: `F1` to `F5` (female) or `M1` to `M5` (male). Default `F3`.
- **Reading speed.** A number, default `1.05`; about 0.7 is slow and 1.6 is fast. Applies to the next sentence.
- **Browser voice.** Optional part of a voice name, used by the `browser` engine and as the fallback.

## Reading voice

Replies are read with [Supertonic 3](https://github.com/supertone-inc/supertonic), a natural open-weight voice that runs **on the machine where BB runs**, not in your browser. So it sounds the same on every device, also when you use BB remotely. It supports 31 languages, including Slovak and Czech.

**You do not have to set anything up.** The first time you start talk mode the plugin installs the voice in the background: a private Python environment and the model, a few hundred MB, a few minutes, inside `~/.bb/plugins/bb-talk/supertonic` (the model cache is shared with other Hugging Face tools). Until it is ready, replies are read with your browser's voice, and then it switches by itself.

Requirements on the BB machine: **Python 3.10 to 3.13**, or [uv](https://docs.astral.sh/uv/) (it fetches a Python by itself), and internet for the first install (PyPI and Hugging Face). If neither is found the plugin keeps using the browser voice. Set the engine to `browser` to never install anything.

To check or retry: `bb plugin rpc call bb-talk ttsStatus --input-file <a file holding {}>`, and reload the plugin (`bb plugin reload bb-talk`) to retry after an error. To remove it, delete the folder above.

The code of Supertonic is MIT; its model is under the [OpenRAIL-M](https://huggingface.co/Supertone/supertonic-3) licence, which has use restrictions. Read it before you use the voice for anything public.

## How it works

- Speech recognition is [TinyASR](https://github.com/dkaraush/tinyasr) in a WebAssembly worker in your browser; audio is never uploaded. The capture and recognition code comes from [bb-plugin-tinyasr-live](https://github.com/KarimovDev/bb-plugin-tinyasr-live) (MIT), without its interface.
- The reply text is streamed from the BB server. Each sentence is made into speech on the server (Supertonic) and played in your browser, with the next one prepared while the current one plays. If the server voice is not ready or fails, that sentence is read by the browser voice.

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
