import { normalizeWhitespace } from "./text";

/**
 * Company size resolution.
 *
 * The two size columns of a leads export are ambiguous: some files put the
 * plain number in "Company Size" and the bucket in "Company Employee Count",
 * other files the other way round. `docs/PROMPTS.md` §1 asks the classifier
 * to "prefer numeric company size over bucket", so the numeric value is
 * detected instead of assumed.
 *
 * The classifier item shape (`docs/PROMPTS.md` §2) is fixed:
 * `{..., employee_range, employee_count, ...}`.
 */

/** A plain integer such as "199". */
function isNumericSize(value: string | null): boolean {
  if (!value) return false;
  return /^\d{1,7}$/u.test(value);
}

/**
 * Resolve the two raw size columns into the item shape the classifier uses.
 *
 * - `employeeRange` is a bucket such as "51-200".
 * - `employeeCount` is the plain headcount such as "199".
 *
 * When only one of the two values is a number, that number is the headcount.
 * When both are numbers the first one wins and there is no bucket. When
 * neither is a number the first non-empty value is used as the range.
 */
export function resolveCompanySize(input: {
  companySize?: string | null;
  companyEmployeeCount?: string | null;
}): { employeeRange: string | null; employeeCount: string | null } {
  const size = normalizeWhitespace(input.companySize ?? "") || null;
  const count = normalizeWhitespace(input.companyEmployeeCount ?? "") || null;

  const sizeIsNumeric = isNumericSize(size);
  const countIsNumeric = isNumericSize(count);

  if (sizeIsNumeric && !countIsNumeric) {
    return { employeeRange: count, employeeCount: size };
  }
  if (countIsNumeric && !sizeIsNumeric) {
    return { employeeRange: size, employeeCount: count };
  }
  if (sizeIsNumeric) {
    return { employeeRange: null, employeeCount: size };
  }
  if (countIsNumeric) {
    return { employeeRange: null, employeeCount: count };
  }

  return { employeeRange: size ?? count, employeeCount: null };
}
