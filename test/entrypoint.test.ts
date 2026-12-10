import { describe, expect, it } from 'vitest'

// The Vercel entrypoint wraps the app in a root Hono (the preset requires it): errors and unknown routes must
// still answer the JSON contract of the app, not Hono's plain-text defaults.
describe('Vercel entrypoint', () => {
  it('answers a JSON 404 for unknown routes outside /api', async () => {
    const { default: app } = await import('../src/index.js')
    const res = await app.request('/nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'No encontrado.' })
  })

  it('serves /health through the wrapper', async () => {
    const { default: app } = await import('../src/index.js')
    const res = await app.request('/health')
    expect(res.status).toBe(200)
  })
})
