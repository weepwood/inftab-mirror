export const maxWebUrlLength = 2048

export interface NormalizeWebUrlOptions {
  /** Keep legacy stored URLs whose canonical form exceeds the new boundary. */
  allowOverlongCanonical?: boolean
}

export function normalizeWebUrl(value: unknown, options: NormalizeWebUrlOptions = {}): string | undefined {
  if (typeof value !== 'string') return undefined
  const input = value.trim()
  if (!input || input.length > maxWebUrlLength) return undefined
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(input)
  const isHostWithPort = /^[^/?#]+:\d+(?:[/?#]|$)/.test(input)
  if (hasScheme && !/^https?:\/\//i.test(input) && !isHostWithPort) return undefined
  const candidate = /^https?:\/\//i.test(input) ? input : `https://${input}`
  try {
    const url = new URL(candidate)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname || url.username || url.password) return undefined
    const normalized = url.href
    if (!options.allowOverlongCanonical && normalized.length > maxWebUrlLength) return undefined
    return normalized
  } catch {
    return undefined
  }
}
