import { memo, useMemo } from 'react';

import MathText from '@components/MathText';

type Segment = { table: false; text: string } | { table: true; header: string[] | null; rows: string[][] };

const ROW_LABEL = /^\(?([A-Za-z]|[0-9]{1,2}|i{1,3}|iv|vi{0,3}|ix|x)[).:]\s/i;

/** The cells of a table line ("A) Force | P) Newton"), or null for an ordinary line. */
function cellsOf(line: string): string[] | null {
  if (!line.includes(' | ')) return null;
  const cells = line.split(' | ').map((cell) => cell.trim());
  if (cells.length < 2 || cells.some((cell) => !cell)) return null;
  return cells;
}

/**
 * Question text cut into ordinary text and tables. A table is two or more lines in a row with
 * the same number of " | "-separated cells, as match-the-column questions are written
 * ("Column I | Column II", "A) … | P) …"). A lone line with bars (|x − 2| = 1) stays text.
 */
export function splitTables(source: string): Segment[] {
  const lines = source.split('\n');
  const segments: Segment[] = [];
  let text: string[] = [];
  const flushText = () => {
    if (text.length) segments.push({ table: false, text: text.join('\n') });
    text = [];
  };
  let index = 0;
  while (index < lines.length) {
    const first = cellsOf(lines[index]);
    let end = index;
    if (first) {
      while (end + 1 < lines.length && cellsOf(lines[end + 1])?.length === first.length) end += 1;
    }
    if (first && end > index) {
      const rows = lines.slice(index, end + 1).map((line) => cellsOf(line) as string[]);
      // "Column I | Column II" above "A) … | P) …" rows is the table's heading.
      const header = rows.length >= 3 && !ROW_LABEL.test(rows[0][0]) && ROW_LABEL.test(rows[1][0]) ? rows[0] : null;
      flushText();
      segments.push({ table: true, header, rows: header ? rows.slice(1) : rows });
      index = end + 1;
    } else {
      text.push(lines[index]);
      index += 1;
    }
  }
  flushText();
  return segments;
}

/**
 * A question's text with its formulas typeset and its match-the-column lists shown as a table.
 * Text without such a list is shown exactly as MathText shows it.
 */
function QuestionTextInner({ text, className, as = 'span' }: { text: unknown; className?: string; as?: 'span' | 'p' | 'div' | 'h2' }) {
  const source = String(text ?? '');
  const segments = useMemo(() => (source.includes(' | ') ? splitTables(source) : null), [source]);
  if (!segments || !segments.some((segment) => segment.table)) return <MathText as={as} className={className} text={source} />;
  return (
    <div className={className}>
      {segments.map((segment, index) =>
        segment.table ? (
          <table key={index} className="my-2 w-full border-collapse text-left text-[0.95em] font-normal">
            {segment.header ? (
              <thead>
                <tr>
                  {segment.header.map((cell, cellIndex) => (
                    <th key={cellIndex} className="border border-slate-300 px-2 py-1 align-top font-semibold">
                      <MathText text={cell} />
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {segment.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="border border-slate-300 px-2 py-1 align-top">
                      <MathText text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <MathText key={index} as="div" text={(segment as { text: string }).text.replace(/^\n+|\n+$/g, '')} />
        ),
      )}
    </div>
  );
}

const QuestionText = memo(QuestionTextInner);
export default QuestionText;
