import { memo, useMemo } from 'react';
import katex from 'katex';
import 'katex/contrib/mhchem';
import 'katex/dist/katex.min.css';

import { wrapBareMath } from '@/utils/math/bareMath';

type Piece = { math: false; text: string } | { math: true; tex: string; display: boolean };

/** Text with $…$ / $$…$$ math split into pieces; a "\$" stays a dollar sign. */
export function splitMath(source: string): Piece[] {
  const pieces: Piece[] = [];
  const re = /\$\$([\s\S]+?)\$\$|(?<!\\)\$((?:\\\$|[^$\n])+?)\$/g;
  let last = 0;
  for (let match = re.exec(source); match; match = re.exec(source)) {
    if (match.index > last) pieces.push({ math: false, text: source.slice(last, match.index) });
    pieces.push(match[1] !== undefined ? { math: true, tex: match[1], display: true } : { math: true, tex: match[2], display: false });
    last = match.index + match[0].length;
  }
  if (last < source.length) pieces.push({ math: false, text: source.slice(last) });
  return pieces;
}

function renderTex(tex: string, display: boolean): string | null {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', trust: false, output: 'htmlAndMathml' });
  } catch {
    return null;
  }
}

/**
 * Question text with its formulas typeset, as the Question Bank shows them.
 * Bare LaTeX written into the text (\sqrt{v}, 5 \times 10^{7}, \ce{CH3COOH}) is found and
 * typeset too; ordinary text is shown as it is. A formula KaTeX cannot read is shown as written.
 */
function MathTextInner({ text, className, as: Tag = 'span' }: { text: unknown; className?: string; as?: 'span' | 'p' | 'div' | 'h2' }) {
  const pieces = useMemo(() => {
    const source = String(text ?? '');
    if (!/[\\$^_]/.test(source)) return null;
    return splitMath(wrapBareMath(source));
  }, [text]);

  if (!pieces) return <Tag className={className}>{String(text ?? '')}</Tag>;
  return (
    <Tag className={className}>
      {pieces.map((piece, index) => {
        if (piece.math === false) return <span key={index}>{piece.text.replace(/\\\$/g, '$')}</span>;
        const html = renderTex(piece.tex, piece.display);
        return html ? (
          // KaTeX output (trust: false): it escapes the formula's text itself.
          <span key={index} className={piece.display ? 'block overflow-x-auto py-1' : undefined} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <span key={index}>{piece.tex}</span>
        );
      })}
    </Tag>
  );
}

const MathText = memo(MathTextInner);
export default MathText;
