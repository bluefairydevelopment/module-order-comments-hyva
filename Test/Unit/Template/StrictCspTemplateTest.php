<?php

/**
 * Copyright (c) 2026 Blue Fairy Development LLC. MIT licence; see LICENSE.txt.
 */

declare(strict_types=1);

namespace BlueFairy\OrderCommentsHyva\Test\Unit\Template;

use PHPUnit\Framework\Attributes\CoversNothing;
use PHPUnit\Framework\TestCase;

/**
 * What a Hyvä store with a strict Content Security Policy (no unsafe-inline, no unsafe-eval)
 * refuses, over every template in this package:
 *
 * 1. An inline script runs only when Hyvä registers it, which it does for the last script in the
 *    output so far. So each one is followed directly by $hyvaCsp->registerInlineScript(), and no
 *    script body may contain "<script".
 * 2. Hyvä then loads Alpine's CSP build. It looks a dotted path of names up and evaluates nothing
 *    else, so every directive holds a name. x-for may be "item in name".
 * 3. x-data names a component that the same file registers with Alpine.data() for alpine:init.
 * 4. No x-model (it evaluates an assignment), no x-html, no on* attribute.
 * 5. $cleanup is not something Alpine offers to a component; destroy() is.
 * 6. What x-show hides has x-cloak, or it is visible until Alpine has started.
 *
 * This reads the files. That the page works is what Test/Playwright shows.
 *
 * @coversNothing
 */
#[CoversNothing]
class StrictCspTemplateTest extends TestCase
{
    /** Every template, with the inline scripts and Alpine directives it has. A new one is counted here. */
    private const EXPECTED = [
        'frontend/templates/cart/order-comment.phtml' => ['scripts' => 1, 'directives' => 25],
        'frontend/templates/checkout/order-comment.phtml' => ['scripts' => 1, 'directives' => 7],
        'frontend/templates/order/view/comment.phtml' => ['scripts' => 0, 'directives' => 0],
    ];

    private const NAME = '[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*';

    private const ATTRIBUTE = '([^\s=>"\'\/]+)(?:\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>"\']+)))?';

    private const DATA_TYPE = '#\btype\s*=\s*["\'](?:application/(?:ld\+)?json|text/x-magento-init|text/html|text/x-template)["\']#i';

    /** @return array<string, string> path under view/ => source, at any depth */
    private static function templates(): array
    {
        $view = dirname(__DIR__, 3) . '/view';
        $found = [];
        $files = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($view, \FilesystemIterator::SKIP_DOTS)
        );
        foreach ($files as $file) {
            if ($file->isFile() && $file->getExtension() === 'phtml') {
                $found[substr($file->getPathname(), strlen($view) + 1)] =
                    (string) file_get_contents($file->getPathname());
            }
        }
        ksort($found);

