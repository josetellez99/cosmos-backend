import { describe, expect, it } from 'vitest'

import { missingKeys, parseEnv } from '../src/core/env.js'
import { depsFromEnv } from '../src/runtime.js'

describe('configuration', () => {
  it('boots without configuration and says what is missing', () => {
    const deps = depsFromEnv({})
    expect(deps.runtime).toBeNull()
    expect(deps.missing).toEqual(['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'])
  })

  it('treats blank values as missing', () => {
    expect(missingKeys(parseEnv({ SUPABASE_URL: '  ', SUPABASE_PUBLISHABLE_KEY: '' }))).toEqual(['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'])
  })

  it('is ready with the Supabase URL and the publishable key, and defaults to the Madrid time zone', () => {
    const deps = depsFromEnv({ SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' })
    expect(deps.missing).toEqual([])
    expect(deps.runtime?.timeZone).toBe('Europe/Madrid')
  })

  it('rejects an invalid time zone instead of failing later on every request', () => {
    expect(() => parseEnv({ COSMOS_TIMEZONE: 'Mars/Olympus' })).toThrow()
  })
})
