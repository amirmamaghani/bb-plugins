// The spoken words: matching them at the end of what was heard.

/** Lowercase, no accents or punctuation, single spaces. */
export const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();

/** The text without its closing send word, or null when it does not end with it. */
export function withoutTrigger(text: string, trigger: string): string | null {
  const wanted = normalize(trigger);
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const count = wanted.split(" ").length;
  if (!wanted || tokens.length < count || normalize(tokens.slice(-count).join(" ")) !== wanted) return null;
  return tokens.slice(0, -count).join(" ").replace(/[\s,;:]+$/, "");
}

export type Command = "send" | "clear" | "stop";

/** Which spoken command the text ends with, or null. An empty word turns its command off; send wins when words overlap. */
export function commandIn(text: string, words: Record<Command, string>): Command | null {
  for (const command of ["send", "clear", "stop"] as const) {
    if (normalize(words[command]) && withoutTrigger(text, words[command]) !== null) return command;
  }
  return null;
}
