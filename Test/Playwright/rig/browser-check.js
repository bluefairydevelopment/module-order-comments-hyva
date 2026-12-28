#!/usr/bin/env node
// @ts-check
/*
 * browser-check.js <playwright> - start the Chromium of the Playwright package in this folder, show it a page and read
 * the page back. Prints "Playwright <version>, Chromium <version>". Exit status 0 only when all of it worked.
 */
'use strict';
const path = require('path');

(async () => {
    const folder = path.resolve(process.argv[2]);
    const { chromium, defineConfig } = require(path.join(folder, 'test'));
    if (typeof defineConfig !== 'function') {
        throw new Error('this Playwright has no test runner');
    }
    const browser = await chromium.launch({ timeout: 30_000 });
    try {
        const page = await browser.newPage();
        await page.setContent('<p>ready</p>');
        if ((await page.innerText('p')) !== 'ready') {
            throw new Error('the browser does not show a page');
        }
        const { version } = require(path.join(folder, 'package.json'));
        console.log(`Playwright ${version}, Chromium ${browser.version()}`);
    } finally {
        await browser.close();
    }
})().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
