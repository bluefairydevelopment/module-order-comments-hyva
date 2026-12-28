// @ts-check
const { test, expect } = require('@playwright/test');
const { configure, useTheme } = require('../lib/store');
const {
    CART,
    STAND_IN,
    watch,
    expectClean,
    fillCart,
    openFields,
    expectValues,
    pick,
    typeAndSee,
    picture
} = require('../lib/shopper');

/*
 * The checkout fields on a page of their own (rig/stand-in), which is not Hyvä Checkout. It shows that the fields work
 * under both policies and what they add to a payment when the event is sent. It does not show that Hyvä Checkout sends
 * that event, or what the fields do inside it.
 */

const TEXT = 'Ring twice, please.';
const DOOR = { option: 'door', label: 'Leave at the door' };

test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(600_000);
    await useTheme(testInfo.project.name);
    configure();
});

/** The checkout fields of a shopper who has left a comment on the cart page. */
async function checkoutFields(page, testInfo) {
    const theme = testInfo.project.name;
    await fillCart(page);
    const cart = await openFields(page, theme, CART);
    await pick(cart, DOOR.label);
    await expect(cart.saved).toBeVisible();
    await typeAndSee(cart, TEXT);
    return openFields(page, theme, STAND_IN);
}

/** Send the event, and return the payment with what the fields added to it. */
const pay = (page) =>
    page.evaluate(() => {
        const paymentMethod = /** @type {any} */ ({ method: 'checkmo' });
        window.dispatchEvent(new CustomEvent('checkout:payment:before-submit', { detail: { paymentMethod } }));
        return paymentMethod;
    });

test('1 the checkout fields show the comment of the cart and count along @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await checkoutFields(page, testInfo);
    await expectValues(fields, { ...DOOR, text: TEXT });
    await expect(fields.counter).toHaveText(`${120 - TEXT.length} characters remaining`);

    await fields.text.fill('');
    await expect(fields.counter).toHaveText('120 characters remaining');
    await fields.text.pressSequentially('Ring once.');
    await expect(fields.counter).toHaveText('110 characters remaining');
    await picture(testInfo, 'checkout-fields', fields.panel);
    await expectClean(page, problems);
});

test('2 the payment gets what is in the fields @M2MAP-887', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await checkoutFields(page, testInfo);
    await fields.option.selectOption({ label: 'Leave with a neighbour' });
    await fields.text.fill('Ring once.');

    const payment = await pay(page);
    expect(payment.method).toBe('checkmo');
    expect(payment.extension_attributes).toMatchObject({
        order_comment_dropdown: 'neighbour',
        order_comment_text: 'Ring once.'
    });
    await picture(testInfo, 'paid-with', fields.panel);
    await expectClean(page, problems);
});

test('3 a cleared field is sent, and one the shopper left alone is not @M2MAP-1197', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await checkoutFields(page, testInfo);
    await fields.text.fill('');

    const { extension_attributes: sent } = await pay(page);
    expect(sent, 'only the changed field is sent').not.toHaveProperty('order_comment_dropdown');
    expect(sent).toHaveProperty('order_comment_text', '');
    await picture(testInfo, 'paid-without', fields.panel);
    await expectClean(page, problems);
});
