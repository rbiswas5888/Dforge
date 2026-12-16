#!/usr/bin/env python3
"""
Generates src/styles/workspace_light.css: Light-theme overrides for the
workspace (projects, settings), sign-in, MCP hub, design-system and modal
stylesheets.

Those stylesheets were written for dark only, with ~150 literal colours.
Rather than rewrite them, this keeps the dark rules exactly as they are and
emits, for every rule that sets a colour, the same selector prefixed with
`body.theme-axiom-light` and a light colour chosen by the colour's role
(background, text or border) and lightness.

Run after changing any of the source stylesheets below:
    python3 scripts/generate_light_theme.py
`--check` only reports whether the generated file is up to date (npm test runs it).
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = [ROOT / 'src/styles' / name for name in ('workspace.css', 'auth.css', 'mcp.css', 'design_system.css', 'figma_modals.css')]
OUT = ROOT / 'src/styles/workspace_light.css'
PREFIXES = ['body.theme-axiom-light', 'body.theme-light']

COLOR = re.compile(r'#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)')


def rgb(value):
    v = value.strip()
    if v.startswith('#'):
        h = v[1:]
        if len(h) == 3:
            h = ''.join(c * 2 for c in h)
        return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (1.0,)
    parts = [p for p in re.split(r'[\s,/()]+', v[v.index('(') + 1:]) if p]
    r, g, b = (float(x) for x in parts[:3])
    a = float(parts[3]) if len(parts) > 3 else 1.0
    return (r, g, b, a)


def lightness(c):
    r, g, b = (x / 255 for x in c[:3])
    return (max(r, g, b) + min(r, g, b)) / 2


def saturation(c):
    # Chroma (max - min channel), not HSL saturation: HSL calls near-white
    # greys like #f8fafc "saturated".
    r, g, b = (x / 255 for x in c[:3])
    return (max(r, g, b) - min(r, g, b)) * 2


def hue(c):
    r, g, b = (x / 255 for x in c[:3])
    mx, mn = max(r, g, b), min(r, g, b)
    if mx == mn:
        return 0
    d = mx - mn
    if mx == r:
        h = ((g - b) / d) % 6
    elif mx == g:
        h = (b - r) / d + 2
    else:
        h = (r - g) / d + 4
    return h * 60


def accent_text(c):
    """Accent text on light surfaces: a dark shade of the same hue."""
    h = hue(c)
    if h < 20 or h >= 340:
        return '#B91C1C'   # red
    if h < 60:
        return '#92400E'   # amber
    if h < 170:
        return '#15803D'   # green
    if h < 260:
        return '#1D4ED8'   # blue
    return '#6D28D9'       # violet


def light_value(prop, value, rule_has_accent_bg):
    c = rgb(value)
    l, s, a = lightness(c), saturation(c), c[3]
    neutral = s < 0.25
    if prop in ('color', 'fill', 'caret-color'):
        if not neutral and l > 0.45:
            return accent_text(c)
        if not neutral:
            return None  # dark accent text already reads on light
        if l > 0.85:
            # White text on a coloured button stays white.
            return None if rule_has_accent_bg else '#111827'
        if l > 0.55:
            return '#4B5563'
        if l > 0.3:
            return '#5B6472'
        return None
    if prop.startswith('background') or prop in ('box-shadow',):
        if prop == 'box-shadow':
            return None
        if not neutral:
            # Translucent tints of an accent work on both themes; solid accents stay.
            return None
        if a < 1:
            # Translucent white/black washes: flip to a dark wash.
            return f'rgba(15, 23, 42, {min(0.08, a * 1.5):.2f})' if l > 0.5 else f'rgba(15, 23, 42, {min(0.12, a):.2f})'
        if l < 0.1:
            return '#F4F5F7'
        if l < 0.16:
            return '#FFFFFF'
        if l < 0.21:
            return '#F1F3F6'
        if l < 0.3:
            return '#E5E7EB'
        return None
    if 'border' in prop or prop == 'outline' or prop == 'outline-color':
        if not neutral:
            return None
        if a < 1:
            return 'rgba(15, 23, 42, 0.12)'
        if l < 0.3:
            return '#D1D5DB' if l > 0.2 else '#E5E7EB'
        return None
    return None


def parse_rules(css):
    """Yields (selector, body, media) for flat rules, tracking one level of @media."""
    css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)
    i, media = 0, None
    stack = []
    while i < len(css):
        brace = css.find('{', i)
        close = css.find('}', i)
        if close != -1 and (brace == -1 or close < brace):
            if stack:
                stack.pop()
                media = stack[-1] if stack else None
            i = close + 1
            continue
        if brace == -1:
            break
        head = css[i:brace].strip()
        if head.startswith('@media') or head.startswith('@supports'):
            stack.append(head)
            media = head
            i = brace + 1
            continue
        if head.startswith('@keyframes'):
            depth, j = 1, brace + 1
            while depth and j < len(css):
                if css[j] == '{':
                    depth += 1
                elif css[j] == '}':
                    depth -= 1
                j += 1
            i = j
            continue
        end = css.find('}', brace)
        yield head, css[brace + 1:end], media
        i = end + 1


def prefixed(selector):
    out = []
    for part in [p.strip() for p in selector.split(',') if p.strip()]:
        for prefix in PREFIXES:
            out.append(f'{prefix} {part}')
    return ',\n'.join(out)


def main():
    blocks = ['/* Generated by scripts/generate_light_theme.py. Do not edit by hand. */\n']
    for src in SOURCES:
        blocks.append(f'\n/* ---- {src.name} ---- */\n')
        for selector, body, media in parse_rules(src.read_text()):
            if 'theme-' in selector:
                continue  # already theme-specific
            decls = [d.strip() for d in body.split(';') if ':' in d]
            accent_bg = any(
                d.split(':', 1)[0].strip().startswith('background')
                and any(saturation(rgb(m)) >= 0.25 and rgb(m)[3] >= 0.8 for m in COLOR.findall(d))
                for d in decls
            )
            out = []
            for d in decls:
                prop, value = (x.strip() for x in d.split(':', 1))
                prop = prop.lower()
                if not COLOR.search(value) or 'gradient' in value:
                    continue
                changed = False

                def swap(m):
                    nonlocal changed
                    new = light_value(prop, m.group(0), accent_bg)
                    if new:
                        changed = True
                        return new
                    return m.group(0)

                new_value = COLOR.sub(swap, value)
                if changed:
                    important = '' if '!important' in new_value else ''
                    out.append(f'  {prop}: {new_value}{important};')
            if out:
                rule = f'{prefixed(selector)} {{\n' + '\n'.join(out) + '\n}\n'
                if media:
                    rule = f'{media} {{\n{rule}}}\n'
                blocks.append(rule)
    text = ''.join(blocks)
    if '--check' in sys.argv:
        if not OUT.exists() or OUT.read_text() != text:
            print(f'{OUT.relative_to(ROOT)} is out of date: run python3 scripts/generate_light_theme.py')
            sys.exit(1)
        print(f'{OUT.relative_to(ROOT)} is up to date')
        return
    OUT.write_text(text)
    print(f'wrote {OUT.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
