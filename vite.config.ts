import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import packageJson from './package.json';

// Plugin to update manifest.json version and generate version.json from package.json
const updateManifestVersion = (): Plugin => {
  return {
    name: 'update-manifest-version',
    buildStart() {
      const manifestPath = path.resolve(__dirname, 'public/manifest.json');
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
        manifest.version = packageJson.version;
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
      } catch (error) {
        console.error('Error updating manifest.json:', error);
      }

      // Generate version.json in public/ so it ends up in dist/
      const versionJsonPath = path.resolve(__dirname, 'public/version.json');
      try {
        fs.writeFileSync(
          versionJsonPath,
          JSON.stringify({ version: packageJson.version }) + '\n'
        );
      } catch (error) {
        console.error('Error writing version.json:', error);
      }

    },
    generateBundle(_options, bundle) {
      // Emit sw.js with the version and the full JS/CSS precache list,
      // including lazy chunks that index.html does not reference.
      const swPath = path.resolve(__dirname, 'public/sw.js');
      try {
        const assetUrls = Object.keys(bundle)
          .filter((fileName) => fileName.endsWith('.js') || fileName.endsWith('.css'))
          .filter((fileName) => !/(^|\/)chart-[^/]+\.js$/.test(fileName))
          .sort()
          .map((fileName) => `./${fileName}`);
        const precacheUrls = [
          './',
          './index.html',
          './manifest.json',
          './icon-192.png',
          './icon-512.png',
          ...assetUrls,
        ];
        const swContent = fs
          .readFileSync(swPath, 'utf-8')
          .replace(/__APP_VERSION__/g, packageJson.version)
          .replace(
            "const PRECACHE_URLS = ['__SSB_PRECACHE__'];",
            `const PRECACHE_URLS = ${JSON.stringify(precacheUrls)};`
          );
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: swContent,
        });
      } catch (error) {
        console.error('Error injecting version into sw.js:', error);
      }
    },
  };
};

export default defineConfig({
  plugins: [react(), updateManifestVersion()],
  base: process.env.LOCAL_DEPLOY ? '/' : '/ssb/',
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __SSB_MEASURE__: JSON.stringify(process.env.SSB_MEASURE === '1'),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      ...(process.env.SSB_MEASURE === '1'
        ? {
            'react-dom/client': 'react-dom/profiling',
            'react-dom': 'react-dom/profiling',
          }
        : {}),
    },
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: undefined,
      },
    },
  },
});
