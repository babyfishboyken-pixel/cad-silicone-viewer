/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __BUILD_TIME__: string;
declare const __APP_FULL_VERSION__: string;

declare module '*?url' {
  const src: string;
  export default src;
}
