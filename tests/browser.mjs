// Run after the production build on a machine with Chrome and loopback access.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
const app = await preview({ preview: { host: '127.0.0.1', port: 4183, strictPort: true } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 640],
  ]) {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width, height },
      hasTouch: width < 800,
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto('http://127.0.0.1:4183/')
    await page.waitForSelector('.dial')
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready
    })
    await context.setOffline(true)
    await page.reload()
    await page.waitForSelector('.dial')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.locator('.play').click()
    await page.waitForSelector('[title="暂停"]')
    await page.locator('.nudge').last().click()
    assert.match(await page.locator('.number').innerText(), /98.200/)
    await page.getByText('AM', { exact: true }).first().click()
    await page.locator('.number').click()
    await page.locator('dialog input').fill('125.525')
    await page.locator('dialog .primary').click()
    await page.locator('.dial-head button[title]').click()
    await page.locator('dialog .row button').click()
    await page.locator('dialog input').fill('Local')
    await page.locator('dialog .primary').click()
    await page.locator('dialog .primary').click()
    assert.match(await page.locator('.favorites').innerText(), /125.525/)
    await page.locator('.transport .scan').click()
    await page.locator('dialog .primary').click()
    await page.waitForSelector('.hit')
    await page.locator('.hit button').first().click()
    const frequency = await page.locator('.number strong').innerText()
    for (const tab of ['AIS', 'ADS-B', '历史记录']) {
      await page.locator('nav').getByText(tab, { exact: true }).click()
      await page.locator('nav').getByText('收音机', { exact: true }).click()
      assert.equal(await page.locator('.dial-head .active').innerText(), 'AM')
      assert.equal(await page.locator('.number strong').innerText(), frequency)
    }
    await page.locator('[title="切换为英文"]').click()
    assert.match(await page.locator('header').innerText(), /History/)
    assert.equal(await page.locator('.toast').count(), 0)
    await page.reload()
    await page.waitForSelector('.station')
    assert.equal(await page.locator('.dial-head .active').innerText(), 'AM')
    assert.equal(await page.locator('.number strong').innerText(), frequency)
    await page.locator('.dial-head').getByText('FM', { exact: true }).click()
    assert.equal(await page.locator('.number strong').innerText(), '98.200')
    assert.match(await page.locator('.favorites').innerText(), /125.525/)
    assert.match(await page.locator('header').innerText(), /History/)
    assert.deepEqual(errors, [])
    await context.close()
  }
  for (const [locale, expected] of [
    ['zh-Hans', 'zh-CN'],
    ['zh-TW', 'en'],
    ['zh-HK', 'en'],
    ['ja-JP', 'en'],
    ['en-US', 'en'],
  ]) {
    const context = await browser.newContext({ locale })
    const page = await context.newPage()
    await page.goto('http://127.0.0.1:4183/')
    await page.waitForSelector('.dial')
    assert.equal(await page.locator('html').getAttribute('lang'), expected)
    await context.close()
  }
} finally {
  await browser?.close()
  app.httpServer.close()
}
