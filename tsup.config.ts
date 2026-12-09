import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  target: 'es2020',
  platform: 'browser',
  external: ['react', 'react-dom', 'react/jsx-runtime'],
  // Hooks and context need a client component under React Server Components
  // (Next.js app router, Remix). Harmless everywhere else.
  banner: { js: "'use client'" },
  minify: false,
  // esbuild alone (no rollup treeshake pass), which keeps the 'use client' banner.
  treeshake: false,
})
