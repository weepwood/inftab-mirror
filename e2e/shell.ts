import { expect, type Page } from '@playwright/test'

export async function openSystemSettings(page: Page, section?: 'home' | 'search' | 'components' | 'data' | 'wallpaper' | 'motion') {
  await page.locator('.menu-bar [data-menu="Inftab"]').click()
  await page.getByRole('menuitem', { name: '系统设置…' }).click()
  const panel = page.getByRole('dialog', { name: '系统设置', exact: true })
  await expect(panel).toBeVisible()
  if (section) await panel.locator(`[data-section="${section}"]`).click()
  return panel
}

export async function openLaunchpad(page: Page) {
  const trigger = page.locator('.home-dock [data-system="launchpad"]')
  if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click()
  await expect(page.locator('.launchpad .shortcut-grid-wrap')).toBeVisible()
}
