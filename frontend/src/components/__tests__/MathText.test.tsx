import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import MathText, { splitMath } from '../MathText';

const html = (text: string) => renderToStaticMarkup(<MathText text={text} />);
// What the reader sees: KaTeX also keeps the source in a hidden MathML annotation.
const visible = (text: string) => html(text).replace(/<annotation[\s\S]*?<\/annotation>/g, '');

describe('MathText', () => {
  it('typesets bare LaTeX from the Master Question Bank', () => {
    const out = visible('a = 5 \\times 10^{7} ( Hz)^{\\frac{1}{2}} and \\sqrt{v}');
    expect(out).toContain('class="katex"');
    expect(out).not.toContain('\\times');
    expect(out).not.toContain('\\sqrt');
  });

  it('typesets chemistry written with \\ce', () => {
    const out = visible('The molar conductivity of \\ce{CH3COOH} and \\ce{Be^3+}');
    expect(out).toContain('class="katex"');
    expect(out).not.toContain('\\ce');
    expect(out).not.toContain('katex-error');
  });

  it('leaves ordinary text alone', () => {
    expect(html('A ball is thrown up. Find the height.')).toBe('<span>A ball is thrown up. Find the height.</span>');
    expect(html('Rs. 5 and $ sign')).not.toContain('katex');
  });

  it('splits delimited math', () => {
    expect(splitMath('x $a^2$ y $$b$$')).toEqual([
      { math: false, text: 'x ' },
      { math: true, tex: 'a^2', display: false },
      { math: false, text: ' y ' },
      { math: true, tex: 'b', display: true },
    ]);
  });

  it('shows a formula it cannot read as written instead of failing', () => {
    expect(html('$\\notacommand{x}$')).toContain('\\notacommand{x}');
  });
});
