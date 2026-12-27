// @ts-check
const { test, expect } = require('@playwright/test');
const { configure, isStrict, useTheme } = require('../lib/store');
const { CART, watch, fillCart, fieldsOn, picture } = require('../lib/shopper');

test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(600_000);
    await useTheme(testInfo.project.name);
    configure();
});

/* The other steps say that nothing was wrong on the page. This one shows that they would have heard of it. */
test('1 a planted script is refused or heard, and a planted error is heard @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    await fillCart(page);
    await page.goto(CART);
    await page.waitForLoadState('networkidle');

    await page.evaluate(() => {
        const script = document.createElement('script');
        script.textContent = "window.planted = true; console.error('from the planted script');";
        document.head.append(script);
        setTimeout(() => {
            throw new Error('planted error');
        });
    });
    const heard = () => problems.join('\n');
    await expect.poll(heard).toContain('page error: Error: planted error');
    if (isStrict(testInfo.project.name)) {
        await expect.poll(heard).toMatch(/policy violation: script-src\S* inline enforce/);
    } else {
        await expect.poll(heard).toContain('console: from the planted script');
    }
    expect(await page.evaluate(() => Boolean(window['planted']))).toBe(!isStrict(testInfo.project.name));
    await picture(testInfo, 'the-panel', fieldsOn(page).panel);
});
