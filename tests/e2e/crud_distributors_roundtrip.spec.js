const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { runCrudRoundtripCase } = require('../helpers/crud_roundtrip_harness.js');

(async () => {
  console.log('=== E2E CRUD Round-Trip: DISTRIBUTORS (9-step Load -> Mutate -> Verify -> Save -> Reload -> Verify) ===');
  const browser = await chromium.launch({ headless: true });

  try {
    // =========================================================================
    // 1. CREATE DISTRIBUTOR (Active without driver -> warning badge + extraPapers)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Distributors — CREATE active distributor without driver (triggers warning badge & extraPapers)',
      async makeChange({ page, gotoTab }) {
        await gotoTab('distributors');
        await page.click('#add-distributor');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.fill('#edit-modal-form input[data-field="name"]', 'Ny Bærer');
        await page.selectOption('#edit-modal-form select[data-field="status"]', 'active');
        await page.selectOption('#edit-modal-form select[data-field="driverName"]', '');
        await page.fill('#edit-modal-form input[data-field="phone"]', '40506070');
        await page.fill('#edit-modal-form input[data-field="email"]', 'ny.baerer@example.com');
        await page.fill('#edit-modal-form input[data-field="address"]', 'Stien 9');
        await page.fill('#edit-modal-form input[data-field="postnr"]', '1155');
        await page.fill('#edit-modal-form input[data-field="extraPapers"]', '3');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('distributors', 'Ny Bærer');
        assert.ok(row, 'New distributor row must render');
        assert.equal(row.classes.includes('warning-row'), true, 'Active distributor without driver must have warning-row class');
        assert.equal(row.text.includes('⚠️'), true, 'Warning badge must display on new distributor');
        assert.equal(row.text.includes('40506070'), true);
        assert.equal(row.text.includes('ny.baerer@example.com'), true);
      },
      async checkRelatedUi({ page, readDashboard, gotoTab }) {
        const dash = await readDashboard();
        assert.equal(dash.distTotal, 4);
        assert.equal(dash.distActive, 3);
        assert.equal(dash.distInactive, 1);
        assert.equal(dash.distNoDriverVisible, true);
        assert.equal(dash.distActiveNoDriver, 2); // Uten Sjåfør Bærer + Ny Bærer
        assert.equal(dash.extraPapersTotal, 13);  // 10 + 3
        assert.equal(dash.papersToOrder, 28);     // 25 + 3

        // New distributor appears in Routes modal distributor dropdown
        await gotoTab('routes');
        await page.click('#add-route');
        await page.waitForSelector('#edit-modal:not([hidden])');
        const distOpts = await page.$$eval('#edit-modal-form select[data-field="distributor"] option', (opts) =>
          opts.map((o) => o.value)
        );
        assert.equal(distOpts.includes('Ny Bærer'), true, 'New distributor must appear in route modal dropdown');
        await page.click('#edit-modal-cancel');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      checkChangedData(data) {
        const dist = data.distributors.find((d) => d.name === 'Ny Bærer');
        assert.ok(dist);
        assert.equal(dist.status, 'active');
        assert.equal(dist.driverName, '');
        assert.equal(dist.phone, '40506070');
        assert.equal(dist.email, 'ny.baerer@example.com');
        assert.equal(Number(dist.extraPapers), 3);
        assert.equal(dist.paperCount, '3');
      },
      checkRelatedData(data) {
        assert.equal(data.distributors.length, 4);
        // Existing routes & drivers unchanged
        assert.equal(data.routes.find((r) => r.routeId === 'A 1').distributor, 'Berit Bærer');
        assert.equal(data.drivers.find((d) => d.name === 'Knut Sjåfør').paperCount, '20');
      },
      checkSavedFile(saved) {
        const dist = saved.distributors.find((d) => d.name === 'Ny Bærer');
        assert.ok(dist, 'Ny Bærer must be saved in JSON file');
        assert.equal(Number(dist.extraPapers), 3);
        assert.deepEqual(dist.routes, []);
      }
    });

    // =========================================================================
    // 2. UPDATE DISTRIBUTOR (Rename + Assign Driver + ExtraPapers -> Clears Warning & Cascades)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Distributors — UPDATE rename, assign driver & extraPapers (clears warning & cascades to route/driver/address)',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('distributors', 'Uten Sjåfør Bærer', 'edit');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.fill('#edit-modal-form input[data-field="name"]', 'Fikk Sjåfør Bærer');
        await page.selectOption('#edit-modal-form select[data-field="driverName"]', 'Knut Sjåfør');
        await page.fill('#edit-modal-form input[data-field="extraPapers"]', '4');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal(await findTableRow('distributors', 'Uten Sjåfør Bærer'), null);
        const row = await findTableRow('distributors', 'Fikk Sjåfør Bærer');
        assert.ok(row, 'Updated distributor must appear in table');
        assert.equal(row.classes.includes('warning-row'), false, 'Warning class must be cleared once driver is assigned');
        assert.equal(row.text.includes('Knut Sjåfør'), true);
        assert.equal(row.cells[9], '7'); // 3 (A 2) + 4 extra = 7
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Route A 2 shows updated distributor & cascaded driver
        const routeA2 = await findTableRow('routes', 'A 2');
        assert.ok(routeA2);
        assert.equal(routeA2.text.includes('Fikk Sjåfør Bærer'), true);
        assert.equal(routeA2.text.includes('Knut Sjåfør'), true);

        // Driver Knut Sjåfør gains A 2 (+1 route, +3 papers)
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[7], '3');  // A 1, A 2, B 1
        assert.equal(knutRow.cells[8], '23'); // 5 + 3 + 10 + 5 = 23

        // Address Bakkestien 2 shows updated distributor
        const addrRow = await findTableRow('addresses', 'Bakkestien 2');
        assert.ok(addrRow && addrRow.text.includes('Fikk Sjåfør Bærer'));

        // Dashboard warning cleared & extraPapers updated
        const dash = await readDashboard();
        assert.equal(dash.distNoDriverVisible, false, 'Dashboard warning row must be hidden when 0 active distributors lack driver');
        assert.equal(dash.distActiveNoDriver, 0);
        assert.equal(dash.extraPapersTotal, 14); // 10 + 4
        assert.equal(dash.papersToOrder, 29);    // 25 + 4
      },
      checkChangedData(data) {
        assert.equal(data.distributors.some((d) => d.name === 'Uten Sjåfør Bærer'), false);
        const dist = data.distributors.find((d) => d.name === 'Fikk Sjåfør Bærer');
        assert.ok(dist);
        assert.equal(dist.driverName, 'Knut Sjåfør');
        assert.equal(String(dist.driverNr), '1');
        assert.equal(Number(dist.extraPapers), 4);
        assert.equal(dist.paperCount, '7');
        assert.deepEqual(dist.routes, ['A 2']);
      },
      checkRelatedData(data) {
        const rtA2 = data.routes.find((r) => r.routeId === 'A 2');
        assert.equal(rtA2.distributor, 'Fikk Sjåfør Bærer');
        assert.equal(rtA2.driver, 'Knut Sjåfør');
        const knut = data.drivers.find((d) => d.name === 'Knut Sjåfør');
        assert.equal(knut.routeCount, '3');
        assert.equal(knut.paperCount, '23');
        const bakkestien = data.addresses.find((a) => a.address === 'Bakkestien 2');
        assert.equal(bakkestien.distributor, 'Fikk Sjåfør Bærer');
        assert.equal(bakkestien.driverName, 'Knut Sjåfør');
      },
      checkSavedFile(saved) {
        const dist = saved.distributors.find((d) => d.name === 'Fikk Sjåfør Bærer');
        assert.ok(dist);
        assert.equal(dist.driverName, 'Knut Sjåfør');
        assert.equal(saved.routes.find((r) => r.routeId === 'A 2').distributor, 'Fikk Sjåfør Bærer');
      }
    });

    // =========================================================================
    // 3. UPDATE DISTRIBUTOR STATUS (Active without driver -> Inactive clears warning)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Distributors — UPDATE status active -> inactive (clears missing-driver warning)',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('distributors', 'Uten Sjåfør Bærer', 'edit');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.selectOption('#edit-modal-form select[data-field="status"]', 'inactive');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('distributors', 'Uten Sjåfør Bærer');
        assert.ok(row);
        assert.equal(row.classes.includes('warning-row'), false, 'Inactive distributor must not show warning class');
      },
      async checkRelatedUi({ readDashboard }) {
        const dash = await readDashboard();
        assert.equal(dash.distActive, 1);
        assert.equal(dash.distInactive, 2);
        assert.equal(dash.distNoDriverVisible, false);
        assert.equal(dash.distActiveNoDriver, 0);
        assert.equal(dash.papersToOrder, 25); // Uten Sjåfør Bærer had 0 extraPapers
      },
      checkChangedData(data) {
        const dist = data.distributors.find((d) => d.name === 'Uten Sjåfør Bærer');
        assert.equal(dist.status, 'inactive');
      },
      checkRelatedData(data) {
        assert.equal(data.routes.find((r) => r.routeId === 'A 2').distributor, 'Uten Sjåfør Bærer');
      },
      checkSavedFile(saved) {
        assert.equal(saved.distributors.find((d) => d.name === 'Uten Sjåfør Bærer').status, 'inactive');
      }
    });

    // =========================================================================
    // 4. DELETE DISTRIBUTOR WITH TRANSFER
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Distributors — DELETE distributor transferring routes to target distributor',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('distributors', 'Berit Bærer', 'delete');
        await page.waitForSelector('#delete-modal:not([hidden])');
        const targetVal = await page.$$eval('#delete-modal-transfer option', (opts) => {
          const match = opts.find((o) => o.textContent.includes('Uten Sjåfør Bærer'));
          return match ? match.value : '';
        });
        assert.ok(targetVal !== '', 'Uten Sjåfør Bærer must be available as transfer target');
        await page.selectOption('#delete-modal-transfer', targetVal);
        await page.click('#delete-modal-confirm');
        await page.waitForSelector('#delete-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal(await findTableRow('distributors', 'Berit Bærer'), null, 'Deleted distributor must be removed');
        const targetRow = await findTableRow('distributors', 'Uten Sjåfør Bærer');
        assert.ok(targetRow);
        assert.equal(targetRow.text.includes('A 1'), true, 'Target distributor must display inherited route A 1');
        assert.equal(targetRow.text.includes('A 2'), true, 'Target distributor must retain route A 2');
        assert.equal(targetRow.cells[9], '8'); // 5 (A 1) + 3 (A 2) = 8
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Route A 1 now assigned to Uten Sjåfør Bærer
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1 && routeA1.text.includes('Uten Sjåfør Bærer'));
        // Driver Knut Sjåfør loses route A 1 (retains direct route B 1 only)
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[7], '1');  // B 1 only
        assert.equal(knutRow.cells[8], '15'); // 10 (B 1) + 5 (extra) = 15
        // Address on A 1 now shows Uten Sjåfør Bærer
        const addrA1 = await findTableRow('addresses', 'Testveien 1');
        assert.ok(addrA1 && addrA1.text.includes('Uten Sjåfør Bærer'));
        // Dashboard metrics (-2 Berit extraPapers)
        const dash = await readDashboard();
        assert.equal(dash.distTotal, 2);
        assert.equal(dash.distActive, 1);
        assert.equal(dash.distInactive, 1);
        assert.equal(dash.extraPapersTotal, 8); // 10 - 2
        assert.equal(dash.papersToOrder, 23);   // 25 - 2
      },
      checkChangedData(data) {
        assert.equal(data.distributors.some((d) => d.name === 'Berit Bærer'), false);
        const target = data.distributors.find((d) => d.name === 'Uten Sjåfør Bærer');
        assert.ok(target);
        assert.deepEqual(target.routes.slice().sort(), ['A 1', 'A 2']);
        assert.equal(target.paperCount, '8');
      },
      checkRelatedData(data) {
        const rtA1 = data.routes.find((r) => r.routeId === 'A 1');
        assert.equal(rtA1.distributor, 'Uten Sjåfør Bærer');
        assert.equal(rtA1.driver, '');
        const knut = data.drivers.find((d) => d.name === 'Knut Sjåfør');
        assert.equal(knut.routeCount, '1');
        assert.equal(knut.paperCount, '15');
        const addrA1 = data.addresses.find((a) => a.address === 'Testveien 1');
        assert.equal(addrA1.distributor, 'Uten Sjåfør Bærer');
        assert.equal(addrA1.driverName, '');
      },
      checkSavedFile(saved) {
        assert.equal(saved.distributors.length, 2);
        const target = saved.distributors.find((d) => d.name === 'Uten Sjåfør Bærer');
        assert.deepEqual(target.routes.slice().sort(), ['A 1', 'A 2']);
        assert.equal(saved.routes.find((r) => r.routeId === 'A 1').distributor, 'Uten Sjåfør Bærer');
      }
    });

    console.log('\n🎉 ALL DISTRIBUTORS 9-STEP CRUD ROUND-TRIP TESTS PASSED!\n');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('❌ Distributors CRUD round-trip test failed:', err);
  process.exit(1);
});

