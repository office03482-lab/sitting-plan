import { describe, expect, it } from 'vitest';

import { qrImageSource } from '@/pages/Login';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect fill="#000" width="5" height="5"/></svg>';
const EXPECTED = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG)}`;

describe('qrImageSource', () => {
  it('fixes the Supabase form "data:img/svg+xml;utf-8,<svg…>"', () => {
    expect(qrImageSource(`data:img/svg+xml;utf-8,${SVG}`)).toBe(EXPECTED);
  });
  it('accepts image/svg+xml, raw SVG and base64', () => {
    expect(qrImageSource(`data:image/svg+xml;utf-8,${SVG}`)).toBe(EXPECTED);
    expect(qrImageSource(SVG)).toBe(EXPECTED);
    expect(qrImageSource(`data:image/svg+xml;base64,${btoa(SVG)}`)).toBe(EXPECTED);
  });
  it('leaves other images alone', () => {
    expect(qrImageSource('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });
});
