import { normalizeWhitespace } from "./text";

/**
 * Legal suffixes from the assignment/skill. Order matters: match the longest,
 * most specific form first (`Pte Ltd` before `Ltd`, `Co Ltd` before `Co`).
 */
const LEGAL_SUFFIX_TOKENS: readonly (readonly string[])[] = [
  ["pte", "ltd"],
  ["pvt", "ltd"],
  ["pty", "ltd"],
  ["co", "ltd"],
  ["incorporated"],
  ["corporation"],
  ["limited"],
  ["gmbh"],
  ["llc"],
  ["llp"],
  ["inc"],
  ["ltd"],
  ["corp"],
  ["plc"],
  ["ag"],
  ["sa"],
  ["bv"],
  ["nv"],
  ["lp"],
  ["co"],
];

function tokenPattern(token: string): string {
  return token
    .split("")
    .map((character) => character.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
    .join("[.,]*");
}

/**
 * A suffix must be its own token(s): `Acme Inc` matches, `AcmeInc` does not.
 * Commas/periods inside the suffix are tolerated (`Co., Ltd.`, `L.L.C.`).
 */
const SUFFIX_PATTERNS: readonly RegExp[] = LEGAL_SUFFIX_TOKENS.map(
  (tokens) =>
    new RegExp(
      `(?:^|[\\s,])${tokens.map(tokenPattern).join("[\\s,.]*")}[.,]*\\s*$`,
      "iu",
    ),
);

// `Company` is only stripped in comma/Co forms, per the skill.
const COMPANY_SUFFIX_PATTERN = /(?:,\s*company[.,]*\s*$)|(?:[\s,]co[\s,.]*company[.,]*\s*$)/iu;

function trimTrailingNoise(value: string): string {
  return normalizeWhitespace(value.replace(/[\s,.\-]+$/gu, ""));
}

function matchTrailingLegalSuffix(value: string): RegExpExecArray | null {
  for (const pattern of SUFFIX_PATTERNS) {
    const match = pattern.exec(value);
    if (match) return match;
  }
  return COMPANY_SUFFIX_PATTERN.exec(value);
}

function hasTrailingLegalSuffix(value: string): boolean {
  return matchTrailingLegalSuffix(value) !== null;
}

function stripOneLegalSuffix(value: string): string {
  const match = matchTrailingLegalSuffix(value);
  if (!match) return value;

  const base = value.slice(0, match.index);
  if (!base.trim()) return value; // never reduce a company name to empty

  return base;
}

function stripTrailingLegalSuffixes(value: string): string {
  let current = trimTrailingNoise(value);

  for (let i = 0; i < 12; i += 1) {
    const next = trimTrailingNoise(stripOneLegalSuffix(current));
    if (!next || next === current) return current || value;
    current = next;
  }

  return current;
}

function cutHeadline(value: string): string {
  const match = /\s+(?:-|–|—|\||:)\s+/u.exec(value);
  if (!match) return value;

  const left = value.slice(0, match.index).trim();
  if (!left) return value;

  // D-07: short ALL-CAPS left side is usually an acronym, and the right side
  // is its expansion, not a tagline (e.g. `ITS - Internet Travel Solutions`).
  if (left.length <= 5 && /^(?=.*[A-Z])[A-Z0-9&]+$/u.test(left)) return value;

  return left;
}

function stripTrailingParenthetical(value: string): string {
  const match = /\s*\(([^()]*)\)\s*$/u.exec(value);
  if (!match) return value;

  const base = value.slice(0, match.index).trim();
  const content = normalizeWhitespace(match[1]);
  if (!base) return value;

  // `X, Inc (Y)` where X ends in a legal suffix -> Y.
  if (content && hasTrailingLegalSuffix(base)) return content;

  return base;
}

/**
 * Company-name cleaning from the assignment:
 * 1. cut trailing headline (` - `, ` – `, ` | `, ` : `), with the D-07 acronym
 *    exception
 * 2. `X, Inc (Y)` -> `Y`; otherwise drop the trailing parenthetical
 * 3. strip trailing legal suffixes repeatedly
 * 4. trim trailing `, . -`
 *
 * The outer loop guarantees idempotence (`clean(clean(x)) === clean(x)`).
 */
export function cleanCompanyName(raw: string | null | undefined): string {
  const original = normalizeWhitespace(raw);
  if (!original) return "";

  let current = original;

  for (let i = 0; i < 16; i += 1) {
    let next = cutHeadline(current);
    next = stripTrailingParenthetical(next);
    next = stripTrailingLegalSuffixes(next);
    next = trimTrailingNoise(next);

    if (!next) break;
    if (next === current) return next;
    current = next;
  }

  return current || original;
}

export type CompanyKeyInput = {
  companyNameClean?: string | null;
  companyDomainLabel?: string | null;
  accountId?: string | null;
  rowIndex?: number;
};

/**
 * Stable identity used for company-fit caching:
 * domain label -> account id -> cleaned name -> row fallback.
 */
export function buildCompanyKey(input: CompanyKeyInput): string {
  const domainLabel = normalizeWhitespace(input.companyDomainLabel).toLowerCase();
  if (domainLabel) return `domain:${domainLabel}`;

  const accountId = normalizeWhitespace(input.accountId).toLowerCase();
  if (accountId) return `account:${accountId}`;

  const name = normalizeWhitespace(input.companyNameClean).toLowerCase();
  if (name) return `name:${name}`;

  return `row:${input.rowIndex ?? "unknown"}`;
}
