// @ts-check
const { test, expect } = require('@playwright/test');
const { configure, useTheme, commentOfOrder, holdSaves } = require('../lib/store');
const {
    SAVE,
    watch,
    expectClean,
    fillCart,
    noteLeaving,
    expectSentOnLeaving,
    openCart,
    write,
    pick,
    picture
} = require('../lib/shopper');
const { makeFiles, openCheckout, textItCameWith, goToPayment, placeOrder } = require('../lib/checkout');

/*
 * What the shopper is told is what the store has, and what they entered is on the order. In Luma and in Hyvä: the cart
 * page is that of the theme, and the checkout is Luma's in both.
 */

const TEXT = 'Ring twice, please.';
const DOOR = 'Leave at the door';
/** "Proceed to Checkout" on the cart page, in Luma and in Hyvä. */
const PROCEED = '#checkout-link-button, button[data-role="proceed-to-checkout"]';

test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(900_000);
    await useTheme(testInfo.project.name);
    configure();
    await makeFiles(browser);
});

/** A cart with the product in it, and the comment fields of its page. */
async function cartOf(page, testInfo) {
    await fillCart(page);
    return openCart(page, testInfo.project.name);
}

/** Luma has Magento's own policy, which reports what it does not refuse as an error. */
const cartIsClean = async (page, testInfo, problems) => {
    if (testInfo.project.name !== 'luma') {
        await expectClean(page, problems);
    }
};

test('1 a text the store cut is shown as the store has it, with a message @M2MAP-1197', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    await write(fields, 'Deliver <before 5pm');
    await expect(fields.cut, 'the shopper is told that a part was not kept').toBeVisible();
    await expect(fields.cut, 'and of which field').toHaveText(/^Order instructions: Saved, but/);
    await expect(fields.saved).toBeHidden();
    await expect(fields.text).toHaveValue('Deliver ');
    await expect(fields.counter).toHaveText('112 characters remaining');
    await picture(testInfo, 'text-was-cut', fields.panel, fields.cut);

    const again = await openCart(page, testInfo.project.name);
    await expect(again.text).toHaveValue('Deliver ');
    await expect(again.cut).toBeHidden();
    await write(again, 'I <3 you');
    await expect(again.saved, 'a "<" that starts no tag is kept').toBeVisible();
    await expect(again.text).toHaveValue('I <3 you');
    await cartIsClean(page, testInfo, problems);
});

test('2 an option the merchant has just removed is not shown as picked @M2MAP-1197', async ({ page }, testInfo) => {
    const problems = await watch(page);
    const fields = await cartOf(page, testInfo);
    try {
        const left = { _2: { value: 'neighbour', label: 'Leave with a neighbour' } };
        configure({ 'dropdown/values': JSON.stringify(left) });
        await pick(fields, DOOR);
        await expect(fields.cut, 'the shopper is told that a part was not kept').toBeVisible();
        await expect(fields.cut, 'and of which field').toHaveText(/^Delivery preference: Saved, but/);
        await expect(fields.saved).toBeHidden();
        await expect(fields.option).toHaveValue('');
        await picture(testInfo, 'option-was-removed', fields.panel, fields.cut);
        await cartIsClean(page, testInfo, problems);
    } finally {
        configure();
    }
});

test('3 a comment that is saved after the checkout was opened is on the order @M2MAP-1197', async ({
    page: cart
}, testInfo) => {
    const fields = await cartOf(cart, testInfo);
    // In another tab, which the cart page hands nothing to: this checkout knows only what the store has.
    const page = await cart.context().newPage();
    const saves = holdSaves();
    try {
        await write(fields, TEXT);
        await expect.poll(saves.come, { message: 'the store has the save, and keeps it waiting' }).toBeGreaterThan(0);
        await openCheckout(page);
        expect(await textItCameWith(page), 'the checkout was made before the comment was saved').toBe('');
        expect(saves.ended(), 'no save has ended yet').toBe(0);
    } finally {
        saves.letGo();
    }
    await expect.poll(() => saves.come() - saves.ended(), { message: 'every save has ended' }).toBe(0);

    await goToPayment(page);
    const { thanks, number } = await placeOrder(page);
    expect(commentOfOrder({ number }), 'the order has the comment').toEqual({ option: '', text: TEXT });
    await picture(testInfo, 'ordered-after-a-late-save', thanks);
});

