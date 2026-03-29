/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "off" in static builds (GitHub Pages) that ship without the Node PDF proxy */
  readonly VITE_PDF_PROXY?: string;
  /** Path of a demo PDF shipped with a static build, relative to the base path */
  readonly VITE_DEMO_PDF?: string;
}
