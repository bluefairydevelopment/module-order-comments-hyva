// @ts-check
const { test, expect } = require('@playwright/test');
const { configure, useTheme, commentOfOrder, holdSaves } = require('../lib/store');
const { SAVE, watch, expectClean, fillCart, openCart, write, pick, picture } = require('../lib/shopper');
const { openCheckout, textItCameWith, goToPayment, placeOrder } = require('../lib/checkout');

/*
 * What the shopper is told is what the store has, and what they entered is on the order. In Luma and in Hyvä: the cart
 * page is that of the theme, and the checkout is Luma's in both.
 */

const TEXT = 'Ring twice, please.';
const DOOR = 'Leave at the door';

test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(900_000);
    await useTheme(testInfo.project.name);
    configure();
    // In developer mode Magento makes the files of the checkout when they are first asked for.
    const page = await browser.newPage();
    await fillCart(page);
    await page.goto('/checkout/');
    await page.waitForLoadState('networkidle', { timeout: 300_000 });
    await page.close();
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
        await expect(fields.saved).toBeHidden();
        await expect(fields.option).toHaveValue('');
        await picture(testInfo, 'option-was-removed', fields.panel, fields.cut);
        await cartIsClean(page, testInfo, problems);
    } finally {
        configure();
    }
});

test('3 a comment that is saved after the checkout was opened is on the order @M2MAP-1197', async ({
    page
}, testInfo) => {
    const fields = await cartOf(page, testInfo);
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
    const fields = await cartOf(page, testInfo);
    const asked = [];
    page.on('request', (request) => asked.push(request.url()));
    await write(fields, TEXT);
    expect(asked.filter((url) => SAVE.test(url)), 'nothing was saved before the shopper left').toEqual([]);
    await openCheckout(page);
    const save = asked.findIndex((url) => SAVE.test(url));
    const next = asked.findIndex((url) => new URL(url).pathname === '/checkout/');

    await goToPayment(page);
    const { thanks, number } = await placeOrder(page);
    expect(commentOfOrder({ number }), 'the order has the comment').toEqual({ option: '', text: TEXT });
    // Not only the save that the typing starts after a while, which can still go out while the next page is made.
    expect(save, 'the comment was sent').toBeGreaterThanOrEqual(0);
    expect(save, 'before the browser asked for the checkout').toBeLessThan(next);
    await picture(testInfo, 'ordered-at-once', thanks);
});
