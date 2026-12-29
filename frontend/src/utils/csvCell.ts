const RISKY_START = /^[=+\-@\t\r]/;
const NUMBER = /^[+-]?\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?%?$/;

/**
 * One quoted CSV field. Text starting with = + - @ (and not a number) gets a leading
 * apostrophe, so a name or note like  =HYPERLINK(...)  is shown as text when the file
 * is opened in Excel, never run as a formula.
 */
export function csvCell(value: unknown): string {
  let text = value === undefined || value === null ? '' : String(value);
  if (RISKY_START.test(text) && !NUMBER.test(text.trim())) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
