// @ts-check
const path = require('path');
const { defineConfig } = require('@playwright/test');

/*
 * The walkthrough of the order comments on a Hyvä store (README.md), started by rig/walk.sh. There is no default
 * store: without the file rig/box.sh writes for a run, nothing starts.
 */
for (const name of ['UAT_RIG', 'E2E_RUN_DIR', 'UAT_THEMES']) {
    if (!process.env[name]) {
        throw new Error(`${name} is not set. Start the walkthrough with rig/walk.sh (README.md).`);
    }
}
const { info, THEMES, CACHED } = require('./lib/store');
const runDir = path.resolve(String(process.env.E2E_RUN_DIR));

const themes = String(process.env.UAT_THEMES).split(',');
const projects = themes.map((name) => {
    if (!THEMES[name]) {
        throw new Error(`Unknown theme ${name}`);
    }
    if (name === 'luma') {
        return { name, testMatch: /(luma|order)\.spec\.js$/ };
    }
    // The orders are placed once in each policy, and not again with the caches on.
    const hasOrders = !name.endsWith(CACHED) && process.env.UAT_ORDERS !== '0';
    return { name, testIgnore: hasOrders ? /luma\.spec\.js$/ : /(luma|order)\.spec\.js$/ };
});

module.exports = defineConfig({
    testDir: './specs',
    globalSetup: require.resolve('./rig/can-buy'),
    // Past this many the rest says nothing new, and others wait for the rig. A break has to fail in many.
    maxFailures: process.env.UAT_BREAK === '-' ? 3 : 0,
    outputDir: path.join(runDir, 'test-results'),
    forbidOnly: true,
    // One theme after the other: they share one store, and the first test of each sets its theme.
    workers: 1,
    fullyParallel: false,
    retries: 0,
    timeout: 300_000,
    expect: { timeout: 30_000 },
    // The HTML reporter empties its folder when the run ends, so the JSON file is written after it.
    reporter: [
        ['list'],
        ['html', { outputFolder: path.join(runDir, 'report'), open: 'never' }],
        ['json', { outputFile: path.join(runDir, 'report', 'results.json') }]
    ],
    use: {
        baseURL: info.base,
        browserName: 'chromium',
        viewport: { width: 1280, height: 1000 },
        screenshot: 'on',
        trace: 'retain-on-failure',
        actionTimeout: 60_000,
        navigationTimeout: 180_000
    },
    projects
});
