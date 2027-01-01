# Changelog

## 0.4.1

- Works in the mobile app: it has no browser voice, so replies are read by the server voice only. Errors are also shown above the input, Clicking the button always switches talk mode off.

## 0.5.2

- Each spoken sentence starts with 0.2 s of silence, so a sleeping speaker or phone no longer cuts off its first word.

## 0.5.1

- The undo word can be repeated: each time it removes one more sentence from the draft.

## 0.5.0

- New spoken command: an undo word (default dubel) removes the last dictated sentence.

## 0.4.6

- Fixes dictation writing nothing after 0.4.5.

## 0.4.5

- Clearing the draft by hand while dictating no longer brings the old words back.

## 0.4.4

- You can edit the draft by hand while dictating: your version is kept and only what you say afterwards is added. The send word alone then sends the edited draft.

## 0.4.3

- Long sentences are cut into parts of at most 160 characters, so the first part is heard sooner.

## 0.4.2

- Interrupt the reading by tapping the button; it then listens at once. The microphone is woken each time listening starts again.

## 0.4.0

- Spoken commands: a clear word (default zmaž) empties the input, a stop word (default koniec) leaves talk mode. Both are settings and can be turned off.

## 0.3.0

- Talk mode goes on when you open another thread, so you can browse freely and keep talking to the thread. The thread is marked with a microphone in the thread list. Sending then goes through the server.

## 0.2.1

- Settings: a list to pick the Supertonic voice, and the reading speed.

## 0.2.0

- Natural reading voice: Supertonic 3 on the BB server, installed automatically the first time, with the browser voice as the fallback. New settings: reading engine and Supertonic voice.
- The composer shows whose turn it is, and the draft is cleared after sending.
- Speech is unlocked on the first click and falls back to a close voice, so reading works in a remote browser.

## 0.1.0

- First release: talk mode in the thread composer, live dictation on the device, a configurable send word, and the reply read aloud as it streams.
