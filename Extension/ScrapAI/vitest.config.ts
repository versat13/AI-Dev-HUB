import { defineConfig } from 'vitest/config';

// Windows のドライブ文字の前の / と、日本語を含むパスの URL エンコードを取り除く。
const src = decodeURIComponent(new URL('./src', import.meta.url).pathname).replace(/^\/(?=[A-Za-z]:)/, '');

export default defineConfig({
  resolve: { alias: { '@': src } },
  test: {
    include: ['src/**/*.test.ts'],
  },
});
