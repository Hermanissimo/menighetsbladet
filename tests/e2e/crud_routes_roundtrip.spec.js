const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { runCrudRoundtripCase } = require('../helpers/crud_roundtrip_harness.js');

(async () => {
  console.log('=== E2E CRUD Round-Trip: ROUTES (9-step Load -> Mutate -> Verify -> Save -> Reload -> Verify) ===');
  const browser = await chromium.launch({ headless: true });

  try {
    // =========================================================================
    // 1. CREATE ROUTE (Direct driver delivery route)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Routes — CREATE direct-driver route with extraPapers',
      async makeChange({ page, gotoTab }) {
        await gotoTab('routes');
        await page.click('#add-route');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.fill('#edit-modal-form input[data-field="routeId"]', 'd1'); // should normalize to "D 1"
        await page.selectOption('#edit-modal-form select[data-field="status"]', 'active');
        await page.uncheck('#edit-modal-form input[data-field="requiresDistributor"]');
        await page.selectOption('#edit-modal-form select[data-field="driver"]', 'Knut Sjåfør');
        await page.fill('#edit-modal-form input[data-field="extraPapers"]', '4');
        await page.fill('#edit-modal-form input[data-field="notes"]', 'Ny direkterute');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('routes', 'D 1');
        assert.ok(row, 'Normalized route D 1 must appear in routes table');
        assert.equal(row.text.includes('Knut Sjåfør'), true);
        assert.equal(row.text.includes('Ny direkterute'), true);
        assert.equal(row.cells[7], '4'); // paperCount = 0 hh + 4 extra
      },
      async checkRelatedUi({ page, findTableRow, readDashboard, gotoTab }) {
        // Existing route A 1 must remain intact
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1 && routeA1.text.includes('Berit Bærer'));

        // Driver Knut Sjåfør gains direct route D 1 (+1 route, +4 papers)
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[7], '3');  // A 1, B 1, D 1
        assert.equal(knutRow.cells[8], '24'); // 20 + 4

        // New route D 1 appears in Address modal route dropdown
        await gotoTab('addresses');
        await page.click('#add-address');
        await page.waitForSelector('#edit-modal:not([hidden])');
        const routeOpts = await page.$$eval('#edit-modal-form select[data-field="route"] option', (opts) =>
          opts.map((o) => o.value)
        );
        assert.equal(routeOpts.includes('D 1'), true, 'New route D 1 must appear in address modal dropdown');
        await page.click('#edit-modal-cancel');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });

        // Dashboard metrics
        const dash = await readDashboard();
        assert.equal(dash.routesActive, 4);
        assert.equal(dash.routesAssigned, 4);
        assert.equal(dash.routesInactive, 1);
        assert.equal(dash.extraPapersTotal, 14); // 10 + 4
        assert.equal(dash.papersToOrder, 29);    // 25 + 4
      },
      checkChangedData(data) {
        const rt = data.routes.find((r) => r.routeId === 'D 1');
        assert.ok(rt);
        assert.equal(rt.status, 'active');
        assert.equal(rt.requiresDistributor, false);
        assert.equal(rt.distributor, '');
        assert.equal(rt.driver, 'Knut Sjåfør');
        assert.equal(Number(rt.extraPapers), 4);
        assert.equal(rt.notes, 'Ny direkterute');
        assert.equal(rt.paperCount, '4');
      },
      checkRelatedData(data) {
        assert.equal(data.routes.length, 5);
        const knut = data.drivers.find((d) => d.name === 'Knut Sjåfør');
        assert.equal(knut.routeCount, '3');
        assert.equal(knut.paperCount, '24');
        assert.equal(data.routes.find((r) => r.routeId === 'A 1').distributor, 'Berit Bærer');
      },
      checkSavedFile(saved) {
        const rt = saved.routes.find((r) => r.routeId === 'D 1');
        assert.ok(rt);
        assert.equal(rt.requiresDistributor, false);
        assert.equal(rt.driver, 'Knut Sjåfør');
        assert.equal(Number(rt.extraPapers), 4);
      }
    });

    // =========================================================================
    // 2. UPDATE ROUTE (Rename + ExtraPapers + Notes -> Cascades to Distributor & Addresses)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Routes — UPDATE rename route A 1 -> A 10, extraPapers & notes (cascades to distributor & addresses)',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('routes', 'A 1', 'edit');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.fill('#edit-modal-form input[data-field="routeId"]', 'a10'); // normalizes to "A 10"
        await page.fill('#edit-modal-form input[data-field="extraPapers"]', '5');
        await page.fill('#edit-modal-form input[data-field="notes"]', 'Omdøpt rute');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal(await findTableRow('routes', 'A 1\n'), null);
        const row = await findTableRow('routes', 'A 10');
        assert.ok(row, 'Renamed route A 10 must appear in routes table');
        assert.equal(row.text.includes('Berit Bærer'), true);
        assert.equal(row.text.includes('Omdøpt rute'), true);
        assert.equal(row.cells[5], '2'); // Testveien 1 and Testveien 3 (Testveien 5 is 100% excluded)
        assert.equal(row.cells[7], '9'); // 4 hh + 5 extra = 9
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Distributor Berit Bærer shows A 10 and updated paperCount (9 + 2 extra = 11)
        const beritRow = await findTableRow('distributors', 'Berit Bærer');
        assert.ok(beritRow);
        assert.equal(beritRow.text.includes('A 10'), true);
        assert.equal(beritRow.cells[9], '11');

        // Addresses on A 1 now show A 10
        const tv1 = await findTableRow('addresses', 'Testveien 1');
        assert.ok(tv1 && tv1.cells[2].includes('A 10'));
        const tv3 = await findTableRow('addresses', 'Testveien 3');
        assert.ok(tv3 && tv3.cells[2].includes('A 10'));
        const tv5 = await findTableRow('addresses', 'Testveien 5');
        assert.ok(tv5 && tv5.cells[2].includes('A 10'));

        // Driver Knut Sjåfør paperCount increases by +4 (20 -> 24)
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[7], '2');
        assert.equal(knutRow.cells[8], '24');

        // Dashboard (+4 extra papers)
        const dash = await readDashboard();
        assert.equal(dash.routesActive, 3);
        assert.equal(dash.extraPapersTotal, 14);
        assert.equal(dash.papersToOrder, 29);
      },
      checkChangedData(data) {
        assert.equal(data.routes.some((r) => r.routeId === 'A 1'), false);
        const rt = data.routes.find((r) => r.routeId === 'A 10');
        assert.ok(rt);
        assert.equal(rt.distributor, 'Berit Bærer');
        assert.equal(Number(rt.extraPapers), 5);
        assert.equal(rt.notes, 'Omdøpt rute');
        assert.equal(rt.paperCount, '9');
      },
      checkRelatedData(data) {
        const berit = data.distributors.find((d) => d.name === 'Berit Bærer');
        assert.deepEqual(berit.routes, ['A 10']);
        assert.equal(berit.paperCount, '11');
        ['Testveien 1', 'Testveien 3', 'Testveien 5'].forEach((addrName) => {
          const addr = data.addresses.find((a) => a.address === addrName);
          assert.equal(addr.route, 'A 10');
          assert.equal(addr.distributor, 'Berit Bærer');
          assert.equal(addr.driverName, 'Knut Sjåfør');
        });
        const knut = data.drivers.find((d) => d.name === 'Knut Sjåfør');
        assert.equal(knut.routeCount, '2');
        assert.equal(knut.paperCount, '24');
      },
      checkSavedFile(saved) {
        assert.equal(saved.routes.some((r) => r.routeId === 'A 1'), false);
        assert.equal(saved.routes.some((r) => r.routeId === 'A 10'), true);
        assert.deepEqual(saved.distributors.find((d) => d.name === 'Berit Bærer').routes, ['A 10']);
        ['Testveien 1', 'Testveien 3', 'Testveien 5'].forEach((addrName) => {
          assert.equal(saved.addresses.find((a) => a.address === addrName).route, 'A 10');
        });
      }
    });

    // =========================================================================
    // 3. UPDATE ROUTE DELIVERY MODE (requiresDistributor true -> false)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Routes — UPDATE delivery mode requiresDistributor true -> false (clears distributor, links direct driver)',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('routes', 'A 1', 'edit');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.uncheck('#edit-modal-form input[data-field="requiresDistributor"]');
        await page.selectOption('#edit-modal-form select[data-field="driver"]', 'Knut Sjåfør');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('routes', 'A 1');
        assert.ok(row);
        assert.equal(row.cells[3].includes('Berit Bærer'), false, 'Distributor column must no longer show Berit Bærer');
        assert.equal(row.cells[4].includes('Knut Sjåfør'), true, 'Driver column must show Knut Sjåfør');
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Distributor Berit Bærer loses route A 1 (paperCount drops from 7 to her 2 extraPapers)
        const beritRow = await findTableRow('distributors', 'Berit Bærer');
        assert.ok(beritRow);
        assert.equal(beritRow.cells[2].includes('A 1'), false, 'Berit Bærer must no longer list route A 1');
        assert.equal(beritRow.cells[9], '2');

        // Driver Knut Sjåfør STILL has both A 1 (direct) and B 1 (direct) = 2 routes, 20 papers
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[7], '2');
        assert.equal(knutRow.cells[8], '20');

        // Addresses on A 1 have no distributor
        const tv1 = await findTableRow('addresses', 'Testveien 1');
        assert.ok(tv1);
        assert.equal(tv1.cells[3], '');

        // Dashboard metrics remain 25 papers (route A 1 still assigned via direct driver)
        const dash = await readDashboard();
        assert.equal(dash.routesAssigned, 3);
        assert.equal(dash.routesUnassigned, 0);
        assert.equal(dash.papersToOrder, 25);
      },
      checkChangedData(data) {
        const rt = data.routes.find((r) => r.routeId === 'A 1');
        assert.ok(rt);
        assert.equal(rt.requiresDistributor, false);
        assert.equal(rt.distributor, '', 'Route distributor must be cleared when requiresDistributor is false');
        assert.equal(rt.driver, 'Knut Sjåfør');
      },
      checkRelatedData(data) {
        const berit = data.distributors.find((d) => d.name === 'Berit Bærer');
        assert.deepEqual(berit.routes, []);
        assert.equal(berit.paperCount, '2');
        const knut = data.drivers.find((d) => d.name === 'Knut Sjåfør');
        assert.equal(knut.routeCount, '2');
        assert.equal(knut.paperCount, '20');
        const tv1 = data.addresses.find((a) => a.address === 'Testveien 1');
        assert.equal(tv1.distributor, '');
        assert.equal(tv1.driverName, 'Knut Sjåfør');
      },
      checkSavedFile(saved) {
        const rt = saved.routes.find((r) => r.routeId === 'A 1');
        assert.equal(rt.requiresDistributor, false);
        assert.equal(rt.distributor, '', 'Saved route distributor must be empty string');
        assert.equal(rt.driver, 'Knut Sjåfør');
        assert.deepEqual(saved.distributors.find((d) => d.name === 'Berit Bærer').routes, []);
      }
    });

    // =========================================================================
    // 4. DELETE ROUTE WITH TRANSFER
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Routes — DELETE route A 2 transferring addresses to A 1 (without polluting unrelated distributors)',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('routes', 'A 2', 'delete');
        await page.waitForSelector('#delete-modal:not([hidden])');
        const targetVal = await page.$$eval('#delete-modal-transfer option', (opts) => {
          const match = opts.find((o) => o.textContent.trim() === 'A 1');
          return match ? match.value : '';
        });
        assert.ok(targetVal !== '', 'A 1 must be in delete transfer options');
        await page.selectOption('#delete-modal-transfer', targetVal);
        await page.click('#delete-modal-confirm');
        await page.waitForSelector('#delete-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal(await findTableRow('routes', 'A 2'), null, 'Deleted route A 2 must be removed');
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1);
        assert.equal(routeA1.cells[5], '3'); // Testveien 1, 3 + transferred Bakkestien 2
        assert.equal(routeA1.cells[7], '8'); // 4 + 3 + 1 extra = 8
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Address Bakkestien 2 moved to A 1
        const bakkestien = await findTableRow('addresses', 'Bakkestien 2');
        assert.ok(bakkestien);
        assert.equal(bakkestien.cells[2].includes('A 1'), true);

        // Unrelated route-less distributor Inaktiv Bærer must remain route-less!
        const inaktivRow = await findTableRow('distributors', 'Inaktiv Bærer');
        assert.ok(inaktivRow);
        assert.equal(inaktivRow.cells[2], '', 'Route-less distributor Inaktiv Bærer must NOT inherit transferred route A 1');

        // Dashboard
        const dash = await readDashboard();
        assert.equal(dash.routesActive, 2);
        assert.equal(dash.routesAssigned, 2);
        assert.equal(dash.routesInactive, 1);
        assert.equal(dash.householdsIncluded, 15); // Same households, just consolidated
        assert.equal(dash.papersToOrder, 25);      // A 2 had 0 extraPapers
      },
      checkChangedData(data) {
        assert.equal(data.routes.some((r) => r.routeId === 'A 2'), false);
        const rtA1 = data.routes.find((r) => r.routeId === 'A 1');
        assert.ok(rtA1);
        assert.equal(rtA1.includedAddresses, 3);
        assert.equal(rtA1.paperCount, '8');
      },
      checkRelatedData(data) {
        const bakkestien = data.addresses.find((a) => a.address === 'Bakkestien 2');
        assert.equal(bakkestien.route, 'A 1');
        const inaktivDist = data.distributors.find((d) => d.name === 'Inaktiv Bærer');
        assert.deepEqual(inaktivDist.routes, [], 'Inaktiv Bærer must remain with empty routes array');
        const knut = data.drivers.find((d) => d.name === 'Knut Sjåfør');
        assert.equal(knut.paperCount, '23'); // A 1 (8) + B 1 (10) + 5 extra = 23
      },
      checkSavedFile(saved) {
        assert.equal(saved.routes.some((r) => r.routeId === 'A 2'), false);
        assert.equal(saved.addresses.find((a) => a.address === 'Bakkestien 2').route, 'A 1');
        assert.deepEqual(saved.distributors.find((d) => d.name === 'Inaktiv Bærer').routes, []);
      }
    });

    // =========================================================================
    // 5. BATCH STATUS ON ROUTES (Deactivate B 1)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Routes — BATCH STATUS deactivate route B 1 (excludes addresses & extraPapers from order)',
      async makeChange({ page, checkRowCheckbox }) {
        await checkRowCheckbox('routes', 'B 1');
        await page.click('#batch-status-routes');
        await page.waitForSelector('#batch-status-modal:not([hidden])');
        await page.selectOption('#batch-status-select', 'inactive');
        await page.click('#batch-status-apply');
        await page.waitForSelector('#batch-status-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const routeB1 = await findTableRow('routes', 'B 1');
        assert.ok(routeB1);
        assert.equal(routeB1.cells[7], '0'); // inactive route paperCount is 0
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Knut Sjåfør paperCount drops by 10 (B 1 had 8 hh + 2 extra = 10)
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[8], '10'); // 5 (A 1) + 5 (extra) = 10

        const dash = await readDashboard();
        assert.equal(dash.routesActive, 2);
        assert.equal(dash.routesInactive, 2);
        assert.equal(dash.routesAssigned, 2);
        assert.equal(dash.householdsIncluded, 7);  // 15 - 8 (Langgata 10)
        assert.equal(dash.householdsExcluded, 3);  // 5 - 2 (Langgata 10)
        assert.equal(dash.extraPapersTotal, 8);    // 10 - 2 (B 1 extra)
        assert.equal(dash.papersToOrder, 15);      // 7 + 8
      },
      checkChangedData(data) {
        const rtB1 = data.routes.find((r) => r.routeId === 'B 1');
        assert.equal(rtB1.status, 'inactive');
        assert.equal(rtB1.paperCount, '0');
      },
      checkRelatedData(data) {
        const knut = data.drivers.find((d) => d.name === 'Knut Sjåfør');
        assert.equal(knut.paperCount, '10');
        // Langgata 10 still exists on route B 1
        assert.equal(data.addresses.find((a) => a.address === 'Langgata 10').route, 'B 1');
      },
      checkSavedFile(saved) {
        assert.equal(saved.routes.find((r) => r.routeId === 'B 1').status, 'inactive');
      }
    });

    // =========================================================================
    // 6. MERGE ROUTES (Merge A 1 + A 2 into M 10 assigned to Berit Bærer)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Routes — MERGE routes A 1 & A 2 into M 10 (consolidates addresses & syncs distributors)',
      async makeChange({ page, checkRowCheckbox }) {
        await checkRowCheckbox('routes', 'A 1');
        await checkRowCheckbox('routes', 'A 2');
        await page.click('#merge-routes-btn');
        await page.waitForSelector('#merge-routes-modal:not([hidden])');
        await page.fill('#merge-routes-fields input[data-field="routeId"]', 'm10'); // should normalize to M 10
        await page.selectOption('#merge-routes-fields select[data-field="distributor"]', 'Berit Bærer');
        await page.click('#merge-routes-apply');
        await page.waitForSelector('#merge-routes-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal(await findTableRow('routes', 'A 1'), null);
        assert.equal(await findTableRow('routes', 'A 2'), null);
        const merged = await findTableRow('routes', 'M 10');
        assert.ok(merged, 'Merged route M 10 must appear in routes table');
        assert.equal(merged.text.includes('Berit Bærer'), true);
        assert.equal(merged.text.includes('Knut Sjåfør'), true);
        assert.equal(merged.cells[5], '3'); // Testveien 1, 3 + Bakkestien 2
        assert.equal(merged.cells[7], '7'); // 1 + 3 + 3 = 7 (new merged route extraPapers=0)
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Berit Bærer now owns M 10 (7 + 2 extra = 9)
        const beritRow = await findTableRow('distributors', 'Berit Bærer');
        assert.ok(beritRow);
        assert.equal(beritRow.cells[2], 'M 10');
        assert.equal(beritRow.cells[9], '9');

        // Uten Sjåfør Bærer now has 0 routes, 0 papers
        const utenRow = await findTableRow('distributors', 'Uten Sjåfør Bærer');
        assert.ok(utenRow);
        assert.equal(utenRow.cells[2], '');
        assert.equal(utenRow.cells[9], '0');

        // Knut Sjåfør has M 10 (7) + B 1 (10) + 5 extra = 22
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[7], '2');
        assert.equal(knutRow.cells[8], '22');

        // Addresses from both routes now show M 10 & Berit Bærer
        const tv1 = await findTableRow('addresses', 'Testveien 1');
        assert.ok(tv1 && tv1.cells[2].includes('M 10') && tv1.cells[3].includes('Berit Bærer'));
        const bakkestien = await findTableRow('addresses', 'Bakkestien 2');
        assert.ok(bakkestien && bakkestien.cells[2].includes('M 10') && bakkestien.cells[3].includes('Berit Bærer'));

        // Dashboard (A 1 extraPapers=1 replaced by merged route extraPapers=0 -> 25 - 1 = 24)
        const dash = await readDashboard();
        assert.equal(dash.routesActive, 2);
        assert.equal(dash.routesAssigned, 2);
        assert.equal(dash.routesInactive, 1);
        assert.equal(dash.householdsIncluded, 15);
        assert.equal(dash.extraPapersTotal, 9);
        assert.equal(dash.papersToOrder, 24);
      },
      checkChangedData(data) {
        assert.equal(data.routes.some((r) => r.routeId === 'A 1'), false);
        assert.equal(data.routes.some((r) => r.routeId === 'A 2'), false);
        const rt = data.routes.find((r) => r.routeId === 'M 10');
        assert.ok(rt);
        assert.equal(rt.distributor, 'Berit Bærer');
        assert.equal(rt.driver, 'Knut Sjåfør');
        assert.equal(rt.includedAddresses, 3);
        assert.equal(rt.paperCount, '7');
      },
      checkRelatedData(data) {
        const berit = data.distributors.find((d) => d.name === 'Berit Bærer');
        assert.deepEqual(berit.routes, ['M 10']);
        assert.equal(berit.paperCount, '9');
        const uten = data.distributors.find((d) => d.name === 'Uten Sjåfør Bærer');
        assert.deepEqual(uten.routes, []);
        assert.equal(uten.paperCount, '0');
        ['Testveien 1', 'Testveien 3', 'Testveien 5', 'Bakkestien 2'].forEach((addrName) => {
          const addr = data.addresses.find((a) => a.address === addrName);
          assert.equal(addr.route, 'M 10');
          assert.equal(addr.distributor, 'Berit Bærer');
          assert.equal(addr.driverName, 'Knut Sjåfør');
        });
      },
      checkSavedFile(saved) {
        assert.equal(saved.routes.some((r) => r.routeId === 'M 10'), true);
        assert.equal(saved.routes.some((r) => r.routeId === 'A 1' || r.routeId === 'A 2'), false);
        assert.deepEqual(saved.distributors.find((d) => d.name === 'Berit Bærer').routes, ['M 10']);
        assert.deepEqual(saved.distributors.find((d) => d.name === 'Uten Sjåfør Bærer').routes, []);
        assert.equal(saved.addresses.find((a) => a.address === 'Bakkestien 2').route, 'M 10');
      }
    });

    console.log('\n🎉 ALL ROUTES 9-STEP CRUD ROUND-TRIP TESTS PASSED!\n');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('❌ Routes CRUD round-trip test failed:', err);
  process.exit(1);
});

