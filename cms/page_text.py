"""The site's text as plain HTML, for readers that do not run JavaScript.

script.js draws the page from <template>s, so AI assistants (ChatGPT, Claude,
Perplexity...), which read only the HTML, would find it empty. This puts the
same text into the page itself. The dishes, prices and hours come from the CMS
files; TEXT repeats the site's own wording: when a text on the site changes,
change it here too. Browsers with JavaScript never show this block (a small
script in <head> hides it and the page's script removes it).
"""
import json
import re
from html import escape as e

TEXT = {
    'en': {
        'title': 'Sægreifinn (Seabaron)',
        'intro': [
            'Our signature lobster soup is known for its rich, distinctive flavour, drawn from a homemade '
            'broth slowly prepared from scratch.',
            'Thousands of shared meals, memorable moments, and over 8,000 reviews from our guests.'],
        'menu': 'Menu', 'seafood': 'Seafood', 'vegetarian': 'Vegetarian', 'specials': 'Specials',
        'drinks': 'Drinks', 'extras': 'Extras', 'glass': 'glass', 'bottle': 'bottle',
        'sauce': 'sauce', 'bread': 'Bread',
        'visit': 'Opening hours and address',
        'story': 'Our story',
        'story_text': [
            'In 2003, two old friends, Kjartan Halldórsson and Hörður Guðmannsson, opened a small fish shop '
            'selling fresh fish over the counter by Reykjavík’s Old Harbour.',
            'A few months later, tourists returning from sea-fishing trips began asking them to cook their fresh '
            'catches. Kjartan bought a grill and started cooking outside the shop. Soon, the grill moved inside, '
            'the shop became a restaurant, and lobster soup joined the menu.',
            'The rustic interior, shared tables, and relaxed atmosphere are still part of what makes Seabaron '
            'special — a place where people can sit down together, share a meal, and enjoy fresh seafood!'],
        'reservations': 'Reservations',
        'reservations_text': 'Reservations are available for groups of four or more, with up to 25 guests in one '
                             'room. Larger groups can be seated across separate rooms. For reservations, call or '
                             'email us.',
    },
    'is': {
        'title': 'Sægreifinn (Seabaron)',
        'intro': [
            'Humarsúpan okkar er bragðmikil og alveg sér á báti. Galdurinn er heimalagað soð sem fær að malla í '
            'rólegheitum.',
            'Þúsundir máltíða, margar góðar stundir og yfir 8,000 umsagnir frá gestum okkar.'],
        'menu': 'Matseðill', 'seafood': 'Sjávarfang', 'vegetarian': 'Grænmeti', 'specials': 'Sérréttir',
        'drinks': 'Drykkir', 'extras': 'Meðlæti', 'glass': 'glas', 'bottle': 'flaska',
        'sauce': '', 'bread': 'Brauð',
        'visit': 'Opnunartími og heimilisfang',
        'story': 'Sagan okkar',
        'story_text': [
            'Tveir gamlir vinir, Kjartan Halldórsson og Hörður Guðmannsson, opnuðu árið 2003 litla fiskbúð við '
            'Gömlu höfnina í Reykjavík og seldu nýjan fisk yfir borðið.',
            'Nokkrum mánuðum síðar fóru ferðamenn sem komu úr sjóstangveiði að biðja þá að elda aflann sinn. '
            'Kjartan keypti grill og fór að elda fyrir utan búðina. Fljótlega fluttist grillið inn, búðin varð að '
            'veitingastað og humarsúpan bættist á matseðilinn.',
            'Gamaldags innréttingarnar, sameiginlegu borðin og afslappaða andrúmsloftið eru enn hluti af því sem '
            'gerir Sægreifann að því sem hann er — stað þar sem fólk sest saman til borðs og nýtur fersks '
            'sjávarfangs!'],
        'reservations': 'Borðapantanir',
        'reservations_text': 'Við tökum við borðapöntunum fyrir fjóra eða fleiri, allt að 25 manns í einu rými. '
                             'Stærri hópum getum við skipt niður á fleiri rými. Hringdu eða sendu okkur línu.',
    },
}

HEAD = '''  <!-- The plain text below (see cms/page_text.py) shows only without JavaScript. -->
  <style>.has-js #page-text{display:none}#page-text{max-width:42rem;margin:0 auto;padding:2rem 1.25rem;font:1.0625rem/1.6 Oswald,sans-serif;color:#dfcba3}#page-text a{color:inherit}</style>
  <script>document.documentElement.classList.add('has-js')</script>
'''


def clean(value):
    return ' '.join(str(value or '').replace('\u00ad', '').split())


def isk(value):
    return f'{int(round(float(value))):,} ISK'


def shown(items):
    return [i for i in items if i and not i.get('hidden')]


