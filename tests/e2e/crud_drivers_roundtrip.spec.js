const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { runCrudRoundtripCase } = require('../helpers/crud_roundtrip_harness.js');

(async () => {
  console.log('=== E2E CRUD Round-Trip: DRIVERS (9-step Load -> Mutate -> Verify -> Save -> Reload -> Verify) ===');
  const browser = await chromium.launch({ headless: true });

  try {
    // =========================================================================
    // 1. CREATE DRIVER
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Drivers — CREATE active driver with extraPapers',
      async makeChange({ page, gotoTab }) {
        await gotoTab('drivers');
        await page.click('#add-driver');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.fill('#edit-modal-form input[data-field="name"]', 'Ny Sjåfør');
        await page.selectOption('#edit-modal-form select[data-field="status"]', 'active');
        await page.fill('#edit-modal-form input[data-field="driverNr"]', '2');
        await page.fill('#edit-modal-form input[data-field="phone"]', '91234567');
        await page.fill('#edit-modal-form input[data-field="email"]', 'ny.sjafor@example.com');
        await page.fill('#edit-modal-form input[data-field="address"]', 'Nyveien 8');
        await page.fill('#edit-modal-form input[data-field="postnr"]', '1152');
        await page.fill('#edit-modal-form input[data-field="extraPapers"]', '4');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('drivers', 'Ny Sjåfør');
        assert.ok(row, 'New driver row must be rendered in drivers table');
        assert.equal(row.text.includes('91234567'), true);
        assert.equal(row.text.includes('ny.sjafor@example.com'), true);
        assert.equal(row.text.includes('Nyveien 8'), true);
        assert.equal(row.text.includes('1152'), true);
      },
      async checkRelatedUi({ page, readDashboard, gotoTab }) {
        const dash = await readDashboard();
        assert.equal(dash.drvTotal, 3);
        assert.equal(dash.drvActive, 2);
        assert.equal(dash.drvInactive, 1);
        assert.equal(dash.extraPapersTotal, 14); // 10 + 4
        assert.equal(dash.papersToOrder, 29);    // 25 + 4

        // New driver must appear as an option in Distributor modal driver dropdown
        await gotoTab('distributors');
        await page.click('#add-distributor');
        await page.waitForSelector('#edit-modal:not([hidden])');
        const driverOpts = await page.$$eval('#edit-modal-form select[data-field="driverName"] option', (opts) =>
          opts.map((o) => o.value)
        );
        assert.equal(driverOpts.includes('Ny Sjåfør'), true, 'New driver should appear in distributor modal dropdown');
        await page.click('#edit-modal-cancel');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      checkChangedData(data) {
        const drv = data.drivers.find((d) => d.name === 'Ny Sjåfør');
        assert.ok(drv, 'Ny Sjåfør must exist in drivers data');
        assert.equal(drv.status, 'active');
        assert.equal(String(drv.driverNr), '2');
        assert.equal(drv.phone, '91234567');
        assert.equal(drv.email, 'ny.sjafor@example.com');
        assert.equal(drv.address, 'Nyveien 8');
        assert.equal(drv.postnr, '1152');
        assert.equal(Number(drv.extraPapers), 4);
        assert.equal(drv.routeCount, '0');
        assert.equal(drv.paperCount, '4');
      },
      checkRelatedData(data) {
        assert.equal(data.drivers.length, 3);
        // Existing driver Knut Sjåfør must remain untouched
        const knut = data.drivers.find((d) => d.name === 'Knut Sjåfør');
        assert.ok(knut);
        assert.equal(knut.routeCount, '2');
        assert.equal(knut.paperCount, '20');
      },
      checkSavedFile(saved) {
        const drv = saved.drivers.find((d) => d.name === 'Ny Sjåfør');
        assert.ok(drv, 'Ny Sjåfør must be persisted in saved JSON file');
        assert.equal(Number(drv.extraPapers), 4);
        assert.equal(drv.email, 'ny.sjafor@example.com');
      }
    });

    // =========================================================================
    // 2. UPDATE DRIVER (Rename + Phone + ExtraPapers -> Cascade)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Drivers — UPDATE rename, phone & extraPapers (cascades to distributors, routes, addresses, dashboard)',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('drivers', 'Knut Sjåfør', 'edit');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.fill('#edit-modal-form input[data-field="name"]', 'Knut Oppdatert');
        await page.fill('#edit-modal-form input[data-field="phone"]', '88776655');
        await page.fill('#edit-modal-form input[data-field="extraPapers"]', '8');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const oldRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.equal(oldRow, null, 'Old driver name must no longer appear in table');
        const newRow = await findTableRow('drivers', 'Knut Oppdatert');
        assert.ok(newRow, 'Renamed driver must appear in drivers table');
        assert.equal(newRow.text.includes('88776655'), true);
        assert.equal(newRow.cells[8], '23'); // 5 (A 1) + 10 (B 1) + 8 (extra) = 23
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Distributors table must show cascaded driver name
        const beritRow = await findTableRow('distributors', 'Berit Bærer');
        assert.ok(beritRow && beritRow.text.includes('Knut Oppdatert'), 'Berit Bærer must show renamed driver');
        // Routes table must show cascaded driver on A 1 and direct route B 1
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1 && routeA1.text.includes('Knut Oppdatert'), 'Route A 1 must show renamed driver');
        const routeB1 = await findTableRow('routes', 'B 1');
        assert.ok(routeB1 && routeB1.text.includes('Knut Oppdatert'), 'Direct route B 1 must show renamed driver');
        // Dashboard metrics (+3 extra papers)
        const dash = await readDashboard();
        assert.equal(dash.drvActive, 1);
        assert.equal(dash.extraPapersTotal, 13); // 10 + 3
        assert.equal(dash.papersToOrder, 28);    // 25 + 3
      },
      checkChangedData(data) {
        assert.equal(data.drivers.some((d) => d.name === 'Knut Sjåfør'), false);
        const drv = data.drivers.find((d) => d.name === 'Knut Oppdatert');
        assert.ok(drv);
        assert.equal(drv.phone, '88776655');
        assert.equal(Number(drv.extraPapers), 8);
        assert.equal(drv.routeCount, '2');
        assert.equal(drv.paperCount, '23');
      },
      checkRelatedData(data) {
        const berit = data.distributors.find((d) => d.name === 'Berit Bærer');
        assert.equal(berit.driverName, 'Knut Oppdatert');
        const inaktivDist = data.distributors.find((d) => d.name === 'Inaktiv Bærer');
        assert.equal(inaktivDist.driverName, 'Knut Oppdatert');
        const rtB1 = data.routes.find((r) => r.routeId === 'B 1');
        assert.equal(rtB1.driver, 'Knut Oppdatert');
        const rtA1 = data.routes.find((r) => r.routeId === 'A 1');
        assert.equal(rtA1.driver, 'Knut Oppdatert');
        const addrB1 = data.addresses.find((a) => a.address === 'Langgata 10');
        assert.equal(addrB1.driverName, 'Knut Oppdatert');
        const addrA1 = data.addresses.find((a) => a.address === 'Testveien 1');
        assert.equal(addrA1.driverName, 'Knut Oppdatert');
      },
      checkSavedFile(saved) {
        assert.equal(saved.drivers.some((d) => d.name === 'Knut Oppdatert'), true);
        assert.equal(saved.distributors.find((d) => d.name === 'Berit Bærer').driverName, 'Knut Oppdatert');
        assert.equal(saved.routes.find((r) => r.routeId === 'B 1').driver, 'Knut Oppdatert');
      }
    });

    // =========================================================================
    // 3. UPDATE DRIVER STATUS (Active -> Inactive excludes extraPapers)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Drivers — UPDATE status active -> inactive (excludes driver extraPapers from order total)',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('drivers', 'Knut Sjåfør', 'edit');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.selectOption('#edit-modal-form select[data-field="status"]', 'inactive');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(row);
        assert.equal(row.cells[8], '15'); // 5 (A 1) + 10 (B 1), no +5 driver extraPapers when inactive
      },
      async checkRelatedUi({ readDashboard }) {
        const dash = await readDashboard();
        assert.equal(dash.drvActive, 0);
        assert.equal(dash.drvInactive, 2);
        assert.equal(dash.drvTotal, 2);
        assert.equal(dash.extraPapersTotal, 5); // 10 - 5
        assert.equal(dash.papersToOrder, 20);   // 25 - 5
      },
      checkChangedData(data) {
        const drv = data.drivers.find((d) => d.name === 'Knut Sjåfør');
        assert.equal(drv.status, 'inactive');
        assert.equal(drv.paperCount, '15');
      },
      checkRelatedData(data) {
        // Routes & distributors remain linked to Knut Sjåfør
        assert.equal(data.distributors.find((d) => d.name === 'Berit Bærer').driverName, 'Knut Sjåfør');
        assert.equal(data.routes.find((r) => r.routeId === 'B 1').driver, 'Knut Sjåfør');
      },
      checkSavedFile(saved) {
        assert.equal(saved.drivers.find((d) => d.name === 'Knut Sjåfør').status, 'inactive');
      }
    });

    // =========================================================================
    // 4. DELETE DRIVER WITH TRANSFER
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Drivers — DELETE driver transferring distributors & direct routes to target driver',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('drivers', 'Knut Sjåfør', 'delete');
        await page.waitForSelector('#delete-modal:not([hidden])');
        // Select Inaktiv Kjører as transfer target
        const targetVal = await page.$$eval('#delete-modal-transfer option', (opts) => {
          const match = opts.find((o) => o.textContent.includes('Inaktiv Kjører'));
          return match ? match.value : '';
        });
        assert.ok(targetVal !== '', 'Target driver Inaktiv Kjører must be in transfer dropdown');
        await page.selectOption('#delete-modal-transfer', targetVal);
        await page.click('#delete-modal-confirm');
        await page.waitForSelector('#delete-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal(await findTableRow('drivers', 'Knut Sjåfør'), null, 'Deleted driver must be removed from table');
        const targetRow = await findTableRow('drivers', 'Inaktiv Kjører');
        assert.ok(targetRow, 'Transfer target driver must exist');
        assert.equal(targetRow.cells[7], '2');  // Inherited routes A 1 and B 1
        assert.equal(targetRow.cells[8], '15'); // 5 (A 1) + 10 (B 1), target is inactive so extraPapers=10 excluded
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        const beritRow = await findTableRow('distributors', 'Berit Bærer');
        assert.ok(beritRow && beritRow.text.includes('Inaktiv Kjører'), 'Berit Bærer must transfer to Inaktiv Kjører');
        const routeB1 = await findTableRow('routes', 'B 1');
        assert.ok(routeB1 && routeB1.text.includes('Inaktiv Kjører'), 'Route B 1 must transfer to Inaktiv Kjører');
        const dash = await readDashboard();
        assert.equal(dash.drvTotal, 1);
        assert.equal(dash.drvActive, 0);
        assert.equal(dash.drvInactive, 1);
        assert.equal(dash.extraPapersTotal, 5); // Knut's 5 extraPapers gone
        assert.equal(dash.papersToOrder, 20);
      },
      checkChangedData(data) {
        assert.equal(data.drivers.length, 1);
        assert.equal(data.drivers.some((d) => d.name === 'Knut Sjåfør'), false);
        const target = data.drivers.find((d) => d.name === 'Inaktiv Kjører');
        assert.ok(target);
        assert.equal(target.routeCount, '2');
        assert.equal(target.paperCount, '15');
      },
      checkRelatedData(data) {
        const berit = data.distributors.find((d) => d.name === 'Berit Bærer');
        assert.equal(berit.driverName, 'Inaktiv Kjører');
        assert.equal(String(berit.driverNr), '9');
        const rtB1 = data.routes.find((r) => r.routeId === 'B 1');
        assert.equal(rtB1.driver, 'Inaktiv Kjører');
        const addrB1 = data.addresses.find((a) => a.address === 'Langgata 10');
        assert.equal(addrB1.driverName, 'Inaktiv Kjører');
        const addrA1 = data.addresses.find((a) => a.address === 'Testveien 1');
        assert.equal(addrA1.driverName, 'Inaktiv Kjører');
      },
      checkSavedFile(saved) {
        assert.equal(saved.drivers.length, 1);
        assert.equal(saved.drivers[0].name, 'Inaktiv Kjører');
        assert.equal(saved.distributors.find((d) => d.name === 'Berit Bærer').driverName, 'Inaktiv Kjører');
        assert.equal(saved.routes.find((r) => r.routeId === 'B 1').driver, 'Inaktiv Kjører');
      }
    });

    console.log('\n🎉 ALL DRIVERS 9-STEP CRUD ROUND-TRIP TESTS PASSED!\n');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('❌ Drivers CRUD round-trip test failed:', err);
  process.exit(1);
});

