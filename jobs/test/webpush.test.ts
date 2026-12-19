import { createDecipheriv, createECDH, createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

import { b64url, encryptPayload, fromB64url, importServerKeys, sendWebPush, vapidAuthorization } from '../src/push/webpush.js'

// RFC 8291, section 5 and appendix A.
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
}

/** Independent decryption (node:crypto) as the browser does it, to check payloads made with random keys. */
const decrypt = (body: Uint8Array, uaPrivate: string, authSecret: string): string => {
  const buf = Buffer.from(body)
  const salt = buf.subarray(0, 16)
  const idlen = buf[20]!
  const asPublic = buf.subarray(21, 21 + idlen)
  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(Buffer.from(fromB64url(uaPrivate)))
  const shared = ecdh.computeSecret(asPublic)
  const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, len: number) => {
    const prk = createHmac('sha256', salt).update(ikm).digest()
    return createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, len)
  }
  const ikm = hkdf(Buffer.from(fromB64url(authSecret)), shared, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic]), 32)
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12)
  const record = buf.subarray(21 + idlen)
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce)
  decipher.setAuthTag(record.subarray(record.length - 16))
  const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()])
  expect(plain.at(-1)).toBe(2) // last-record delimiter
  return plain.subarray(0, plain.length - 1).toString('utf8')
}

describe('encryptPayload', () => {
  it('matches the RFC 8291 example byte for byte', async () => {
    const serverKeys = await importServerKeys(RFC.asPrivate, RFC.asPublic)
    const body = await encryptPayload(new TextEncoder().encode(RFC.plaintext), { p256dh: RFC.uaPublic, auth: RFC.auth }, { salt: fromB64url(RFC.salt), serverKeys })
    expect(b64url(body)).toBe(RFC.body)
  })

  it('with random keys and salt, the user agent can decrypt it', async () => {
    const body = await encryptPayload(new TextEncoder().encode('{"title":"Cita"}'), { p256dh: RFC.uaPublic, auth: RFC.auth })
    expect(decrypt(body, RFC.uaPrivate, RFC.auth)).toBe('{"title":"Cita"}')
  })
})

describe('vapidAuthorization', () => {
  it('signs an ES256 JWT for the push service origin that verifies with the public key', async () => {
    const vapid = { publicKey: RFC.asPublic, privateKey: RFC.asPrivate, subject: 'mailto:cosmos@example.com' }
    const header = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', vapid, new Date('2026-12-19T10:00:00Z'))
    const match = header.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/)
    expect(match).not.toBeNull()
    const [, h, p, s, k] = match!
    expect(k).toBe(RFC.asPublic)
    expect(JSON.parse(new TextDecoder().decode(fromB64url(h!)))).toEqual({ typ: 'JWT', alg: 'ES256' })
    expect(JSON.parse(new TextDecoder().decode(fromB64url(p!)))).toEqual({
      aud: 'https://fcm.googleapis.com', exp: Date.parse('2026-12-19T22:00:00Z') / 1000, sub: 'mailto:cosmos@example.com',
    })
    const key = await crypto.subtle.importKey('raw', fromB64url(RFC.asPublic), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromB64url(s!), new TextEncoder().encode(`${h}.${p}`))
    expect(ok).toBe(true)
  })
})

describe('sendWebPush', () => {
  it('posts the encrypted body with the Web Push headers', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 201 }))
    const vapid = { publicKey: RFC.asPublic, privateKey: RFC.asPrivate, subject: 'mailto:cosmos@example.com' }
    const sub = { endpoint: 'https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV', p256dh: RFC.uaPublic, auth: RFC.auth }
    const result = await sendWebPush(fetchFn as unknown as typeof fetch, sub, '{"title":"Cita"}', vapid, new Date('2026-12-19T10:00:00Z'))
    expect(result).toEqual({ status: 201 })
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(sub.endpoint)
    expect(init.method).toBe('POST')
    const headers = new Headers(init.headers)
    expect(headers.get('Content-Encoding')).toBe('aes128gcm')
    expect(headers.get('Content-Type')).toBe('application/octet-stream')
    expect(headers.get('TTL')).toBe('3600')
    expect(headers.get('Urgency')).toBe('high')
    expect(headers.get('Authorization')).toMatch(/^vapid t=/)
    expect(decrypt(new Uint8Array(init.body as ArrayBuffer), RFC.uaPrivate, RFC.auth)).toBe('{"title":"Cita"}')
  })
})
