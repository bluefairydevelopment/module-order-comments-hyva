// @ts-check
const { test, expect } = require('@playwright/test');
const { configure, useTheme } = require('../lib/store');
const { watch, expectClean, fillCart, fieldsOn, picture } = require('../lib/shopper');
const { logIn, orderAsCustomer } = require('../lib/checkout');

test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(600_000);
    await useTheme(testInfo.project.name);
    configure();
});

test('1 a customer finds the comment on the page of the order @M2MAP-1216', async ({ page }, testInfo) => {
    const problems = await watch(page);
    await logIn(page);
    await fillCart(page);
    const answer = await orderAsCustomer(page, {
        method: 'checkmo',
        extension_attributes: {
            order_comment_dropdown: 'door',
            order_comment_text: 'Ring twice & wait.\nThen "sing".'
        }
    });
    expect(answer.status(), await answer.text()).toBe(200);
    const id = await answer.json();

    await page.goto(`/sales/order/view/order_id/${id}/`);
    const { panel } = fieldsOn(page);
    await expect(panel, 'the comments are on the page, once').toHaveCount(1);
    await expect(panel.locator('dt')).toHaveText(['Delivery preference', 'Order instructions']);
    await expect(panel.locator('dd').first()).toHaveText('Leave at the door');
    // As it is seen: two lines.
    expect(await panel.locator('dd').last().innerText()).toBe('Ring twice & wait.\nThen "sing".');
    await expect(panel.locator('dt').first(), "Hyvä's own look").toHaveCSS('font-weight', '600');
    const top = async (part) => (await part.boundingBox())?.y ?? NaN;
    const information = page.getByText('Shipping Address', { exact: true }).first();
    expect(await top(panel), 'above the order information').toBeLessThan(await top(information));
    await picture(testInfo, 'order-page', panel);
    await expectClean(page, problems);

    // The page to print has them too, once. It is only asked for: opened, it would start to print.
    const print = await page.request.get(`/sales/order/print/order_id/${id}/`);
    const blocks = (await print.text()).match(/<[^>]*(bluefairy-order-comment|block-order-comments)[^>]*>/g);
    expect(blocks).toEqual([expect.stringContaining('class="bluefairy-order-comment mt-4"')]);
});