test('4 a comment that was cleared at the checkout is not on the order @M2MAP-1197', async ({ page }, testInfo) => {
    const fields = await cartOf(page, testInfo);
    await pick(fields, DOOR);
    await expect(fields.saved).toBeVisible();
    // An option and a text can go in two saves. This is the answer to the one with the text.
    const answer = page.waitForResponse(
        (response) =>
            SAVE.test(response.url()) &&
            new URLSearchParams(response.request().postData() || '').get('order_comment_text') === TEXT
    );
    await write(fields, TEXT);
    await answer;

    await openCheckout(page);
    const payment = await goToPayment(page);
    await expect(payment.option).toHaveValue('door');
    await expect(payment.text).toHaveValue(TEXT);
    await payment.option.selectOption('');
    await payment.text.fill('');
    await picture(testInfo, 'cleared-at-checkout', payment.step, payment.text);
    const { number } = await placeOrder(page);
    expect(commentOfOrder({ number }), 'the order has no comment').toEqual({ option: '', text: '' });
});

test('5 a shopper who goes to the checkout right after typing has the comment on the order @M2MAP-1197', async ({
    page
}, testInfo) => {
    await noteLeaving(page);
    const fields = await cartOf(page, testInfo);
    await write(fields, TEXT);
    await openCheckout(page);
    // Not the save that the typing starts after a while, which can still go out while the next page is made.
    await expectSentOnLeaving(page);

    await goToPayment(page);
    const { thanks, number } = await placeOrder(page);
    expect(commentOfOrder({ number }), 'the order has the comment').toEqual({ option: '', text: TEXT });
    await picture(testInfo, 'ordered-at-once', thanks);
});

/**
 * A shopper with a saved text changes it and clicks "Proceed to Checkout" at once. The store keeps every save waiting
 * until the checkout page is there, so that page is made with the old text.
 */
async function changeAndProceed(page, testInfo, text) {
    const fields = await cartOf(page, testInfo);
    await write(fields, TEXT);
    await expect(fields.saved).toBeVisible();
    const again = await openCart(page, testInfo.project.name);
    await expect(again.text).toHaveValue(TEXT);

    const saves = holdSaves();
    try {
        await write(again, text);
        await openCheckout(page, () => page.locator(PROCEED).click());
        await expect.poll(saves.come, { message: 'the store has the save, and keeps it waiting' }).toBeGreaterThan(0);
        expect(await textItCameWith(page), 'the checkout was made with the old comment').toBe(TEXT);
        expect(saves.ended(), 'no save has ended yet').toBe(0);
        const payment = await goToPayment(page);
        await expect(payment.text, 'the checkout shows what the shopper left').toHaveValue(text);
        return payment;
    } finally {
        saves.letGo();
        await expect.poll(() => saves.come() - saves.ended(), { message: 'every save has ended' }).toBe(0);
    }
}

test('6 a text emptied just before the checkout is empty there and not on the order @M2MAP-1216', async ({
    page
}, testInfo) => {
    const payment = await changeAndProceed(page, testInfo, '');
    await picture(testInfo, 'emptied-at-once', payment.step, payment.text);
    const { number } = await placeOrder(page);
    expect(commentOfOrder({ number }), 'the order has no comment').toEqual({ option: '', text: '' });
});

test('7 a text changed just before the checkout is the one there and on the order @M2MAP-1216', async ({
    page
}, testInfo) => {
    const payment = await changeAndProceed(page, testInfo, 'Knock, please.');
    await picture(testInfo, 'changed-at-once', payment.step, payment.text);
    const { number } = await placeOrder(page);
    expect(commentOfOrder({ number }), 'the order has the new comment').toEqual({ option: '', text: 'Knock, please.' });
});
