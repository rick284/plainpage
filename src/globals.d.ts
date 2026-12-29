declare const __BUILD__: string;
declare module 'mammoth/mammoth.browser.js' {
  import type * as mammoth from 'mammoth';
  const all: typeof mammoth;
  export default all;
}
