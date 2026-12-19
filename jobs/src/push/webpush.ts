/**
 * Web Push sin librerías, con WebCrypto (funciona igual en Workers y en Node):
 * - cifrado del mensaje: RFC 8291 (`aes128gcm`, RFC 8188), un solo registro;
 * - autenticación del servidor: VAPID, RFC 8292 (JWT ES256).
 * Las claves van en base64url: las públicas en forma no comprimida (65 bytes), las privadas como el escalar `d` (32 bytes).
 */

type Bytes = Uint8Array<ArrayBuffer>

export type PushSubscription = { endpoint: string; p256dh: string; auth: string }
export type VapidKeys = { publicKey: string; privateKey: string; subject: string }

const RECORD_SIZE = 4096
const enc = new TextEncoder()

export const b64url = (bytes: Uint8Array): string => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const fromB64url = (value: string): Bytes => {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const hmac = async (key: Bytes, data: Bytes): Promise<Bytes> => {
  const hmacKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, data))
}

/** HKDF-SHA-256 with a single expand block (every length used here is ≤ 32). */
const hkdf = async (salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> =>
  (await hmac(await hmac(salt, ikm), concat(info, new Uint8Array([1])))).slice(0, length)

const jwk = (privateKey: string, publicKey: string): JsonWebKey => {
  const point = fromB64url(publicKey)
  if (point.length !== 65 || point[0] !== 4) throw new Error('Clave pública P-256 no válida')
  return { kty: 'EC', crv: 'P-256', d: privateKey, x: b64url(point.slice(1, 33)), y: b64url(point.slice(33, 65)), ext: true }
}

/** The application server's ECDH key pair from fixed keys (tests); normally a fresh pair is generated per message. */
export const importServerKeys = async (privateKey: string, publicKey: string): Promise<CryptoKeyPair> => {
  const { d: _d, ...publicJwk } = jwk(privateKey, publicKey)
  return {
    privateKey: await crypto.subtle.importKey('jwk', jwk(privateKey, publicKey), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']),
    publicKey: await crypto.subtle.importKey('jwk', publicJwk, { name: 'ECDH', namedCurve: 'P-256' }, true, []),
  }
}

export const encryptPayload = async (
  payload: Uint8Array,
  subscription: { p256dh: string; auth: string },
  options: { salt?: Bytes; serverKeys?: CryptoKeyPair } = {},
): Promise<Bytes> => {
  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const serverKeys = options.serverKeys ?? ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair)
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeys.publicKey))
  const uaPublic = fromB64url(subscription.p256dh)
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, serverKeys.privateKey, 256))

  const ikm = await hkdf(fromB64url(subscription.auth), shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32)
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12)

  const plain = concat(payload, new Uint8Array([2])) // delimitador del último (y único) registro
  if (plain.length + 16 > RECORD_SIZE) throw new Error('Mensaje demasiado largo para un aviso')
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plain))

  const header = new Uint8Array(21)
  header.set(salt, 0)
  new DataView(header.buffer).setUint32(16, RECORD_SIZE)
  header[20] = asPublic.length
  return concat(header, asPublic, cipher)
}

export const vapidAuthorization = async (endpoint: string, vapid: VapidKeys, now: Date): Promise<string> => {
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + 12 * 3600, sub: vapid.subject }
  const body = b64url(enc.encode(JSON.stringify(claims)))
  const key = await crypto.subtle.importKey('jwk', jwk(vapid.privateKey, vapid.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${body}`)))
  return `vapid t=${header}.${body}.${b64url(signature)}, k=${vapid.publicKey}`
}

export const sendWebPush = async (fetchFn: typeof fetch, subscription: PushSubscription, payload: string, vapid: VapidKeys, now: Date): Promise<{ status: number }> => {
  const body = await encryptPayload(enc.encode(payload), subscription)
  const response = await fetchFn(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(subscription.endpoint, vapid, now),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '3600',
      Urgency: 'high',
    },
    body: body.buffer,
  })
  return { status: response.status }
}
