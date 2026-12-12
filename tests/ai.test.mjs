import sharp from 'sharp'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { aiConfig, describePhoto, validatePhoto, prepareVisionPhoto } from '../server/ai.js'

const photo = 'data:image/png;base64,' + readFileSync('public/icons/icon-192.png').toString('base64')
test('AI validates local photo inputs and never fetches arbitrary image URLs', () => {
  assert.equal(validatePhoto(photo), photo)
  for (const value of ['', 'https://example.com/private', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,aGVsbG8=', 'a'.repeat(2_500_001)]) assert.throws(() => validatePhoto(value), { status: 400 })
  assert.equal(aiConfig({ GROQ_API_KEY: 'test' }).provider, 'groq')
})
test('Groq sends a photo and returns only a description without touching storage', async () => {
  const description = await describePhoto(photo, {
    config: { provider: 'groq', key: 'test', model: 'vision-test', endpoint: 'https://example.com/chat' },
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://example.com/chat')
      const payload = JSON.parse(options.body)
      assert.equal(payload.messages[1].content[1].image_url.url, await prepareVisionPhoto(photo))
      assert.match(payload.messages[0].content, /только описание/)
      assert.equal(payload.tools, undefined)
      return Response.json({ choices: [{ message: { content: 'Чёрные сапоги с высокой голенищем.' } }] })
    },
  })
  assert.equal(description, 'Чёрные сапоги с высокой голенищем.')
})
test('missing configuration, upstream failure and empty output are actionable and redact upstream details', async () => {
  await assert.rejects(describePhoto(photo, { config: {} }), { status: 503 })
  const config = { provider: 'groq', key: 'test' }
  await assert.rejects(describePhoto(photo, { config, fetchImpl: async () => new Response('SECRET upstream failure', { status: 403 }) }), (error) => error.status === 502 && !error.message.includes('SECRET'))
  await assert.rejects(describePhoto(photo, { config, fetchImpl: async () => Response.json({ choices: [] }) }), { status: 502 })
  await assert.rejects(describePhoto(photo, { config, fetchImpl: async () => new Response('', { status: 429 }) }), { status: 429 })
})

test('description style is requested in the prompt; provider text is never rewritten', async () => {
  const providerText = 'На изображении видны сапоги. По краям изображения видны фрагменты. Третье предложение.'
  const result = await describePhoto(photo, {
    config: { provider: 'groq', key: 'test' },
    fetchImpl: async (_url, options) => {
      const prompt = JSON.parse(options.body).messages[0].content
      assert.match(prompt, /готовый текст поля «Описание»/)
      assert.match(prompt, /Запрещены вводные/)
      assert.match(prompt, /Пример результата/)
      return Response.json({ choices: [{ message: { content: providerText } }] })
    },
  })
  assert.equal(result, providerText)
})

test('portrait inference copy keeps both ends of the original frame', async () => {
  const source = await sharp(Buffer.from('<svg width="400" height="1200"><rect width="400" height="1200" fill="white"/><circle cx="200" cy="160" r="100" fill="blue"/><path d="M200 900 80 1190 320 1190Z" fill="green"/></svg>')).png().toBuffer()
  const original = Buffer.from(source)
  const prepared = await prepareVisionPhoto('data:image/png;base64,' + source.toString('base64'))
  const { data, info } = await sharp(Buffer.from(prepared.split(',')[1], 'base64')).raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.width, 768); assert.equal(info.height, 768)
  const pixel = (x, y) => [...data.subarray((y * 768 + x) * 3, (y * 768 + x) * 3 + 3)]
  assert.ok(pixel(384, 102)[2] > 200, 'top blue circle must survive')
  assert.ok(pixel(384, 704)[1] > 90 && pixel(384, 704)[0] < 40, 'bottom green triangle must survive')
  assert.ok(pixel(20, 384).every((channel) => channel > 240), 'side padding must stay white')
  assert.deepEqual(source, original, 'stored photo bytes must remain untouched')
})
