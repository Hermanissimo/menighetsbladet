const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { runCrudRoundtripCase } = require('../helpers/crud_roundtrip_harness.js');

(async () => {
  console.log('=== E2E CRUD Round-Trip: ADDRESSES (9-step Load -> Mutate -> Verify -> Save -> Reload -> Verify) ===');
  const browser = await chromium.launch({ headless: true });

  try {
    // =========================================================================
    // 1. CREATE ADDRESS
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Addresses — CREATE address on route A 1 (propagates to route, distributor, driver, dashboard)',
      async makeChange({ page, gotoTab }) {
        await gotoTab('addresses');
        await page.click('#add-address');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.fill('#edit-modal-form input[data-field="address"]', 'Nyveien 12');
        await page.selectOption('#edit-modal-form select[data-field="route"]', 'A 1');
        await page.fill('#edit-modal-form input[data-field="numberOfHouseholds"]', '5');
        await page.fill('#edit-modal-form input[data-field="numberOfExcludedHouseholds"]', '1');
        await page.fill('#edit-modal-form input[data-field="postnr"]', '1150');
        await page.fill('#edit-modal-form input[data-field="note"]', 'Ny blokk');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('addresses', 'Nyveien 12');
        assert.ok(row, 'New address must appear in addresses table');
        assert.equal(row.cells[2].includes('A 1'), true);
        assert.equal(row.cells[3].includes('Berit Bærer'), true);
        assert.equal(row.cells[4], '5');
        assert.equal(row.cells[5], '1');
        assert.equal(row.cells[6], '1150');
        assert.equal(row.cells[7], 'Ny blokk');
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Route A 1 gains +1 included address, +4 papers (5 -> 9)
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1);
        assert.equal(routeA1.cells[5], '3');
        assert.equal(routeA1.cells[7], '9');

        // Distributor Berit Bærer gains +4 papers (7 -> 11)
        const beritRow = await findTableRow('distributors', 'Berit Bærer');
        assert.ok(beritRow);
        assert.equal(beritRow.cells[9], '11');

        // Driver Knut Sjåfør gains +4 papers (20 -> 24)
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[8], '24');

        // Dashboard
        const dash = await readDashboard();
        assert.equal(dash.addrTotal, 8);
        assert.equal(dash.addrIncluded, 5);
        assert.equal(dash.householdsIncluded, 19); // 15 + 4
        assert.equal(dash.householdsExcluded, 6);  // 5 + 1
        assert.equal(dash.papersToOrder, 29);      // 25 + 4
      },
      checkChangedData(data) {
        const addr = data.addresses.find((a) => a.address === 'Nyveien 12');
        assert.ok(addr);
        assert.equal(addr.route, 'A 1');
        assert.equal(addr.distributor, 'Berit Bærer');
        assert.equal(addr.driverName, 'Knut Sjåfør');
        assert.equal(addr.numberOfHouseholds, 5);
        assert.equal(addr.numberOfExcludedHouseholds, 1);
        assert.equal(addr.postnr, '1150');
        assert.equal(addr.note, 'Ny blokk');
      },
      checkRelatedData(data) {
        assert.equal(data.addresses.length, 8);
        assert.equal(data.routes.find((r) => r.routeId === 'A 1').paperCount, '9');
        assert.equal(data.distributors.find((d) => d.name === 'Berit Bærer').paperCount, '11');
        assert.equal(data.drivers.find((d) => d.name === 'Knut Sjåfør').paperCount, '24');
      },
      checkSavedFile(saved) {
        const addr = saved.addresses.find((a) => a.address === 'Nyveien 12');
        assert.ok(addr);
        assert.equal(addr.route, 'A 1');
        assert.equal(addr.numberOfHouseholds, 5);
        assert.equal(addr.numberOfExcludedHouseholds, 1);
        assert.equal(addr.note, 'Ny blokk');
      }
    });

    // =========================================================================
    // 2. UPDATE ADDRESS (Reassign route A 1 -> B 1 + Update households/exclusions/note)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Addresses — UPDATE reassign route A 1 -> B 1 & change households/exclusions',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('addresses', 'Testveien 1', 'edit');
        await page.waitForSelector('#edit-modal:not([hidden])');
        await page.selectOption('#edit-modal-form select[data-field="route"]', 'B 1');
        await page.fill('#edit-modal-form input[data-field="numberOfHouseholds"]', '6');
        await page.fill('#edit-modal-form input[data-field="numberOfExcludedHouseholds"]', '2');
        await page.fill('#edit-modal-form input[data-field="note"]', 'Flyttet til B 1');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('addresses', 'Testveien 1');
        assert.ok(row);
        assert.equal(row.cells[2].includes('B 1'), true);
        assert.equal(row.cells[3], ''); // B 1 is direct driver route -> no distributor
        assert.equal(row.cells[4], '6');
        assert.equal(row.cells[5], '2');
        assert.equal(row.cells[7], 'Flyttet til B 1');
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Route A 1 drops by 1 address & 1 paper (2 -> 1 includedAddresses, 5 -> 4 papers)
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1);
        assert.equal(routeA1.cells[5], '1');
        assert.equal(routeA1.cells[7], '4');

        // Route B 1 gains +1 address & +4 papers (1 -> 2 includedAddresses, 10 -> 14 papers)
        const routeB1 = await findTableRow('routes', 'B 1');
        assert.ok(routeB1);
        assert.equal(routeB1.cells[5], '2');
        assert.equal(routeB1.cells[7], '14');

        // Berit Bærer drops by 1 paper (7 -> 6)
        const beritRow = await findTableRow('distributors', 'Berit Bærer');
        assert.ok(beritRow);
        assert.equal(beritRow.cells[9], '6');

        // Knut Sjåfør net +3 papers (20 - 1 + 4 = 23)
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[8], '23');

        // Dashboard
        const dash = await readDashboard();
        assert.equal(dash.householdsIncluded, 18); // 15 - 1 + 4
        assert.equal(dash.householdsExcluded, 7);  // 5 + 2
        assert.equal(dash.papersToOrder, 28);      // 25 + 3
      },
      checkChangedData(data) {
        const addr = data.addresses.find((a) => a.address === 'Testveien 1');
        assert.equal(addr.route, 'B 1');
        assert.equal(addr.distributor, '');
        assert.equal(addr.driverName, 'Knut Sjåfør');
        assert.equal(addr.numberOfHouseholds, 6);
        assert.equal(addr.numberOfExcludedHouseholds, 2);
        assert.equal(addr.note, 'Flyttet til B 1');
      },
      checkRelatedData(data) {
        assert.equal(data.routes.find((r) => r.routeId === 'A 1').paperCount, '4');
        assert.equal(data.routes.find((r) => r.routeId === 'B 1').paperCount, '14');
        assert.equal(data.distributors.find((d) => d.name === 'Berit Bærer').paperCount, '6');
        assert.equal(data.drivers.find((d) => d.name === 'Knut Sjåfør').paperCount, '23');
      },
      checkSavedFile(saved) {
        const addr = saved.addresses.find((a) => a.address === 'Testveien 1');
        assert.equal(addr.route, 'B 1');
        assert.equal(addr.numberOfHouseholds, 6);
        assert.equal(addr.numberOfExcludedHouseholds, 2);
      }
    });

    // =========================================================================
    // 3. DELETE ADDRESS (Single delete Langgata 10)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Addresses — DELETE single address Langgata 10 (decrements route, driver & dashboard)',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('addresses', 'Langgata 10', 'delete');
        await page.waitForSelector('#delete-modal:not([hidden])');
        await page.click('#delete-modal-confirm');
        await page.waitForSelector('#delete-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal(await findTableRow('addresses', 'Langgata 10'), null, 'Deleted address must not appear in table');
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Route B 1 drops to 0 included addresses, paperCount = 2 (its extraPapers only)
        const routeB1 = await findTableRow('routes', 'B 1');
        assert.ok(routeB1);
        assert.equal(routeB1.cells[5], '0');
        assert.equal(routeB1.cells[7], '2');

        // Driver Knut Sjåfør drops by 8 papers (20 -> 12)
        const knutRow = await findTableRow('drivers', 'Knut Sjåfør');
        assert.ok(knutRow);
        assert.equal(knutRow.cells[8], '12');

        // Dashboard
        const dash = await readDashboard();
        assert.equal(dash.addrTotal, 6);
        assert.equal(dash.addrIncluded, 3);
        assert.equal(dash.householdsIncluded, 7); // 15 - 8
        assert.equal(dash.householdsExcluded, 3); // 5 - 2
        assert.equal(dash.papersToOrder, 17);     // 25 - 8
      },
      checkChangedData(data) {
        assert.equal(data.addresses.length, 6);
        assert.equal(data.addresses.some((a) => a.address === 'Langgata 10'), false);
      },
      checkRelatedData(data) {
        const rtB1 = data.routes.find((r) => r.routeId === 'B 1');
        assert.equal(rtB1.includedAddresses, 0);
        assert.equal(rtB1.paperCount, '2');
        assert.equal(data.drivers.find((d) => d.name === 'Knut Sjåfør').paperCount, '12');
      },
      checkSavedFile(saved) {
        assert.equal(saved.addresses.length, 6);
        assert.equal(saved.addresses.some((a) => a.address === 'Langgata 10'), false);
      }
    });

    // =========================================================================
    // 4. BATCH ROUTE ON ADDRESSES (Reassign Villaveien 7 + Bakkestien 2 -> A 1)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Addresses — BATCH ROUTE reassign Villaveien 7 (unassigned) & Bakkestien 2 (A 2) to A 1',
      async makeChange({ page, checkRowCheckbox }) {
        await checkRowCheckbox('addresses', 'Villaveien 7');
        await checkRowCheckbox('addresses', 'Bakkestien 2');
        await page.click('#batch-route-addresses');
        await page.waitForSelector('#batch-route-modal:not([hidden])');
        await page.selectOption('#batch-route-select', 'A 1');
        await page.click('#batch-route-apply');
        await page.waitForSelector('#batch-route-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const vv7 = await findTableRow('addresses', 'Villaveien 7');
        assert.ok(vv7 && vv7.cells[2].includes('A 1') && vv7.cells[3].includes('Berit Bærer'));
        const bk2 = await findTableRow('addresses', 'Bakkestien 2');
        assert.ok(bk2 && bk2.cells[2].includes('A 1') && bk2.cells[3].includes('Berit Bærer'));
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Route A 1 gains +2 addresses, +4 papers (5 -> 9)
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1);
        assert.equal(routeA1.cells[5], '4');
        assert.equal(routeA1.cells[7], '9');

        // Route A 2 drops to 0 addresses, 0 papers
        const routeA2 = await findTableRow('routes', 'A 2');
        assert.ok(routeA2);
        assert.equal(routeA2.cells[5], '0');
        assert.equal(routeA2.cells[7], '0');

        // Berit Bærer grows 7 -> 11; Uten Sjåfør Bærer drops 3 -> 0
        assert.equal((await findTableRow('distributors', 'Berit Bærer')).cells[9], '11');
        assert.equal((await findTableRow('distributors', 'Uten Sjåfør Bærer')).cells[9], '0');

        // Knut Sjåfør grows 20 -> 24
        assert.equal((await findTableRow('drivers', 'Knut Sjåfør')).cells[8], '24');

        // Dashboard: unassigned drops to 0, included households grows +1 (Villaveien 7)
        const dash = await readDashboard();
        assert.equal(dash.addrUnassigned, 0);
        assert.equal(dash.householdsUnassigned, 0);
        assert.equal(dash.addrIncluded, 5);
        assert.equal(dash.householdsIncluded, 16); // 15 + 1
        assert.equal(dash.papersToOrder, 26);      // 25 + 1
      },
      checkChangedData(data) {
        ['Villaveien 7', 'Bakkestien 2'].forEach((name) => {
          const addr = data.addresses.find((a) => a.address === name);
          assert.equal(addr.route, 'A 1');
          assert.equal(addr.distributor, 'Berit Bærer');
          assert.equal(addr.driverName, 'Knut Sjåfør');
        });
      },
      checkRelatedData(data) {
        assert.equal(data.routes.find((r) => r.routeId === 'A 1').paperCount, '9');
        assert.equal(data.routes.find((r) => r.routeId === 'A 2').paperCount, '0');
        assert.equal(data.distributors.find((d) => d.name === 'Berit Bærer').paperCount, '11');
        assert.equal(data.distributors.find((d) => d.name === 'Uten Sjåfør Bærer').paperCount, '0');
        assert.equal(data.drivers.find((d) => d.name === 'Knut Sjåfør').paperCount, '24');
      },
      checkSavedFile(saved) {
        assert.equal(saved.addresses.find((a) => a.address === 'Villaveien 7').route, 'A 1');
        assert.equal(saved.addresses.find((a) => a.address === 'Bakkestien 2').route, 'A 1');
      }
    });

    // =========================================================================
    // 5. BATCH DELETE ON ADDRESSES (Delete Testveien 1 + Villaveien 7)
    // =========================================================================
    await runCrudRoundtripCase(browser, {
      name: 'Addresses — BATCH DELETE Testveien 1 & Villaveien 7',
      async makeChange({ page, checkRowCheckbox }) {
        await checkRowCheckbox('addresses', 'Testveien 1');
        await checkRowCheckbox('addresses', 'Villaveien 7');
        await page.click('#batch-delete-addresses');
        await page.waitForSelector('#delete-modal:not([hidden])');
        await page.click('#delete-modal-confirm');
        await page.waitForSelector('#delete-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal(await findTableRow('addresses', 'Testveien 1'), null);
        assert.equal(await findTableRow('addresses', 'Villaveien 7'), null);
        assert.ok(await findTableRow('addresses', 'Testveien 3'), 'Unselected sibling address must remain');
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        // Route A 1 loses Testveien 1 (2 -> 1 includedAddresses, 5 -> 4 papers)
        const routeA1 = await findTableRow('routes', 'A 1');
        assert.ok(routeA1);
        assert.equal(routeA1.cells[5], '1');
        assert.equal(routeA1.cells[7], '4');

        // Berit Bærer drops 7 -> 6; Knut Sjåfør drops 20 -> 19
        assert.equal((await findTableRow('distributors', 'Berit Bærer')).cells[9], '6');
        assert.equal((await findTableRow('drivers', 'Knut Sjåfør')).cells[8], '19');

        // Dashboard
        const dash = await readDashboard();
        assert.equal(dash.addrTotal, 5);
        assert.equal(dash.addrIncluded, 3);
        assert.equal(dash.addrUnassigned, 0);
        assert.equal(dash.householdsIncluded, 14); // 15 - 1
        assert.equal(dash.householdsUnassigned, 0);
        assert.equal(dash.papersToOrder, 24);      // 25 - 1
      },
      checkChangedData(data) {
        assert.equal(data.addresses.length, 5);
        assert.equal(data.addresses.some((a) => a.address === 'Testveien 1'), false);
        assert.equal(data.addresses.some((a) => a.address === 'Villaveien 7'), false);
      },
      checkRelatedData(data) {
        assert.equal(data.routes.find((r) => r.routeId === 'A 1').paperCount, '4');
        assert.equal(data.distributors.find((d) => d.name === 'Berit Bærer').paperCount, '6');
        assert.equal(data.drivers.find((d) => d.name === 'Knut Sjåfør').paperCount, '19');
      },
      checkSavedFile(saved) {
        assert.equal(saved.addresses.length, 5);
        assert.equal(saved.addresses.some((a) => a.address === 'Testveien 1' || a.address === 'Villaveien 7'), false);
      }
    });

    console.log('\n🎉 ALL ADDRESSES 9-STEP CRUD ROUND-TRIP TESTS PASSED!\n');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('❌ Addresses CRUD round-trip test failed:', err);
  process.exit(1);
});

