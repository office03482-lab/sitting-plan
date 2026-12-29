/**
 * Copied from the Question Bank app (frontend/src/bareMath.ts) so questions imported from it
 * are typeset the same way here. Keep the two in step when one changes.
 *
 * Bare-math wrapping for the Mathpix/MathJax renderer.
 *
 * mathpix-markdown-it only treats mathematics as math when it is delimited
 * (`$...$`, `\(...\)`, ...). Extracted PDF rows frequently contain bare LaTeX
 * commands (`\ce{...}`, `\sqrt{2}`, `\vec{A}`) and bare scripts (`x^2`, `v_0`,
 * `s²`) that would otherwise be shown verbatim. This module wraps exactly those
 * constructs in inline-math delimiters while leaving ordinary English words and
 * already-delimited math untouched.
 *
 * Kept dependency-free so it can be unit tested without a DOM.
 */

/**
 * Regex to detect algebraic expressions like: x + 2y + z = 5, 2x + y + αz = 5, 8x + 4y + βz = 18
 * Matches sequences of variables (including Greek), numbers, operators, and equals signs.
 */
const VAR = '[a-zA-ZαβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ]';
const OP = '[+\\-*/]';
const NUM = '\\d+(?:\\.\\d+)?';

const VAR_ONLY = VAR + '+';

// Strong math indicators: terms with coefficients (number before variable)
const TERM_WITH_COEFF = NUM + '\\s*' + VAR + '+';  // e.g., 2x, 8x, βz
const TERM_NUM_ONLY = NUM;                         // e.g., 5, 3.14
const TERM_VAR_ONLY = VAR + '+';                    // e.g., x, αz

// Strong operator-term: operator followed by a term with coefficient (strong math indicator)
const OP_TERM_STRONG = '(?:\\s*[+\\-*/]\\s*(?:' + NUM + '\\s*' + VAR + '+))+';

// Weak operator-term: operator followed by any term
const OP_TERM_WEAK = '(?:\\s*[+\\-*/]\\s*(?:' + NUM + '\\s*' + VAR + '+|' + NUM + '|' + VAR + '+))+';

// Equals part (strong math indicator)
const EQUALS = '\\s*(?:[=<>≠≤≥]\\s*(?:' + NUM + '|' + VAR + '+))?';

// Pattern 1: starts with variable(s) but MUST have at least one strong indicator (coefficient or equals)
// x + 2y + z = 5 (has 2y coefficient and equals) -> matched
// a + b + c + d + e (NO coefficients, no equals) -> NOT matched
// Two alternatives:
// 1. Variable chain WITH equals sign (required): a + b = 5, x + y + z = 5
// 2. Variable chain WITH at least one coefficient: x + 2y + z, x + 2y + z = 5
const START_VAR = VAR_ONLY + '\\s*(?:' + OP + '\\s*(?:' + NUM + '\\s*' + VAR + '+|' + NUM + '|' + VAR + '+))+' + '\\s*(?:[=<>≠≤≥]\\s*(?:' + NUM + '|' + VAR + '+))?|' + VAR_ONLY + '\\s*' + '(?:' + OP + '\\s*(?:' + NUM + '\\s*' + VAR + '+))+' + '(?:\\s*[+\\-*/]\\s*(?:' + NUM + '\\s*' + VAR + '+|' + NUM + '|' + VAR + '+))*\\s*(?:\\s*(?:[=<>≠≤≥]\\s*(?:' + NUM + '|' + VAR + '+))?)?';

// Pattern 2: starts with number+variable (always has coefficient)
const START_NUM = NUM + '\\s*' + VAR + '+\\s*(?:' + OP + '\\s*(?:' + NUM + '\\s*' + VAR + '+|' + NUM + '|' + VAR + '+))+' + '\\s*(?:[=<>≠≤≥]\\s*(?:' + NUM + '|' + VAR + '+))?';

// Exported only so this copy stays the same as the Question Bank's (it is not used here).
export const ALGEBRAIC_EXPR_RE = new RegExp('(?:' + START_VAR + '|' + START_NUM + ')');

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
  "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
};

