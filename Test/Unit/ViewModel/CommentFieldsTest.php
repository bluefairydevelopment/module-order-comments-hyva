<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\ViewModel;

use BlueFairy\OrderCommentsHyva\ViewModel\CommentFields;
use PHPUnit\Framework\TestCase;

class CommentFieldsTest extends TestCase
{
    public function testAnOptionShowsItsLabelOrItsValue(): void
    {
        self::assertSame(
            [
                ['value' => 'door', 'label' => 'Leave at the door'],
                ['value' => 'gate', 'label' => 'gate'],
                ['value' => '7', 'label' => '7'],
                ['value' => '', 'label' => 'Ask me'],
                ['value' => '0', 'label' => '0'],
            ],
            (new CommentFields())->optionsToShow([
                ['value' => 'door', 'label' => ' Leave at the door '],
                ['value' => 'gate', 'label' => '  '],
                ['value' => 7],
                ['value' => '', 'label' => 'Ask me'],
                ['value' => '', 'label' => ''],
                ['value' => ' ', 'label' => null],
                [],
                ['value' => '0', 'label' => ''],
            ])
        );
        self::assertSame([], (new CommentFields())->optionsToShow([]));
    }

    public function testOnlyAnOptionWithAValueCanBeStored(): void
    {
        $fields = new CommentFields();
        self::assertFalse($fields->hasStorableOption([]));
        self::assertFalse($fields->hasStorableOption([['value' => '', 'label' => 'Ask me'], ['value' => ' ', 'label' => 'x']]));
        self::assertTrue($fields->hasStorableOption([['value' => '', 'label' => 'Ask me'], ['value' => '0', 'label' => '0']]));
    }

    public function testWhatIsLeftIsCountedAsTheBrowserCounts(): void
    {
        $fields = new CommentFields();
        self::assertSame(10, $fields->charactersLeft('', 10));
        self::assertSame(6, $fields->charactersLeft('Ring', 10));
        self::assertSame(7, $fields->charactersLeft("a\r\nb", 10));
        self::assertSame(7, $fields->charactersLeft("a\rb", 10));
        self::assertSame(8, $fields->charactersLeft("\u{1F381}", 10));
        self::assertSame(0, $fields->charactersLeft('Ring twice.', 10));
    }

    public function testWhatIsTooMuchIsCountedAsTheStoreCounts(): void
    {
        $fields = new CommentFields();
        self::assertSame(0, $fields->charactersTooMany('Ring twice', 10));
        self::assertSame(1, $fields->charactersTooMany('Ring twice.', 10));
        self::assertSame(0, $fields->charactersTooMany(str_repeat("\u{1F381}", 10), 10));
        self::assertSame(1, $fields->charactersTooMany(str_repeat("\u{1F381}", 11), 10));
        self::assertSame(0, $fields->charactersTooMany(str_repeat("\r\n", 10), 10));
    }
}
