import assert from "node:assert/strict";
import { test } from "node:test";
import { sentences, flatten, chunks } from "../src/speech.ts";
import { commandIn, normalize, withoutLastSentence, withoutTrigger } from "../src/trigger.ts";

test("the send word ends the text, in any case, accent or punctuation", () => {
  assert.equal(withoutTrigger("oprav login, Davaj!", "davaj"), "oprav login");
  assert.equal(withoutTrigger("pošli to DÁVAJ", "Dávaj"), "pošli to");
  assert.equal(withoutTrigger("davaj", "davaj"), "");
  assert.equal(withoutTrigger("davaj mi to", "davaj"), null);
  assert.equal(withoutTrigger("hotovo ok pošli", "ok pošli"), "hotovo");
  assert.equal(normalize("  Áno,  PÔJDE. "), "ano podje".replace("podje", "pojde"));
});

test("sentences are spoken as soon as they are finished, and code is skipped", () => {
  const said: string[] = [];
  const feed = sentences((s) => said.push(s));
  for (const part of ["Ahoj sve", "te. Toto je **dôl", "ežité**! Potom\n", "```ts\nconst a = 1;\n```\n", "Hotovo"]) feed.push(part);
  assert.deepEqual(said, ["Ahoj svete.", "Toto je dôležité !", "Potom"]);
  feed.flush();
  assert.deepEqual(said.at(-1), "Hotovo");
  assert.equal(said.length, 4);
});

test("markdown is read as plain words", () => {
  assert.equal(flatten("- [odkaz](https://x.sk) a `kód`"), "odkaz a kód");
  assert.equal(flatten("https://x.sk"), null);
  assert.equal(flatten("---"), null);
});

test("spoken commands end the text; an empty word turns a command off", () => {
  const words = { send: "davaj", clear: "zmaž", undo: "dubel", stop: "koniec" };
  assert.equal(commandIn("oprav login davaj", words), "send");
  assert.equal(commandIn("nie to, Zmaž.", words), "clear");
  assert.equal(commandIn("to je koniec", words), "stop");
  assert.equal(commandIn("koniec sveta je ďaleko", words), null);
  assert.equal(commandIn("zmaž", { ...words, clear: "" }), null);
});

test("long sentences are cut into short parts at commas, never mid-word", () => {
  const long = Array.from({ length: 30 }, (_, i) => `slovo${i}`).join(" ").replace(/slovo9 /, "slovo9, ");
  const parts = chunks(long);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 160));
  assert.equal(parts.join(" ").replace(/,/g, ""), long.replace(/,/g, ""));
  assert.deepEqual(chunks("Krátka veta."), ["Krátka veta."]);
});

test("undo drops only the last sentence", () => {
  assert.equal(withoutLastSentence("Prvá veta. Druhá veta."), "Prvá veta.");
  assert.equal(withoutLastSentence("jedna veta bez konca"), "");
  assert.equal(commandIn("nie to dubel", { send: "klapka", clear: "strih", undo: "dubel", stop: "balíme" }), "undo");
});
