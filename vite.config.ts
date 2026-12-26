import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: '/boom-fzu/',
  plugins: [react(), tailwindcss()],
  // Preserve the BVH worker's import.meta.url relative to its source in dev.
  optimizeDeps: { exclude: ['three-mesh-bvh'] },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
