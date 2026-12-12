import { readFile } from 'node:fs/promises'

const files = {
  app: await readFile('src/App.jsx', 'utf8'),
  styles: await readFile('src/styles.css', 'utf8'),
  server: await readFile('server/index.js', 'utf8'),
  storage: await readFile('server/storage.js', 'utf8'),
}

const checks = [
  {
    name: 'box editor can save items',
    file: 'app',
    tokens: ['function BoxEditor', 'onSave', 'setItem(index, \'title\'', 'setItem(index, \'details\''],
  },
  {
    name: 'box editor can add and remove items',
    file: 'app',
    tokens: ['items: [...box.items, { ...emptyItem }]', 'Удалить предмет', 'box.items.filter'],
  },
  {
    name: 'item photo upload remains available',
    file: 'app',
    tokens: ['async function fileToPhoto', 'type="file"', 'accept="image/*"', 'capture="environment"', 'setItemPhoto', 'Фото'],
  },
  {
    name: 'item photo removal remains available',
    file: 'app',
    tokens: ['ImageOff', 'Убрать фото', 'setItem(index, \'photo\', \'\')'],
  },
  {
    name: 'item photos render in user-facing views',
    file: 'app',
    tokens: ['function ItemPhoto', 'getPhotoItem', 'variant="large"', 'variant="table"', 'variant="view"'],
  },
  {
    name: 'QR scanner remains available',
    file: 'app',
    tokens: ['function ScannerModal', 'getUserMedia', 'BarcodeDetector', 'jsQR', 'setScannerOpen(true)'],
  },
  {
    name: 'QR label printing remains available',
    file: 'app',
    tokens: ['function PrintableLabels', 'QRCodeSVG', 'window.print()', 'labelSettings'],
  },
  {
    name: 'search remains available',
    file: 'app',
    tokens: ['const [query, setQuery]', 'loadBoxes()', 'box.items.flatMap', 'item.details', 'toLocaleLowerCase'],
  },
  {
    name: 'photo controls have visible styling',
    file: 'styles',
    tokens: ['.photo-field', '.photo-upload', '.photo-placeholder', '.item-photo-view'],
  },
  {
    name: 'core API routes remain available',
    file: 'server',
    tokens: ['app.get(\'/api/health\'', 'app.get(\'/api/boxes\'', 'app.get(\'/api/boxes/:boxId\'', 'app.put(\'/api/boxes/:boxId\'', 'app.delete(\'/api/boxes/:boxId\''],
  },
  {
    name: 'photos remain normalized and persisted',
    file: 'storage',
    tokens: ['photo: normalizePhoto(item.photo)', 'function normalizePhoto', 'data:image/', '2_500_000', 'has_photo: Boolean(item.photo)'],
  },
]

const failures = []

for (const check of checks) {
  const source = files[check.file]
  const missing = check.tokens.filter((token) => !source.includes(token))
  if (missing.length) {
    failures.push(`${check.name}: missing ${missing.map((token) => JSON.stringify(token)).join(', ')}`)
  }
}

if (failures.length) {
  console.error('Regression check failed:')
  for (const failure of failures) {
    console.error(`- ${failure}`)
  }
  process.exit(1)
}

console.log(`Regression check passed (${checks.length} critical feature groups).`)