        return $found;
    }

    /** @return list<array{body: string, after: string}> the inline scripts a browser would run */
    private static function scripts(string $source): array
    {
        preg_match_all('#<script\b([^>]*)>(.*?)</script>#is', $source, $all, PREG_SET_ORDER | PREG_OFFSET_CAPTURE);
        $scripts = [];
        foreach ($all as $match) {
            if (preg_match('#\bsrc\s*=#i', $match[1][0]) || preg_match(self::DATA_TYPE, $match[1][0])) {
                continue;
            }
            $scripts[] = [
                'body' => $match[2][0],
                'after' => substr($source, $match[0][1] + strlen($match[0][0]), 200),
            ];
        }

        return $scripts;
    }

    /** The template without scripts, PHP and comments. */
    private static function markup(string $source): string
    {
        return (string) preg_replace(
            ['#<script\b.*?</script>#is', '#<\?(?:php|=).*?\?>#s', '#<!--.*?-->#s'],
            ['', ' ', ''],
            $source
        );
    }

    /**
     * What looks like a directive inside a tag, however it is written. elements() needs whitespace between attributes
     * and skips an element without it; a browser does not.
     */
    private static function countRawDirectives(string $source): int
    {
        $count = 0;
        $markup = (string) preg_replace('/=\s*(?:"[^"]*"|\'[^\']*\')/', '=""', self::markup($source));
        preg_match_all('/<[a-z][^<>]*>/i', $markup, $tags);
        foreach ($tags[0] as $tag) {
            $count += (int) preg_match_all('/(?<![\w:.-])(?:x-|@|:)[a-z][\w:.-]*/i', $tag);
        }

        return $count;
    }

    /** @return list<array<string, string>> the attributes of each element, without scripts and PHP */
    private static function elements(string $source): array
    {
        $markup = self::markup($source);
        preg_match_all('#<[a-z][\w-]*((?:\s+' . self::ATTRIBUTE . ')*)\s*/?>#i', $markup, $tags);
        $elements = [];
        foreach ($tags[1] as $attributes) {
            preg_match_all('#' . self::ATTRIBUTE . '#', $attributes, $all, PREG_SET_ORDER);
            $element = [];
            foreach ($all as $match) {
                $element[$match[1]] = trim(implode('', array_slice($match, 2)));
            }
            $elements[] = $element;
        }

        return $elements;
    }

    private static function isDirective(string $attribute): bool
    {
        return preg_match('/^(?:x-|@|:)[a-z]/i', $attribute) === 1;
    }

    private static function countDirectives(string $source): int
    {
        $count = 0;
        foreach (self::elements($source) as $element) {
            $count += count(array_filter(array_keys($element), self::isDirective(...)));
        }

        return $count;
    }

    /** @return list<string> */
    private static function violations(string $source): array
    {
        $found = [];
        $code = '';
        foreach (self::scripts($source) as $script) {
            if (!preg_match('#^\s*<\?php\s+\$hyvaCsp->registerInlineScript\(\)\s*;?\s*\?>#', $script['after'])) {
                $found[] = 'inline script not registered';
            }
            if (stripos($script['body'], '<script') !== false) {
                $found[] = 'script tag inside a script';
            }
            $code .= (string) preg_replace(['#/\*.*?\*/#s', '#^\s*//.*$#m'], '', $script['body']);
        }
        if (str_contains($code, '$cleanup')) {
            $found[] = '$cleanup';
        }
        if (self::countRawDirectives($source) !== self::countDirectives($source)) {
            $found[] = 'a directive that this test cannot read';
        }

        foreach (self::elements($source) as $element) {
            foreach ($element as $name => $value) {
                if (preg_match('/^on[a-z]+$/i', $name)) {
                    $found[] = 'event handler ' . $name;
                }
                if (self::isDirective($name)) {
                    array_push($found, ...self::directiveViolations($name, $value, $code));
                }
            }
            if (isset($element['x-show']) && !isset($element['x-cloak'])) {
                $found[] = 'x-show="' . $element['x-show'] . '" without x-cloak';
            }
        }

        return $found;
    }

    /** @return list<string> */
    private static function directiveViolations(string $name, string $value, string $code): array
    {
        $base = (string) preg_replace('/[:.].*$/', '', $name);
        if (in_array($base, ['x-model', 'x-html'], true)) {
            return [$base];
        }
        if (in_array($base, ['x-cloak', 'x-ref', 'x-transition', 'x-ignore'], true)) {
            return [];
        }
        $pattern = $base === 'x-for'
            ? '/^(?:' . self::NAME . '|\(\s*[\w$]+(?:\s*,\s*[\w$]+)*\s*\))\s+(?:in|of)\s+' . self::NAME . '$/'
            : '/^' . self::NAME . '$/';
        if (!preg_match($pattern, $value)) {
            return [$name . '="' . $value . '" is not a name'];
        }
        if ($name === 'x-data'
            && !(preg_match('/addEventListener\(\s*[\'"]alpine:init[\'"]/', $code)
                && preg_match('/Alpine\.data\(\s*[\'"]' . preg_quote($value, '/') . '[\'"]/', $code))
        ) {
            return ['x-data="' . $value . '" is not registered'];
        }

        return [];
    }

    public function testEveryTemplateIsReadWithAllItsScriptsAndDirectives(): void
    {
        $read = [];
        foreach (self::templates() as $path => $source) {
            $read[$path] = [
                'scripts' => count(self::scripts($source)),
                'directives' => self::countDirectives($source),
            ];
        }

        self::assertSame(self::EXPECTED, $read, 'the sweep below examines this, and it is not what the package has');
    }

    public function testNoTemplateHasWhatAStrictPolicyRefuses(): void
    {
        $found = [];
        $directives = 0;
        foreach (self::templates() as $path => $source) {
            $directives += self::countDirectives($source);
            foreach (self::violations($source) as $violation) {
                $found[] = $path . ': ' . $violation;
            }
        }

        self::assertSame(32, $directives, 'directives examined, over ' . count(self::EXPECTED) . ' templates');
        self::assertSame([], $found);
    }

    /**
     * CONTROLS: each rule finds what it is for, exactly once, in an otherwise clean template.
     */
    public function testEachRuleFindsItsPlantedSpecimen(): void
    {
        $registered = "<?php \$hyvaCsp->registerInlineScript() ?>\n";
        $script = "<script>\nwindow.addEventListener('alpine:init', () => Alpine.data('panel', panel));\n</script>\n";
        $clean = $script . $registered . '<div x-data="panel" @click="open" :value="item.name" title="a > b">'
            . '<?php if ($a > 1): ?><p x-show="shown" x-cloak x-transition></p><?php endif; ?>'
            . '<template x-for="(row, i) in rows"><i x-text="row.label"></i></template></div>'
            . '<script type="application/json">{"a": 1}</script><script src="/a.js"></script>';
        self::assertSame([], self::violations($clean), 'CONTROL: a clean template was refused');
        self::assertSame(8, self::countDirectives($clean));
        self::assertSame(8, self::countRawDirectives($clean));

        $specimens = [
            'inline script not registered' => $clean . '<script>go();</script>',
            'script tag inside a script' => $clean . "<script>\n// a <script> tag\n</script>\n" . $registered,
            '$cleanup' => $clean . "<script>\nthis.\$cleanup(stop);\n</script>\n" . $registered,
            'event handler onclick' => $clean . '<a onclick="go()"></a>',
            'x-model' => $clean . '<input x-model="text">',
            'x-html' => $clean . '<p x-html="text"></p>',
            'x-show="error" without x-cloak' => $clean . '<p x-show="error"></p>',
            'x-data="other" is not registered' => $clean . '<div x-data="other"></div>',
            'x-data="panel()" is not a name' => $clean . '<div x-data="panel()"></div>',
            'x-data="{ a: 1 }" is not a name' => $clean . '<div x-data="{ a: 1 }"></div>',
            'x-if="on && list.length > 0" is not a name' => $clean . '<template x-if="on && list.length > 0"></template>',
            '@change="save()" is not a name' => $clean . '<select @change="save()"></select>',
            ':maxlength="limit > 0 ? limit : null" is not a name' =>
                $clean . '<textarea :maxlength="limit > 0 ? limit : null"></textarea>',
            'x-text="left + \'  \'" is not a name' => $clean . '<i x-text="left + \' <?= $a ?>\'"></i>',
            '@click="shown = true" is not a name' => $clean . "<b @click='shown = true'></b>",
            ':class="!shown" is not a name' => $clean . '<b :class="!shown"></b>',
            'x-text="" is not a name' => $clean . '<b x-text="<?= $name ?>"></b>',
            'a directive that this test cannot read' => $clean . '<b class="a"@click="x = 1"></b>',
            'x-for="row in rows()" is not a name' => $clean . '<template x-for="row in rows()"></template>',
        ];
        foreach ($specimens as $violation => $source) {
            self::assertSame([$violation], self::violations($source), 'CONTROL: planted, and not found');
        }

        // The registration has to come directly after its own script.
        self::assertSame(
            ['inline script not registered'],
            self::violations("<script>go();</script>\n<p></p>" . $registered)
        );
        // A component registered without a listener for alpine:init is not registered in time.
        self::assertSame(
            ['x-data="panel" is not registered'],
            self::violations("<script>Alpine.data('panel', panel);</script>" . $registered . '<div x-data="panel"></div>')
        );
    }
}
