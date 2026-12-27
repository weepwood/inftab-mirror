import { extensionApi, subscribePermissionChanges, subscribePermissionRevocations } from './browserApiShared'

interface ChromeExtensionApi {
  runtime?: { id?: string }
  permissions?: {
    onAdded?: ChromeEvent
    onRemoved?: ChromeEvent
    request(details: { permissions: string[] }): Promise<boolean>
    contains(details: { permissions: string[] }): Promise<boolean>
  }
}

interface ChromeEvent {
  addListener(listener: (...args: unknown[]) => void): void
  removeListener(listener: (...args: unknown[]) => void): void
}

async function requestOptionalPermission(permission: 'tabs' | 'topSites'): Promise<boolean> {
  const api = extensionApi<ChromeExtensionApi>()
  if (!api?.runtime?.id || !api.permissions) return false
  return api.permissions.request({ permissions: [permission] })
}

export async function requestBrowserTabsPermission(): Promise<boolean> {
  return requestOptionalPermission('tabs')
}

export async function requestMostVisitedSitesPermission(): Promise<boolean> {
  return requestOptionalPermission('topSites')
}

export async function hasMostVisitedSitesPermission(): Promise<boolean> {
  const api = extensionApi<ChromeExtensionApi>()
  if (!api?.permissions?.contains) return false
  return api.permissions.contains({ permissions: ['topSites'] })
}

export async function hasBrowserTabsPermission(): Promise<boolean> {
  const api = extensionApi<ChromeExtensionApi>()
  if (!api?.permissions?.contains) return false
  return api.permissions.contains({ permissions: ['tabs'] })
}

export function subscribeToMostVisitedSitesPermissionChanges(listener: () => void): () => void {
  return subscribePermissionChanges(extensionApi<ChromeExtensionApi>()?.permissions, 'topSites', listener)
}

export function subscribeToBrowserTabsPermissionChanges(listener: () => void): () => void {
  return subscribePermissionChanges(extensionApi<ChromeExtensionApi>()?.permissions, 'tabs', listener)
}

export function subscribeToMostVisitedSitesPermissionRevocations(listener: () => void): () => void {
  return subscribePermissionRevocations(extensionApi<ChromeExtensionApi>()?.permissions, 'topSites', listener)
}

export function subscribeToBrowserTabsPermissionRevocations(listener: () => void): () => void {
  return subscribePermissionRevocations(extensionApi<ChromeExtensionApi>()?.permissions, 'tabs', listener)
}
