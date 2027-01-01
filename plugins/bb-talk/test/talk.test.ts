import assert from "node:assert/strict";
import { test } from "node:test";
import { sentences, flatten } from "../src/speech.ts";
import { commandIn, normalize, withoutTrigger } from "../src/trigger.ts";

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
  const words = { send: "davaj", clear: "zmaž", stop: "koniec" };
  assert.equal(commandIn("oprav login davaj", words), "send");
  assert.equal(commandIn("nie to, Zmaž.", words), "clear");
  assert.equal(commandIn("to je koniec", words), "stop");
  assert.equal(commandIn("koniec sveta je ďaleko", words), null);
  assert.equal(commandIn("zmaž", { ...words, clear: "" }), null);
});
