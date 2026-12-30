declare module '*.svg' {
  /** `data:image/svg+xml` URL produced by esbuild's dataurl loader. */
  const dataUrl: string;
  export default dataUrl;
}
