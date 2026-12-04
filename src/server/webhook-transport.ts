import { lookup as resolveAll } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { LookupFunction } from 'node:net'

// Addresses a webhook must never reach: private networks, loopback, link-local
// (cloud metadata lives at 169.254.169.254), carrier NAT, multicast and the
// other reserved ranges.
const NOT_PUBLIC = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  NOT_PUBLIC.addSubnet(address, prefix, 'ipv4')
}
for (const [address, prefix] of [
  ['::', 127],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 9],
  ['ff00::', 8],
] as const) {
  NOT_PUBLIC.addSubnet(address, prefix, 'ipv6')
}

/** An IPv4 address written as IPv6 (::ffff:7f00:1) is checked as IPv4. */
const unmapped = (address: string) => {
  const match = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address)
  if (!match) return address.replace(/^::ffff:/i, '')
  const high = Number.parseInt(match[1], 16)
  const low = Number.parseInt(match[2], 16)
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

export const isPublicAddress = (input: string) => {
  const address = unmapped(input.toLowerCase())
  const family = isIP(address)
  if (family === 0) return false
  return !NOT_PUBLIC.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

export class PrivateAddressError extends Error {
  constructor() {
    super('The address resolves to a private network')
    this.name = 'PrivateAddressError'
  }
}

/** Whether every address a host name resolves to is public. */
export const resolvesPublic = async (hostname: string) => {
  const host = hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) !== 0) return isPublicAddress(host)
  const addresses = await lookup(host, { all: true })
  return (
    addresses.length > 0 &&
    addresses.every(({ address }) => isPublicAddress(address))
  )
}

/**
 * Resolves a name for the connection itself and refuses any address that
 * isn't public. Checking inside the connection's own lookup means the address
 * checked is the address connected to, so a name can't pass a check and then
 * point somewhere private (DNS rebinding).
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  resolveAll(hostname, { all: true }, (error, addresses) => {
    // On failure Node passes no addresses at all, so check the error first.
    if (error) {
      callback(error, '', 4)
      return
    }
    const first = addresses.at(0)
    if (!first || addresses.some(({ address }) => !isPublicAddress(address))) {
      callback(new PrivateAddressError(), '', 4)
    } else if (options.all) {
      callback(null, addresses)
    } else {
      callback(null, first.address, first.family)
    }
  })
}

/**
 * POSTs a webhook and resolves with the status code. It never follows a
 * redirect, never reads the body, and rejects on a private address, a
 * connection error or the timeout.
 */
export const postWebhook = (
  url: string,
  init: { headers: Record<string, string>; body: string; timeoutMs: number },
) =>
  new Promise<number>((resolve, reject) => {
    // A literal IP skips the lookup, so it is checked here.
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '')
    if (isIP(host) !== 0 && !isPublicAddress(host)) {
      reject(new PrivateAddressError())
      return
    }
    const outgoing = request(
      url,
      {
        method: 'POST',
        headers: {
          ...init.headers,
          'content-length': Buffer.byteLength(init.body),
        },
        lookup: publicLookup,
        signal: AbortSignal.timeout(init.timeoutMs),
      },
      (response) => {
        response.resume()
        resolve(response.statusCode ?? 0)
      },
    )
    outgoing.on('error', reject)
    outgoing.end(init.body)
  })
