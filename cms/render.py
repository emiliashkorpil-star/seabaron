#!/usr/bin/env python3
"""Build the live site: template/ + content/menu.json -> dist/.

template/ is the finished site exactly as designed (built from Figma).
content/menu.json is what the owner edits in Pages CMS: dishes, Drinks and
Extras, with English and Icelandic text and prices.

This script copies template/ to dist/ and rebuilds only the menu cards of
both layouts (desktop carousel and mobile list) from menu.json. Cards keep
the exact markup of the design; a new dish is a copy of an existing card
with its own photo. Icelandic text goes into locales/is.js.

    python3 cms/render.py            # build dist/
    python3 cms/render.py --extract  # write menu.json from the template
"""
import base64
import copy
import hashlib
import json
import os
import re
import shutil
import sys
import unicodedata
from urllib.parse import unquote

from bs4 import BeautifulSoup, NavigableString

import page_text

# The site's one public address. To move to another domain, change only this
# line: canonical, hreflang, Open Graph, structured data, sitemap, robots and
# the policy texts all follow. (template/ holds the address TEMPLATE_HOST.)
SITE_HOST = 'seabaron.emiliashkorpil.workers.dev'
TEMPLATE_HOST = 'seabaron.is'
# Links need the technical form of a name with Icelandic letters (sægreifinn.is
# is xn--sgreifinn-g3a.is); the policy texts show the name as people write it.
LINK_HOST = SITE_HOST.encode('idna').decode()

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATE = os.path.join(ROOT, 'template')
DIST = os.path.join(ROOT, 'dist')
CONTENT = os.path.join(ROOT, 'content', 'menu.json')
MEDIA = os.path.join(ROOT, 'media')
LAYOUTS = ('layout-desktop', 'layout-mobile')
CATEGORIES = ('seafood', 'vegetarian', 'specials')
# Category of each dish of the original design, in its order.
DESIGN_CATEGORIES = ['seafood'] * 6 + ['vegetarian'] * 2 + ['specials'] * 2
GENERIC_CARD = 4          # a new dish starts as a copy of this card (Tusk skewer)
PHOTO_WIDTHS = (240, 320, 480, 640, 960, 1280)
PER_PAGE = 3              # desktop carousel: cards per page


# ----------------------------------------------------------------------------
# Small helpers

def kids(el):
    return [c for c in el.children if getattr(c, 'name', None)]


def text(el):
    return re.sub(r'\s+', ' ', el.get_text()).strip()


def slug(name):
    s = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-') or 'dish'


def fmt_price(value):
    """2790 -> '2,790 ISK' pieces: ('2', '790 ISK') or (None, '550 ISK')."""
    n = int(round(float(value)))
    if n >= 1000:
        return f'{n // 1000}', f'{n % 1000:03d} ISK'
    return None, f'{n} ISK'


def parse_price(s):
    return int(re.sub(r'[^\d]', '', s))


def set_price(p, value, soup):
    thousands, rest = fmt_price(value)
    p.clear()
    if thousands is None:
        p.append(rest)
        return
    comma = soup.new_tag('span', attrs={'class': 'price-comma'})
    comma.string = ','
    p.append(thousands)
    p.append(comma)
    p.append(rest)


def set_prices(p, values, soup):
    """Several prices in one cell, e.g. two wines' bottles: '4,900 / 4,700 ISK'."""
    p.clear()
    for i, value in enumerate(values):
        thousands, rest = fmt_price(value)
        if i < len(values) - 1:
            rest = rest[:-len(' ISK')] + ' / '
        if thousands is not None:
            comma = soup.new_tag('span', attrs={'class': 'price-comma'})
            comma.string = ','
            p.append(thousands)
            p.append(comma)
        p.append(rest)


def set_text(p, value):
    """Replace a paragraph's text. A name drawn in several <span>s becomes one
    paragraph with the spans' class, so it keeps its line height."""
    spans = p.find_all('span', recursive=False)
    if spans and not p.get('class') and spans[0].get('class'):
        p['class'] = spans[0]['class']
    p.clear()
    p.append(value)


