import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: ['es2020', 'safari14'],
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-lucide': ['lucide-react'],
          'vendor-virtual': ['@tanstack/react-virtual'],
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/thumbnails': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/previews': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/tag-avatars': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/stream': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
});
