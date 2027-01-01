// Capture mono PCM at the device's native rate. Transfer the tail before
// signalling finish, including on devices with 44.1 kHz audio.
const processor = `
class Capture extends AudioWorkletProcessor {
  constructor(){
    super();
    this.stopped = false;
    this.data = new Float32Array(2048);
    this.i = 0;
    this.port.onmessage = () => {
      this.stopped = true;
      if (this.i) this.port.postMessage(this.data.slice(0, this.i));
      this.port.postMessage(null);
    };
  }
  process(inputs) {
    if (this.stopped) return false;
    const input = inputs[0][0];
    if (input) for (const x of input) {
      this.data[this.i++] = x;
      if (this.i === this.data.length) {
        this.port.postMessage(this.data, [this.data.buffer]);
        this.data = new Float32Array(2048);
        this.i = 0;
      }
    }
    return true;
  }
}
registerProcessor("bb-talk-mono", Capture);`;

// Area resampling with fraction carry between blocks.
export function resampler(rate: number) {
  const step = rate / 16000;
  let remaining = step,
    sum = 0;
  return (data: Float32Array) => {
    if (step === 1) return data;
    const output = new Float32Array(Math.ceil(data.length / step) + 1);
    let i = 0;
    for (const x of data) {
      let weight = 1;
      while (weight >= remaining) {
        output[i++] = (sum + x * remaining) / step;
        weight -= remaining;
        sum = 0;
        remaining = step;
      }
      sum += x * weight;
      remaining -= weight;
    }
    return output.slice(0, i);
  };
}

export function capture(
  signal: AbortSignal,
  onAudio: (pcm: Float32Array) => void,
  onFinish: () => void,
  onError: (message: string) => void,
) {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined")
    throw new Error("Use an up-to-date browser on HTTPS or localhost with microphone access.");
  const context = new AudioContext();
  const convert = resampler(context.sampleRate);
  let stream: MediaStream | undefined, node: AudioWorkletNode | undefined;
  let ended = false;
  let watchdog: ReturnType<typeof setTimeout>;
  function dispose() {
    ended = true;
    clearTimeout(watchdog);
    stream?.getTracks().forEach((t) => t.stop());
    node?.disconnect();
    node?.port.close();
    void context.close().catch(() => {});
    signal.removeEventListener("abort", dispose);
  }
  function finish() {
    if (ended) return;
    dispose();
    onFinish();
  }
  signal.addEventListener("abort", dispose, { once: true });
  const ready = (async () => {
    const url = URL.createObjectURL(new Blob([processor], { type: "text/javascript" }));
    try {
      await Promise.all([
        context.resume(),
        context.audioWorklet.addModule(url),
        navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }).then((s) => {
          if (ended) s.getTracks().forEach((t) => t.stop());
          else stream = s;
        }),
      ]);
      signal.throwIfAborted();
      if (!stream) throw new Error();
      const source = context.createMediaStreamSource(stream);
      node = new AudioWorkletNode(context, "bb-talk-mono", {
        channelCount: 1,
        channelCountMode: "explicit",
      });
      node.port.onmessage = ({ data }) => {
        if (ended) return;
        if (data === null) finish();
        else onAudio(convert(data));
      };
      node.onprocessorerror = () => onError("Audio capture failed. Try recording again.");
      stream.getAudioTracks()[0].onended = finish;
      source.connect(node).connect(context.destination);
    } catch (err) {
      if (!ended) dispose();
      throw err;
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  return {
    ready,
    /** Playing the reply can suspend the capture on a phone (audio routing, Bluetooth); this wakes it. */
    resume: () => void context.resume().catch(() => {}),
    stop: () => {
      if (ended) return;
      node?.port.postMessage("stop");
      stream?.getTracks().forEach((t) => t.stop());
      watchdog = setTimeout(finish, 350);
    },
  };
}
