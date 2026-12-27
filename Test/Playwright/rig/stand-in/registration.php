<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 *
 * Test only, and not part of the package a merchant installs: see Test/Playwright/README.md.
 */

declare(strict_types=1);

use Magento\Framework\Component\ComponentRegistrar;

ComponentRegistrar::register(ComponentRegistrar::MODULE, 'BlueFairyTest_OrderCommentsStandIn', __DIR__);