# ----------------------------------------------------------------------------
# Locating the menu in the page

def menu_bounds(page, layout):
    start = page.index(f'<template id="{layout}">')
    a = page.rindex('<section', 0, page.index('id="menu"', start))
    b = page.index('</section>', a) + len('</section>')
    return a, b


class Menu:
    """One layout's menu section, split into dish cards, Drinks and Extras."""

    def __init__(self, fragment, layout):
        self.layout = layout
        self.soup = BeautifulSoup(fragment, 'html.parser')
        drinks = self.soup.select('[data-name="drinks"]')
        self.drinks, self.extras = drinks[0], drinks[1]
        if layout == 'layout-desktop':
            self.track = self.drinks.parent.parent
            self.pages = kids(self.track)
            cards = [c for page in self.pages for c in kids(page)]
        else:
            self.list = self.drinks.parent
            cards = kids(self.list)
        self.dishes = [c for c in cards if c not in (self.drinks, self.extras)]

    # -- dish card parts
    @staticmethod
    def dish_parts(card):
        body = card.select_one('[data-name="Text"]')
        texts = kids(kids(body)[0])
        return {
            'name': kids(texts[0])[0],
            'description': texts[1],
            'price': card.select_one('[data-name="Price row"] p'),
            'photo': card.select_one('[data-name="Image"] img'),
        }

    # -- Drinks and Extras parts (same markup in both layouts)
    def drink_groups(self):
        body = kids(self.drinks)[2]
        top, beer, wine, more = kids(body)
        return {'items': top, 'beer': kids(beer)[1], 'wine': wine, 'more_items': more}

    def extra_groups(self):
        body = kids(self.extras)[2]
        sauces, bread = kids(body)
        return {'sauces': kids(sauces)[1], 'bread': bread}


# ----------------------------------------------------------------------------
# Rows of Drinks / Extras: "name ...... price"

def row_name_parts(row):
    holder = kids(row)[0]
    parts = kids(holder)
    while len(parts) == 1 and parts[0].name == 'div':     # Wine: extra wrapper
        holder, parts = parts[0], kids(parts[0])
    return holder, parts


def read_row(row):
    holder, parts = row_name_parts(row)
    name = ' '.join(text(p) for p in parts) if parts and parts[0].name == 'div' else text(holder)
    return name, parse_price(text(kids(row)[-1]))


def write_name(row, name):
    holder, parts = row_name_parts(row)
    if parts and parts[0].name == 'div':                    # "Gull / Boli": one div per word
        words = [w.strip() for w in re.split(r'(/)', name) if w.strip()]
        model = parts[0]
        for part in parts:
            part.extract()
        for word in words:
            piece = copy.copy(model)
            set_text(piece.find('p'), word)
            holder.append(piece)
    else:
        set_text(holder.find('p'), name)


def write_row(row, name, price, soup):
    write_name(row, name)
    set_price(kids(row)[-1].find('p'), price, soup)


def rows_of(group):
    return kids(group)


def fill_rows(group, items, soup, lang_key='name_en'):
    rows = rows_of(group)
    model = copy.copy(rows[0])
    for row in rows:
        row.extract()
    for item in items:
        row = copy.copy(model)
        write_row(row, item[lang_key], item['price'], soup)
        group.append(row)


# ----------------------------------------------------------------------------
# Icelandic copy (locales/is.js holds the whole locale as JSON)

LOCALE_HEAD = 'window.SEABARON_LOCALES.is = '


def read_locale(path):
    src = open(path, encoding='utf-8').read()
    start = src.index(LOCALE_HEAD) + len(LOCALE_HEAD)
    return json.loads(src[start:src.rindex(';')])


