import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

function offlineShell() {
  return {
    name: 'find-my-thing-offline-shell',
    apply: 'build',
    async writeBundle(options, bundle) {
      const files = Object.keys(bundle).sort()
      const template = await readFile('public/service-worker.js', 'utf8')
      const publicFiles = ['/manifest.json', '/pwa-icon.svg', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png']
      const hash = createHash('sha256').update(template)
      for (const name of files) hash.update(name).update(bundle[name].code || bundle[name].source)
      for (const name of publicFiles) hash.update(await readFile(`public${name}`))
      const version = hash.digest('hex').slice(0, 12)
      const shell = ['/', ...publicFiles, ...files.filter((file) => file !== 'index.html').map((file) => `/${file}`)]
      await writeFile(`${options.dir}/service-worker.js`, template.replace('__BUILD_ID__', version).replace('__PRECACHE__', JSON.stringify(shell)))
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), offlineShell()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3616',
    },
  },
})
