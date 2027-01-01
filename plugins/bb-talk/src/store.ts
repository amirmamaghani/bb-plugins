// Model files live in this browser's IndexedDB, keyed by SHA-256. Download code follows bb-plugin-tinyasr-live (MIT).
import { assets, revision } from "./assets";

const dbName = "bb.talk";
const store = "models";

function db() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>) {
  const database = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(database.transaction(store, mode).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

export const fetchStored = (id: string) => run<ArrayBuffer | undefined>("readonly", (s) => s.get(assets[id].sha256));

const hex = async (data: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (x) => x.toString(16).padStart(2, "0")).join("");

/** Downloads whichever of these files are missing, checking size and hash. `progress` gets 0-100. */
export async function ensure(ids: string[], progress: (percent: number) => void, signal: AbortSignal) {
  const missing: string[] = [];
  for (const id of ids) if (!(await fetchStored(id))) missing.push(id);
  const total = missing.reduce((sum, id) => sum + assets[id].size, 0);
  let done = 0;
  for (const id of missing) {
    const { path, size, sha256 } = assets[id];
    const response = await fetch(`https://raw.githubusercontent.com/dkaraush/tinyasr/${revision}/${path}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok || !response.body) throw new Error(`Model download failed (${response.status}).`);
    const data = new Uint8Array(size);
    const reader = response.body.getReader();
    let offset = 0;
    for (;;) {
      const { done: eof, value } = await reader.read();
      if (eof) break;
      if (offset + value.length > size) {
        await reader.cancel();
        throw new Error("Unexpected model size.");
      }
      data.set(value, offset);
      offset += value.length;
      progress(Math.floor((100 * (done + offset)) / total));
    }
    if (offset !== size || (await hex(data)) !== sha256) throw new Error("Model integrity check failed. Try again.");
    await run("readwrite", (s) => s.put(data.buffer, sha256));
    done += offset;
  }
}
