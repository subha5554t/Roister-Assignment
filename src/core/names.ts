import { firstWord, normalizeWhitespace, words } from "./text";

// The lookahead keeps `Drew`/`Missy` intact; the consumed suffix removes the
// optional period and following spaces (`Dr. Jane`, `Dr.Jane`, `Mr John`).
const LEADING_TITLE =
  /^(?:professor|prof|miss|mrs|ms|mr|sir|dr)(?=[.\s]|$)[.\s]*/iu;
const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufe0e\ufe0f]/gu;
// Keep letters (any script), combining marks, apostrophes, hyphens and spaces.
const NON_NAME_CHARACTER = /[^\p{L}\p{M}\s'’\-]/gu;

function stripLeadingTitles(value: string): { value: string; removed: boolean } {
  let current = value;
  let removed = false;

  for (let i = 0; i < 8; i += 1) {
    const match = LEADING_TITLE.exec(current);
    if (!match || match[0].length === 0) break;
    current = current.slice(match[0].length);
    removed = true;
  }

  return { value: current, removed };
}

/**
 * First-name cleaning from the assignment:
 * - remove leading titles (Dr, Prof, Professor, Mr, Mrs, Ms, Miss, Sir)
 * - remove emoji/symbols/punctuation, but keep letters in every script,
 *   combining marks, apostrophes and hyphens
 * - if a title/symbol was removed and more than one word remains, keep the
 *   first word (e.g. `Dr. Mary Ann` -> `Mary`)
 * - never return empty for non-empty input
 */
export function cleanFirstName(raw: string | null | undefined): string {
  const original = (raw ?? "").trim();
  if (!original) return "";

  const withoutZeroWidth = original.replace(ZERO_WIDTH, "");
  const titles = stripLeadingTitles(withoutZeroWidth);
  if (!titles.value.trim()) return original;

  const withoutNoise = titles.value.replace(NON_NAME_CHARACTER, " ");
  const cleaned = normalizeWhitespace(withoutNoise);
  if (!cleaned) return original;

  const noiseRemoved = withoutNoise !== titles.value;
  if ((titles.removed || noiseRemoved) && words(cleaned).length > 1) {
    return firstWord(cleaned);
  }

  return cleaned;
}

/**
 * Last-name cleaning: symbols/emoji/punctuation only. Titles are deliberately
 * kept (the spec only removes titles from first names).
 */
export function cleanLastName(raw: string | null | undefined): string {
  const original = (raw ?? "").trim();
  if (!original) return "";

  const withoutZeroWidth = original.replace(ZERO_WIDTH, "");
  const cleaned = normalizeWhitespace(withoutZeroWidth.replace(NON_NAME_CHARACTER, " "));
  return cleaned || original;
}

export function cleanFullName(
  firstNameRaw: string | null | undefined,
  lastNameRaw: string | null | undefined,
): string {
  return normalizeWhitespace(`${cleanFirstName(firstNameRaw)} ${cleanLastName(lastNameRaw)}`);
}
