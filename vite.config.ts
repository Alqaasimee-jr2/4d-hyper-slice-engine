import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(() => {
  const isSingle = process.env.SINGLE_FILE === '1';
  return {
    base: './',
    plugins: isSingle ? [viteSingleFile()] : [],
    build: {
      outDir: isSingle ? 'dist-single' : 'dist',
      target: 'es2020',
      assetsInlineLimit: isSingle ? 100_000_000 : 4096,
      cssCodeSplit: !isSingle,
    },
  };
});
