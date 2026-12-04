const { chromium } = require('playwright');
const path = require('path');
const assert = require('node:assert/strict');
const { createTestServer } = require('../helpers/test_server.js');
const { setupNetworkMocks } = require('../helpers/network_mocks.js');
const { runCrudRoundtripCase } = require('../helpers/crud_roundtrip_harness.js');

(async () => {
  console.log('=== E2E UI: Deep Dive on All Modals (Dismissals, Guardrails & 9-Step CRUD Round-Trip) ===');
  const fixturePath = path.resolve(__dirname, '..', 'fixtures', 'test_source.json');
  const browser = await chromium.launch({ headless: true });

  try {
    // =========================================================================
    // PART A: MODAL DISMISSAL VECTORS, ANTI-STATE LEAKAGE, DROPDOWNS & CLOSE GUARD
    // =========================================================================
    console.log('\n--- Part A: Modal Dismissal Vectors, State Cleanup, Cancel & Close Guard ---');
    const server = await createTestServer({ customDataPath: fixturePath });
    const context = await browser.newContext();
    const page = await context.newPage();

    const errors = [];
    page.on('pageerror', (err) => {
      if (!err.message.includes('_leaflet_pos')) errors.push(err.message);
    });
    page.on('console', (msg) => {
      if (
        msg.type() === 'error' &&
        !msg.text().includes('404') &&
        !msg.text().includes('_leaflet_pos') &&
        !msg.text().includes('ERR_NAME_NOT_RESOLVED')
      ) {
        errors.push(msg.text());
      }
    });

    try {
      await setupNetworkMocks(page);
      await page.goto(server.url, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#tabs-nav');

      // 1. Dismissal vectors (Escape, Backdrop, X button, Cancel + no state leak)
      console.log('1. Testing Modal Dismissal Vectors (Escape, Backdrop, X, Cancel + Anti-State Leakage)...');
      await page.click('#tab-drivers');
      await page.waitForSelector('#add-driver');

      await page.click('#add-driver');
      await page.waitForSelector('#edit-modal:not([hidden])');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#edit-modal', { state: 'hidden' });

      await page.click('#add-driver');
      await page.waitForSelector('#edit-modal:not([hidden])');
      await page.click('#edit-modal .modal-backdrop', { position: { x: 10, y: 10 } });
      await page.waitForSelector('#edit-modal', { state: 'hidden' });

      await page.click('#add-driver');
      await page.waitForSelector('#edit-modal:not([hidden])');
      await page.click('#edit-modal-close');
      await page.waitForSelector('#edit-modal', { state: 'hidden' });

      // Trigger validation error -> Cancel -> Reopen -> Error must be cleared
      await page.click('#add-driver');
      await page.waitForSelector('#edit-modal:not([hidden])');
      await page.fill('#edit-modal-form input[data-field="name"]', '');
      await page.click('#edit-modal-save');
      await page.waitForTimeout(100);
      assert.ok(await page.$('.field-error-message:not([hidden])'), 'Validation error must appear');

      await page.click('#edit-modal-cancel');
      await page.waitForSelector('#edit-modal', { state: 'hidden' });

      await page.click('#add-driver');
      await page.waitForSelector('#edit-modal:not([hidden])');
      assert.equal(
        await page.$eval('.field-error-message', (el) => el.hidden),
        true,
        'Reopened modal must not leak previous validation errors'
      );
      await page.click('#edit-modal-cancel');
      await page.waitForSelector('#edit-modal', { state: 'hidden' });
      console.log('   ✓ Escape, Backdrop, X, Cancel & anti-state leakage verified.');

      // 2. Delete Modal transfer options + Cancel preserves record
      console.log('2. Testing Delete Modal transfer options & Cancel preservation...');
      await page.click('#tab-routes');
      await page.waitForSelector('#routes-body tr');
      await page.locator('#routes-body tr', { hasText: 'B 1' }).first().locator('select.row-action-select').selectOption('delete');
      await page.waitForSelector('#delete-modal:not([hidden])');
      assert.equal(await page.locator('#delete-modal-transfer-wrap').isVisible(), true);

      const transferOptions = await page.$$eval('#delete-modal-transfer option', (opts) =>
        opts.map((o) => o.textContent.trim())
      );
      assert.equal(transferOptions.includes('A 1'), true, 'Transfer list must include remaining routes');
      assert.equal(transferOptions.includes('B 1'), false, 'Transfer list must exclude route being deleted');

      await page.click('#delete-modal-cancel');
      await page.waitForSelector('#delete-modal', { state: 'hidden' });
      assert.equal(await page.locator('#routes-body tr', { hasText: 'B 1' }).count(), 1, 'Canceled delete must preserve B 1');
      console.log('   ✓ Delete modal transfer list & cancel preservation verified.');

      // 3. Close Guard modal
      console.log('3. Testing Close Guard Modal...');
      await page.evaluate(() => {
        document.getElementById('close-guard-modal').removeAttribute('hidden');
      });
      await page.waitForSelector('#close-guard-modal:not([hidden])');
      await page.click('#close-guard-continue');
      await page.waitForSelector('#close-guard-modal', { state: 'hidden' });
      console.log('   ✓ Close guard modal dismissed via "Continue work".');

      if (errors.length > 0) {
        throw new Error(`Part A console/page errors: ${JSON.stringify(errors)}`);
      }
    } finally {
      await context.close();
      await server.close();
    }

    // =========================================================================
    // PART B: FULL 9-STEP PERSISTENCE ROUND-TRIP ON MODAL CRUD WORKFLOWS
    // =========================================================================
    console.log('\n--- Part B: Modal CRUD Operations (Full 9-Step Save & Reload Round-Trip) ---');

    // B1. Edit Route Modal — Dynamic Dropdown Toggling + Note Update
    await runCrudRoundtripCase(browser, {
      name: 'Modal Deep Dive — Edit Route dynamic dropdown toggling & note persistence',
      async makeChange({ page, triggerRowAction }) {
        await triggerRowAction('routes', 'A 1', 'edit');
        await page.waitForSelector('#edit-modal:not([hidden])');

        const reqDistCheckbox = page.locator('#edit-modal-form input[data-field="requiresDistributor"]');
        const distControl = page.locator('#edit-modal-form select[data-field="distributor"]');
        const driverControl = page.locator('#edit-modal-form select[data-field="driver"]');

        // Checked initially -> Distributor visible, Driver hidden
        assert.equal(await distControl.isVisible(), true, 'Distributor dropdown visible when requiresDistributor checked');
        assert.equal(await driverControl.isVisible(), false, 'Driver dropdown hidden when requiresDistributor checked');

        // Uncheck -> Distributor hidden, Driver visible
        await reqDistCheckbox.uncheck();
        assert.equal(await distControl.isVisible(), false, 'Distributor dropdown hidden when unchecked');
        assert.equal(await driverControl.isVisible(), true, 'Driver dropdown visible when unchecked');

        // Recheck -> restore distributor visibility & update note
        await reqDistCheckbox.check();
        assert.equal(await distControl.isVisible(), true);
        assert.equal(await driverControl.isVisible(), false);

        await page.fill('#edit-modal-form input[data-field="notes"]', 'MODAL TEST NOTAT');
        await page.click('#edit-modal-save');
        await page.waitForSelector('#edit-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const row = await findTableRow('routes', 'A 1');
        assert.ok(row && row.text.includes('MODAL TEST NOTAT'), 'Updated route note must render');
        assert.equal(row.text.includes('Berit Bærer'), true);
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        assert.ok((await findTableRow('distributors', 'Berit Bærer')).cells[2].includes('A 1'));
        assert.equal((await readDashboard()).papersToOrder, 25);
      },
      checkChangedData(data) {
        const rt = data.routes.find((r) => r.routeId === 'A 1');
        assert.equal(rt.notes, 'MODAL TEST NOTAT');
        assert.equal(rt.requiresDistributor, true);
        assert.equal(rt.distributor, 'Berit Bærer');
      },
      checkRelatedData(data) {
        assert.deepEqual(data.distributors.find((d) => d.name === 'Berit Bærer').routes, ['A 1']);
      },
      checkSavedFile(saved) {
        assert.equal(saved.routes.find((r) => r.routeId === 'A 1').notes, 'MODAL TEST NOTAT');
      }
    });

    // B2. Batch Status Modal — Selection chip clears + inactive cascade persists
    await runCrudRoundtripCase(browser, {
      name: 'Modal Deep Dive — Batch Status modal clears selection chip & persists inactive status',
      async makeChange({ page, checkRowCheckbox }) {
        await checkRowCheckbox('routes', 'A 1');
        await checkRowCheckbox('routes', 'B 1');
        const chipBefore = await page.innerText('#selected-chip-routes');
        assert.equal(chipBefore.includes('2'), true, 'Selection chip must show 2 selected routes');

        await page.click('#batch-status-routes');
        await page.waitForSelector('#batch-status-modal:not([hidden])');
        await page.selectOption('#batch-status-select', 'inactive');
        await page.click('#batch-status-apply');
        await page.waitForSelector('#batch-status-modal', { state: 'hidden' });

        const chipAfter = await page.innerText('#selected-chip-routes');
        assert.equal(chipAfter.includes('0') || chipAfter.trim() === '', true, 'Batch selection chip must clear after apply');
      },
      async checkChangeUi({ findTableRow }) {
        assert.equal((await findTableRow('routes', 'A 1')).cells[7], '0');
        assert.equal((await findTableRow('routes', 'B 1')).cells[7], '0');
      },
      async checkRelatedUi({ readDashboard }) {
        // Both A 1 (Berit Bærer deactivated too) and B 1 are inactive; only A 2 (3 hh) + Knut extra (5) = 8 papers
        const dash = await readDashboard();
        assert.equal(dash.routesActive, 1);
        assert.equal(dash.routesInactive, 3);
        assert.equal(dash.householdsIncluded, 3); // Bakkestien 2 on A 2 only
        assert.equal(dash.extraPapersTotal, 5);   // Knut Sjåfør's 5 extra only (Berit became inactive with A 1)
        assert.equal(dash.papersToOrder, 8);
      },
      checkChangedData(data) {
        assert.equal(data.routes.find((r) => r.routeId === 'A 1').status, 'inactive');
        assert.equal(data.routes.find((r) => r.routeId === 'B 1').status, 'inactive');
      },
      checkRelatedData(data) {
        // Batch status on routes also cascades to owning distributor Berit Bærer
        assert.equal(data.distributors.find((d) => d.name === 'Berit Bærer').status, 'inactive');
        assert.equal(data.routes.find((r) => r.routeId === 'A 2').status, 'active');
      },
      checkSavedFile(saved) {
        assert.equal(saved.routes.find((r) => r.routeId === 'A 1').status, 'inactive');
        assert.equal(saved.routes.find((r) => r.routeId === 'B 1').status, 'inactive');
        assert.equal(saved.distributors.find((d) => d.name === 'Berit Bærer').status, 'inactive');
      }
    });

    // B3. Merge Routes Modal — Merge A 1 & A 2 into M 100
    await runCrudRoundtripCase(browser, {
      name: 'Modal Deep Dive — Merge Routes modal creates M 100 & persists consolidation',
      async makeChange({ page, checkRowCheckbox }) {
        await checkRowCheckbox('routes', 'A 1');
        await checkRowCheckbox('routes', 'A 2');
        assert.equal(await page.locator('#merge-routes-btn').isDisabled(), false);

        await page.click('#merge-routes-btn');
        await page.waitForSelector('#merge-routes-modal:not([hidden])');
        await page.fill('#merge-routes-fields input[data-field="routeId"]', 'M 100');
        await page.selectOption('#merge-routes-fields select[data-field="distributor"]', 'Berit Bærer');
        await page.click('#merge-routes-apply');
        await page.waitForSelector('#merge-routes-modal', { state: 'hidden' });
      },
      async checkChangeUi({ findTableRow }) {
        const merged = await findTableRow('routes', 'M 100');
        assert.ok(merged, 'Merged route M 100 must appear');
        assert.equal(merged.cells[5], '3');
        assert.equal(merged.cells[7], '7');
      },
      async checkRelatedUi({ findTableRow, readDashboard }) {
        assert.equal((await findTableRow('distributors', 'Berit Bærer')).cells[2], 'M 100');
        assert.equal((await findTableRow('addresses', 'Bakkestien 2')).cells[2].includes('M 100'), true);
        const dash = await readDashboard();
        assert.equal(dash.routesActive, 2);
        assert.equal(dash.papersToOrder, 24);
      },
      checkChangedData(data) {
        assert.ok(data.routes.find((r) => r.routeId === 'M 100'));
        assert.equal(data.routes.some((r) => r.routeId === 'A 1' || r.routeId === 'A 2'), false);
      },
      checkRelatedData(data) {
        assert.deepEqual(data.distributors.find((d) => d.name === 'Berit Bærer').routes, ['M 100']);
        assert.deepEqual(data.distributors.find((d) => d.name === 'Uten Sjåfør Bærer').routes, []);
        assert.equal(data.addresses.find((a) => a.address === 'Bakkestien 2').route, 'M 100');
      },
      checkSavedFile(saved) {
        assert.ok(saved.routes.find((r) => r.routeId === 'M 100'));
        assert.equal(saved.addresses.find((a) => a.address === 'Testveien 1').route, 'M 100');
      }
    });

    console.log('\n🎉 ALL MODALS DEEP DIVE & 9-STEP CRUD ROUND-TRIP TESTS PASSED!\n');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
