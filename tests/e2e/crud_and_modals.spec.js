const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { runCrudRoundtripCase } = require('../helpers/crud_roundtrip_harness.js');

(async () => {
  console.log('=== E2E UI: CRUD Modals, Validation, Warning Badges & Geonorge (9-Step Round-Trip) ===');
  const browser = await chromium.launch({ headless: true });

  try {
    // =========================================================================
    // 1. WARNING BADGES, ROUTE VALIDATION & CUSTOM ROUTE ADD (9-Step Round-Trip)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'UI Modals — Warning badges, route empty/duplicate validation & custom route add',
      async makeChange({ page, gotoTab }) {
        // 1a. Verify baseline warning badge for active distributor without driver
        await gotoTab('distributors');
        await page.waitForSelector('#distributors-body tr');
        const warningBadge = await page.$('#distributors-body tr.warning-row .warning-badge');
        assert.ok(warningBadge, 'Warning badge should be visible on distributor without driver');
        const distTotalsText = await page.innerText('#distributors-totals');
        assert.equal(distTotalsText.includes('⚠️'), true, 'Totals bar should contain warning indicator');

        await gotoTab('dashboard');
        await page.waitForSelector('#dash-dist-no-driver-row:not([hidden])');
        assert.equal(parseInt(await page.innerText('#dist-no-driver'), 10), 1);

        // 1b. Open Add Route modal and verify empty + duplicate validation errors
        await gotoTab('routes');
        await page.waitForSelector('#routes-body tr');
        await page.click('#add-route');
        await page.waitForSelector('#edit-modal:not([hidden])');

        await page.fill('#edit-modal-form input[data-field="routeId"]', '   ');
        await page.click('#edit-modal-save');
        await page.waitForTimeout(100);
        let errorText = await page.innerText('.field-error-message:not([hidden])');
        assert.equal(errorText.length > 0, true, 'Empty routeId must show validation error');

        await page.fill('#edit-modal-form input[data-field="routeId"]', 'A 1');
        await page.click('#edit-modal-save');
        await page.waitForTimeout(100);
        errorText = await page.innerText('.field-error-message:not([hidden])');
        assert.equal(errorText.length > 0, true, 'Duplicate routeId must show validation error');

        // 1c. Save valid unique custom route "SPECIAL RUTE 999"
        await page.fill('#edit-modal-form input[data-field="routeId"]', 'SPECIAL RUTE 999');
        await page.selectOption('#edit-modal-form select[data-field="status"]', 'active');
        await page.fill('#edit-modal-form input[data-field="extraPapers"]', '2');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const customRow = await findTableRow('routes', 'SPECIAL RUTE 999');
        assert.ok(customRow, 'Custom route SPECIAL RUTE 999 must render in routes table');
        assert.equal(customRow.cells[7], '2'); // 0 hh + 2 extra
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Verify Route A 1 was NOT corrupted
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1, 'Route A 1 must remain present');
        assert.equal(routeA1.cells[3].includes('Berit Bærer'), true, 'Route A 1 distributor must remain intact');
        assert.equal(routeA1.cells[5], '2', 'Route A 1 address count must remain intact');

        // Warning badge remains accurate on Distributors
        const utenRow = await findTableRow('distributors', 'Uten Sjåfør Bærer');
        assert.ok(utenRow && utenRow.classes.includes('warning-row'));

        // Dashboard reflects new unassigned active route + 2 extraPapers
        const dash = await readDashboard();
        assert.equal(dash.routesActive, 4);
        assert.equal(dash.routesUnassigned, 1);
        assert.equal(dash.distActiveNoDriver, 1);
        assert.equal(dash.extraPapersTotal, 12); // 10 + 2
        assert.equal(dash.papersToOrder, 27);    // 25 + 2
      },
      checkChangedData(data) {
        const rt = data.routes.find((r) => r.routeId === 'SPECIAL RUTE 999');
        assert.ok(rt, 'SPECIAL RUTE 999 must exist in routes data');
        assert.equal(rt.status, 'active');
        assert.equal(Number(rt.extraPapers), 2);
        assert.equal(rt.paperCount, '2');
      },
      checkRelatedData(data) {
        const rtA1 = data.routes.find((r) => r.routeId === 'A 1');
        assert.equal(rtA1.distributor, 'Berit Bærer');
        assert.equal(rtA1.includedAddresses, 2);
        assert.equal(rtA1.paperCount, '5');
      },
      checkSavedFile(saved) {
        const rt = saved.routes.find((r) => r.routeId === 'SPECIAL RUTE 999');
        assert.ok(rt, 'SPECIAL RUTE 999 must be persisted to saved file');
        assert.equal(Number(rt.extraPapers), 2);
      }
    });

    // =========================================================================
    // 2. GEONORGE API AUTO-FILL & ADD ADDRESS (9-Step Round-Trip)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'UI Modals — Geonorge API auto-fill households & create address on A 1',
      async makeChange({ page, gotoTab }) {
        await gotoTab('addresses');
        await page.waitForSelector('#addresses-body tr');
        await page.click('#add-address');
        await page.waitForSelector('#edit-modal:not([hidden])');

        await page.fill('#edit-modal-form input[data-field="address"]', 'Geonorgeveien 42');
        await page.selectOption('#edit-modal-form select[data-field="route"]', 'A 1');
        await page.fill('#edit-modal-form input[data-field="postnr"]', '1150');

        // Click Geonorge auto-fill button (mocked to return 3 bruksenhetsnummer -> 3 households)
        const geonorgeBtn = await page.$('#edit-modal-form button.btn.secondary');
        assert.ok(geonorgeBtn, 'Geonorge lookup button must exist');
        await geonorgeBtn.click();
        await page.waitForFunction(() => {
          const inp = document.querySelector('#edit-modal-form input[data-field="numberOfHouseholds"]');
          return inp && inp.value === '3';
        });

        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('addresses', 'Geonorgeveien 42');
        assert.ok(row, 'Geonorge-created address must render in addresses table');
        assert.equal(row.cells[2].includes('A 1'), true);
        assert.equal(row.cells[3].includes('Berit Bærer'), true);
        assert.equal(row.cells[4], '3'); // auto-filled by Geonorge
        assert.equal(row.cells[5], '0');
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Route A 1 gains +1 address, +3 papers (5 -> 8)
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1);
        assert.equal(routeA1.cells[5], '3');
        assert.equal(routeA1.cells[7], '8');

        // Berit Bærer gains +3 papers (7 -> 10)
        assert.equal((await findTableRow('distributors', 'Berit Bærer')).cells[9], '10');
        // Knut Sjåfør gains +3 papers (20 -> 23)
        assert.equal((await findTableRow('drivers', 'Knut Sjåfør')).cells[8], '23');

        // Dashboard
        const dash = await readDashboard();
        assert.equal(dash.addrTotal, 8);
        assert.equal(dash.addrIncluded, 5);
        assert.equal(dash.householdsIncluded, 18); // 15 + 3
        assert.equal(dash.papersToOrder, 28);      // 25 + 3
      },
      checkChangedData(data) {
        const addr = data.addresses.find((a) => a.address === 'Geonorgeveien 42');
        assert.ok(addr);
        assert.equal(addr.route, 'A 1');
        assert.equal(addr.numberOfHouseholds, 3);
        assert.equal(addr.distributor, 'Berit Bærer');
        assert.equal(addr.driverName, 'Knut Sjåfør');
      },
      checkRelatedData(data) {
        assert.equal(data.routes.find((r) => r.routeId === 'A 1').paperCount, '8');
        assert.equal(data.distributors.find((d) => d.name === 'Berit Bærer').paperCount, '10');
        assert.equal(data.drivers.find((d) => d.name === 'Knut Sjåfør').paperCount, '23');
      },
      checkSavedFile(saved) {
        const addr = saved.addresses.find((a) => a.address === 'Geonorgeveien 42');
        assert.ok(addr);
        assert.equal(addr.numberOfHouseholds, 3);
        assert.equal(addr.route, 'A 1');
      }
    });

    console.log('\n🎉 CRUD Modals, Validation, Warning Badges & Geonorge UI tests passed!\n');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
