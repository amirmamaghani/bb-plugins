// The send word: matching it at the end of what was heard.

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
