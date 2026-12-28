// @ts-check
const { info, configure, useTheme } = require('../lib/store');

const FORM_KEY = 'walkthrough00000';

/**
 * Before the first test: a shopper can put the product into the cart and sees the comment fields there. Without that
 * every test fails, each after half a minute, and none of them says why. An error here ends the run.
 */
module.exports = async () => {
    await useTheme(String(process.env.UAT_THEMES).split(',')[0]);
    configure();

    const added = await fetch(`${info.base}/checkout/cart/add/`, {
        method: 'POST',
        redirect: 'manual',
        headers: { cookie: `form_key=${FORM_KEY}` },
        body: new URLSearchParams({ form_key: FORM_KEY, product: String(info.product.id), qty: '1' })
    });
    const cookies = added.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);
    const cart = await fetch(`${info.base}/checkout/cart/`, { headers: { cookie: cookies.join('; ') } });
    const html = await cart.text();
    const row = html.indexOf('id="shopping-cart-table"');
    if (row === -1 || !html.includes(info.product.name, row)) {
        throw new Error(
            `NO SHOPPER CAN BUY ${info.product.name}: adding it answered ${added.status}, and the cart is without it`
        );
    }
    // The script of the fields has the name of the field in it too, so this looks for the field itself. A break can take
    // the fields away. That is for the tests to say.
    if (process.env.UAT_BREAK === '-' && !/<textarea\b[^>]*\sname="order_comment_text"/.test(html)) {
        throw new Error('THE COMMENT FIELDS ARE NOT IN THE CART');
    }
};
