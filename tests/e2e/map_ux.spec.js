const { chromium } = require('playwright');
const path = require('path');
const assert = require('node:assert/strict');
const { createTestServer } = require('../helpers/test_server.js');
const { setupNetworkMocks } = require('../helpers/network_mocks.js');
const { runCrudRoundtripCase } = require('../helpers/crud_roundtrip_harness.js');

(async () => {
  console.log('=== E2E UI: Map UX, Resilient Tiles & Map CRUD Modals (9-Step Round-Trip) ===');
  const fixturePath = path.resolve(__dirname, '..', 'fixtures', 'test_source.json');
  const browser = await chromium.launch({ headless: true });

  try {
    // =========================================================================
    // PART A: MAP NAVIGATION, ROUTE FILTER & RESILIENT TILE PROBE
    // =========================================================================
    const server = await createTestServer({ customDataPath: fixturePath });
    const context = await browser.newContext();
    const page = await context.newPage();

    const errors = [];
    page.on('pageerror', (err) => {
      if (!err.message.includes('_leaflet_pos')) errors.push(err.message);
    });
    page.on('console', (msg) => {
      const txt = msg.text();
      if (msg.type() === 'error' && !txt.includes('404') && !txt.includes('_leaflet_pos') && !txt.includes('ERR_NAME_NOT_RESOLVED')) {
        errors.push(txt);
      }
    });

    try {
      await setupNetworkMocks(page);
      await page.goto(server.url, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#tabs-nav');

      console.log('1. Navigating to Map tab...');
      await page.click('#tab-map');
      await page.waitForSelector('#map-container');
      console.log(' - Map container rendered.');

      console.log('2. Testing route filter dropdown on Map...');
      const routeFilter = await page.$('#map-route-filter');
      assert.ok(routeFilter, 'Map route filter dropdown should exist');
      await page.selectOption('#map-route-filter', 'A 1');
      await page.waitForTimeout(150);
      await page.selectOption('#map-route-filter', '');
      await page.waitForTimeout(150);
      console.log(' - Map route filter verified.');

      console.log('3. Testing checkBlockedTiles function...');
      const hasFn = await page.evaluate(() => typeof window.checkBlockedTiles === 'function');
      assert.equal(hasFn, true, 'window.checkBlockedTiles must be exposed');
      const isBlocked = await page.evaluate(async () => {
        return await window.checkBlockedTiles('https://invalid-non-existent-probe-12345.org/tile.png');
      });
      assert.equal(isBlocked, true, 'checkBlockedTiles must return true for unreachable URL');
      console.log(' - checkBlockedTiles verified.');

      if (errors.length > 0) {
        throw new Error(`Map Part A errors: ${JSON.stringify(errors)}`);
      }
    } finally {
      await context.close();
      await server.close();
    }

    // =========================================================================
    // PART B: MAP CRUD MODALS (Full 9-Step Save & Reload Round-Trip)
    // =========================================================================

    // B1. Map Popup Reassign Route (Bakkestien 2: A 2 -> A 1)
    await runCrudRoundtripCase(browser, {
      name: 'Map CRUD — Reassign address Bakkestien 2 from A 2 to A 1 via Map popup',
      async makeChange({ page, gotoTab }) {
        await gotoTab('addresses');
        const row = page.locator('#addresses-body tr', { hasText: 'Bakkestien 2' }).first();
        await row.waitFor({ state: 'visible' });
        await row.locator('button.map-icon-btn').click();

        await page.waitForSelector('#panel-map:not([hidden])');
        await page.waitForSelector('.leaflet-popup-content select.popup-route-select', { timeout: 5000 });
        await page.selectOption('.leaflet-popup-content select.popup-route-select', 'A 1');
        await page.click('.leaflet-popup-content button.btn.secondary');
        await page.waitForSelector('.leaflet-popup-content', { state: 'detached' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('addresses', 'Bakkestien 2');
        assert.ok(row);
        assert.equal(row.cells[2].includes('A 1'), true, 'Bakkestien 2 must now belong to route A 1');
        assert.equal(row.cells[3].includes('Berit Bærer'), true, 'Bakkestien 2 must resolve Berit Bærer');
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // A 1 grows 5 -> 8, A 2 drops 3 -> 0
        assert.equal((await findTableRow('routes', 'A 1')).cells[7], '8');
        assert.equal((await findTableRow('routes', 'A 2')).cells[7], '0');
        // Berit Bærer grows 7 -> 10, Uten Sjåfør Bærer drops 3 -> 0
        assert.equal((await findTableRow('distributors', 'Berit Bærer')).cells[9], '10');
        assert.equal((await findTableRow('distributors', 'Uten Sjåfør Bærer')).cells[9], '0');
        // Knut Sjåfør grows 20 -> 23
        assert.equal((await findTableRow('drivers', 'Knut Sjåfør')).cells[8], '23');
        // Total papers remain 25
        assert.equal((await readDashboard()).papersToOrder, 25);
      },
      checkChangedData(data) {
        const addr = data.addresses.find((a) => a.address === 'Bakkestien 2');
        assert.equal(addr.route, 'A 1');
        assert.equal(addr.distributor, 'Berit Bærer');
        assert.equal(addr.driverName, 'Knut Sjåfør');
      },
      checkRelatedData(data) {
        assert.equal(data.routes.find((r) => r.routeId === 'A 1').paperCount, '8');
        assert.equal(data.routes.find((r) => r.routeId === 'A 2').paperCount, '0');
        assert.equal(data.distributors.find((d) => d.name === 'Berit Bærer').paperCount, '10');
        assert.equal(data.drivers.find((d) => d.name === 'Knut Sjåfør').paperCount, '23');
      },
      checkSavedFile(saved) {
        assert.equal(saved.addresses.find((a) => a.address === 'Bakkestien 2').route, 'A 1');
      }
    });

    // B2. Map Delete Address Modal (#delete-address-map-modal)
    await runCrudRoundtripCase(browser, {
      name: 'Map CRUD — Delete address Langgata 10 via Map delete modal (#delete-address-map-modal)',
      async makeChange({ page, gotoTab }) {
        await gotoTab('addresses');
        const row = page.locator('#addresses-body tr', { hasText: 'Langgata 10' }).first();
        await row.waitFor({ state: 'visible' });
        await row.locator('button.map-icon-btn').click();

        await page.waitForSelector('#panel-map:not([hidden])');
        await page.waitForSelector('.leaflet-popup-content button.btn.danger', { timeout: 5000 });
        await page.click('.leaflet-popup-content button.btn.danger');

        await page.waitForSelector('#delete-address-map-modal:not([hidden])');
        const confirmName = await page.innerText('#delete-address-map-address-name');
        assert.equal(confirmName.trim(), 'Langgata 10', 'Map delete modal must display target address name');
        await page.click('#delete-address-map-btn-confirm');
        await page.waitForSelector('#delete-address-map-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal(await findTableRow('addresses', 'Langgata 10'), null, 'Deleted address must be removed');
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Route B 1 drops to 0 included addresses, paperCount = 2 (extraPapers only)
        const routeB1 = await findTableRow('routes', 'B 1');
        assert.equal(routeB1.cells[5], '0');
        assert.equal(routeB1.cells[7], '2');
        // Knut Sjåfør drops 20 -> 12
        assert.equal((await findTableRow('drivers', 'Knut Sjåfør')).cells[8], '12');
        // Dashboard
        const dash = await readDashboard();
        assert.equal(dash.addrTotal, 6);
        assert.equal(dash.householdsIncluded, 7);
        assert.equal(dash.papersToOrder, 17);
      },
      checkChangedData(data) {
        assert.equal(data.addresses.length, 6);
        assert.equal(data.addresses.some((a) => a.address === 'Langgata 10'), false);
      },
      checkRelatedData(data) {
        assert.equal(data.routes.find((r) => r.routeId === 'B 1').paperCount, '2');
        assert.equal(data.drivers.find((d) => d.name === 'Knut Sjåfør').paperCount, '12');
      },
      checkSavedFile(saved) {
        assert.equal(saved.addresses.length, 6);
        assert.equal(saved.addresses.some((a) => a.address === 'Langgata 10'), false);
      }
    });

    console.log('\n🎉 Map UX & Map CRUD Modal 9-Step Round-Trip E2E tests passed!\n');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