def plain_text(lang, content, rows, contact, description):
    t = TEXT[lang]
    name = lambda i: clean(i[f'name_{lang}'])
    out = [f'<article id="page-text">', f'<h1>{e(t["title"])}</h1>']
    out.append(f'<p>{description}</p>')
    out += [f'<p>{e(p)}</p>' for p in t['intro']]

    out.append(f'<h2>{e(t["menu"])}</h2>')
    for category in ('seafood', 'vegetarian', 'specials'):
        dishes = [d for d in shown(content['dishes']) if d.get('category') == category]
        if dishes:
            out.append(f'<h3>{e(t[category])}</h3><ul>')
            out += [f'<li>{e(name(d))}: {e(clean(d[f"description_{lang}"]))}. {isk(d["price"])}</li>' for d in dishes]
            out.append('</ul>')
    drinks, extras = content['drinks'], content['extras']
    lines = [f'{name(i)}, {isk(i["price"])}' for i in shown(drinks['items'] + drinks['beer'])]
    wine = drinks['wine']
    for w in shown(wine if isinstance(wine, list) else [wine]):
        prices = [f'{isk(w["price_glass"])} {t["glass"]}'] if w.get('price_glass') else []
        prices += [f'{isk(w[k])} {t["bottle"]}' for k in ('price_bottle', 'price_bottle_2') if w.get(k)]
        lines.append(f'{name(w)}, {", ".join(prices)}')
    lines += [f'{name(i)}, {isk(i["price"])}' for i in shown(drinks['more_items'])]
    out += [f'<h3>{e(t["drinks"])}</h3><ul>', *(f'<li>{e(x)}</li>' for x in lines), '</ul>']
    lines = [f'{name(i)} {t["sauce"]}'.strip() + f', {isk(i["price"])}' for i in shown(extras['sauces'])]
    lines += [f'{t["bread"]}, {name(b)}, {isk(b["price"])}' for b in shown([extras['bread']])]
    out += [f'<h3>{e(t["extras"])}</h3><ul>', *(f'<li>{e(x)}</li>' for x in lines), '</ul>']

    out.append(f'<h2>{e(t["visit"])}</h2><ul>')
    for r in shown(rows):
        shifts = [(r.get(f'open_{i}'), r.get(f'close_{i}')) for i in (1, 2)]
        out.append(f'<li>{e(clean(r[f"label_{lang}"]))}: '
                   + e(', '.join(f'{a}–{b}' for a, b in shifts if a and b)) + '</li>')
    a = contact['address']
    out.append(f'</ul><p>{e(a["streetAddress"])}, {e(a["postalCode"])} {e(a["addressLocality"])}</p>')
    out.append(f'<h2>{e(t["reservations"])}</h2><p>{e(t["reservations_text"])} '
               f'<a href="tel:{e(contact["telephone"].replace(" ", ""))}">{e(contact["telephone"])}</a>, '
               f'<a href="mailto:{e(contact["email"])}">{e(contact["email"])}</a></p>')
    out.append(f'<h2>{e(t["story"])}</h2>')
    out += [f'<p>{e(p)}</p>' for p in t['story_text']]
    out.append('</article>')
    return '\n'.join(out)


def structured_menu(content):
    """The dishes as schema.org data, for search engines and assistants."""
    sections = []
    for category in ('seafood', 'vegetarian', 'specials'):
        items = []
        for d in shown(content['dishes']):
            if d.get('category') != category:
                continue
            item = {'@type': 'MenuItem', 'name': clean(d['name_en']), 'description': clean(d['description_en']),
                    'offers': {'@type': 'Offer', 'price': int(round(float(d['price']))), 'priceCurrency': 'ISK'}}
            if category == 'vegetarian':
                item['suitableForDiet'] = 'https://schema.org/VegetarianDiet'
            items.append(item)
        if items:
            sections.append({'@type': 'MenuSection', 'name': TEXT['en'][category], 'hasMenuItem': items})
    return {'@type': 'Menu', 'name': 'Menu', 'hasMenuSection': sections}


def add(page, lang, content, rows, json_ld):
    """Put the plain text and the structured menu into one finished page."""
    m = json_ld.search(page)
    data = json.loads(m[2])
    data['hasMenu'] = {**structured_menu(content), 'url': f'{data["url"]}#menu'}
    # "<" is escaped so that no CMS text can close the <script> element.
    page = page[:m.start(2)] + json.dumps(data, ensure_ascii=False).replace('<', '\\u003c') + page[m.end(2):]
    # The page's own description, already escaped for HTML.
    description = re.search(r'<meta name="description" content="(.*?)"', page)[1]
    root = '  <div id="root">\n'
    assert page.count(root) == 1 and page.count('</head>') == 1
    page = page.replace('</head>', HEAD + '</head>')
    return page.replace(root, plain_text(lang, content, rows, data, description) + '\n' + root)
