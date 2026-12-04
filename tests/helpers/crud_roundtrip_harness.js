const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { createTestServer } = require('./test_server.js');
const { setupNetworkMocks } = require('./network_mocks.js');

const DEFAULT_FIXTURE_PATH = path.resolve(__dirname, '..', 'fixtures', 'test_source.json');

const LEGACY_ADDRESS_KEYS = ['status', 'street', 'houseNo', 'extraPapers', 'distributor', 'driverName'];
const DERIVED_DRIVER_KEYS = ['routeCount', 'paperCount', 'routes', 'distributorName'];
const DERIVED_DISTRIBUTOR_KEYS = ['paperCount'];
const DERIVED_ROUTE_KEYS = [
  'paperCount',
  'includedAddresses',
  'distributorCount',
  'distributorNames',
  'postnrs',
  'letterGroup',
  'driverNr'
];

/**
 * Reads the live in-app state persisted to IndexedDB by syncCurrentDataFromJson().
 */
async function readLiveSnapshot(page) {
  // Allow any pending IndexedDB readwrite transaction to complete before reading.
  await page.waitForTimeout(120);
  return page.evaluate(() => {
    return new Promise((resolve, reject) => {
      const req = window.indexedDB.open('menighetsbladet-local', 2);
      req.onerror = () => reject(new Error('Failed to open IndexedDB menighetsbladet-local'));
      req.onsuccess = (event) => {
        const db = event.target.result;
        const stores = ['drivers', 'distributors', 'routes', 'addresses'];
        const tx = db.transaction(stores, 'readonly');
        const out = {};
        let pending = stores.length;
        stores.forEach((storeName) => {
          const getReq = tx.objectStore(storeName).getAll();
          getReq.onerror = () => reject(new Error(`Failed reading IndexedDB store ${storeName}`));
          getReq.onsuccess = (e) => {
            out[storeName] = (e.target.result || []).map((row) => {
              const copy = {};
              Object.keys(row || {}).forEach((k) => {
                if (k !== '_id') copy[k] = row[k];
              });
              return copy;
            });
            pending -= 1;
            if (pending === 0) {
              db.close();
              resolve(out);
            }
          };
        });
      };
    });
  });
}

/**
 * Validates canonical schema invariants on the JSON written to disk via /api/save.
 */
function assertCanonicalSavedFile(savedJson) {
  assert.ok(savedJson && typeof savedJson === 'object', 'Saved file must be a JSON object');
  ['drivers', 'distributors', 'routes', 'addresses'].forEach((collection) => {
    assert.ok(Array.isArray(savedJson[collection]), `Saved file must contain array "${collection}"`);
    savedJson[collection].forEach((row, idx) => {
      Object.keys(row).forEach((key) => {
        assert.equal(
          key.startsWith('__'),
          false,
          `Saved ${collection}[${idx}] must not contain transient key "${key}"`
        );
      });
    });
  });

  savedJson.addresses.forEach((addr, idx) => {
    LEGACY_ADDRESS_KEYS.forEach((legacyKey) => {
      assert.equal(
        Object.prototype.hasOwnProperty.call(addr, legacyKey),
        false,
        `Saved addresses[${idx}] ("${addr.address}") must NOT contain legacy key "${legacyKey}"`
      );
    });
  });

  savedJson.drivers.forEach((drv, idx) => {
    DERIVED_DRIVER_KEYS.forEach((derivedKey) => {
      assert.equal(
        Object.prototype.hasOwnProperty.call(drv, derivedKey),
        false,
        `Saved drivers[${idx}] ("${drv.name}") must NOT persist derived key "${derivedKey}"`
      );
    });
  });

  savedJson.distributors.forEach((dist, idx) => {
    DERIVED_DISTRIBUTOR_KEYS.forEach((derivedKey) => {
      assert.equal(
        Object.prototype.hasOwnProperty.call(dist, derivedKey),
        false,
        `Saved distributors[${idx}] ("${dist.name}") must NOT persist derived key "${derivedKey}"`
      );
    });
  });

  savedJson.routes.forEach((rt, idx) => {
    DERIVED_ROUTE_KEYS.forEach((derivedKey) => {
      assert.equal(
        Object.prototype.hasOwnProperty.call(rt, derivedKey),
        false,
        `Saved routes[${idx}] ("${rt.routeId}") must NOT persist derived key "${derivedKey}"`
      );
    });
  });
}

