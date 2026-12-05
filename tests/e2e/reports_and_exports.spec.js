const { chromium } = require('playwright');
const path = require('path');
const assert = require('node:assert/strict');
const { createTestServer } = require('../helpers/test_server.js');
const { setupNetworkMocks } = require('../helpers/network_mocks.js');

(async () => {
  console.log('=== E2E: Reports (Kjørelister, Gatelister), User Guide & Save ===');
  const fixturePath = path.resolve(__dirname, '..', 'fixtures', 'test_source.json');
  let savedDataPayload = null;

  const server = await createTestServer({
    customDataPath: fixturePath,
    onSave: (body) => {
      savedDataPayload = body;
    }
  });
  console.log(`Test server running on ${server.url}`);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  const errors = [];
  page.on('pageerror', err => {
    if (!err.message.includes('_leaflet_pos')) errors.push(err.message);
  });
  page.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('404') && !msg.text().includes('_leaflet_pos')) {
      errors.push(msg.text());
    }
  });

  try {
    await setupNetworkMocks(page);
    await page.goto(server.url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#tabs-nav');

    // 1. Kjøreliste (Driver Run-Sheet Preview Modal)
    console.log('1. Testing Kjøreliste preview modal...');
    await page.click('#tab-drivers');
    await page.click('#export-drivers');
    await page.waitForSelector('#print-all-drivers', { state: 'visible' });
    await page.click('#print-all-drivers');

    await page.waitForSelector('#report-modal:not([hidden])');
    const reportHtml = await page.innerHTML('#report-modal-content');
    assert.equal(reportHtml.includes('print-page'), true);
    assert.equal(reportHtml.includes('print-table'), true);
    assert.equal(reportHtml.includes('report-note-editable'), true);
    console.log(' - Kjøreliste rendered pages, tables, and editable notes.');

    // Close modal
    await page.click('#report-modal-close');
    await page.waitForSelector('#report-modal', { state: 'hidden' });
    console.log(' - Closed Kjøreliste modal.');

    // 2. Route Reports (Gateliste Preview Modal) — Grouped Ranges vs. Full Address List
    console.log('2. Testing Route Report (Gateliste) preview modal...');
    await page.click('#tab-routes');
    await page.click('#export-routes');
    await page.waitForSelector('#print-all-routes', { state: 'visible' });
    await page.click('#print-all-routes');

    await page.waitForSelector('#route-report-modal:not([hidden])');
    const routeReportHtml = await page.innerHTML('#route-report-modal-content');
    assert.equal(routeReportHtml.includes('route-report-page') || routeReportHtml.includes('route-header'), true);
    console.log(' - Gateliste preview rendered.');

    // Verify "Use full address list" checkbox exists and is unchecked (disabled) by default
    const fullListToggle = page.locator('#route-report-full-address-list');
    assert.equal(await fullListToggle.isVisible(), true, 'Use full address list checkbox must be visible');
    assert.equal(await fullListToggle.isChecked(), false, 'Use full address list must be unchecked by default');

    // Default (unchecked): grouped street ranges with trailing notes, no Even/Odd full list labels
    let rangeRowsText = await page.$$eval('#route-report-modal-content .route-street-range-row', els => els.map(e => e.textContent.trim()));
    assert.equal(rangeRowsText.length > 0, true, 'Grouped street range rows must render when Use full address list is unchecked');
    assert.equal(rangeRowsText.some(t => t.includes('1-3') && t.includes('(whole street)')), true, 'Testveien must show grouped range with (whole street) note');
    assert.equal(await page.locator('#route-report-modal-content .route-num-label').count(), 0, 'Full address list Even/Odd labels must NOT render when unchecked');
    assert.equal(routeReportHtml.includes('route-excluded-row'), true, 'Excluded addresses must still appear in grouped range view');
    console.log(' - Verified default grouped street range view with (whole street) note.');

    // Check "Use full address list" -> switches to full address list with Even/Odd labels
    await fullListToggle.check();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#route-report-modal-content .route-street-range-row').count(), 0, 'Grouped range rows must disappear when Use full address list is checked');
    assert.equal((await page.locator('#route-report-modal-content .route-num-label').count()) > 0, true, 'Full address list Even/Odd labels must render when checked');
    const fullListHtml = await page.innerHTML('#route-report-modal-content');
    assert.equal(fullListHtml.includes('3 (3)'), true, 'Full address list must include per-address household count like 3 (3)');
    console.log(' - Verified toggling Use full address list ON switches to full address list.');

    // Uncheck "Use full address list" -> switches back to grouped street ranges
    await fullListToggle.uncheck();
    await page.waitForTimeout(100);
    assert.equal((await page.locator('#route-report-modal-content .route-street-range-row').count()) > 0, true);
    assert.equal(await page.locator('#route-report-modal-content .route-num-label').count(), 0);
    console.log(' - Verified toggling Use full address list OFF restores grouped street ranges.');

    // Verify all 4 range notes (whole street, only odd, only even, both odd and even) by adding shared-street addresses
    await page.click('#route-report-modal-close');
    await page.waitForSelector('#route-report-modal', { state: 'hidden' });

    await page.click('#tab-addresses');
    await page.waitForSelector('#add-address');
    const addAddr = async (address, route) => {
      await page.click('#add-address');
      await page.waitForSelector('#edit-modal:not([hidden])');
      await page.fill('#edit-modal-form input[data-field="address"]', address);
      await page.selectOption('#edit-modal-form select[data-field="route"]', route);
      await page.fill('#edit-modal-form input[data-field="numberOfHouseholds"]', '1');
      await page.click('#edit-modal-save');
      await page.waitForSelector('#edit-modal', { state: 'hidden' });
    };
    // Shared street 1: Deltgate — A 1 has only odd (1, 3), A 2 has only even (2, 4)
    await addAddr('Deltgate 1', 'A 1');
    await addAddr('Deltgate 3', 'A 1');
    await addAddr('Deltgate 2', 'A 2');
    await addAddr('Deltgate 4', 'A 2');
    // Shared street 2: Beggegate — A 1 has both odd (1, 3) and even (2, 4), A 2 has 10
    await addAddr('Beggegate 1', 'A 1');
    await addAddr('Beggegate 3', 'A 1');
    await addAddr('Beggegate 2', 'A 1');
    await addAddr('Beggegate 4', 'A 1');
    await addAddr('Beggegate 10', 'A 2');

    // Also add an empty route (0 addresses) to verify its map page is NOT rendered even when Include route map is checked
    await page.click('#tab-routes');
    await page.click('#add-route');
    await page.waitForSelector('#edit-modal:not([hidden])');
    await page.fill('#edit-modal-form input[data-field="routeId"]', 'EMPTY 1');
    await page.click('#edit-modal-save');
    await page.waitForSelector('#edit-modal', { state: 'hidden' });

    await page.click('#tab-routes');
    await page.click('#export-routes');
    await page.waitForSelector('#print-all-routes', { state: 'visible' });
    await page.click('#print-all-routes');
    await page.waitForSelector('#route-report-modal:not([hidden])');

    // Verify map is rendered for routes with addresses (A 1) but NOT for route with 0 addresses (EMPTY 1)
    assert.equal(await page.locator('#route-report-modal-content .route-report-map-container[data-route-id="A 1"]').count(), 1, 'Route A 1 (with addresses) must include map');
    assert.equal(await page.locator('#route-report-modal-content .route-report-map-container[data-route-id="EMPTY 1"]').count(), 0, 'Route EMPTY 1 (0 addresses) must NOT include map even when Include route map is checked');
    console.log(' - Verified empty route omits map page even when Include route map is checked.');

    const allRangeTexts = await page.$$eval('#route-report-modal-content .route-street-range-row', els => els.map(e => e.textContent.trim()));
    assert.equal(allRangeTexts.some(t => t.includes('(whole street)')), true, 'Must include (whole street) note');
    assert.equal(allRangeTexts.some(t => t.includes('1-3') && t.includes('(only odd numbers)')), true, 'Must include (only odd numbers) note');
    assert.equal(allRangeTexts.some(t => t.includes('2-4') && t.includes('(only even numbers)')), true, 'Must include (only even numbers) note');
    assert.equal(allRangeTexts.some(t => t.includes('2-4 and 1-3') && t.includes('(both odd and even numbers)')), true, 'Must include (both odd and even numbers) note');
    console.log(' - Verified all 4 street range notes: (whole street), (only odd numbers), (only even numbers), (both odd and even numbers).');

    // Toggle include map checkbox
    const mapToggle = await page.$('#route-report-include-map');
    assert.ok(mapToggle, 'Include map checkbox should exist');
    await mapToggle.uncheck();
    await page.waitForTimeout(100);
    await mapToggle.check();
    await page.waitForTimeout(100);

    // Close modal
    await page.click('#route-report-modal-close');
    await page.waitForSelector('#route-report-modal', { state: 'hidden' });
    console.log(' - Closed Gateliste modal.');

    // 3. User Guide Modal
    console.log('3. Testing User Guide modal...');
    await page.click('#settings-toggle');
    await page.waitForSelector('#open-user-guide', { state: 'visible' });
    await page.click('#open-user-guide');
    await page.waitForSelector('#user-guide-modal:not([hidden])');
    await page.waitForTimeout(200);

    const guideText = await page.innerText('#user-guide-content');
    assert.equal(guideText.length > 50, true);
    assert.equal(guideText.includes('python -m http.server'), false, 'Should not contain CLI instructions');
    console.log(' - User Guide renders clean markdown.');

    await page.click('#user-guide-ok');
    await page.waitForSelector('#user-guide-modal', { state: 'hidden' });
    console.log(' - Closed User Guide modal.');

    // 4. Persistence via /api/save
    console.log('4. Testing /api/save trigger...');
    // Make a quick edit to trigger save button visibility
    await page.click('#tab-routes');
    await page.click('#add-route');
    await page.waitForSelector('#edit-modal:not([hidden])');
    await page.fill('#edit-modal-form input[data-field="routeId"]', 'SAVE-TEST-ROUTE');
    await page.click('#edit-modal-save');
    await page.waitForSelector('#edit-modal', { state: 'hidden' });

    // Verify Save Changes button is visible
    await page.waitForSelector('#save-changes', { state: 'visible' });
    await page.click('#save-changes');
    await page.waitForTimeout(300);

    assert.ok(savedDataPayload, 'Server should have received /api/save POST request');
    const parsedPayload = JSON.parse(savedDataPayload);
    assert.equal(parsedPayload.routes.some(r => r.routeId === 'SAVE-TEST-ROUTE'), true);
    console.log(' - /api/save successfully triggered and payload validated.');

    if (errors.length > 0) {
      throw new Error(`Browser console/page errors detected: ${JSON.stringify(errors)}`);
    }

    console.log('🎉 Reports, User Guide & Save E2E tests passed successfully!\n');
  } finally {
    await browser.close();
    await server.close();
  }
})().catch(err => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
