import { afterEach, describe, expect, it, vi } from 'vitest'

import { createDbFactory } from '../src/core/db.js'

const db = createDbFactory({ supabaseUrl: 'https://db.test', publishableKey: 'pk' })('token-1')

const capture = () => {
  const seen: { url: string; method: string; headers: Record<string, string> }[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    seen.push({ url, method: init.method!, headers: init.headers as Record<string, string> })
    return new Response('[]', { status: 200 })
  })
  return seen
}

afterEach(() => vi.unstubAllGlobals())

describe('PostgREST client', () => {
  it('sends the cosmos schema on every write, also on a DELETE without body', async () => {
    const seen = capture()
    await db({ method: 'DELETE', table: 'goal_children', params: [['goal_id', 'eq.x']] })
    await db({ method: 'PATCH', table: 'goals', params: [['id', 'eq.x']], body: { name: 'a' } })
    await db({ method: 'POST', table: 'goals', body: { name: 'a' } })
    for (const request of seen) {
      expect(request.headers['Content-Profile']).toBe('cosmos')
      expect(request.headers['Accept-Profile']).toBe('cosmos')
    }
    expect(seen[0]!.headers['Content-Type']).toBeUndefined()
    expect(seen[1]!.headers['Content-Type']).toBe('application/json')
  })

  it('reads with Accept-Profile only', async () => {
    const seen = capture()
    await db({ method: 'GET', table: 'goals' })
    expect(seen[0]!.headers['Accept-Profile']).toBe('cosmos')
    expect(seen[0]!.headers['Content-Profile']).toBeUndefined()
  })
})