const SUBSCRIPT_DIGITS: Record<string, string> = {
  "₀": "0", "₁": "1", "₂": "2", "₃": "3", "⁴": "4",
  "₅": "5", "⁶": "6", "₇": "7", "⁸": "8", "⁹": "9",
};

const UNICODE_SCRIPT_CHAR_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅⁶⁷⁸⁹]/;
const BARE_MATH_TRIGGER_RE = /[\\^_⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅⁶⁷⁸⁹]/;

// Cheap gate: does a segment contain anything the expression scanner could
// accept (a relation, a bracket, a Greek letter or an arithmetic operator)?
const ALGEBRAIC_TRIGGER_RE = /[=<>≠≤≥∈(\[{+\-−*/×·αβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ∞]/;

/*
 * Prose / expression segmentation.
 *
 * The scanner below walks *tokens*, never whole words: a token is a number, a
 * single variable letter (or a short non-English letter run such as `dy`,
 * `bx`, `ABC`), a Greek letter, a known function name, a LaTeX command with its
 * brace groups, a script, an operator, a relation or a bracket. The first
 * ordinary English word ends the expression, so a sentence that merely contains
 * a formula is split into prose + formula instead of being swallowed into one
 * `$...$` span (which made MathJax drop the spaces and italicise the words).
 */
const GREEK_CHARS = "αβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ∞";
const GREEK_RUN_RE = new RegExp(`^[${GREEK_CHARS}]+`);
const LETTER_RUN_RE = /^[A-Za-z]+/;
const NUMBER_RE = /^\d+(?:\.\d+)?/;
const RELATION_CHARS = "=<>≠≤≥∈∉≈";
const OPERATOR_CHARS = "+-−*/×·÷±∪∩";
const UNARY_CHARS = "+-−±";

/** Function names rendered upright; value = LaTeX used inside generated math. */
const MATH_FUNCTIONS: Record<string, string> = {
  sin: "\\sin", cos: "\\cos", tan: "\\tan", cot: "\\cot", sec: "\\sec", csc: "\\csc",
  cosec: "\\operatorname{cosec}", sinh: "\\sinh", cosh: "\\cosh", tanh: "\\tanh",
  log: "\\log", ln: "\\ln", exp: "\\exp", lim: "\\lim", max: "\\max", min: "\\min",
  det: "\\det", adj: "\\operatorname{adj}", gcd: "\\gcd", arg: "\\arg",
};

/** Short words that are prose even though they are only 1–3 letters long. */
const PROSE_WORDS = new Set([
  "am", "an", "as", "at", "be", "by", "do", "go", "he", "if", "in", "is", "it", "me", "my",
  "no", "of", "on", "or", "so", "to", "up", "us", "we", "st", "nd", "rd", "th",
  "and", "the", "are", "for", "not", "all", "any", "its", "has", "was", "but", "can", "one",
  "two", "let", "set", "per", "may", "use", "how", "who", "why", "yes", "off", "out", "own",
  "see", "sum", "via", "new", "end", "due", "get", "put", "had", "his", "her", "our",
  // Unit abbreviations are not variable products.
  "cm", "mm", "km", "kg", "ml", "nm", "mg",
]);

const RELATION_COMMANDS = new Set([
  "neq", "ne", "leq", "le", "geq", "ge", "in", "notin", "approx", "equiv", "to",
  "rightarrow", "subset", "subseteq", "propto", "sim",
]);
const OPERATOR_COMMANDS = new Set(["times", "cdot", "pm", "mp", "div", "cup", "cap"]);
const NEUTRAL_COMMANDS = new Set(["left", "right", "big", "Big", "bigg", "Bigg"]);
const GREEK_COMMANDS = new Set([
  "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta",
  "vartheta", "iota", "kappa", "lambda", "mu", "nu", "xi", "pi", "rho", "sigma", "tau",
  "upsilon", "phi", "varphi", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda",
  "Xi", "Pi", "Sigma", "Phi", "Psi", "Omega",
]);

type TokenKind = "none" | "term" | "close" | "script" | "fn" | "op" | "rel" | "open" | "sep";

type ExpressionScan = {
  /** Exclusive end of the expression in the scanned text. */
  end: number;
  /** Positions of bare `{` / `}` used as set braces (must become `\{` `\}`). */
  setBraces: number[];
  /** Positions + lengths of bare function names to typeset upright. */
  functions: Array<{ at: number; name: string }>;
};

type IndicatorFlags = {
  relation: boolean;
  coefficient: boolean;
  greek: boolean;
  application: boolean;
  tuple: boolean;
  negativeNumber: boolean;
};

function hasIndicator(flags: IndicatorFlags): boolean {
  return (
    flags.relation || flags.coefficient || flags.greek ||
    flags.application || flags.tuple || flags.negativeNumber
  );
}

function classifyLetterRun(run: string): "var" | "fn" | null {
  if (MATH_FUNCTIONS[run]) return "fn";
  if (run.length === 1) return "var";
  if (PROSE_WORDS.has(run.toLowerCase())) return null;
  if (run.length === 2) return "var"; // implicit products: dy, dx, bx, xy, AB
  if (run.length <= 4 && run === run.toUpperCase()) return "var"; // ABC, PQRS
  return null;
}

/**
 * Scan one complete mathematical expression starting exactly at `start`.
 * Returns null when no expression with a strong math indicator starts here.
 *
 * Strong indicators (at least one is required so plain variable chains such as
 * the fill-in blank `a + b + c + d + e` and lone scripts keep their previous
 * behaviour): a relation (`=`, `<`, `∈` ...), a coefficient (`2x`, `2\sqrt{5}`),
 * a Greek letter, a function application (`f ( x)`, `n ( S)`), a tuple /
 * interval (`( 1, e)`, `[−π, π]`) or a negative number (`−1`).
 *
 * When `followedByMath` is true a dangling trailing relation (`f ( x) =`) is
 * kept so the caller can join it with the delimited math that follows.
 */
function scanMathExpression(text: string, start: number, followedByMath: boolean): ExpressionScan | null {
  const len = text.length;
  if (start >= len) return null;
  const prev = start > 0 ? text[start - 1] : "";
  // Never start inside a word/number, on whitespace or after a command backslash.
  if (prev && (/[A-Za-z0-9\\^_]/.test(prev) || GREEK_CHARS.includes(prev))) return null;
  const first = text[start];
  if (/\s/.test(first) || RELATION_CHARS.includes(first) || first === ")" || first === "]" || first === "}") {
    return null;
  }

  const flags: IndicatorFlags = {
    relation: false, coefficient: false, greek: false,
    application: false, tuple: false, negativeNumber: false,
  };
  const setBraces: number[] = [];
  const functions: Array<{ at: number; name: string }> = [];
  type Group = { closer: string; hasComma: boolean; afterApplicable: boolean };
  const stack: Group[] = [];

  let best: { end: number; flags: IndicatorFlags; setBraces: number; functions: number } | null = null;
  let lastKind: TokenKind = "none";
  let lastWasNumber = false;
  let lastWasApplicable = false; // single-letter variable or function name
  let unaryAtStart = false;
  let sawSpace = false;
  let pos = start;

  const termLike = () => lastKind === "term" || lastKind === "close" || lastKind === "script";
  const canStartTerm = () =>
    lastKind === "none" || lastKind === "op" || lastKind === "rel" ||
    lastKind === "open" || lastKind === "sep" || lastKind === "fn";
  const checkpoint = () => {
    if (stack.length === 0) {
      best = { end: pos, flags: { ...flags }, setBraces: setBraces.length, functions: functions.length };
    }
  };

  while (pos < len) {
    const ch = text[pos];

    if (/\s/.test(ch)) {
      sawSpace = true;
      pos += 1;
      continue;
    }

    // LaTeX commands.
    if (ch === "\\") {
      const next = text[pos + 1] ?? "";
      if (next === "{" || next === "}") {
        // Escaped set brace: treat as bracket.
        if (next === "{") {
          if (!(canStartTerm() || termLike())) break;
          stack.push({ closer: "\\}", hasComma: false, afterApplicable: false });
          lastKind = "open";
        } else {
          const top = stack[stack.length - 1];
          if (!top || top.closer !== "\\}" || !termLike()) break;
          stack.pop();
          if (top.hasComma) flags.tuple = true;
          lastKind = "close";
        }
        pos += 2;
        sawSpace = false;
        lastWasNumber = false;
        lastWasApplicable = false;
        if (lastKind === "close") checkpoint();
        continue;
      }
      const command = /^\\([A-Za-z]+)/.exec(text.slice(pos));
      if (!command) {
        // `\,` `\;` `\!` spacing is neutral; anything else (`\\` row break) ends it.
        if (/[,;:! ]/.test(next)) {
          pos += 2;
          continue;
        }
        break;
      }
      const name = command[1];
      let end = pos + command[0].length;
      if (NEUTRAL_COMMANDS.has(name)) {
        pos = end;
        continue;
      }
      if (RELATION_COMMANDS.has(name)) {
        if (!termLike()) break;
        flags.relation = true;
        lastKind = "rel";
        pos = end;
        sawSpace = false;
        lastWasNumber = false;
        lastWasApplicable = false;
        continue;
      }
      if (OPERATOR_COMMANDS.has(name)) {
        if (!termLike()) break;
        lastKind = "op";
        pos = end;
        sawSpace = false;
        lastWasNumber = false;
        lastWasApplicable = false;
        continue;
      }
      if (!(canStartTerm() || termLike())) break;
      if (name === "sqrt" && text[end] === "[") {
        const close = text.indexOf("]", end);
        if (close > end) end = close + 1;
      }
      end = consumeBraceGroups(text, end);
      if (lastWasNumber && !sawSpace) flags.coefficient = true;
      else if (lastWasNumber && lastKind === "term") flags.coefficient = true; // `2 \sqrt{5}`
      if (GREEK_COMMANDS.has(name)) flags.greek = true;
      lastKind = "term";
      lastWasNumber = false;
      lastWasApplicable = GREEK_COMMANDS.has(name);
      pos = end;
      sawSpace = false;
      checkpoint();
      continue;
    }

    // Scripts attach to the preceding term without whitespace.
    if (ch === "^" || ch === "_" || UNICODE_SCRIPT_CHAR_RE.test(ch)) {
      // Scripts also attach to a function name (`log_{e} x`, `sin^{2} x`).
      if (!(termLike() || lastKind === "fn") || sawSpace) break;
      if (UNICODE_SCRIPT_CHAR_RE.test(ch)) {
        pos += 1;
      } else if (text[pos + 1] === "{") {
        const close = matchBalancedBrace(text, pos + 1);
        if (close < 0) break;
        pos = close;
      } else if (/[0-9A-Za-z]/.test(text[pos + 1] ?? "") || GREEK_CHARS.includes(text[pos + 1] ?? "")) {
        pos += 2;
      } else {
        break;
      }
      lastKind = "script";
      lastWasNumber = false;
      lastWasApplicable = false;
      checkpoint();
      continue;
    }

    if (RELATION_CHARS.includes(ch)) {
      if (!termLike()) break;
      flags.relation = true;
      lastKind = "rel";
      pos += 1;
      sawSpace = false;
      lastWasNumber = false;
      lastWasApplicable = false;
      continue;
    }

    if (OPERATOR_CHARS.includes(ch)) {
      if (termLike()) {
        lastKind = "op";
      } else if (UNARY_CHARS.includes(ch) && (lastKind === "none" || lastKind === "open" || lastKind === "rel" || lastKind === "sep")) {
        if (lastKind === "none") unaryAtStart = true;
        lastKind = "op";
      } else {
        break;
      }
      pos += 1;
      sawSpace = false;
      lastWasNumber = false;
      lastWasApplicable = false;
      continue;
    }

    if (ch === "(" || ch === "[" || (ch === "{" && (lastKind === "none" || lastKind === "rel" || lastKind === "op" || lastKind === "open" || lastKind === "sep"))) {
      if (!(canStartTerm() || termLike())) break;
      const closer = ch === "(" ? ")" : ch === "[" ? "]" : "}";
      if (ch === "{") setBraces.push(pos);
      stack.push({ closer, hasComma: false, afterApplicable: lastWasApplicable || lastKind === "fn" });
      lastKind = "open";
      pos += 1;
      sawSpace = false;
      lastWasNumber = false;
      lastWasApplicable = false;
      continue;
    }

    if (ch === ")" || ch === "]" || ch === "}") {
      const top = stack[stack.length - 1];
      if (!top || !termLike()) break;
      // Intervals may mix brackets: `[c, d)`, `( −∞, a]`.
      const matches =
        top.closer === ch ||
        ((top.closer === ")" || top.closer === "]") && (ch === ")" || ch === "]"));
      if (!matches) break;
      stack.pop();
      if (ch === "}") setBraces.push(pos);
      if (top.hasComma && top.closer !== "}") flags.tuple = true;
      if (top.afterApplicable) flags.application = true;
      lastKind = "close";
      pos += 1;
      sawSpace = false;
      lastWasNumber = false;
      lastWasApplicable = false;
      checkpoint();
      continue;
    }

    if (ch === "," || ch === ":" || ch === ";") {
      // Separators only belong to an expression inside brackets
      // (coordinates, intervals, set-builder notation).
      if (stack.length === 0 || !termLike()) break;
      if (ch === ",") stack[stack.length - 1].hasComma = true;
      lastKind = "sep";
      pos += 1;
      sawSpace = false;
      lastWasNumber = false;
      lastWasApplicable = false;
      continue;
    }

    // Postfix marks: factorial, prime, vector arrow written after a symbol (`τ→`).
    if ((ch === "!" || ch === "'" || ch === "→") && termLike() && !sawSpace) {
      pos += 1;
      lastKind = "term";
      checkpoint();
      continue;
    }

    // Big operators / radicals act like a function prefix: `∫_0 f(x) dx`.
    if ("∫∮∑∏√".includes(ch)) {
      if (!(canStartTerm() || termLike())) break;
      lastKind = "fn";
      lastWasNumber = false;
      lastWasApplicable = false;
      pos += 1;
      sawSpace = false;
      continue;
    }

    const number = NUMBER_RE.exec(text.slice(pos));
    if (number) {
      if (!canStartTerm()) {
        // Digits glued to a variable (`S1`, `x2`) are part of that term.
        if (!(termLike() && !sawSpace && !lastWasNumber)) break;
      }
      if (unaryAtStart && lastKind === "op" && pos === start + 1) flags.negativeNumber = true;
      pos += number[0].length;
      lastKind = "term";
      lastWasNumber = true;
      lastWasApplicable = false;
      sawSpace = false;
      checkpoint();
      continue;
    }

    const greek = GREEK_RUN_RE.exec(text.slice(pos));
    const letters = greek ? null : LETTER_RUN_RE.exec(text.slice(pos));
    const run = greek ? greek[0] : letters ? letters[0] : "";
    if (run) {
      const kind = greek ? "var" : classifyLetterRun(run);
      if (!kind) break;
      // "\frac{1}{2} I + A": one letter after a fraction belongs to it when an operator, or the
      // end, follows ("\frac{1}{2} a litre" is a sentence).
      const afterFraction = lastKind === "term" && run.length === 1 && /\\[dt]?frac\{[^{}]*\}\{[^{}]*\}\s*$/.test(text.slice(start, pos)) &&
        /^\s*(?:[-+=−]|$)/.test(text.slice(pos + 1));
      if (afterFraction) flags.coefficient = true;
      const juxtaposed = afterFraction || (termLike() && (!sawSpace || lastKind === "close" || lastKind === "script"));
      if (!canStartTerm() && !juxtaposed) break;
      if (lastWasNumber && !sawSpace) flags.coefficient = true;
      if (greek) flags.greek = true;
      if (kind === "fn") {
        functions.push({ at: pos, name: run });
        lastKind = "fn";
        lastWasApplicable = true;
      } else {
        lastKind = "term";
        lastWasApplicable = run.length === 1;
      }
      pos += run.length;
      lastWasNumber = false;
      sawSpace = false;
      if (kind !== "fn") checkpoint();
      continue;
    }

    break;
  }

  // A trailing relation directly before delimited math (`f ( x) = $...$`):
  // keep it so the caller can merge both into one expression.
  if (followedByMath && lastKind === "rel" && stack.length === 0 && text.slice(pos).trim() === "") {
    let end = pos;
    while (end > start && /\s/.test(text[end - 1])) end -= 1;
    return { end, setBraces, functions };
  }

  const found = best as { end: number; flags: IndicatorFlags; setBraces: number; functions: number } | null;
  if (!found || found.end <= start || !hasIndicator(found.flags)) return null;
  return {
    end: found.end,
    setBraces: setBraces.slice(0, found.setBraces),
    functions: functions.slice(0, found.functions),
  };
}

/** Render the scanned slice as LaTeX: escape set braces, upright functions. */
function expressionToLatex(text: string, start: number, scan: ExpressionScan): string {
  const edits = new Map<number, { length: number; replacement: string }>();
  for (const at of scan.setBraces) edits.set(at, { length: 1, replacement: "\\" + text[at] });
  for (const fn of scan.functions) edits.set(fn.at, { length: fn.name.length, replacement: MATH_FUNCTIONS[fn.name] });
  let out = "";
  let i = start;
  while (i < scan.end) {
    const edit = edits.get(i);
    if (edit) {
      out += edit.replacement;
      i += edit.length;
      // Keep `\sin x` from fusing into `\sinx` when the source had no space.
      if (edit.replacement.startsWith("\\") && /^[A-Za-z]/.test(text[i] ?? "") && edit.length > 1) out += " ";
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

/** Append a `$...$` span, merging with a directly preceding inline span. */
function appendInlineMath(out: string, latex: string): string {
  if (out.endsWith("$") && !out.endsWith("$$") && endsWithInlineSpan(out)) {
    return out.slice(0, -1) + " " + latex + "$";
  }
  return out + "$" + latex + "$";
}

/** True when `out` ends with a complete single-dollar inline span. */
function endsWithInlineSpan(out: string): boolean {
  let count = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i] === "\\") {
      i += 1;
      continue;
    }
    if (out[i] === "$") count += 1;
  }
  return count > 0 && count % 2 === 0;
}

const UNIT_WORDS = new Set([
  "rad", "m", "cm", "mm", "km", "kg", "g", "s", "N", "J", "W", "Pa", "Hz", "mol", "K", "V", "A", "C", "T",
]);
const MATH_BASE_CHAR = "A-Za-z0-9)\\]}∫∑∏√∞∂∇πΓΔΘΛΞΠΣΦΨΩαβγδεζηθικλμνξοπρστυφχψω→←↑↓↔⇒⇐⇔±×÷≤≥≠≈°";
const MATH_BASE_RE = new RegExp(`[${MATH_BASE_CHAR}]+$`);

/** Convert adjacent Unicode super/subscript digits into LaTeX scripts. */
function unicodeScriptsToLatex(text: string): string {
  return text
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (run) => "^{" + [...run].map((c) => SUPERSCRIPT_DIGITS[c] ?? c).join("") + "}")
    .replace(/[₀₁₂₃⁴⁵⁶⁷⁸⁹]+/g, (run) => "_{" + [...run].map((c) => SUBSCRIPT_DIGITS[c] ?? c).join("") + "}");
}

function matchBalancedBrace(text: string, openIndex: number): number {
  if (text[openIndex] !== "{") return -1;
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/**
 * Index of the plain "{" that opens the "}" ending `out`, outside any math span, or -1.
 * Braces inside "$…$" spans count too ("{$a_{i}$}"), as they belong to the same group.
 */
function literalBraceOpening(out: string): number {
  if (!out.endsWith("}") || out.endsWith("\\}")) return -1;
  // The closing brace itself must be plain text, not the end of a math span's group.
  if (!endsWithInlineSpan(out.slice(0, -1)) && out.slice(0, -1).includes("$")) return -1;
  let depth = 0;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    if (out[i - 1] === "\\") continue;
    if (out[i] === "}") depth += 1;
    else if (out[i] === "{") {
      depth -= 1;
      if (depth === 0) {
        // Only an opening brace in plain text, and not one of a command ("\frac{").
        const before = out.slice(0, i);
        const plain = !before.includes("$") || endsWithInlineSpan(before);
        return plain && !/\\[A-Za-z]+$/.test(before) ? i : -1;
      }
    }
  }
  return -1;
}

function consumeBraceGroups(text: string, index: number): number {
  let cursor = index;
  while (text[cursor] === "{") {
    const end = matchBalancedBrace(text, cursor);
    if (end < 0) break;
    cursor = end;
  }
  return cursor;
}

type DelimSpan = { start: number; end: number };

function findDelimitedMathSpans(line: string): DelimSpan[] {
  const spans: DelimSpan[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "\\") {
      if (line[i + 1] === "(") {
        const end = line.indexOf("\\)", i + 2);
        if (end >= 0) {
          spans.push({ start: i, end: end + 2 });
          i = end + 2;
          continue;
        }
      }
      if (line[i + 1] === "[") {
        const end = line.indexOf("\\]", i + 2);
        if (end >= 0) {
          spans.push({ start: i, end: end + 2 });
          i = end + 2;
          continue;
        }
      }
      // Match all \begin{...} environments including matrix variants
      const begin = /^\\begin\{([a-zA-Z*]+)\}/.exec(line.slice(i));
      if (begin) {
        const endMarker = `\\end{${begin[1]}}`;
        const end = line.indexOf(endMarker, i);
        if (end >= 0) {
          spans.push({ start: i, end: end + endMarker.length });
          i = end + endMarker.length;
          continue;
        }
      }
      i++;
      continue;
    }
    if (ch === "$") {
      if (line[i + 1] === "$") {
        const end = line.indexOf("$$", i + 2);
        if (end >= 0) {
          spans.push({ start: i, end: end + 2 });
          i = end + 2;
          continue;
        }
      } else {
        const end = line.indexOf("$", i + 1);
        if (end > i + 1) {
          spans.push({ start: i, end: end + 1 });
          i = end + 1;
          continue;
        }
      }
    }
    i++;
  }
  return spans;
}

function wrapBareMathSegment(segment: string, followedByMath = false): string {
  if (!segment || (!BARE_MATH_TRIGGER_RE.test(segment) && !ALGEBRAIC_TRIGGER_RE.test(segment))) return segment;
  let out = "";
  let i = 0;
  while (i < segment.length) {
    // First, check for a complete mathematical expression starting at i.
    const scan = scanMathExpression(segment, i, followedByMath);
    if (scan) {
      out = appendInlineMath(out, expressionToLatex(segment, i, scan));
      i = scan.end;
      continue;
    }

    const ch = segment[i];
    if (ch === "\\") {
      const command = /^\\(?:ce|cf|[a-zA-Z]+)/.exec(segment.slice(i));
      if (command) {
        const end = consumeBraceGroups(segment, i + command[0].length);
        out = appendInlineMath(out, segment.slice(i, end));
        i = end;
        continue;
      }
      out += ch;
      i++;
      continue;
    }
    if (ch === "^" || ch === "_" || UNICODE_SCRIPT_CHAR_RE.test(ch)) {
      let end = i;
      while (end < segment.length) {
        if (segment[end] === "^" || segment[end] === "_") {
          if (segment[end + 1] === "{") {
            const close = matchBalancedBrace(segment, end + 1);
            if (close > 0) {
              end = close;
              continue;
            }
          }
          if (/[0-9A-Za-z+\-]/.test(segment[end + 1] ?? "")) {
            end += 2;
            continue;
          }
          break;
        }
        if (UNICODE_SCRIPT_CHAR_RE.test(segment[end])) {
          end++;
          continue;
        }
        break;
      }
      // A bare marker that cannot consume any script (for example the run of
      // underscores used for a fill-in blank) is plain text. Copy it and move
      // on; otherwise `i` would never advance and the render would hang.
      if (end === i) {
        out += ch;
        i += 1;
        continue;
      }
      const script = segment.slice(i, end);
      // Compound units (`rad/s^{2}`, `m/s^{2}`): keep the whole unit upright
      // and together instead of italicising only the scripted letter.
      const unit = /(?:^|[^A-Za-z$\\])([A-Za-z]{1,3})\/([A-Za-z]{1,3})$/.exec(out);
      if (unit && UNIT_WORDS.has(unit[1]) && UNIT_WORDS.has(unit[2])) {
        const unitText = `${unit[1]}/${unit[2]}`;
        out = out.slice(0, out.length - unitText.length) +
          `$\\mathrm{${unit[1]}}/\\mathrm{${unit[2]}}${unicodeScriptsToLatex(script)}$`;
        i = end;
        continue;
      }
      // A script on a set written with plain braces ("{a_{i}}_{i=1}^{n}"): the whole set is the
      // base. Taking only its "}" leaves the "{" outside the math, and the span then fails
      // with "Extra close brace or missing open brace". The braces are shown as set braces.
      if (out.endsWith("}")) {
        const open = literalBraceOpening(out);
        if (open >= 0) {
          const inner = out.slice(open + 1, -1).replace(/\$/g, "").trim();
          out = appendInlineMath(out.slice(0, open), `\\{${inner}\\}${unicodeScriptsToLatex(script)}`);
          i = end;
          continue;
        }
      }
      const baseMatch = MATH_BASE_RE.exec(out);
      const base = baseMatch ? baseMatch[0] : "";
      if (base) {
        out = out.slice(0, out.length - base.length);
      } else if (out.endsWith("$")) {
        const open = out.lastIndexOf("$", out.length - 2);
        if (open >= 0) {
          out = out.slice(0, open) + "$" + out.slice(open + 1, -1) + script + "$";
          i = end;
          continue;
        }
      }
      // A script on an ordinary word ("Higher^{+}") leaves the word upright.
      if (/^[A-Z]?[a-z]{3,}$/.test(base) && !MATH_FUNCTIONS[base]) {
        out = appendInlineMath(out + base, `{}${unicodeScriptsToLatex(script)}`);
        i = end;
        continue;
      }
      out = appendInlineMath(out, unicodeScriptsToLatex(base + script));
      i = end;
      continue
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Join two pieces at a math boundary without ever producing `$a$$b$`, which
 * Markdown reads as a display-math opener and leaves raw `$` on screen.
 */
function joinAtMathBoundary(out: string, piece: string): string {
  if (!out.endsWith("$") || !piece.startsWith("$")) return out + piece;
  const prevIsDisplay = out.endsWith("$$");
  const nextIsDisplay = piece.startsWith("$$");
  if (!prevIsDisplay && !nextIsDisplay) return out.slice(0, -1) + " " + piece.slice(1);
  return out + " " + piece;
}

function wrapBareMathLine(line: string): string {
  if (!line) return line;
  const spans = findDelimitedMathSpans(line);
  let out = "";
  let cursor = 0;
  for (const span of spans) {
    const spanText = line.slice(span.start, span.end);
    const nextIsInline = spanText.startsWith("$") && !spanText.startsWith("$$");
    let segment = wrapBareMathSegment(line.slice(cursor, span.start), nextIsInline);
    // `f ( x) = $\begin{cases}...$`: a generated span that ends in a relation
    // and is followed only by whitespace is one expression with the next span.
    const dangling = nextIsInline ? /\$([^$]*[=<>≠≤≥∈])\$(\s*)$/.exec(segment) : null;
    if (dangling) {
      out = joinAtMathBoundary(out, segment.slice(0, dangling.index) + "$" + dangling[1] + " " + spanText.slice(1));
    } else {
      out = joinAtMathBoundary(joinAtMathBoundary(out, segment), spanText);
    }
    cursor = span.end;
  }
  out = joinAtMathBoundary(out, wrapBareMathSegment(line.slice(cursor)));
  return out;
}

export function wrapBareMath(content: string): string {
  if (!content) return content;
  if (!BARE_MATH_TRIGGER_RE.test(content) && !ALGEBRAIC_TRIGGER_RE.test(content)) return content;
  return content.split("\n").map(wrapBareMathLine).join("\n");
}
// Building blocks kept as in the Question Bank's copy; exported so this stricter build accepts them.
export { TERM_WITH_COEFF, TERM_NUM_ONLY, TERM_VAR_ONLY, OP_TERM_STRONG, OP_TERM_WEAK, EQUALS };
