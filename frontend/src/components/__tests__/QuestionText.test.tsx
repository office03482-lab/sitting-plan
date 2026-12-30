import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import QuestionText, { splitTables } from '../QuestionText';

const MATCH = [
  'Match the following:',
  '',
  'Column I (Circuit) | Column II (Value)',
  'A) Impedance at resonance | P) Conservation of Charge',
  'B) Phase difference | Q) R',
  'C) Average power | R) 0°',
].join('\n');

describe('splitTables', () => {
  it('makes a table of a match-the-column list, with its heading', () => {
    const segments = splitTables(MATCH);
    expect(segments[0]).toEqual({ table: false, text: 'Match the following:\n' });
    expect(segments[1]).toEqual({
      table: true,
      header: ['Column I (Circuit)', 'Column II (Value)'],
      rows: [
        ['A) Impedance at resonance', 'P) Conservation of Charge'],
        ['B) Phase difference', 'Q) R'],
        ['C) Average power', 'R) 0°'],
      ],
    });
  });

  it('keeps a table without a heading when every row is labelled', () => {
    const segments = splitTables('List\nA) Force | P) N\nB) Work | Q) J');
    expect(segments[1]).toEqual({ table: true, header: null, rows: [['A) Force', 'P) N'], ['B) Work', 'Q) J']] });
  });

  it('leaves a lone line with bars (absolute values) as text', () => {
    const text = 'Let S satisfy\n| | x | − 2 | − 1 | + | | y − 2 | − 1 | = 1.\nFind the length.';
    expect(splitTables(text)).toEqual([{ table: false, text }]);
  });

  it('does not join lines with a different number of cells', () => {
    const text = 'A | B\nC | D | E';
    expect(splitTables(text).every((segment) => !segment.table)).toBe(true);
  });
});

describe('QuestionText', () => {
  it('shows the columns side by side in a table', () => {
    const html = renderToStaticMarkup(<QuestionText text={MATCH} />);
    expect(html).toContain('<table');
    expect(html).toMatch(/<th[^>]*>.*Column I \(Circuit\)/);
    expect(html).toMatch(/<td[^>]*>.*P\) Conservation of Charge/);
    expect(html).toContain('Match the following:');
  });

  it('shows ordinary text as before', () => {
    const html = renderToStaticMarkup(<QuestionText as="p" text="Speed of light?" />);
    expect(html).toBe('<p>Speed of light?</p>');
  });
});
