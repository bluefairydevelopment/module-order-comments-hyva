// @ts-check
const { test, expect } = require('@playwright/test');
const { configure, useTheme } = require('../lib/store');
const { CART, fillCart, fieldsOn, openCart, write, picture } = require('../lib/shopper');
const { makeFiles, openCheckout, goToPayment, placeOrder } = require('../lib/checkout');

test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(900_000);
    await useTheme(testInfo.project.name);
    configure();
    await makeFiles(browser);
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

/** The payment step of a guest with a cart of their own, and what is there of the comment fields. */
async function paymentStep(page) {
    await fillCart(page);
    await openCheckout(page);
    const { step } = await goToPayment(page);
    await expect(step.locator('.payment-method').first()).toBeVisible();
    return { step, fields: page.locator('#order_comment_dropdown, #order_comment_text') };
}

test('2 with Order Comments switched off, the checkout has no fields and sends no comment @M2MAP-1204', async ({
    page,
    browser
}, testInfo) => {
    const oneOption = { 'dropdown/values': JSON.stringify({ _1: { value: 'door', label: 'Leave at the door' } }) };
    const other = await browser.newPage();
    try {
        configure(oneOption);
        const on = await paymentStep(other);
        await expect(on.fields, 'switched on, both fields are there').toHaveCount(2);

        // The two fields keep their own Yes.
        configure({ ...oneOption, 'general/enabled': '0' });
        const off = await paymentStep(page);
        await expect(off.fields, 'switched off, no field is there').toHaveCount(0);
        await picture(testInfo, 'switched-off', off.step);
        const [request] = await Promise.all([
            page.waitForRequest((sent) => sent.method() === 'POST' && /\/payment-information$/.test(sent.url())),
            placeOrder(page)
        ]);
        expect(request.postData()).toContain('checkmo');
        expect(request.postData()).not.toContain('order_comment');
    } finally {
        configure();
        await other.close();
    }
});

test('3 a comment that starts with an empty line keeps it @M2MAP-1197', async ({ page }, testInfo) => {
    await fillCart(page);
    const fields = await openCart(page, testInfo.project.name);
    await write(fields, '\nRing');
    await expect(fields.saved).toBeVisible();
    const again = await openCart(page, testInfo.project.name);
    await expect(again.text, 'the empty line is still there').toHaveValue('\nRing');
    await picture(testInfo, 'empty-line', again.panel);
});
