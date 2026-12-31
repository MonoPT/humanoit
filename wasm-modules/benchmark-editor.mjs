// Run against the current output/web build with the same private preview home.
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { localEditor } from '../scripts/start-editor.mjs'

const server = await localEditor()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : { channel: 'chrome' })

async function sample(page) {
  page.setDefaultTimeout(90000)
  page.on('pageerror', error => console.error(error.message))
  const modules = []
  page.on('response', response => {
    if (response.url().endsWith('/humanoit_wasm_geometry.wasm')) modules.push(response.status())
  })
  await page.addInitScript(() => {
    window.morphInstances = 0
    WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
      construct(target, args) {
        const instance = Reflect.construct(target, args)
        if (instance.exports.morph_apply) window.morphInstances++
        return instance
      },
    })
  })
  await page.goto(origin + '/editor?preset=asian&motion=off', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true')
  const ready = await page.evaluate(() => performance.now())
  await page.getByText('Body', { exact: true }).first().click()
  const slider = page.locator('input[type="range"][aria-label="Muscle definition"]')
  await slider.evaluate(el => {
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (node.tagName === 'DETAILS') node.open = true
    }
  })
  await slider.scrollIntoViewIfNeeded()
  const { x, y, width, height } = await slider.boundingBox()
  async function drag(from, to) {
    await page.mouse.move(x + width * from, y + height / 2)
    const before = await slider.inputValue()
    const start = await page.evaluate(() => performance.now())
    await page.mouse.down()
    await page.mouse.move(x + width * to, y + height / 2, { steps: 6 })
    await page.mouse.up()
    const end = await page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))))
    if (before === await slider.inputValue()) throw new Error('Slider did not move')
    return Math.round(end - start)
  }
  const first = await drag(.3, .7)
  const repeats = [await drag(.7, .3), await drag(.3, .7)]
  const instances = await page.evaluate(() => window.morphInstances)
  return { ready: Math.round(ready), first, repeats, modules, instances }
}

try {
  console.log(browser.version())
  const page = await browser.newPage({ deviceScaleFactor: 0.5, viewport: { width: 1440, height: 900 } })
  console.log(await sample(page))
} finally {
  await browser.close()
  server.close()
}
