import { extractText } from "unpdf";

/** Below this, the PDF is probably a scan or not an ICP at all. */
export const MIN_ICP_TEXT_CHARS = 200;

export class IcpTextTooShortError extends Error {
  readonly characters: number;

  constructor(characters: number) {
    super(
      `The ICP PDF contains only ${characters} characters of text. Upload a text-based PDF with at least ${MIN_ICP_TEXT_CHARS} characters.`,
    );
    this.name = "IcpTextTooShortError";
    this.characters = characters;
  }
}

export type ExtractedIcp = {
  text: string;
  pages: number;
};

/**
 * Extract and lightly normalise the ICP text. Line endings are unified and
 * runs of blank lines collapsed so prompt generation gets clean input.
 */
export async function extractIcpText(bytes: Uint8Array): Promise<ExtractedIcp> {
  const { text, totalPages } = await extractText(bytes, { mergePages: true });

  const normalized = text
    .replace(/\r\n?/gu, "\n")
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();

  if (normalized.length < MIN_ICP_TEXT_CHARS) {
    throw new IcpTextTooShortError(normalized.length);
  }

  return { text: normalized, pages: totalPages };
}
