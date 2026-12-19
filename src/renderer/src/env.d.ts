/// <reference types="vite/client" />
import type { XuebanApi } from '@shared/api';

declare global {
  interface Window {
    xueban: XuebanApi;
  }
}

declare module '*.css?raw' {
  const content: string;
  export default content;
}

export {};