def write_locale(folder, data):
    pretty = json.dumps(data, ensure_ascii=False, indent=1)
    with open(os.path.join(folder, 'is.js'), 'w', encoding='utf-8') as f:
        f.write('/* Icelandic copy for the site. Menu entries come from content/menu.json. */\n')
        f.write('window.SEABARON_LOCALES = window.SEABARON_LOCALES || {};\n')
        f.write(LOCALE_HEAD + pretty + ';\n')
    with open(os.path.join(folder, 'is.min.js'), 'w', encoding='utf-8') as f:
        f.write('window.SEABARON_LOCALES=window.SEABARON_LOCALES||{},window.SEABARON_LOCALES.is=')
        f.write(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')


def words(name):
    return [w.strip() for w in name.split('/') if w.strip()]


def icelandic(locale, english):
    if '/' in english:                     # "Snorri / Ulfur": each word on its own
        return ' / '.join(icelandic(locale, w) or w for w in words(english))
    value = locale['text'].get(english)
    if value is None:
        return ''
    if isinstance(value, str):
        return value
    variant = value.get('1') or next(iter(value.values()))
    return ''.join(piece or '' for piece in variant)


# ----------------------------------------------------------------------------
# Reading the design's menu (the starting point of menu.json)

def extract(page, locale):
    menu = Menu(page[slice(*menu_bounds(page, 'layout-mobile'))], 'layout-mobile')

    def row_item(row):
        name, price = read_row(row)
        return {'name_en': name, 'name_is': icelandic(locale, name), 'price': price}

    dishes = []
    for i, card in enumerate(menu.dishes):
        part = menu.dish_parts(card)
        name, description = text(part['name']), text(part['description'])
        dishes.append({
            'name_en': name,
            'name_is': icelandic(locale, name),
            'description_en': description,
            'description_is': icelandic(locale, description),
            'price': parse_price(text(part['price'])),
            'category': DESIGN_CATEGORIES[i] if i < len(DESIGN_CATEGORIES) else 'specials',
            'photo': f'/media/dishes/{slug(name)}.webp',
        })

    g = menu.drink_groups()
    wine_row = kids(kids(g['wine'])[1])[0]
    wine_name = ' '.join(text(p) for p in row_name_parts(wine_row)[1])
    options = kids(kids(kids(wine_row)[1])[0])
    glass, bottle = (parse_price(text(kids(o)[1])) for o in options)
    e = menu.extra_groups()
    bread_row = kids(kids(e['bread'])[1])[0]
    return {
        'dishes': dishes,
        'drinks': {
            'items': [row_item(r) for r in rows_of(g['items'])],
            'beer': [row_item(r) for r in rows_of(g['beer'])],
            'wine': {'name_en': wine_name, 'name_is': icelandic(locale, wine_name),
                     'price_glass': glass, 'price_bottle': bottle},
            'more_items': [row_item(r) for r in rows_of(g['more_items'])],
        },
        'extras': {
            'sauces': [row_item(r) for r in rows_of(e['sauces'])],
            'bread': row_item(bread_row),
        },
    }


# ----------------------------------------------------------------------------
# Photos of new dishes

def photo_variants(photo):
    """Resize an uploaded photo into dist/assets; returns (src, srcset)."""
    from PIL import Image, ImageOps

    source = os.path.join(ROOT, unquote(photo).lstrip('/'))
    data = open(source, 'rb').read()
    digest = hashlib.sha1(data).hexdigest()[:10]
    image = ImageOps.exif_transpose(Image.open(source)).convert('RGB')
    entries = []
    for width in PHOTO_WIDTHS:
        if width > image.width and width != PHOTO_WIDTHS[0]:
            break
        name = f'assets/dish-{digest}-{width}.webp'
        out = os.path.join(DIST, name)
        if not os.path.exists(out):
            w = min(width, image.width)
            image.resize((w, round(image.height * w / image.width)), Image.LANCZOS).save(
                out, 'WEBP', quality=80, method=6)
        entries.append((name, width))
    src = next((n for n, w in entries if w == 480), entries[-1][0])
    return src, ', '.join(f'{n} {w}w' for n, w in entries)


def set_photo(img, photo, cache):
    if not os.path.exists(os.path.join(ROOT, unquote(photo).lstrip('/'))):
        print(f'warning: photo {photo} not found, the card keeps its default photo')
        return
    if photo not in cache:
        cache[photo] = photo_variants(photo)
    src, srcset = cache[photo]
    img['src'] = src
    img['srcset'] = srcset
    img['class'] = ['cms-photo']
    img['style'] = 'inset: 0px; width: 100%; height: 100%; object-fit: cover; max-width: 100%;'
    img['alt'] = ''
    for name in ('width', 'height'):    # the old photo's size; the card sets the shape
        img.attrs.pop(name, None)


# ----------------------------------------------------------------------------
# Opening hours (content/hours.json): up to six rows "label  open-close  open-close"
# in the Visit section (desktop and phone) and in the phone menu.

HOURS = os.path.join(ROOT, 'content', 'hours.json')
HOURS_CONTAINERS = (('f292', 'd'), ('f631', 'm'), ('f676', 'b'))
HOURS_CSS = """<style id="cms-hours">
.hours-rows{display:grid;grid-template-columns:repeat(3,max-content);column-gap:0;row-gap:var(--hr-gap);align-items:center;flex-shrink:0;position:relative}
.hours-rows>*,.hours-rows>*>:nth-child(2){display:contents}
.hours-rows>*>:first-child{justify-self:start;grid-column:1}
.hours-rows>*>:nth-child(2)>:nth-child(1){margin-left:var(--hr-g1);grid-column:2;justify-self:start}
.hours-rows>*>:nth-child(2)>:nth-child(2){margin-left:var(--hr-g2);grid-column:3;justify-self:start}
.hours-rows--d{--hr-gap:calc(16 * var(--u));--hr-g1:calc(25 * var(--u));--hr-g2:calc(17 * var(--u));justify-content:start;align-items:flex-start;width:100%}
.hours-rows--m{--hr-gap:calc(8 * var(--u));--hr-g1:calc(16.489 * var(--u));--hr-g2:calc(11.213 * var(--u));justify-content:center;width:100%}
.design.burger{min-height:calc((var(--nav-info-end, 651) + 166) * var(--u))}
.hours-rows--b{--hr-gap:calc(8 * var(--u));--hr-g1:calc(6 * var(--u));--hr-g2:calc(11.213 * var(--u));justify-content:start;width:100%}
</style>
<script>
/* Extra opening-hours rows: the Visit section grows by their height. */
(function () {
  var queued = false;
  function reset(section) {
    if (section.dataset.cmsHeight) section.style.setProperty('height', section.dataset.cmsHeight);
    else section.style.removeProperty('height');
  }
  function fit() {
    queued = false;
    document.querySelectorAll('section .hours-rows').forEach(function (rows) {
      var section = rows.closest('section');
      if (!('cmsHeight' in section.dataset)) section.dataset.cmsHeight = section.style.height || '';
      reset(section);
      var first = rows.firstElementChild;
      if (!first || rows.children.length < 2) return;
      // How much taller the extra rows make the info block
      var rowsTop = rows.getBoundingClientRect().top, firstBottom = rowsTop;
      first.querySelectorAll('p').forEach(function (p) { firstBottom = Math.max(firstBottom, p.parentElement.getBoundingClientRect().bottom); });
      var extra = rows.getBoundingClientRect().bottom - firstBottom;
      var info = section;
      for (var el = rows; el.parentElement && el.parentElement !== section; el = el.parentElement) info = el.parentElement;
      var infoBottom = info.getBoundingClientRect().bottom, lowestOther = -Infinity;
      section.querySelectorAll('img, p, a, h2').forEach(function (el) {
        if (info.contains(el) || !el.offsetParent) return;
        var r = el.getBoundingClientRect();
        if (r.height > 0) lowestOther = Math.max(lowestOther, r.bottom);
      });
      // The section only grows by what now reaches past its lowest part
      var grow = infoBottom - Math.max(infoBottom - extra, lowestOther);
      if (grow > 0) section.style.setProperty('height', (section.getBoundingClientRect().height + grow) + 'px', 'important');
    });
  }
  function queue() { if (!queued) { queued = true; requestAnimationFrame(function () { setTimeout(fit, 0); }); } }
  new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true });
  addEventListener('resize', function () {
    document.querySelectorAll('section[data-cms-height]').forEach(reset);
    queue();
  });
  addEventListener('load', queue);
  document.addEventListener('load', queue, true);
  if (document.fonts) document.fonts.ready.then(queue);
})();
</script>"""


def element_end(page, start):
    """End index of the <div> that opens at `start` (counts nested divs)."""
    depth, pos = 0, start
    tag = re.compile(r'<(/?)div\b[^>]*>')
    while True:
        m = tag.search(page, pos)
        depth += -1 if m.group(1) else 1
        pos = m.end()
        if depth == 0:
            return pos


def hours_rows_of(row):
    """(label <p>, [open1, close1, open2, close2] <p>s, shift-2 element)."""
    label_box, times = kids(row)[0], kids(row)[1]
    shifts = kids(times)
    stamps = [p for shift in shifts for p in shift.find_all('p')]
    return label_box.find('p'), stamps, shifts[1] if len(shifts) > 1 else None


def render_hours(page, rows, locale):
    shown = [r for r in rows if not r.get('hidden')]
    for r in shown:
        if r.get('label_en') and r.get('label_is'):
            locale['text'][r['label_en']] = r['label_is']
    for cls, kind in HOURS_CONTAINERS:
        pos = 0
        while True:
            a = page.find(f'<div class="{cls}"', pos)
            if a < 0:
                break
            b = element_end(page, a)
            if 'Every day' not in page[a:b] and 'hours-rows' not in page[a:b]:
                pos = b
                continue
            soup = BeautifulSoup(page[a:b], 'html.parser')
            box = soup.find('div')
            row = kids(box)[0]
            wrap = soup.new_tag('div', attrs={'class': f'hours-rows hours-rows--{kind}'})
            for r in shown:
                copy_row = copy.copy(row)
                label, stamps, second = hours_rows_of(copy_row)
                set_text(label, r['label_en'])
                values = [r.get('open_1'), r.get('close_1'), r.get('open_2'), r.get('close_2')]
                for p, v in zip(stamps, values):
                    if v:
                        set_text(p, v.strip())
                if second is not None and not (r.get('open_2') and r.get('close_2')):
                    second.extract()
                wrap.append(copy_row)
            row.replace_with(wrap)
            if not shown:
                wrap.extract()
            html = str(soup)
            page = page[:a] + html + page[b:]
            pos = a + len(html)
    return page.replace('</body>', HOURS_CSS + '</body>', 1)


# ----------------------------------------------------------------------------
# Search engines: opening hours in the structured data, and the /is/ page

JSON_LD = re.compile(r'(<script type="application/ld\+json">)(.*?)(</script>)', re.S)


def structured_hours(page, rows):
    """Structured data shows the hours of the visible "Every day" row. With no
    such row the hours are left out: better none than wrong ones."""
    row = next((r for r in rows if not r.get('hidden')
                and (r.get('label_en') or '').strip().lower() == 'every day'), None)
    m = JSON_LD.search(page)
    data = json.loads(m[2])
    data.pop('openingHours', None)
    if row:
        shifts = [(row.get(f'open_{i}'), row.get(f'close_{i}')) for i in (1, 2)]
        data['openingHours'] = [f'Mo-Su {a.strip()}-{b.strip()}' for a, b in shifts if a and b]
    return page[:m.start(2)] + json.dumps(data, ensure_ascii=False) + page[m.end(2):]


def icelandic_page(page, locale):
    """dist/is/index.html: the same page with an Icelandic <head> and its own
    address, so Google can list it. The text itself is swapped by script.js."""
    ui = locale['ui']
    title = re.search(r'<title>(.*?)</title>', page)[1]
    description = re.search(r'<meta name="description" content="(.*?)">', page)[1]
    alt = 'Kjartan holding fresh seafood skewers'

    def swap(old, new, count=1):
        nonlocal page
        if page.count(old) < 1:
            raise SystemExit(f'/is/ page: not found in the template: {old}')
        page = page.replace(old, new, count)

    swap('<html lang="en">', '<html lang="is" data-page-lang="is">')
    swap(f'<title>{title}</title>', f'<title data-en="{title}">{ui[title]}</title>')
    swap(f'<meta name="description" content="{description}">',
         f'<meta name="description" content="{ui[description]}" data-en="{description}">')
    swap(f'<meta property="og:title" content="{title}">', f'<meta property="og:title" content="{ui[title]}">')
    swap(f'<meta property="og:description" content="{description}">',
         f'<meta property="og:description" content="{ui[description]}">')
    swap('<link rel="canonical" href="https://seabaron.is/">', '<link rel="canonical" href="https://seabaron.is/is/">')
    swap('<meta property="og:url" content="https://seabaron.is/">',
         '<meta property="og:url" content="https://seabaron.is/is/">')
    page = re.sub(r'(<meta property="og:image:alt" content=")[^"]*', lambda m: m[1] + ui[alt], page, count=1)
    swap('<meta property="og:locale" content="en_GB">', '<meta property="og:locale" content="is_IS">')
    swap('<meta property="og:locale:alternate" content="is_IS">',
         '<meta property="og:locale:alternate" content="en_GB">')
    # The page sits one folder down.
    return re.sub(r"""(["'(;]|, )(assets/|locales/|styles\.min\.css|script\.min\.js)""", r'\1../\2', page)


# ----------------------------------------------------------------------------
# Building dist/

def render():
    page = open(os.path.join(TEMPLATE, 'index.html'), encoding='utf-8').read()
    locale = read_locale(os.path.join(TEMPLATE, 'locales', 'is.js'))
    design = extract(page, locale)
    content = json.load(open(CONTENT, encoding='utf-8'))
    # Items marked "Hide from the site" stay in the CMS but are left out here.
    shown = lambda items: [i for i in items if not i.get('hidden')]
    content['dishes'] = shown(content['dishes'])
    for key in ('items', 'beer', 'more_items'):
        content['drinks'][key] = shown(content['drinks'][key])
    content['extras']['sauces'] = shown(content['extras']['sauces'])
    # Dishes are shown grouped by category (Seafood, Vegetarian, Specials),
    # in the CMS order inside each group.
    # Descriptions are shown without a closing full stop (as in the design).
    for d in content['dishes']:
        for k in ('description_en', 'description_is'):
            if d.get(k):
                d[k] = d[k].rstrip().rstrip('.').rstrip()
    category_of = lambda d: d.get('category') if d.get('category') in CATEGORIES else 'specials'
    content['dishes'].sort(key=lambda d: CATEGORIES.index(category_of(d)))

    if os.path.exists(DIST):
        shutil.rmtree(DIST)
    shutil.copytree(TEMPLATE, DIST)

    # Which design card each photo belongs to (an unchanged photo keeps the
    # design's own image, crop and sizes).
    design_photo = {d['photo']: i for i, d in enumerate(design['dishes'])}
    photo_cache = {}

    # Icelandic: only what differs from the design is written.
    def translate(en, is_, en0=None, is0=None):
        if not (en and is_) or (en == en0 and is_ == is0):
            return
        if '/' in en and len(words(en)) == len(words(is_)):
            for w_en, w_is in zip(words(en), words(is_)):
                if w_en != w_is:
                    locale['text'][w_en] = w_is
        else:
            locale['text'][en] = is_

    for dish in content['dishes']:
        base = design_photo.get(dish.get('photo'))
        d0 = design['dishes'][base] if base is not None else {}
        translate(dish['name_en'], dish.get('name_is'), d0.get('name_en'), d0.get('name_is'))
        translate(dish['description_en'], dish.get('description_is'),
                  d0.get('description_en'), d0.get('description_is'))

    g0 = design['drinks']
    for key in ('items', 'beer', 'more_items'):
        old = {d['name_en']: d.get('name_is') for d in g0[key]}
        for item in content['drinks'][key]:
            translate(item['name_en'], item.get('name_is'), item['name_en'], old.get(item['name_en']))
    wines = content['drinks']['wine']
    if isinstance(wines, dict):
        wines = [wines]
    wines = [w for w in wines if not w.get('hidden')]
    wine0 = g0['wine']
    for w in wines:
        translate(w['name_en'], w.get('name_is'), wine0['name_en'], wine0['name_is'])
    old = {d['name_en']: d.get('name_is') for d in design['extras']['sauces']}
    for item in content['extras']['sauces']:
        translate(item['name_en'], item.get('name_is'), item['name_en'], old.get(item['name_en']))
    bread, bread0 = content['extras']['bread'], design['extras']['bread']
    translate(bread['name_en'], bread.get('name_is'), bread0['name_en'], bread0['name_is'])

    for layout in LAYOUTS:
        a, b = menu_bounds(page, layout)
        menu = Menu(page[a:b], layout)
        soup = menu.soup

        cards = []
        for dish in content['dishes']:
            base = design_photo.get(dish.get('photo'))
            card = copy.copy(menu.dishes[base if base is not None else GENERIC_CARD])
            d0 = design['dishes'][base] if base is not None else {}
            part = menu.dish_parts(card)
            if dish['name_en'] != d0.get('name_en'):
                set_text(part['name'], dish['name_en'])
            if dish['description_en'] != d0.get('description_en'):
                set_text(part['description'], dish['description_en'])
            if dish['price'] != d0.get('price'):
                set_price(part['price'], dish['price'], soup)
            if base is None:
                if dish.get('photo'):
                    set_photo(part['photo'], dish['photo'], photo_cache)
                if card.get('data-name'):
                    card['data-name'] = 'dish'
            category = dish.get('category') if dish.get('category') in CATEGORIES else 'specials'
            card['data-category'] = category
            cards.append(card)

        drinks, extras = menu.drinks, menu.extras
        drinks['data-category'], extras['data-category'] = 'drinks', 'extras'
        g = menu.drink_groups()
        for key in ('items', 'beer', 'more_items'):
            fill_rows(g[key], content['drinks'][key], soup)
        wine_box = kids(g['wine'])[1]
        wine_model = copy.copy(kids(wine_box)[0])
        for row in kids(wine_box):
            row.extract()
        for w in wines:
            wine_row = copy.copy(wine_model)
            write_name(wine_row, w['name_en'])
            glass_row, bottle_row = kids(kids(kids(wine_row)[1])[0])
            set_price(kids(glass_row)[1].find('p'), w['price_glass'], soup)
            bottles = [w['price_bottle']] + ([w['price_bottle_2']] if w.get('price_bottle_2') else [])
            set_prices(kids(bottle_row)[1].find('p'), bottles, soup)
            wine_box.append(wine_row)

        e = menu.extra_groups()
        fill_rows(e['sauces'], content['extras']['sauces'], soup)
        bread_row = kids(kids(e['bread'])[1])[0]
        write_row(bread_row, bread['name_en'], bread['price'], soup)

        # A group with nothing left to show goes away with its title
        # ("Beer", "Sauces"...), and so does a card with no groups.
        empty = [
            (g['items'], not content['drinks']['items']),
            (g['beer'].parent, not content['drinks']['beer']),
            (g['wine'], not wines),
            (g['more_items'], not content['drinks']['more_items']),
            (e['sauces'].parent, not content['extras']['sauces']),
            (e['bread'], bread.get('hidden')),
        ]
        for group, gone in empty:
            if gone:
                group.extract()
        shown_cards = [c for c in (drinks, extras) if kids(kids(c)[2])]

        cards += shown_cards
        if layout == 'layout-desktop':
            model = copy.copy(menu.pages[0])
            model.clear()
            for p in menu.pages:
                p.extract()
            for start in range(0, len(cards), PER_PAGE):
                page_el = copy.copy(model)
                for card in cards[start:start + PER_PAGE]:
                    page_el.append(card)
                menu.track.append(page_el)
        else:
            for c in kids(menu.list):
                c.extract()
            for card in cards:
                menu.list.append(card)

        page = page[:a] + str(soup) + page[b:]

    rows = []
    if os.path.exists(HOURS):
        rows = json.load(open(HOURS, encoding='utf-8'))['rows']
        page = render_hours(page, rows, locale)
        page = structured_hours(page, rows)

    with open(os.path.join(DIST, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(page_text.add(page, 'en', content, rows, JSON_LD))
    os.makedirs(os.path.join(DIST, 'is'), exist_ok=True)
    with open(os.path.join(DIST, 'is', 'index.html'), 'w', encoding='utf-8') as f:
        f.write(page_text.add(icelandic_page(page, locale), 'is', content, rows, JSON_LD))
    write_locale(os.path.join(DIST, 'locales'), locale)
    for name in ('index.html', 'is/index.html', 'sitemap.xml', 'robots.txt', 'script.js', 'script.min.js'):
        path = os.path.join(DIST, name)
        with open(path, encoding='utf-8') as f:
            source = f.read()
        with open(path, 'w', encoding='utf-8') as f:
            f.write(source.replace(f'//{TEMPLATE_HOST}', f'//{LINK_HOST}').replace(TEMPLATE_HOST, SITE_HOST))
    write_security_policy()
    print(f'dist/ built: {len(content["dishes"])} dishes, {len(photo_cache)} new photos')


def write_security_policy():
    """Fill in Content-Security-Policy in dist/_headers: what the pages may load.

    Inline scripts are allowed by their exact hash, taken from the finished
    pages, so editing one needs no change here. A new outside service (video,
    map, analytics) does: add its address to the matching line below, or the
    browser will block it.
    """
    hashes = set()
    for name in ('index.html', 'is/index.html', '404.html'):
        with open(os.path.join(DIST, name), encoding='utf-8', newline='') as f:
            for attrs, code in re.findall(r'<script([^>]*)>(.*?)</script>', f.read(), re.S):
                if code.strip() and 'ld+json' not in attrs:
                    digest = hashlib.sha256(code.encode('utf-8')).digest()
                    hashes.add(f"'sha256-{base64.b64encode(digest).decode()}'")
    policy = '; '.join([
        "default-src 'self'",
        ' '.join(["script-src 'self'", *sorted(hashes)]),
        "style-src 'self' 'unsafe-inline'",      # the design places items with style=""
        "img-src 'self' data: https://res.cloudinary.com",
        "media-src 'self' https://res.cloudinary.com",
        "font-src 'self'",
        "connect-src 'self'",
        "frame-src https://www.tiktok.com",      # the soup video
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
        'upgrade-insecure-requests',
    ])
    path = os.path.join(DIST, '_headers')
    with open(path, encoding='utf-8') as f:
        headers = f.read()
    assert headers.startswith('/*\n'), '_headers must start with the /* block'
    with open(path, 'w', encoding='utf-8') as f:
        f.write(headers.replace('/*\n', f'/*\n  Content-Security-Policy: {policy}\n', 1))


def write_extracted():
    page = open(os.path.join(TEMPLATE, 'index.html'), encoding='utf-8').read()
    locale = read_locale(os.path.join(TEMPLATE, 'locales', 'is.js'))
    data = extract(page, locale)
    os.makedirs(os.path.dirname(CONTENT), exist_ok=True)
    with open(CONTENT, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write('\n')
    # Each dish's photo as the CMS shows it (the site itself keeps the
    # design's own images and crops for these).
    menu = Menu(page[slice(*menu_bounds(page, 'layout-mobile'))], 'layout-mobile')
    os.makedirs(os.path.join(MEDIA, 'dishes'), exist_ok=True)
    for dish, card in zip(data['dishes'], menu.dishes):
        img = Menu.dish_parts(card)['photo']
        largest = img['srcset'].split(',')[-1].split()[0].split('?')[0]
        target = os.path.join(ROOT, dish['photo'].lstrip('/'))
        if not os.path.exists(target):
            shutil.copyfile(os.path.join(TEMPLATE, largest), target)
    print('content/menu.json written')


if __name__ == '__main__':
    if '--extract' in sys.argv:
        write_extracted()
    else:
        render()
