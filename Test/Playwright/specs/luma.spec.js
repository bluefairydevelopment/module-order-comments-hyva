// @ts-check
const { test, expect } = require('@playwright/test');
const { configure, useTheme } = require('../lib/store');
const { CART, fillCart, fieldsOn, picture } = require('../lib/shopper');

test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(600_000);
    await useTheme(testInfo.project.name);
    configure();
});

test('1 a Luma cart has the fields of the base module and not these @M2MAP-887', async ({ page }, testInfo) => {
    await fillCart(page);
    await page.goto(CART);
    const { panel, text } = fieldsOn(page);
    await expect(text).toBeVisible();
    await expect(panel).toHaveCount(1);
    await expect(page.locator('#bluefairy-cart-order-comment')).toHaveCount(1);
    await expect(page.locator('.bluefairy-order-comment[x-data]')).toHaveCount(0);
    expect(await page.content()).not.toContain('blueFairyCartOrderComment');
    await picture(testInfo, 'luma-fields', panel);
});
