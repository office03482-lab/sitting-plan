/// <reference types="vite/client" />

declare module '*.png' {
  const src: string;
  export default src;
}

// KaTeX's chemistry extension (\ce{...}) adds itself to KaTeX; it exports nothing.
declare module 'katex/contrib/mhchem';