/**
 * Builds ergonomic UI helpers bound to a Playwright Page.
 */
function createPageHelpers(page) {
  async function gotoTab(tabName) {
    await page.click(`#tab-${tabName}`);
    await page.waitForSelector(`#panel-${tabName}:not([hidden])`);
    if (tabName !== 'dashboard' && tabName !== 'map') {
      await page.waitForSelector(`#${tabName}-table`);
    }
  }

  async function readDashboard() {
    await gotoTab('dashboard');
    await page.waitForSelector('.dashboard-grid');
    return page.evaluate(() => {
      const num = (id) => {
        const el = document.getElementById(id);
        return el ? parseInt(el.textContent.trim(), 10) : NaN;
      };
      const noDriverRow = document.getElementById('dash-dist-no-driver-row');
      return {
        addrTotal: num('addr-total'),
        addrIncluded: num('addr-included'),
        addrExcluded: num('addr-excluded'),
        addrUnassigned: num('addr-unassigned'),
        householdsTotal: num('hh-total'),
        householdsIncluded: num('hh-included'),
        householdsExcluded: num('hh-excluded'),
        householdsUnassigned: num('hh-unassigned'),
        routesTotal: num('routes-total'),
        routesAssigned: num('routes-assigned'),
        routesUnassigned: num('routes-unassigned'),
        routesActive: num('routes-active'),
        routesInactive: num('routes-inactive'),
        extraPapersTotal: num('extra-papers'),
        papersToOrder: num('papers-to-order'),
        drvTotal: num('drv-total'),
        drvActive: num('drv-active'),
        drvInactive: num('drv-inactive'),
        distTotal: num('dist-total'),
        distActive: num('dist-active'),
        distInactive: num('dist-inactive'),
        distNoDriverVisible: noDriverRow ? !noDriverRow.hasAttribute('hidden') : false,
        distActiveNoDriver: noDriverRow && !noDriverRow.hasAttribute('hidden') ? num('dist-no-driver') : 0
      };
    });
  }

  async function getTableRows(tableName) {
    await gotoTab(tableName);
    await page.waitForTimeout(50);
    return page.evaluate((tbl) => {
      const tbody = document.getElementById(`${tbl}-body`);
      if (!tbody) return [];
      return Array.from(tbody.querySelectorAll('tr')).map((tr) => ({
        text: tr.innerText.trim(),
        classes: Array.from(tr.classList),
        cells: Array.from(tr.querySelectorAll('td')).map((td) => td.innerText.trim())
      }));
    }, tableName);
  }

  async function findTableRow(tableName, matchText) {
    const rows = await getTableRows(tableName);
    return rows.find((r) => r.cells.some((c) => c === matchText || c.includes(matchText))) || null;
  }

  async function triggerRowAction(tableName, matchText, action) {
    await gotoTab(tableName);
    const row = page.locator(`#${tableName}-body tr`, { hasText: matchText }).first();
    await row.waitFor({ state: 'visible' });
    await row.locator('select.row-action-select').selectOption(action);
  }

  async function checkRowCheckbox(tableName, matchText) {
    await gotoTab(tableName);
    const row = page.locator(`#${tableName}-body tr`, { hasText: matchText }).first();
    await row.waitFor({ state: 'visible' });
    await row.locator('input.row-select-checkbox').check();
  }

  async function waitForRenderCycle() {
    // renderAllTables() cascades across 6 nested requestAnimationFrame callbacks
    // (Dashboard -> Drivers -> Distributors -> Addresses -> Routes -> Map).
    await page.evaluate(() => {
      return new Promise((resolve) => {
        let remaining = 7;
        function tick() {
          remaining -= 1;
          if (remaining <= 0) resolve();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
    });
  }

  async function waitForAppLoaded() {
    await page.waitForSelector('#tabs-nav');
    await page.waitForFunction(() => {
      const el = document.getElementById('papers-to-order');
      return el && el.textContent.trim() !== '-' && el.textContent.trim() !== '';
    });
    await waitForRenderCycle();
  }

  return {
    page,
    gotoTab,
    readDashboard,
    getTableRows,
    findTableRow,
    triggerRowAction,
    checkRowCheckbox,
    waitForRenderCycle,
    waitForAppLoaded
  };
}

/**
 * Executes a single CRUD model test case enforcing the exact 9-step round-trip workflow:
 *   1. load file
 *   2. make change
 *   3. check ui
 *   4. check changed data
 *   5. check related data
 *   6. save to file
 *   7. reload from saved file
 *   8. check the change
 *   9. check all related
 */
async function runCrudRoundtripCase(browser, caseDef) {
  const fixturePath = caseDef.fixturePath || DEFAULT_FIXTURE_PATH;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-crud-'));
  const workingFilePath = path.join(tempDir, 'source.json');
  fs.copyFileSync(fixturePath, workingFilePath);

  let saveCount = 0;
  const server = await createTestServer({
    customDataPath: workingFilePath,
    persistToCustomDataPath: true,
    onSave: () => {
      saveCount += 1;
    }
  });

  const errors = [];
  const attachErrorListeners = (p, sessionLabel) => {
    p.on('pageerror', (err) => {
      if (!err.message.includes('_leaflet_pos')) {
        errors.push(`[${sessionLabel} pageerror] ${err.message}`);
      }
    });
    p.on('console', (msg) => {
      if (
        msg.type() === 'error' &&
        !msg.text().includes('404') &&
        !msg.text().includes('_leaflet_pos') &&
        !msg.text().includes('ERR_NAME_NOT_RESOLVED')
      ) {
        errors.push(`[${sessionLabel} console.error] ${msg.text()}`);
      }
    });
  };

  let context1 = null;
  let context2 = null;

  console.log(`\n▶ CRUD Round-Trip: ${caseDef.name}`);
  try {
    // ------------------------------------------------------------------
    // 1. LOAD FILE
    // ------------------------------------------------------------------
    context1 = await browser.newContext();
    const page1 = await context1.newPage();
    attachErrorListeners(page1, 'initial');
    await setupNetworkMocks(page1);
    const ctx1 = createPageHelpers(page1);

    await page1.goto(server.url, { waitUntil: 'domcontentloaded' });
    await ctx1.waitForAppLoaded();
    const saveBtnHiddenInitially = await page1.locator('#save-changes').isHidden();
    assert.equal(saveBtnHiddenInitially, true, '[Step 1] Save button must be hidden on clean load');
    console.log('   [1/9] Loaded working file into clean browser session');

    // ------------------------------------------------------------------
    // 2. MAKE CHANGE
    // ------------------------------------------------------------------
    await caseDef.makeChange(ctx1);
    await ctx1.waitForRenderCycle();
    console.log('   [2/9] Applied CRUD change via UI modal');

    // ------------------------------------------------------------------
    // 3. CHECK UI
    // ------------------------------------------------------------------
    const saveBtnVisibleAfterChange = await page1.locator('#save-changes').isVisible();
    assert.equal(saveBtnVisibleAfterChange, true, '[Step 3] Save button must appear after CRUD mutation');
    await caseDef.checkChangeUi(ctx1, { phase: 'beforeSave' });
    await caseDef.checkRelatedUi(ctx1, { phase: 'beforeSave' });
    console.log('   [3/9] Verified changed & related UI immediately after mutation');

    // ------------------------------------------------------------------
    // 4. CHECK CHANGED DATA (live state)
    // ------------------------------------------------------------------
    const liveBeforeSave = await readLiveSnapshot(page1);
    await caseDef.checkChangedData(liveBeforeSave, { phase: 'beforeSave', source: 'live' });
    console.log('   [4/9] Verified changed data in live application state');

    // ------------------------------------------------------------------
    // 5. CHECK RELATED DATA (live state)
    // ------------------------------------------------------------------
    await caseDef.checkRelatedData(liveBeforeSave, { phase: 'beforeSave', source: 'live' });
    console.log('   [5/9] Verified related data in live application state');

    // ------------------------------------------------------------------
    // 6. SAVE TO FILE
    // ------------------------------------------------------------------
    const saveResponsePromise = page1.waitForResponse(
      (resp) => resp.url().endsWith('/api/save') && resp.request().method() === 'POST'
    );
    await page1.click('#save-changes');
    const saveResponse = await saveResponsePromise;
    assert.equal(saveResponse.status(), 200, '[Step 6] POST /api/save must return HTTP 200');
    await page1.waitForSelector('#save-changes', { state: 'hidden' });
    assert.equal(saveCount, 1, '[Step 6] Exactly one /api/save call should have persisted to file');

    const savedJson = JSON.parse(fs.readFileSync(workingFilePath, 'utf8'));
    assertCanonicalSavedFile(savedJson);
    if (caseDef.checkSavedFile) {
      await caseDef.checkSavedFile(savedJson);
    }
    console.log('   [6/9] Saved to disk via /api/save & verified canonical JSON schema');

    // Close first context completely so reload cannot read stale memory/IndexedDB/localStorage
    await context1.close();
    context1 = null;

    // ------------------------------------------------------------------
    // 7. RELOAD FROM SAVED FILE
    // ------------------------------------------------------------------
    context2 = await browser.newContext();
    const page2 = await context2.newPage();
    attachErrorListeners(page2, 'reloaded');
    await setupNetworkMocks(page2);
    const ctx2 = createPageHelpers(page2);

    await page2.goto(server.url, { waitUntil: 'domcontentloaded' });
    await ctx2.waitForAppLoaded();
    const saveBtnHiddenAfterReload = await page2.locator('#save-changes').isHidden();
    assert.equal(saveBtnHiddenAfterReload, true, '[Step 7] Save button must be hidden after clean reload');
    console.log('   [7/9] Reloaded from saved JSON file in a brand-new browser context');

    // ------------------------------------------------------------------
    // 8. CHECK THE CHANGE (reloaded UI + reloaded live state + saved file)
    // ------------------------------------------------------------------
    const liveAfterReload = await readLiveSnapshot(page2);
    await caseDef.checkChangeUi(ctx2, { phase: 'afterReload' });
    await caseDef.checkChangedData(liveAfterReload, {
      phase: 'afterReload',
      source: 'reloaded',
      savedFile: savedJson
    });
    console.log('   [8/9] Verified persisted change after reload (UI + data)');

    // ------------------------------------------------------------------
    // 9. CHECK ALL RELATED (reloaded related UI + reloaded related data + dashboard)
    // ------------------------------------------------------------------
    await caseDef.checkRelatedUi(ctx2, { phase: 'afterReload' });
    await caseDef.checkRelatedData(liveAfterReload, {
      phase: 'afterReload',
      source: 'reloaded',
      savedFile: savedJson
    });
    console.log('   [9/9] Verified all related entities & dashboard metrics after reload');

    if (errors.length > 0) {
      throw new Error(`Browser console/page errors detected:\n${errors.join('\n')}`);
    }
    console.log(`   ✔ PASSED: ${caseDef.name}`);
  } finally {
    if (context1) await context1.close().catch(() => {});
    if (context2) await context2.close().catch(() => {});
    await server.close().catch(() => {});
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

module.exports = {
  runCrudRoundtripCase,
  assertCanonicalSavedFile,
  readLiveSnapshot,
  DEFAULT_FIXTURE_PATH
};
