<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 *
 * Test only, and not part of the package a merchant installs: see Test/Playwright/README.md.
 */

declare(strict_types=1);

use Magento\Framework\Component\ComponentRegistrar;

ComponentRegistrar::register(ComponentRegistrar::MODULE, 'BlueFairyTest_OrderCommentsStandIn', __DIR__);

/*
 * While var/walkthrough-hold is there, a save of the cart page waits here (holdSaves() in lib/store.js). That is before
 * Magento opens the shopper's session: later, the next page of the shopper would wait for the save. The log says how
 * many saves have come and how many have ended. A save goes on when the browser has left.
 */
// phpcs:disable Magento2.Functions.DiscouragedFunction -- test only: runs before Magento has started
(static function (string $hold): void {
    if (!is_file($hold) || !str_contains($_SERVER['REQUEST_URI'] ?? '', '/bluefairy_ordercomments/cart/saveComment')) {
        return;
    }
    ignore_user_abort(true);
    file_put_contents("$hold.log", "come\n", FILE_APPEND | LOCK_EX);
    register_shutdown_function(static fn () => file_put_contents("$hold.log", "ended\n", FILE_APPEND | LOCK_EX));
    for ($waited = 0; $waited < 1200; $waited++) {
        clearstatcache(true, $hold);
        if (!is_file($hold)) {
            break;
        }
        usleep(100_000);
    }
})(dirname(__DIR__, 3) . '/var/walkthrough-hold');
