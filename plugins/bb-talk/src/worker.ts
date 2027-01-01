import { engine, type Input, type Output } from "./engine";
import { assets } from "./assets";
import { fetchStored } from "./store";

function workerMain(factory: typeof engine) {
  let resolveFile: (bytes: ArrayBuffer) => void;
  const run = factory(
    (msg) => self.postMessage(msg),
    (id) =>
      new Promise((resolve) => {
        resolveFile = resolve;
        self.postMessage({ type: "load", value: id });
      }),
  );
  // Audio can arrive before the model has been instantiated. Keep input order
  // while allowing a pending model request to complete outside this queue.
  let chain = Promise.resolve();
  self.onmessage = ({ data }) => {
    if (data.type === "file") resolveFile(data.bytes);
    else
      chain = chain
        .then(() => run(data))
        .catch((e) => self.postMessage({ type: "error", value: String(e.message) }));
  };
}

let warm: Worker | undefined;
let timeout: ReturnType<typeof setTimeout> | undefined;
export function unload() {
  clearTimeout(timeout);
  warm?.terminate();
  warm = undefined;
}
function create() {
  const source = "(" + workerMain.toString() + ")(" + engine.toString() + ");";
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    return new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function acquire(listener: (event: Output) => void) {
  const worker = warm ?? create();
  warm = undefined;
  clearTimeout(timeout);
  let closed = false;
  const fail = (value: string) => {
    if (!closed) listener({ type: "error", value });
  };
  worker.onerror = (e) => fail(e.message || "Could not start WebAssembly in this browser.");
  worker.onmessageerror = () => fail("Worker communication failed.");
  worker.onmessage = async ({ data }: { data: Output }) => {
    if (closed) return;
    if (data.type !== "load") return listener(data);
    try {
      const bytes = await fetchStored(data.value);
      if (!bytes) throw new Error();
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      if (
        Array.from(hash, (x) => x.toString(16).padStart(2, "0")).join("") !== assets[data.value].sha256
      )
        throw new Error();
      if (!closed) worker.postMessage({ type: "file", bytes }, [bytes]);
    } catch {
      fail("Missing or damaged model. Remove its languages and download again.");
    }
  };
  return {
    send(data: Input) {
      if (!closed) worker.postMessage(data, data.type === "audio" ? [data.data.buffer] : []);
    },
    close(minutes = 0) {
      if (closed) return;
      closed = true;
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if (!minutes) return worker.terminate();
      unload();
      warm = worker;
      timeout = setTimeout(unload, minutes * 60000);
    },
  };
}
