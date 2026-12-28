<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\Template;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * The stylesheet delivered with Hyvä's default theme, against the classes of this package's templates.
 *
 * A store that does not rebuild its CSS has only the classes that are in it. The colours are read from it as well, so
 * the contrast is that of the theme and not of a table in this test.
 */
class TheLookNeedsNoRebuildTest extends TestCase
{
    use RendersTheTemplates;

    /** Names for a merchant's own CSS or for Luma's. No utility, so there is no rule to miss. */
    private const NAMES = [
        'bluefairy-order-comment', 'order-comment-dropdown', 'order-comment-text', 'order-comment-counter', 'control',
    ];

    /** WCAG 2.1, 1.4.11: what shows where a field is. */
    private const LEAST_CONTRAST = 3.0;

    /** @return array<string, array{string}> */
    public static function themes(): array
    {
        return ['strict' => ['magento2-default-theme-csp'], 'not strict' => ['magento2-default-theme']];
    }

    private static function stylesheet(string $theme): string
    {
        $file = getenv('MAGENTO_ROOT') . '/vendor/hyva-themes/' . $theme . '/web/css/styles.css';
        self::assertFileExists($file, 'this test needs the default themes of Hyvä');

        return (string) file_get_contents($file);
    }

    private static function hasRuleFor(string $css, string $class): bool
    {
        $selector = '.' . (string) preg_replace('/([^\w-])/', '\\\\$1', $class);

        return preg_match('/' . preg_quote($selector, '/') . '(?![\w\\\\-])/', $css) === 1;
    }

    #[DataProvider('themes')]
    public function testTheDeliveredStylesheetHasEveryClass(string $theme): void
    {
        $css = self::stylesheet($theme);
        $classes = [];
        foreach (['cart', 'checkout', 'order'] as $template) {
            preg_match_all('/\sclass="([^"]*)"/', (string) file_get_contents(self::pathOf($template)), $found);
            array_push($classes, ...preg_split('/\s+/', trim(implode(' ', $found[1]))));
        }
        $classes = array_values(array_unique(array_diff($classes, self::NAMES)));
        self::assertGreaterThanOrEqual(25, count($classes), 'the templates were not read');

        self::assertSame(
            [],
            array_values(array_filter($classes, static fn (string $class): bool => !self::hasRuleFor($css, $class))),
            'a store that does not rebuild its CSS has no rule for these'
        );
        // CONTROL: a class nobody has, and one that is only the beginning of another.
        self::assertFalse(self::hasRuleFor($css, 'no-theme-has-this'));
        self::assertFalse(self::hasRuleFor($css, 'border-gra'));
    }

    /** The luminance of a colour that the stylesheet defines as oklch(). */
    private static function luminance(string $css, string $colour): float
    {
        $found = preg_match('/--color-' . $colour . ':oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)/', $css, $part);
        self::assertSame(1, $found, "the stylesheet does not define {$colour} as this test reads it");
        [$light, $chroma, $hue] = [(float) $part[1] / 100, (float) $part[2], deg2rad((float) $part[3])];
        $a = $chroma * cos($hue);
        $b = $chroma * sin($hue);
        // From Oklab to linear sRGB, with the matrices of CSS Color 4.
        $l = ($light + 0.3963377774 * $a + 0.2158037573 * $b) ** 3;
        $m = ($light - 0.1055613458 * $a - 0.0638541728 * $b) ** 3;
        $s = ($light - 0.0894841775 * $a - 1.2914855480 * $b) ** 3;
        $linear = [
            4.0767416621 * $l - 3.3077115913 * $m + 0.2309699292 * $s,
            -1.2684380046 * $l + 2.6097574011 * $m - 0.3413193965 * $s,
            -0.0041960863 * $l - 0.7034186147 * $m + 1.7076147010 * $s,
        ];
        [$red, $green, $blue] = array_map(static fn (float $part): float => min(1.0, max(0.0, $part)), $linear);

        return 0.2126 * $red + 0.7152 * $green + 0.0722 * $blue;
    }

    private static function contrastOnWhite(string $css, string $colour): float
    {
        return 1.05 / (self::luminance($css, $colour) + 0.05);
    }

    #[DataProvider('themes')]
    public function testTheBorderOfAFieldAndItsFocusRingCanBeSeen(string $theme): void
    {
        $css = self::stylesheet($theme);
        $fields = 0;
        foreach (['cart', 'checkout'] as $template) {
            foreach ($this->page($this->render($template))->query('//select | //textarea') as $field) {
                $classes = explode(' ', $field->getAttribute('class'));
                self::assertContains('border', $classes);
                self::assertContains('border-current', $classes, 'the border has the colour of the text');
                $colours = preg_grep('/^text-gray-\d+$/', $classes);
                self::assertCount(1, $colours);
                $contrast = self::contrastOnWhite($css, substr((string) current($colours), 5));
                self::assertGreaterThanOrEqual(self::LEAST_CONTRAST, $contrast, $template);
                $fields++;
            }
        }
        self::assertSame(4, $fields);

        // The ring is the theme's own, and no class of ours takes it away.
        self::assertStringContainsString('outline-color:var(--form-active-color)', $css);
        self::assertStringContainsString('--form-active-color:var(--color-primary)', $css);
        self::assertGreaterThanOrEqual(self::LEAST_CONTRAST, self::contrastOnWhite($css, 'primary'));
        foreach (['cart', 'checkout'] as $template) {
            self::assertDoesNotMatchRegularExpression(
                '/\boutline-(?:none|hidden|0)\b/',
                (string) file_get_contents(self::pathOf($template))
            );
        }

        // CONTROL: the border these fields had, and the theme's own, are too light.
        self::assertLessThan(self::LEAST_CONTRAST, self::contrastOnWhite($css, 'gray-300'));
        self::assertLessThan(self::LEAST_CONTRAST, self::contrastOnWhite($css, 'gray-400'));
    }
}
