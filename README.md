# BlueFairy_OrderCommentsHyva

Hyvä theme companion for BlueFairy Order Comments (`bluefairy/module-order-comments`). It renders the order-comment fields, a dropdown and a free-text comment, on Hyvä storefronts with Alpine.js: on the cart page, and at checkout under Hyvä Checkout. It also shows the comments on the customer's order page.

This package is free and open source under the MIT licence. **The Order Comments base module it extends is a paid, separately licensed product.** This package does nothing without it.

---

## Requirements

- `bluefairy/module-order-comments` **1.2.1 or later** (`^1.2.1` in `composer.json`), the paid base module, installed and licensed.
- Hyvä Theme: `hyva-themes/magento2-theme-module` `^1.5`.
- Hyvä Checkout (`hyva-themes/magento2-hyva-checkout`) for the checkout fields. The fields are added to the block `hyva.checkout.payment.method.list`, if the checkout has one. In a checkout without that block no fields appear, and Magento shows no error. The cart page needs only the Hyvä theme module. **The checkout fields have not been tested inside Hyvä Checkout. Test them on a staging store before you rely on them.**
- Magento 2.4.8 or 2.4.9 (`magento/framework` `~103.0.8`).
- PHP `~8.3.0 || ~8.4.0 || ~8.5.0`, within the PHP versions your Magento release supports.

---

## Installation

Install the base module first, from wherever you obtained it. Then install this package from packagist.org:

```bash
composer require bluefairy/module-order-comments-hyva
php bin/magento module:enable BlueFairy_OrderCommentsHyva
php bin/magento setup:upgrade
php -d memory_limit=2G bin/magento setup:di:compile
php bin/magento cache:flush
```

Then rebuild the Hyvä theme's CSS. Run your theme's build command, for example `npm run build`, in the theme's `web/tailwind` directory, so the utility classes this module's templates use are in the compiled stylesheet. Hyvä's default theme as delivered already has these classes. A theme of your own may not.

In production mode, deploy the static files after that:

```bash
php -d memory_limit=2G bin/magento setup:static-content:deploy -f
php bin/magento cache:flush
```

---

## What It Does

- **Cart page:** adds the comment panel (`bluefairy.ordercomments.cart`) to the `checkout.cart.form.before` container, when Order Comments is enabled and **Show on Cart Page** is on. The comment is saved to the cart through the base module's `bluefairy_ordercomments/cart/saveComment` endpoint: an option when the shopper stays on it for a moment, the text when the shopper stops typing or leaves the field or the page. "Saving...", "Saved" or the reason why it could not be saved tells the shopper what happened, whichever of the two fields is on. When the store kept only a part of it and the installed Order Comments version says so, the field shows what was kept, with a message to check it. What could not be saved is sent again with the next change, or when the shopper leaves the field or the page, but not after the shopper has come back to the page with the browser's Back button: then the message stays until the field is edited.
- **Checkout (Hyvä Checkout):** adds the comment fields (`bluefairy.ordercomments.hyva.checkout`) to the block `hyva.checkout.payment.method.list`, if the checkout has one. When the browser event `checkout:payment:before-submit` is sent, they add each value the shopper changed there to the payment's `extension_attributes`, and each one the cart page handed over because its save could still be on its way. For a field left alone the cart keeps what it has, with two exceptions. An option from the cart that the store no longer offers is sent as empty. With an older Order Comments version, which does not know the payment attribute `order_comment_offered`, an empty required field is sent as empty too, so that the order is refused. That also clears a comment the cart page saved after the checkout was opened. **The checkout fields have not been tested inside Hyvä Checkout. Test them on a staging store before you rely on them.**
- **Order page:** a customer sees the option and the text of the order, with its line breaks, above the order information, and on the page to print. They are printed where Hyvä's `Magento_Sales/templates/order/view.phtml` prints `order_top_items`. If your theme has its own copy of that template, it must print `order_top_items` too.
- Both forms show the value the cart already holds, mark fields `required` when the base module's configuration says so, and limit the text to the configured character limit. A stored comment that is longer than the limit says how many characters it is too long.
- The templates are written for a strict Content Security Policy, without `unsafe-inline` and `unsafe-eval` (Hyvä's `Hyva/default-csp` theme and the CSP build of Alpine.js), and for a store without one (`Hyva/default`).
- An observer on Hyvä's config generator registers this module's `view/frontend/tailwind/module.css`, whose `@source` covers this module's templates, so the theme build includes their classes. Themes built with Tailwind CSS 3 read `tailwind.config.js` in the same directory instead.

---

## Configuration

This module has no configuration of its own. Every setting comes from the base module, under **Stores → Configuration → Sales → Order Comments**.

---

## Licence

MIT, from release 1.2.2. See [`LICENSE.txt`](LICENSE.txt). Copyright (c) 2026 Blue Fairy Development LLC. Releases up to 1.2.1 were distributed under the Order Comments end-user licence agreement.

The MIT licence covers this package only. `bluefairy/module-order-comments` stays under its own licence. Hyvä Theme and Hyvä Checkout are licensed separately by Hyvä.
