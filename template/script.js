/*
 * Seabaron — site behaviour (plain JavaScript, no build step).
 *
 * The page has two hand-tuned layouts, stored as <template>s in index.html:
 *   #layout-desktop  (viewport ≥ 1000px)
 *   #layout-mobile   (viewport ≤ 999px)
 * plus #nav-sheet (the full-screen navigation) and #mobile-texture.
 *
 * On load (and whenever the viewport crosses 1000px) the matching layout is
 * cloned into .site and enhanced: links, sticky header, sliders, dialogs…
 * Every enhancer returns a cleanup function so the layout can be swapped.
 */
(() => {
  'use strict';

  // The site's root folder, so asset paths also work on /is/.
  const ROOT = document.currentScript?.src ? new URL('.', document.currentScript.src).href : '';
  // Set on the Icelandic page (/is/): the language that page is in.
  const PAGE_LANG = document.documentElement.dataset.pageLang || '';

  const MOBILE_QUERY = '(max-width: 999px)';
  const MAPS_URL = 'https://www.google.com/maps/search/?api=1&query=Seabaron+Geirsgata+8+Reykjavik';
  const PHONE_DISPLAY = '+354 553 1500';
  const PHONE_TEL = 'tel:+3545531500';
  const EMAIL = 'seabaron8@gmail.com';
  // The soup frame as a plain cream sheet (Cloudinary), shown under the video.
  const VIDEO_SHEET = {
    desktop: 'v1796234022/video_soup-image.png',
    mobile: 'v1796233814/video_soup-image_mobile.png',
  };
  const TIKTOK_VIDEO = 'https://www.tiktok.com/player/v1/7708207087104298262?autoplay=1&controls=1&description=0&music_info=0';
  // The soup video as a file of our own (Cloudinary). TikTok's player now only
  // says "watch on TikTok" instead of playing, so when this is set the video
  // plays right here in the frame; TikTok is only the fallback while it is empty.
  const SOUP_VIDEO = '';

  // Text in a <p> that should become a link → where it goes.
  const LINKS = {
    'Menu': '#menu',
    'Explore menu': '#menu',
    'Reviews': '#reviews',
    'Our story': '#story',
    'Story': '#story',
    'Reservations': '#reservations',
    'Visit us': '#visit',
    'Get directions': 'https://www.google.com/maps/search/?api=1&query=Geirsgata+8+101+Reykjavik',
    [PHONE_DISPLAY]: PHONE_TEL,
    [EMAIL]: 'mailto:' + EMAIL,
    'Instagram': 'https://www.instagram.com/seabaronrvk/',
    'Facebook': 'https://www.facebook.com/saegreifinn.seabaron/',
    'Tiktok': 'https://www.tiktok.com/@seabaron.reykjavik',
    'Open Google Maps': MAPS_URL,
    'Open google maps': MAPS_URL,
    'More reviews on Google Maps': MAPS_URL,
    'More reviews on google maps': MAPS_URL,
  };

  // Mobile menu category chips → the category of cards they scroll to.
  const CATEGORY_KEYS = {
    'Seafood': 'seafood',
    'Vegetarian': 'vegetarian',
    'Specials': 'specials',
    'Drinks': 'drinks',
    'Extras': 'extras',
  };

  /* ------------------------------------------------------------------ */
  /* Language: English (in the page) and Icelandic (locales/is.js)       */
  /* ------------------------------------------------------------------ */
  //
  // The layouts in index.html are written in English. Icelandic copy lives in
  // locales/is.js, keyed by the English text of each text block (a Figma text
  // layer, the nearest element with data-node-id). A block can be split into
  // several pieces (drop cap, first line, the rest), so a translation can give
  // one string, or one piece per text piece. Switching language rewrites the
  // text in place and remembers the English, so it can always switch back.
  // Labels for screen readers, alt texts and the page title are translated too.

  const LANG_KEY = 'seabaron-lang';
  const LOCALES = window.SEABARON_LOCALES || {};
  const LANGS = ['en', ...Object.keys(LOCALES)];
  const englishText = new WeakMap();
  const englishAttrs = new WeakMap();
  const htmlOverrides = new Map();
  const ATTRS = ['aria-label', 'alt', 'title'];
  const normalize = (text) => text.replace(/\s+/g, ' ').trim();
  const head = {
    // On /is/ the head is Icelandic already; data-en keeps the English.
    title: document.querySelector('title')?.dataset.en || document.title,
    description: document.querySelector('meta[name="description"]')?.dataset.en
      || document.querySelector('meta[name="description"]')?.content || '',
  };

  function initialLanguage() {
    const asked = new URLSearchParams(location.search).get('lang');
    if (LANGS.includes(asked)) return asked;
    if (LANGS.includes(PAGE_LANG)) return PAGE_LANG;
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (LANGS.includes(saved)) return saved;
    } catch { /* storage blocked */ }
    return (navigator.language || '').toLowerCase().startsWith('is') && LANGS.includes('is') ? 'is' : 'en';
  }

  let lang = initialLanguage();

  /** A label in the current language (English if there is no translation). */
  function t(english, language = lang) {
    const locale = LOCALES[language];
    if (!locale || !english) return english;
    if (locale.ui[english]) return locale.ui[english];
    for (const [pattern, out] of locale.uiPatterns) {
      const match = english.match(new RegExp(pattern));
      if (match) return out.replace(/\$(\d)/g, (_, i) => match[i]);
    }
    return english;
  }

  function textPieces(root) {
    const pieces = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || parent.closest('script, style, template, svg, .lang-switch, .copy-status')) continue;
      if (!node.data.trim() && parent.tagName !== 'SPAN' && !englishText.has(node)) continue;
      pieces.push(node);
    }
    return pieces;
  }

  /** Spread a translation over the English pieces of one text block. */
  function fitPieces(value, english) {
    return english.map((en, i) => {
      if (i < value.length && value[i] === null) return en;
      let text = i < value.length ? value[i] : '';
      if (i === english.length - 1 && value.length > english.length) text += value.slice(english.length).join('');
      const lead = (en.match(/^\s+/) || [''])[0];
      if (lead && text && !/^\s/.test(text)) text = lead + text;
      return text;
    });
  }

  function translateBlock(block, english, locale) {
    const key = normalize(english.join(''));
    for (const [selector, en, out, media] of locale.context) {
      if (media && !matchMedia(media).matches) continue; // e.g. phone-only line breaks
      if (key !== en || !block.closest(selector)) continue;
      // Same value shapes as locale.text: one string, a list of pieces, or pieces by count.
      const pieces = typeof out === 'string' ? [out] : Array.isArray(out) ? out : out[english.length];
      return pieces ? fitPieces(pieces, english) : english;
    }
    // Prices: same figures and comma as in English, "kr" instead of "ISK".
    if (/^[\d,]+( \/ [\d,]+)* ISK$/.test(key)) return english.map((piece) => piece.replace(/ ISK$/, ' kr'));
    let value = locale.text[key];
    if (value == null) return english;
    if (typeof value === 'string') value = [value];
    else if (!Array.isArray(value)) value = value[english.length];
    return value ? fitPieces(value, english) : english;
  }

  function translateAttributes(el) {
    let saved = englishAttrs.get(el);
    if (!saved) englishAttrs.set(el, (saved = {}));
    for (const name of ATTRS) {
      const current = el.getAttribute(name);
      if (current == null) continue;
      // New English set by the page since we last looked.
      const ours = current === saved[name] || LANGS.some((code) => current === t(saved[name], code));
      if (saved[name] === undefined || !ours) saved[name] = current;
      const wanted = lang === 'en' ? saved[name] : t(saved[name]);
      if (current !== wanted) el.setAttribute(name, wanted);
    }
  }

  function applyLanguage(root = document.body) {
    const locale = lang === 'en' ? null : LOCALES[lang];
    if (root !== document.body) root = root.closest?.('[data-node-id]') || root;

    // Whole-element replacements first (restore the English ones when leaving).
    for (const [el, html] of htmlOverrides) {
      if (!el.isConnected) { htmlOverrides.delete(el); continue; }
      if (!locale && root.contains(el)) { el.innerHTML = html; htmlOverrides.delete(el); }
    }
    if (locale) {
      for (const [selector, html] of locale.html) {
        const targets = [...root.querySelectorAll(selector)];
        if (root.matches?.(selector)) targets.push(root);
        for (const el of targets) {
          if (!htmlOverrides.has(el)) htmlOverrides.set(el, el.innerHTML);
          if (el.innerHTML !== html) el.innerHTML = html;
        }
      }
    }

    const blocks = new Map();
    for (const node of textPieces(root)) {
      if (!englishText.has(node)) englishText.set(node, node.data);
      const block = node.parentElement.closest('[data-node-id]') || node.parentElement;
      if (!blocks.has(block)) blocks.set(block, []);
      blocks.get(block).push(node);
    }
    for (const [block, nodes] of blocks) {
      const english = nodes.map((node) => englishText.get(node));
      const wanted = locale ? translateBlock(block, english, locale) : english;
      nodes.forEach((node, i) => { if (node.data !== wanted[i]) node.data = wanted[i]; });
    }

    const labelled = [...root.querySelectorAll(ATTRS.map((a) => `[${a}]`).join(','))];
    if (root.nodeType === 1 && ATTRS.some((a) => root.hasAttribute(a))) labelled.push(root);
    labelled.forEach(translateAttributes);

    if (root === document.body) {
      // Reviews written in Icelandic show in Icelandic; the others stay as written (English).
      document.querySelectorAll('.review-track > *').forEach((card) => {
        const translated = textPieces(card).some((n) => englishText.has(n) && n.data !== englishText.get(n));
        card.lang = translated ? lang : 'en';
      });
      document.documentElement.lang = lang;
      document.querySelectorAll('.skip-link').forEach((link) => { link.textContent = t('Skip to content'); });
      document.title = t(head.title);
      const description = document.querySelector('meta[name="description"]');
      if (description) description.content = t(head.description);
      document.querySelectorAll('.lang-switch').forEach(updateSwitch);
    }
  }

  // Anything added later (header, dialogs, navigation sheet…) gets the language too.
  let applying = false;
  const languageObserver = new MutationObserver((records) => {
    if (applying || lang === 'en' && !htmlOverrides.size) return;
    const roots = new Set();
    for (const record of records) {
      if (record.type === 'attributes') roots.add(record.target);
      record.addedNodes.forEach((node) => {
        if (node.nodeType === 1) roots.add(node);
        else if (node.nodeType === 3 && node.parentElement) roots.add(node.parentElement);
      });
    }
    applying = true;
    roots.forEach((root) => { if (root.isConnected) applyLanguage(root); });
    languageObserver.takeRecords();
    applying = false;
  });

  function setLanguage(next) {
    if (!LANGS.includes(next) || next === lang) return;
    lang = next;
    try { localStorage.setItem(LANG_KEY, lang); } catch { /* storage blocked */ }
    // Keep the address in step, so a reload stays in the chosen language.
    try {
      const url = new URL(location.href);
      if (PAGE_LANG && lang !== PAGE_LANG) url.searchParams.set('lang', lang);
      else url.searchParams.delete('lang');
      if (url.href !== location.href) history.replaceState(history.state, '', url);
    } catch { /* opened as a local file */ }
    applying = true;
    applyLanguage(document.body);
    languageObserver.takeRecords();
    applying = false;
    // Text lengths changed: let measured layouts (spacing, carousel…) recalculate.
    requestAnimationFrame(() => dispatchEvent(new Event('resize')));
  }

  /** EN / IS in the header, navigation and footer become buttons. */
  function languageSwitch(root) {
    // The header is moved out of the layout into its own <header>, so look
    // through the whole page, not only the layout.
    const scope = root === site || root.contains?.(site) ? document : root;
    scope.querySelectorAll('p').forEach((p) => {
      if (p.classList.contains('lang-switch') || normalize(p.textContent || '') !== 'EN/IS') return;
      const spans = [...p.querySelectorAll(':scope > span')];
      if (spans.length !== 4) return;
      const [e, n, , is] = spans;
      [e, n, is].forEach((span) => { span.dataset.cls = span.className; });
      p.classList.add('lang-switch');
      p.setAttribute('role', 'group');
      p.setAttribute('aria-label', 'Choose language');
      const make = (code, label, parts) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'lang-option';
        button.dataset.lang = code;
        button.setAttribute('aria-label', label);
        parts[0].before(button);
        button.append(...parts);
        button.addEventListener('click', () => setLanguage(code));
        return button;
      };
      make('en', 'English', [e, n]);
      make('is', 'Icelandic', [is]);
      updateSwitch(p);
    });
    return noop;
  }

  // The active language takes the highlighted (aqua) style, the other one the plain style.
  function updateSwitch(p) {
    const [e, n, is] = [...p.querySelectorAll('.lang-option span')].filter((s) => s.dataset.cls);
    if (!is) return;
    const icelandic = lang === 'is';
    e.className = icelandic ? is.dataset.cls : e.dataset.cls;
    n.className = icelandic ? is.dataset.cls : n.dataset.cls;
    is.className = icelandic ? n.dataset.cls : is.dataset.cls;
    p.querySelectorAll('.lang-option').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  }

  const noop = () => {};
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // A first visit opens at the top of the page (where the opening scene plays),
  // or at the #section in the address. A reload is handled just below.
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  if (!location.hash || location.hash === '#hero') scrollTo(0, 0);

  // Reloading (or Back) keeps the visitor where they were. The saved position
  // wins over a #section left in the address by an earlier menu click, which is
  // otherwise stale as soon as the visitor scrolls on.
  const navType = performance.getEntriesByType?.('navigation')?.[0]?.type;
  let restoreY = -1; // -1: nothing saved; 0 is a real position (the very top)
  try {
    const saved = sessionStorage.getItem('sb-scroll');
    if (saved !== null && (navType === 'reload' || navType === 'back_forward')) restoreY = Math.max(0, Math.round(+saved) || 0);
  } catch { /* storage blocked */ }
  let saveScroll = restoreY < 0;
  const storeScroll = () => { if (!saveScroll) return; try { sessionStorage.setItem('sb-scroll', String(Math.round(scrollY))); } catch { /* storage blocked */ } };
  let storeTimer = 0;
  addEventListener('scroll', () => { clearTimeout(storeTimer); storeTimer = setTimeout(storeScroll, 120); }, { passive: true });
  addEventListener('pagehide', storeScroll);

  // Remember whether the visitor is using a pointer (mouse, finger) or the
  // keyboard, so focus outlines only show for keyboard use (some mobile
  // browsers show them after a tap).
  const setInput = (kind) => () => { document.documentElement.dataset.input = kind; };
  addEventListener('pointerdown', setInput('pointer'), { capture: true, passive: true });
  addEventListener('keydown', setInput('keyboard'), { capture: true });
  const clamp01 = (value, start, length) => Math.max(0, Math.min(1, (value - start) / Math.max(1, length)));
  const cloneTemplate = (id) => document.getElementById(id).content.cloneNode(true);

  /** Move all children of `from` into a new element, then put that element inside `from`. */
  function wrapContents(from, wrapper) {
    while (from.firstChild) wrapper.appendChild(from.firstChild);
    from.appendChild(wrapper);
    return wrapper;
  }

  /** Run a layout measurement as if no photo were drifting (see photoDrift). */
  function withoutDrift(scope, measure) {
    const drifting = [...scope.querySelectorAll('[data-drift]')].map((el) => [el, el.style.transform]);
    drifting.forEach(([el]) => { el.style.transform = 'none'; });
    try { return measure(); } finally { drifting.forEach(([el, transform]) => { el.style.transform = transform; }); }
  }

  /**
   * In-page links: scroll so the section starts exactly at the top of the screen
   * (just below the header when scrolling up, since the header slides back in).
   */
  /**
   * Eased scroll for the navigation links. The browser's own smooth scroll is
   * quick and abrupt over long distances; this one takes longer the further it
   * goes (0.6–1.4 s), starts and ends softly, and stops as soon as the visitor
   * scrolls, touches or presses a key.
   */
  let navScroll = 0;
  let instantNav = false;
  function smoothScrollTo(top) {
    cancelAnimationFrame(navScroll);
    const startY = scrollY;
    const distance = top - startY;
    if (instantNav || reducedMotion() || Math.abs(distance) < 2) { scrollTo({ top, behavior: 'instant' }); return; }
    const duration = Math.min(1400, Math.max(600, Math.abs(distance) * 0.3));
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const html = document.documentElement;
    html.style.scrollBehavior = 'auto';
    const stop = () => {
      cancelAnimationFrame(navScroll);
      html.style.scrollBehavior = '';
      removeEventListener('wheel', stop); removeEventListener('touchstart', stop); removeEventListener('keydown', stop);
    };
    addEventListener('wheel', stop, { passive: true });
    addEventListener('touchstart', stop, { passive: true });
    addEventListener('keydown', stop);
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / duration);
      scrollTo(0, startY + distance * ease(t));
      if (t < 1) navScroll = requestAnimationFrame(step); else stop();
    };
    navScroll = requestAnimationFrame(step);
  }

  function scrollToSection(id) {
    const target = document.querySelector(`.site #${CSS.escape(id)}`);
    if (!target) return;
    // The address shows the section, so it can be shared or reloaded
    // (replaced, not added, so Back still leaves the page in one step).
    try { history.replaceState(history.state, '', id === 'hero' ? location.pathname + location.search : `#${id}`); } catch { /* sandboxed */ }
    const header = document.querySelector('header.design-header');
    if (id === 'hero') { smoothScrollTo(0); return; }
    // Reservations: frame the postcard itself, with a strip of the photo
    // behind it showing above (about 17% of the screen), or centred when the
    // whole postcard fits with room to spare.
    const postcard = id === 'reservations' && target.querySelector('[data-photo="postcard2"]');
    if (postcard) {
      const r = postcard.getBoundingClientRect();
      const cardTop = r.top + scrollY;
      let offset = r.height <= innerHeight * 0.83 ? (innerHeight - r.height) / 2 : innerHeight * 0.17;
      if (cardTop - offset < scrollY && header) offset = Math.max(offset, header.getBoundingClientRect().height + 16);
      smoothScrollTo(Math.max(0, cardTop - offset));
      return;
    }
    // Land on the first thing in the section (heading, photo or text), not on
    // the empty space above it: it ends up 24px below the top of the screen,
    // or below the header when the header shows (it shows while scrolling up).
    // Measure without the photos' scroll drift, so the landing spot is stable.
    const drifting = [...target.querySelectorAll('[data-drift]')].map((el) => [el, el.style.transform]);
    drifting.forEach(([el]) => { el.style.transform = 'none'; });
    let first = Infinity;
    for (const el of target.querySelectorAll('img, svg, p, h1, h2, [role="heading"]')) {
      if (el.closest('.categories-backdrop, .sticky-categories')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue; // hidden photos still count: they slide in
      first = Math.min(first, r.top);
    }
    drifting.forEach(([el, transform]) => { el.style.transform = transform; });
    const sectionTop = target.getBoundingClientRect().top;
    const contentTop = (first === Infinity ? sectionTop : Math.max(sectionTop, first)) + scrollY;
    const goingUp = contentTop - 24 < scrollY;
    const headerHeight = goingUp && header ? header.getBoundingClientRect().height : 0;
    smoothScrollTo(Math.max(0, contentTop - 24 - headerHeight));
  }

  /**
   * Run `go` (a jump to a place on the page) once fonts are ready, and again
   * whenever the page changes height in the next few seconds: the pinned
   * desktop menu adds its height late, which would leave the jump short.
   * Stops as soon as the visitor scrolls, touches or presses a key.
   */
  function landWhenSettled(go) {
    const root = document.documentElement;
    const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    let done = false;
    let height = 0;
    let observer;
    const stop = () => {
      if (done) return;
      done = true;
      observer?.disconnect();
      inputs.forEach((type) => removeEventListener(type, stop));
      saveScroll = true;
      root.classList.remove('no-nav-anim');
    };
    const jump = () => {
      if (done || root.scrollHeight === height) return;
      height = root.scrollHeight;
      root.classList.add('no-nav-anim'); // the header must not slide in
      go();
    };
    const start = () => requestAnimationFrame(() => requestAnimationFrame(() => {
      jump();
      observer = new ResizeObserver(jump);
      observer.observe(document.body);
      setTimeout(stop, 2500);
    }));
    inputs.forEach((type) => addEventListener(type, stop, { passive: true }));
    const ready = () => (document.fonts?.ready || Promise.resolve()).then(start);
    if (document.readyState === 'complete') ready(); else addEventListener('load', ready, { once: true });
  }

  // After a reload: back to where the visitor was. With #section in the
  // address: to that section, measured the same way as the navigation links.
  if (restoreY >= 0) {
    landWhenSettled(() => scrollTo({ top: restoreY, behavior: 'instant' }));
  } else if (location.hash && location.hash !== '#hero') {
    let id = location.hash.slice(1);
    try { id = decodeURIComponent(id); } catch { /* broken link such as #%: no such section, open at the top */ }
    landWhenSettled(() => {
      if (!document.querySelector(`.site #${CSS.escape(id)}`)) return;
      instantNav = true; scrollToSection(id); instantNav = false;
    });
  }

  function onSectionLink(event) {
    const href = event.currentTarget.getAttribute('href');
    if (!href || !href.startsWith('#')) return;
    event.preventDefault();
    const id = href.slice(1);
    // Wait a frame so a closing navigation sheet has restored page scrolling.
    // On a phone the page jumps straight to the section (no visible scroll behind
    // the closing menu); on larger screens it still glides.
    const phone = matchMedia('(max-width: 599px)').matches;
    requestAnimationFrame(() => {
      if (phone) instantNav = true;
      scrollToSection(id);
      instantNav = false;
    });
  }

  /**
   * Mobile menu: scroll so the dish's card is the first one visible, right
   * under the sticky category chips (and the header, which shows when scrolling up).
   */
  function scrollToDish(dish) {
    const card = dish.closest('#menu .f484 > *') || dish;
    const bar = document.querySelector('.sticky-categories') || card;
    const header = document.querySelector('header.design-header');
    const gap = parseFloat(getComputedStyle(card).getPropertyValue('--u')) * 12 || 12;

    const cardTop = card.getBoundingClientRect().top + scrollY;
    const goingUp = cardTop - bar.offsetHeight < scrollY;
    const headerHeight = goingUp && header ? header.getBoundingClientRect().height : 0;
    scrollTo({
      top: cardTop - bar.offsetHeight - headerHeight - gap,
      behavior: reducedMotion() ? 'instant' : 'smooth',
    });
  }

  /* ------------------------------------------------------------------ */
  /* Links, buttons and small accessibility fixes                        */
  /* ------------------------------------------------------------------ */

  function enhanceText(root, openNav, closeNav) {
    root.querySelectorAll('p').forEach((p) => {
      const text = (p.textContent || '').trim().replace(/\s+/g, ' ');
      const href = LINKS[text];
      const isNavTrigger = text === 'Menu' && p.closest('[data-js="menu-trigger"]');

      if (href && !isNavTrigger) {
        const a = document.createElement('a');
        a.href = href;
        a.className = 'text-link';
        wrapContents(p, a);
        if (href.startsWith('#')) {
          a.addEventListener('click', closeNav);
          a.addEventListener('click', onSectionLink);
        } else if (/^https?:/.test(href)) {
          // Other websites (Google Maps, Instagram…) open in a new tab.
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
      }

      if (isNavTrigger) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'text-button';
        button.setAttribute('aria-label', 'Open navigation');
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', 'false');
        wrapContents(p, button);
        button.addEventListener('click', openNav);
      }

      if (text === 'Close') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'close-overlay';
        button.setAttribute('aria-label', 'Close navigation');
        root.querySelector('.burger').appendChild(button);
        // Tapped again while the sheet rolls away: it comes back, as the
        // header's "Menu" (in the same spot) would do.
        button.addEventListener('click', () => (navClosing ? openNav() : closeNav()));
      }
    });

    // Navigation tiles whose text isn't plain (e.g. stylised lettering).
    for (const [hook, label, href] of [['nav-story', 'Story', '#story'], ['nav-visit', 'Visit us', '#visit']]) {
      const p = root.querySelector(`[data-js="${hook}"] p`);
      if (!p) continue;
      const a = document.createElement('a');
      a.href = href;
      a.className = 'text-link';
      a.setAttribute('aria-label', label);
      wrapContents(p, a);
      a.addEventListener('click', closeNav);
      a.addEventListener('click', onSectionLink);
    }

    // The drawn first letters of "Story" and "Visit us" are separate
    // elements. Taps pass through them to the word's link (styles), and the
    // letter and the word light up together: one class on both, set from
    // the link's own pointer and focus events.
    for (const [letter, href] of [['.burger .f670', '#story'], ['.burger .f685', '#visit']]) {
      const el = root.querySelector(letter);
      const link = root.querySelector(`.burger a[href="${href}"]`);
      if (!el || !link) continue;
      let timer = 0;
      const lit = (on) => {
        clearTimeout(timer);
        link.classList.toggle('is-lit', on);
        el.classList.toggle('is-lit', on);
      };
      link.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') lit(true); });
      link.addEventListener('pointerleave', () => lit(false));
      link.addEventListener('pointerdown', () => lit(true));
      link.addEventListener('pointerup', (e) => {
        if (e.pointerType !== 'mouse') timer = setTimeout(() => lit(false), 180);
      });
      link.addEventListener('pointercancel', () => lit(false));
      link.addEventListener('focus', () => lit(link.matches(':focus-visible')));
      link.addEventListener('blur', () => lit(false));
    }

    root.querySelectorAll('img').forEach((img) => {
      img.decoding = 'async';
      if (!img.closest('#hero')) img.loading = 'lazy';
    });

    // Mobile: category chips scroll to the first card of their category
    // (cms/render.py marks every menu card with data-category).
    if (root.querySelector('.mobile')) {
      root.querySelectorAll('.mobile #menu .f481 p').forEach((p) => {
        const key = CATEGORY_KEYS[(p.textContent || '').trim()];
        const dish = key && root.querySelector(`#menu [data-category="${key}"]`);
        if (!dish) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'text-button';
        wrapContents(p, button);
        button.addEventListener('click', () => scrollToDish(dish));
      });
    }

    const reviews = root.querySelector('[data-name="Reviews / Cards"]');
    if (reviews) {
      reviews.classList.add('review-track');
      reviews.tabIndex = 0;
      reviews.setAttribute('role', 'region');
      reviews.setAttribute('aria-label', 'Guest reviews, scroll horizontally');
      // Guest reviews are quoted as written; most are in English (see applyLanguage).
      reviews.querySelectorAll(':scope > *').forEach((card) => card.setAttribute('lang', 'en'));
    }
    // The stars are drawn shapes: give each row one spoken rating.
    root.querySelectorAll('[data-name="Stars"]').forEach((stars) => {
      const count = stars.querySelectorAll(':scope > [data-name="Star"]').length || 5;
      stars.setAttribute('role', 'img');
      stars.setAttribute('aria-label', `${count} out of 5 stars`);
    });

    // Header logo → back to the hero.
    root.querySelectorAll('[data-name="Logo"]').forEach((logo) => {
      if (logo.querySelector('.logo-link')) return;
      const a = document.createElement('a');
      a.href = '#hero';
      a.className = 'logo-link';
      a.setAttribute('aria-label', 'Seabaron, back to top');
      a.addEventListener('click', closeNav);
      a.addEventListener('click', onSectionLink);
      logo.append(a);
      // The logo wrapper doesn't make a box of its own (display: contents), so the
      // link is laid over the logo mark itself; otherwise it would cover the whole
      // header and block the navigation links.
      const mark = logo.querySelector('[data-name="Logo Mark"]') || logo.firstElementChild;
      const sync = () => {
        if (!mark || !a.isConnected) return;
        const parent = a.offsetParent;
        if (!parent) return;
        const p = parent.getBoundingClientRect();
        const m = mark.getBoundingClientRect();
        // In layout pixels, even while the header is scaled (opening scene).
        const k = p.width ? parent.offsetWidth / p.width : 1;
        a.style.left = `${(m.left - p.left) * k - parent.clientLeft}px`;
        a.style.top = `${(m.top - p.top) * k - parent.clientTop}px`;
        a.style.width = `${m.width * k}px`;
        a.style.height = `${m.height * k}px`;
      };
      addEventListener('hero:intro-end', sync);
      requestAnimationFrame(sync);
      addEventListener('load', sync);
      document.fonts?.ready.then(sync);
      addEventListener('resize', sync);
      if (logo.closest('.design-header')) new ResizeObserver(sync).observe(logo.closest('.design-header'));
      const header = logo.closest('.design-header');
      if (header) new MutationObserver(() => requestAnimationFrame(sync)).observe(header, { attributes: true, attributeFilter: ['class'] });
    });

    // Footer wordmark → back to the hero too.
    // The wordmark wrapper makes no box of its own (display: contents), so
    // the link is laid exactly over the drawn wordmark; a link filling the
    // wrapper would cover the whole footer (and its Privacy/Cookie Policy).
    root.querySelectorAll('footer [data-name="Wordmark"]').forEach((mark) => {
      if (mark.querySelector('.logo-link')) return;
      const drawn = [...mark.children].find((el) => getComputedStyle(el).display !== 'contents');
      if (!drawn) return;
      const a = document.createElement('a');
      a.href = '#hero';
      a.className = 'logo-link';
      a.setAttribute('aria-label', 'Seabaron, back to top');
      a.addEventListener('click', onSectionLink);
      mark.append(a);
      const sync = () => {
        if (!a.isConnected) return;
        a.style.left = `${drawn.offsetLeft}px`;
        a.style.top = `${drawn.offsetTop}px`;
        a.style.width = `${drawn.offsetWidth}px`;
        a.style.height = `${drawn.offsetHeight}px`;
      };
      sync();
      new ResizeObserver(sync).observe(drawn);
    });

    // Contact details and opening hours stay selectable (the rest of the text isn't).
    root.querySelectorAll('p').forEach((p) => {
      if (/Geirsgata|@|\+354|\d{1,2}:\d{2}|Every day/.test(p.textContent || '')) {
        p.classList.add('selectable');
      }
    });

    root.querySelectorAll('.burger p').forEach((p) => {
      if ((p.textContent || '').trim() === 'Geirsgata 8, 101 Reykjavík' && !p.querySelector('a')) {
        const a = document.createElement('a');
        a.href = MAPS_URL;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'text-link';
        wrapContents(p, a);
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Scroll effects: story caption, postcard reveal, menu background     */
  /* ------------------------------------------------------------------ */

  function scrollEffects(root) {
    const cleanups = [];

    // Mobile: move the story caption into the story card.
    const caption = root.querySelector('.mobile #story .f535');
    const card = root.querySelector('.mobile #story .f534');
    if (caption && card) {
      const marker = document.createComment('story caption');
      caption.before(marker);
      card.append(caption);
      cleanups.push(() => marker.replaceWith(caption));
    }

    // Reservations: the photo slides up behind the postcard as soon as its own
    // top comes into view, so the section never shows an empty stretch.
    const postcard = root.querySelector('#reservations [data-photo="postcard1"] .cloud-photo-plane');
    if (postcard && !reducedMotion()) {
      const section = postcard.closest('section');
      const baseTransform = postcard.style.transform;
      let animation;
      postcard.style.visibility = 'hidden';
      const trigger = postcard.closest('[data-photo]') || section;
      const observer = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        postcard.style.visibility = '';
        animation = postcard.animate(
          [{ transform: baseTransform + ' translateY(55%)', opacity: 0 }, { transform: baseTransform, opacity: 1 }],
          { duration: 2600, easing: 'cubic-bezier(.2,.75,.25,1)' });
        observer.disconnect();
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0 });
      observer.observe(trigger);
      cleanups.push(() => { observer.disconnect(); animation?.cancel(); postcard.style.visibility = ''; });
    }

    return () => cleanups.forEach((fn) => fn());
  }

  /* ------------------------------------------------------------------ */
  /* Desktop menu: vertical scroll drives the horizontal dish carousel   */
  /* ------------------------------------------------------------------ */

  function desktopMenuCarousel(root) {
    const section = root.querySelector('.desktop #menu');
    const carousel = section?.querySelector('[data-name="Menu / Carousel"]');
    const pin = section?.querySelector('.menu-scroll-pin');
    if (!section || !carousel || !pin) return noop;

    const track = carousel.firstElementChild;
    const pages = Array.from(track.children);
    const nav = carousel.lastElementChild;

    track.classList.add('dish-track', 'scroll-driven-track');
    track.tabIndex = 0;
    track.setAttribute('role', 'region');
    track.setAttribute('aria-label', 'Menu dishes, scroll down to explore');
    nav.classList.add('carousel-navigation');
    nav.replaceChildren();

    const dots = pages.map((_, i) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'carousel-dot';
      dot.setAttribute('aria-label', `Menu page ${i + 1} of ${pages.length}`);
      nav.append(dot);
      return dot;
    });

    let start = 0;        // scrollY where the pinned carousel starts
    let distance = 1;     // total scroll distance across all pages
    let frame = 0;
    let pageHeight = 1;   // scroll distance per page
    let current = -1;

    // The pages move with a transform (not by scrolling), so the cards can
    // float outside the strip without being cut off; the strip itself stays
    // put and only hides the pages further out. The move between pages is
    // long and eased at both ends.
    let slides = [];
    let pagesX = 0;
    const slideTo = (index, animate) => {
      const target = -(pages[index].offsetLeft - pages[0].offsetLeft);
      const from = slides.length ? new DOMMatrixReadOnly(getComputedStyle(pages[0]).transform).m41 : pagesX;
      slides.forEach((a) => a.cancel());
      slides = [];
      pagesX = target;
      pages.forEach((page) => { page.style.transform = `translate3d(${target}px,0,0)`; });
      if (!animate || Math.abs(from - target) < 1) return;
      slides = pages.map((page) => page.animate(
        [{ transform: `translate3d(${from}px,0,0)` }, { transform: `translate3d(${target}px,0,0)` }],
        { duration: 2200, easing: 'cubic-bezier(.37,0,.2,1)' }));
    };

    // The page dots sit 42 design px under the tallest card of the page on
    // screen. When the page changes they glide to their new place together
    // with the cards (same length and easing), instead of jumping.
    nav.style.transition = 'none';
    let cardHeight = 0;
    let dotsGlide = null;
    const setCardHeight = (index, animate = false) => {
      const tallest = Math.max(...Array.from(pages[index].children, (el) => el.offsetHeight));
      if (Math.abs(tallest - cardHeight) < 0.5) return;
      // Where the dots are drawn right now (part-way through a glide, maybe).
      const shown = dotsGlide ? cardHeight + new DOMMatrixReadOnly(getComputedStyle(nav).transform).m42 : cardHeight;
      dotsGlide?.cancel();
      dotsGlide = null;
      carousel.style.setProperty('--active-card-height', `${tallest}px`);
      const from = shown - tallest;
      cardHeight = tallest;
      if (animate && Math.abs(from) > 0.5) {
        dotsGlide = nav.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }],
          { duration: 2200, easing: 'cubic-bezier(.37,0,.2,1)' });
        dotsGlide.finished.then(() => { dotsGlide = null; }, () => {});
      }
    };

    // Each page sits in the middle of the screen: the pinned box is as tall
    // as the tallest page (the drinks), so shorter pages are lowered by half
    // the difference. Moving to a taller or shorter page glides the box with
    // the cards (same length and easing).
    let baseTop = 16, maxTallest = 0;
    const tallestOf = (i) => Math.max(...Array.from(pages[i].children, (el) => el.offsetHeight));
    const pinTopFor = (i) => Math.max(16, baseTop + (maxTallest - tallestOf(i)) / 2);
    const placePin = (index, animate) => {
      pin.style.transition = animate ? 'top 2200ms cubic-bezier(.37,0,.2,1)' : 'none';
      pin.style.top = pinTopFor(index) + 'px';
    };

    const showPage = (index) => {
      if (index === current) return;
      const previous = current;
      current = index;
      placePin(index, previous >= 0 && !reducedMotion());
      setCardHeight(index, previous >= 0 && !reducedMotion());
      [pages[index], pages[index + 1]].filter(Boolean)
        .forEach((page) => page.querySelectorAll('img').forEach((img) => { img.loading = 'eager'; }));
      dots.forEach((dot, i) => dot.setAttribute('aria-current', String(i === index)));
      if (previous >= 0) nudge(Math.sign(index - previous));
      slideTo(index, previous >= 0 && !reducedMotion());
    };

    const onScroll = () => {
      frame = 0;
      const active = scrollY >= start - 2 && scrollY <= start + distance + 2;
      // Leaving (or re-entering) the pinned menu also sets the cards floating,
      // so the last page drifts as the page carries on scrolling.
      if (pin.dataset.scrollActive && String(active) !== pin.dataset.scrollActive) nudge(0, scrollY > start ? 1 : -1);
      pin.dataset.scrollActive = String(active);
      showPage(Math.round(clamp01(scrollY, start, distance) * (pages.length - 1)));
    };

    const layout = () => {
      const top = section.getBoundingClientRect().top + scrollY;
      const paddingTop = parseFloat(getComputedStyle(section).paddingTop);
      const carouselHeight = carousel.getBoundingClientRect().height;
      maxTallest = Math.max(...pages.map((_, i) => tallestOf(i)));
      pageHeight = Math.max(400, innerHeight * 0.85);
      distance = pageHeight * (pages.length - 1);
      // After the last page the dots sit 95 design px above the section end, as in
      // Figma: the pinned box keeps that much room (plus the dots that hang below it)
      // free at the bottom of the section.
      // Measure with the last page showing: it's the one on screen when the menu ends.
      setCardHeight(pages.length - 1);
      const overflow = Math.max(0, nav.getBoundingClientRect().bottom - pin.getBoundingClientRect().bottom);
      if (current >= 0) setCardHeight(current);
      // Centre the cards together with the dots hanging below them.
      baseTop = (innerHeight - carouselHeight - overflow) / 2;
      const pinTop = pinTopFor(0);
      placePin(current >= 0 ? current : 0, false);
      const unit = section.closest('main').offsetWidth / 1440;
      const room = overflow + 95 * unit;
      pin.style.marginBottom = room + 'px';
      section.style.height = paddingTop + carouselHeight + distance + 80 + room + 'px';
      start = top + paddingTop - pinTop;
      // Line the sticky background behind the menu up with the menu's background slice.
      section.style.setProperty('--menu-pad', `${paddingTop}px`);
      if (current >= 0) {
        slideTo(current, false);
        setCardHeight(current);
      }
      onScroll();
    };

    const scheduleScroll = () => { frame ||= requestAnimationFrame(onScroll); };
    const goTo = (index) => scrollTo({
      top: start + Math.max(0, Math.min(pages.length - 1, index)) * pageHeight,
      behavior: reducedMotion() ? 'instant' : 'smooth',
    });

    // One wheel gesture = one page, while the carousel is pinned.
    let lastWheel = 0, lockUntil = 0, locked = false, accumulated = 0;
    const onWheel = (e) => {
      if (e.ctrlKey) return;
      // A sideways swipe on a trackpad turns the pages too.
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!delta) return;
      const now = performance.now();
      if (now - lastWheel > 220 && now > lockUntil) { locked = false; accumulated = 0; }
      lastWheel = now;
      if (scrollY < start - 2 || scrollY > start + distance + 2) return;
      const index = Math.round(clamp01(scrollY, start, distance) * (pages.length - 1));
      const direction = Math.sign(delta);
      const atEdge = (index === 0 && direction < 0) || (index === pages.length - 1 && direction > 0);
      if (!locked && atEdge) return; // let the page scroll out of the carousel
      e.preventDefault();
      if (locked) return;
      accumulated += delta * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
      if (Math.abs(accumulated) < 24) return;
      locked = true;
      lockUntil = now + 700;
      goTo(index + Math.sign(accumulated));
    };

    dots.forEach((dot, i) => { dot.onclick = () => goTo(i); });

    const onKey = (e) => {
      if (e.target !== track) return;
      const index = Math.round(clamp01(scrollY, start, distance) * (pages.length - 1));
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        goTo(index + (e.key === 'ArrowRight' ? 1 : -1));
      }
    };

    // Each turn of the page sets the cards floating, as if hanging in space:
    // every card gets its own little push (sideways against the movement, up
    // or down, a turn one way or the other) and springs back to rest,
    // overshooting a touch, the way the photos drift on scroll.
    const cards = pages.flatMap((page) => Array.from(page.children));
    const float = cards.map((card, i) => ({
      card, x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0,
      kx: 0.8 + ((i * 7) % 5) * 0.12, ky: ((i * 5) % 3) - 1 || 0.6, kr: i % 2 ? 1 : -0.8,
    }));
    const STIFF = 14;  // spring (1/s²): slow, floating
    const DAMP = 5.2;  // damping (1/s): a little under critical, so it overshoots softly
    let floatFrame = 0;
    let floatTime = 0;
    const floatStep = (now) => {
      floatFrame = 0;
      const dt = Math.min(0.05, (now - (floatTime || now - 16)) / 1000);
      floatTime = now;
      let moving = false;
      for (const f of float) {
        f.vx += (-STIFF * f.x - DAMP * f.vx) * dt;
        f.vy += (-STIFF * f.y - DAMP * f.vy) * dt;
        f.vr += (-STIFF * f.r - DAMP * f.vr) * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.r += f.vr * dt;
        if (Math.abs(f.x) + Math.abs(f.y) > 0.05 || Math.abs(f.r) > 0.005 || Math.abs(f.vx) + Math.abs(f.vy) > 0.5) moving = true;
        f.card.style.transform = `translate3d(${f.x.toFixed(2)}px,${f.y.toFixed(2)}px,0) rotate(${f.r.toFixed(3)}deg)`;
      }
      if (moving) floatFrame = requestAnimationFrame(floatStep);
      else { float.forEach((f) => { f.card.style.transform = ''; Object.assign(f, { x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0 }); }); floatTime = 0; }
    };
    const nudge = (direction, vertical = 0) => {
      if (reducedMotion()) return;
      for (const f of float) {
        f.vx += direction * 110 * f.kx; // trailing behind the movement
        f.vy += 55 * f.ky + vertical * 120 * (0.8 + f.kx * 0.3);
        f.vr += (direction || vertical) * 14 * f.kr * f.kx;
      }
      if (!floatFrame) floatFrame = requestAnimationFrame(floatStep);
    };

    const resizeObserver = new ResizeObserver(layout);
    resizeObserver.observe(carousel);
    pages.forEach((page) => Array.from(page.children).forEach((el) => resizeObserver.observe(el)));
    layout();
    addEventListener('scroll', scheduleScroll, { passive: true });
    addEventListener('resize', layout);
    addEventListener('wheel', onWheel, { passive: false });
    track.addEventListener('keydown', onKey);

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      removeEventListener('scroll', scheduleScroll);
      removeEventListener('resize', layout);
      removeEventListener('wheel', onWheel);
      track.removeEventListener('keydown', onKey);
      cancelAnimationFrame(floatFrame);
      float.forEach((f) => { f.card.style.transform = ''; });
      slides.forEach((a) => a.cancel());
      pages.forEach((page) => { page.style.transform = ''; });
    };
  }

  /* ------------------------------------------------------------------ */
  /* Visit us: stack of three photos, tap/swipe to shuffle               */
  /* ------------------------------------------------------------------ */

  // Figma mobile, Visit / Photos: centre x, centre y (from the heading's top,
  // Visit / Heading at y 7454) and the turn of each photo's plane.
  const FIGMA_PILE = {
    visitus3: { x: 170.48, y: 7772.34 - 7454, turn: 71.93 },
    visitus2: { x: 190.43, y: 7763.24 - 7454, turn: -7.1 },
    visitus1: { x: 208.76, y: 7760.53 - 7454, turn: 0 },
  };

  function visitPhotoStack(root) {
    const photos = Array.from(root.querySelectorAll('#visit .cloud-photo'));
    if (photos.length !== 3) return noop;

    let order = [...photos];
    let busy = false;
    const cleanups = [];

    // The photos start exactly as laid out in Figma. Each place in the pile
    // ("slot": centre and visible angle) is remembered; clicking moves the top
    // photo to the back and every photo takes over the next slot.
    const baseRotation = (photo) => (photo.dataset.photo === 'visitus3' ? 90 : 0);
    const planeOf = (photo) => photo.querySelector('.cloud-photo-plane');
    const initialTransform = photos.map((photo) => planeOf(photo).style.transform);
    let slots = [];
    let base = [];

    const measureSlots = () => {
      // Measuring puts every photo back to its Figma place for a moment; the
      // planes' eased turn (transition) must not see that, or the photos
      // would swing there and back on screen. It comes back at the end.
      photos.forEach((photo) => { planeOf(photo).style.transition = 'none'; });
      photos.forEach((photo, i) => {
        photo.style.left = photo.style.top = photo.style.zIndex = '';
        planeOf(photo).style.transform = initialTransform[i];
      });
      base = photos.map((photo) => ({ cx: photo.offsetLeft + photo.offsetWidth / 2, cy: photo.offsetTop + photo.offsetHeight / 2 }));
      slots = photos.map((photo, i) => {
        const angle = parseFloat((initialTransform[i].match(/rotate\((-?[\d.]+)deg\)/) || [0, 0])[1]);
        return {
          cx: photo.offsetLeft + photo.offsetWidth / 2,
          cy: photo.offsetTop + photo.offsetHeight / 2,
          angle: angle - baseRotation(photo),
        };
      });
      // Phones: the pile as in the Figma mobile frame (Visit / Photos, node
      // 4606:1061), but whichever photo is on top sits in the middle, and the
      // ones under it fan out around it the way they do in Figma, whatever
      // their size (the photos differ, so fixed places per depth made the
      // pile look different after every turn).
      phone = null;
      if (innerWidth < 600) {
        const main = root.querySelector('main.design');
        const heading = root.querySelector('#visit .f585');
        if (main && heading) {
          withoutDrift(root, () => {
            const u = main.offsetWidth / 390;
            const m = main.getBoundingClientRect();
            const h = heading.getBoundingClientRect();
            // Where each photo is drawn (relative to the page edge and the
            // heading) at a given turn, in its unmoved spot.
            const at = (photo, turn) => {
              planeOf(photo).style.transform = `translate(-50%, -50%) rotate(${turn}deg)`;
              const r = planeOf(photo).getBoundingClientRect();
              return { x: r.left + r.width / 2 - m.left, y: r.top + r.height / 2 - h.top, w: r.width, h: r.height };
            };
            // The Figma pile, top photo first: how far each one under it
            // shows past the top photo's left edge, and how much lower it sits.
            const figma = [...photos].reverse().map((photo) => {
              const t = FIGMA_PILE[photo.dataset.photo];
              const r = at(photo, t.turn);
              return { left: t.x * u - r.w / 2, right: t.x * u + r.w / 2, cy: t.y * u, angle: t.turn - baseRotation(photo) };
            });
            const depths = figma.map((f) => ({
              out: figma[0].left - f.left, in: figma[0].right - f.right, down: f.cy - figma[0].cy, angle: f.angle,
            }));
            const sizes = photos.map((photo) => depths.map((d) => at(photo, baseRotation(photo) + d.angle)));
            phone = { u, depths, sizes, cx: 195 * u, cy: figma[0].cy };
            photos.forEach((photo, i) => { planeOf(photo).style.transform = initialTransform[i]; });
          });
        }
      }
      applyOrder();
      photos[0].offsetWidth; // settle in the new places before the transition comes back
      photos.forEach((photo) => { planeOf(photo).style.transition = ''; });
    };

    let phone = null;
    const applyOrder = () => order.forEach((photo, i) => {
      const depth = order.length - 1 - i;
      let slot = slots[i];
      if (phone) {
        const top = order[order.length - 1];
        const d = phone.depths[depth];
        const own = phone.sizes[photos.indexOf(photo)][depth];
        const topW = phone.sizes[photos.indexOf(top)][0].w;
        // Halfway between "shows as far past the left edge as in Figma" and
        // "stops as far short of the right edge": photos of another size
        // than in Figma then stick out about evenly, mostly to the left.
        const x = phone.cx + ((-topW / 2 - d.out + own.w / 2) + (topW / 2 - d.in - own.w / 2)) / 2;
        const y = phone.cy + d.down;
        const k = photos.indexOf(photo);
        slot = { cx: base[k].cx + x - own.x, cy: base[k].cy + y - own.y, angle: d.angle };
      }
      photo.style.zIndex = String(i + 1);
      photo.style.left = `${slot.cx - photo.offsetWidth / 2}px`;
      photo.style.top = `${slot.cy - photo.offsetHeight / 2}px`;
      planeOf(photo).style.transform =
        `translate(-50%, -50%) rotate(${baseRotation(photo) + slot.angle}deg)`;
    });

    measureSlots();
    // Only a change of width moves the pile: on phones the browser's bars
    // showing and hiding while scrolling change the height all the time.
    let lastWidth = innerWidth;
    const onResize = () => {
      if (innerWidth === lastWidth) return;
      lastWidth = innerWidth;
      measureSlots();
    };
    addEventListener('resize', onResize);
    cleanups.push(() => removeEventListener('resize', onResize));

    // Like leafing through prints on a table: the top photo is drawn out to
    // the side, lifting and turning a little, then slipped under the pile,
    // while the others settle into their new places (all eased, no jumps).
    const next = () => {
      if (busy) return;
      const top = order[order.length - 1];
      busy = true;
      if (reducedMotion()) { order = [order.pop(), ...order]; applyOrder(); busy = false; return; }
      const out = top.animate(
        [{ transform: 'none' }, { transform: 'translate(54%, -5%) rotate(10deg) scale(1.03)' }],
        { duration: 340, easing: 'cubic-bezier(.35,0,.6,.9)', fill: 'forwards' });
      cleanups.push(() => out.cancel());
      out.onfinish = () => {
        // FLIP: note where everything is drawn now, re-stack, then animate
        // each photo from there to its new place.
        const before = order.map((photo) => {
          const r = photo.getBoundingClientRect();
          return { photo, x: r.left + r.width / 2, y: r.top + r.height / 2, plane: planeOf(photo).style.transform };
        });
        order = [order.pop(), ...order];
        applyOrder();
        out.cancel();
        const moves = before.map(({ photo, x, y, plane }) => {
          const r = photo.getBoundingClientRect();
          const dx = x - (r.left + r.width / 2);
          const dy = y - (r.top + r.height / 2);
          const isTop = photo === top;
          const from = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)${isTop ? ' rotate(10deg) scale(1.03)' : ''}`;
          const timing = { duration: isTop ? 520 : 480, easing: 'cubic-bezier(.2,.6,.3,1)', delay: 0 };
          const moved = photo.animate([{ transform: from }, { transform: 'none' }], { ...timing, fill: 'backwards' });
          const turned = planeOf(photo).animate(
            [{ transform: plane }, { transform: planeOf(photo).style.transform }], { ...timing, fill: 'backwards' });
          cleanups.push(() => { moved.cancel(); turned.cancel(); });
          return moved.finished.catch(() => {});
        });
        Promise.all(moves).then(() => { busy = false; });
      };
    };

    photos.forEach((photo) => {
      photo.tabIndex = 0;
      photo.setAttribute('role', 'button');
      photo.setAttribute('aria-label', 'Show next photo of Seabaron');
      photo.style.cursor = 'pointer';
      let startX = 0, startY = 0, swiped = false;
      const down = (e) => { startX = e.clientX; startY = e.clientY; swiped = false; };
      const up = (e) => {
        const dx = Math.abs(e.clientX - startX);
        if (e.pointerType !== 'mouse' && dx > 40 && dx > Math.abs(e.clientY - startY)) { swiped = true; next(); }
      };
      const click = () => { if (!swiped) next(); swiped = false; };
      const key = (e) => {
        if (['Enter', ' ', 'ArrowRight'].includes(e.key)) { e.preventDefault(); next(); }
      };
      photo.addEventListener('pointerdown', down);
      photo.addEventListener('pointerup', up);
      photo.addEventListener('click', click);
      photo.addEventListener('keydown', key);
      cleanups.push(() => {
        photo.removeEventListener('pointerdown', down);
        photo.removeEventListener('pointerup', up);
        photo.removeEventListener('click', click);
        photo.removeEventListener('keydown', key);
      });
    });

    return () => {
      cleanups.forEach((fn) => fn());
      photos.forEach((photo, i) => {
        photo.style.left = photo.style.top = photo.style.zIndex = '';
        planeOf(photo).style.transform = initialTransform[i];
      });
    };
  }

  /* ------------------------------------------------------------------ */
  /* Drag-to-scroll sliders + auto-scrolling, looping reviews            */
  /* ------------------------------------------------------------------ */

  function sliders(root) {
    const cleanups = [];

    function makeDraggable(el) {
      el.classList.add('interactive-slider');
      el.tabIndex = 0;
      let pressed = false, startX = 0, startScroll = 0, dragged = false;
      const down = (e) => {
        if (e.pointerType === 'mouse' && e.button === 0) {
          pressed = true; dragged = false; startX = e.clientX; startScroll = el.scrollLeft;
        }
      };
      const move = (e) => {
        if (!pressed || Math.abs(e.clientX - startX) <= 5) return;
        dragged = true;
        el.setPointerCapture(e.pointerId);
        el.classList.add('is-dragging');
        el.scrollLeft = startScroll - (e.clientX - startX);
      };
      const up = () => { pressed = false; el.classList.remove('is-dragging'); };
      const click = (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false; } };
      const key = (e) => {
        if (e.target === el && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault();
          el.scrollBy({ left: (e.key === 'ArrowRight' ? 1 : -1) * el.clientWidth * 0.7, behavior: 'smooth' });
        }
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('click', click, true);
      el.addEventListener('keydown', key);
      cleanups.push(() => {
        el.removeEventListener('pointerdown', down);
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        el.removeEventListener('click', click, true);
        el.removeEventListener('keydown', key);
      });
    }

    const dishSlider = root.querySelector('[data-js="dish-slider"]');
    if (dishSlider) makeDraggable(dishSlider);

    const track = root.querySelector('.review-track');
    if (track) {
      makeDraggable(track);
      track.classList.add('infinite-reviews');
      Array.from(track.children).forEach((card) => {
        const body = card.lastElementChild;
        body.classList.add('review-body');
        body.firstElementChild?.classList.add('review-quote');
        body.lastElementChild?.classList.add('review-author');
        body.querySelectorAll('p').forEach((p) => {
          if (!(p.textContent || '').replace(/[\s​]/g, '')) p.remove();
        });
      });

      // Duplicate the cards so the strip can loop forever.
      const originals = Array.from(track.children);
      const copies = originals.map((card) => {
        // Every card's photo ready up front, so a fast swipe never shows an empty card.
        card.querySelectorAll('img[loading="lazy"]').forEach((img) => { img.loading = 'eager'; });
        const copy = card.cloneNode(true);
        copy.setAttribute('aria-hidden', 'true');
        copy.inert = true;
        track.append(copy);
        return copy;
      });

      let loopWidth = 0, frame = 0, lastTime = 0, position = 0, pauseUntil = 0;
      let visible = false, holding = false;
      const measure = () => { loopWidth = copies[0].offsetLeft - originals[0].offsetLeft; };
      measure();
      const resizeObserver = new ResizeObserver(measure);
      resizeObserver.observe(track);
      const visibility = new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; });
      visibility.observe(track);

      // The strip glides by moving the cards themselves (smooth to a fraction
      // of a pixel on every phone). Scrolling the strip would only move in
      // whole pixels on iPhones, a pixel every few frames, which stutters.
      // When the visitor takes over (touch, drag, wheel, keys) the cards'
      // shift is handed to the real scroll position, and back again after.
      const cards = [...originals, ...copies];
      // Each card on its own compositor layer: its text is drawn once and the
      // layer slides, instead of the text being redrawn at a new fraction of
      // a pixel every frame (that redrawing is what made the text shimmer).
      cards.forEach((card) => { card.style.willChange = 'transform, translate'; });
      let shift = 0;
      let auto = true; // the cards carry the position (scrollLeft stays 0)
      const setShift = (value) => {
        if (Math.abs(value - shift) < 0.005) return;
        shift = value;
        const t = value ? `${(-value).toFixed(2)}px 0` : '';
        cards.forEach((card) => { card.style.translate = t; });
      };
      const takeOver = () => {
        if (!auto) return;
        auto = false;
        const p = position;
        setShift(0);
        track.scrollLeft = p;
      };
      const pause = () => { takeOver(); pauseUntil = performance.now() + 650; };
      const hold = () => { holding = true; pause(); };
      const release = () => { if (!holding) return; holding = false; pause(); };
      // Jump back to the first set of cards only once the strip has come to
      // rest: moving the scroll position during a flick (iPhone momentum)
      // makes the cards flash.
      let lastScroll = 0, settle = 0;
      const wrap = () => {
        if (auto) return;
        lastScroll = performance.now();
        position = track.scrollLeft;
        clearTimeout(settle);
        settle = setTimeout(() => {
          if (auto || holding) return;
          position = track.scrollLeft;
          if (loopWidth && position >= loopWidth) { position -= loopWidth; track.scrollLeft = position; }
        }, 180);
      };
      // Capture: before the drag handler reads the scroll position.
      track.addEventListener('pointerdown', hold, true);
      track.addEventListener('touchstart', hold, { passive: true, capture: true });
      addEventListener('pointerup', release);
      addEventListener('pointercancel', release);
      addEventListener('touchend', release, { passive: true });
      addEventListener('touchcancel', release, { passive: true });
      track.addEventListener('wheel', pause, { passive: true });
      track.addEventListener('keydown', pause, true);
      track.addEventListener('scroll', wrap, { passive: true });

      const motion = matchMedia('(prefers-reduced-motion:reduce)');
      const speed = root.querySelector('.desktop') ? 0.02 : 0.022; // px per ms
      const tick = (time) => {
        const dt = Math.min(time - lastTime, 50);
        lastTime = time;
        if (visible && !document.hidden && !motion.matches && !holding && time > pauseUntil && time - lastScroll > 400 && loopWidth) {
          if (!auto) {
            // Hand the position back to the cards, where it can move smoothly.
            position = track.scrollLeft;
            auto = true;
            track.scrollLeft = 0;
          }
          position = (position + dt * speed) % loopWidth;
          setShift(position);
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);

      cleanups.push(() => {
        cancelAnimationFrame(frame);
        clearTimeout(settle);
        resizeObserver.disconnect();
        visibility.disconnect();
        copies.forEach((c) => c.remove());
        originals.forEach((c) => { c.style.translate = ''; c.style.willChange = ''; });
        track.removeEventListener('pointerdown', hold, true);
        removeEventListener('pointerup', release);
        removeEventListener('pointercancel', release);
        removeEventListener('touchend', release);
        removeEventListener('touchcancel', release);
        track.removeEventListener('touchstart', hold, true);
        track.removeEventListener('wheel', pause);
        track.removeEventListener('keydown', pause, true);
        track.removeEventListener('scroll', wrap);
      });
    }

    return () => cleanups.forEach((fn) => fn());
  }

  /* ------------------------------------------------------------------ */
  /* Phone & email: copy to clipboard instead of opening an app          */
  /* ------------------------------------------------------------------ */

  function copyContacts(root) {
    const timers = [];

    function announce(message) {
      let status = document.querySelector('.copy-status');
      if (!status) {
        status = document.createElement('div');
        status.className = 'copy-status';
        status.setAttribute('role', 'status');
        document.body.append(status);
      }
      status.textContent = message;
      status.hidden = false;
      timers.push(setTimeout(() => { status.hidden = true; }, 3000));
    }

    // Phones and tablets: a tap calls or opens the mail app. With a mouse,
    // where tel: and mailto: rarely lead anywhere, a click copies instead.
    const mouse = matchMedia('(hover: hover) and (pointer: fine)');
    root.querySelectorAll('a[href^="mailto:"],a[href^="tel:"]').forEach((link) => {
      const isPhone = link.href.startsWith('tel:');
      const value = isPhone ? PHONE_DISPLAY : link.href.replace('mailto:', '');
      link.classList.add('copy-contact');
      if (mouse.matches) link.setAttribute('aria-label', `Copy ${isPhone ? 'phone number' : 'email'} ${value}`);
      link.onclick = async (event) => {
        if (!mouse.matches) return;
        event.preventDefault();
        try {
          await navigator.clipboard.writeText(value);
          announce(t(isPhone ? 'Phone number copied' : 'Email copied'));
        } catch {
          announce(t('Copy: ' + value));
        }
      };
    });

    // Credit link in the footer.
    root.querySelectorAll('span').forEach((span) => {
      if ((span.textContent || '').trim() === 'Emiliia Shkorpil' && !span.querySelector('a')) {
        const a = document.createElement('a');
        a.href = 'https://www.behance.net/shkorpil';
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'text-link';
        a.textContent = span.textContent;
        span.replaceChildren(a);
      }
    });

    return () => {
      timers.forEach(clearTimeout);
      document.querySelector('.copy-status')?.remove();
    };
  }

  /* ------------------------------------------------------------------ */
  /* Postcards: lobster-soup video and reservation card open enlarged    */
  /* ------------------------------------------------------------------ */

  /** CSS-style cubic-bezier easing as a function of time (0–1). */
  function cubicBezier(x1, y1, x2, y2) {
    const bez = (t, a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
    return (x) => {
      let lo = 0; let hi = 1;
      for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (bez(mid, x1, x2) < x) lo = mid; else hi = mid; }
      return bez((lo + hi) / 2, y1, y2);
    };
  }

  function postcards(root) {
    const cleanups = [];
    const isMobile = !!root.querySelector('.mobile');
    let closeOpen;

    function open(card, kind) {
      closeOpen?.();
      const returnFocus = document.activeElement;

      const dialog = document.createElement('dialog');
      dialog.className = 'postcard-dialog';
      dialog.setAttribute('aria-label', kind === 'video' ? 'Lobster soup video' : 'Reservation postcard');

      const frame = document.createElement('div');
      frame.className = `design ${isMobile ? 'mobile' : 'desktop'} enlarged-card ${kind}`;
      // Design size of the enlarged card, in layout units.
      const width = kind === 'video' ? (isMobile ? 378 : 1128) : (isMobile ? 390 : 1440);
      const height = kind === 'video' ? (isMobile ? 252.335 : 753) : (isMobile ? 265 : 841);

      const content = card.cloneNode(true);
      content.classList.add('enlarged-content');
      content.querySelectorAll('.video-link, .postcard-marks').forEach((el) => el.remove());
      // The copy must show its pictures straight away (no lazy loading inside the pop-up).
      content.querySelectorAll('img').forEach((img) => { img.loading = 'eager'; img.decoding = 'sync'; });
      // Handwriting already written on the page shows in full in the copy.
      // Writing not yet surfaced on the page surfaces in the copy once the card
      // has arrived, and then stays written on the page (it doesn't surface a
      // second time when the visitor scrolls to it later).
      const pageNotes = [...card.querySelectorAll('[data-ink]')];
      const freshNotes = [];
      content.querySelectorAll('[data-ink]').forEach((el, i) => {
        el.style.removeProperty('filter');
        delete el.dataset.inkDone;
        const original = pageNotes[i];
        if (inkApi && original && inkApi.pending(original)) {
          el.classList.add('ink-pending');
          freshNotes.push(el);
          inkApi.settle(original);
        } else {
          el.classList.remove('ink-pending');
        }
      });
      const surfaceNotes = () => {
        const api = inkApi;
        freshNotes.splice(0).forEach((el) => (api ? api.surface(el) : el.classList.remove('ink-pending')));
      };
      content.querySelectorAll('[data-drift]').forEach((el) => { el.style.transform = ''; });
      content.querySelectorAll('.copy-contact').forEach((el) => {
        const a = document.createElement('a');
        a.href = (el.textContent || '').includes('@') ? 'mailto:' + EMAIL : PHONE_TEL;
        a.textContent = el.textContent;
        el.replaceWith(a);
      });
      frame.append(content);
      dialog.append(frame);
      document.body.append(dialog);

      const fit = () => {
        const unit = Math.min((innerWidth - 24) / width, (innerHeight - 56) / height);
        frame.style.setProperty('--u', unit + 'px');
        frame.style.width = width * unit + 'px';
        frame.style.height = height * unit + 'px';
      };
      fit();
      addEventListener('resize', fit);

      // The player starts loading straight away, hidden, while the card is
      // still on its way; it shows (and plays) once the card has arrived and
      // the player is ready, whichever comes last.
      let player;
      let arrived = false;
      let loaded = false;
      // A copy of the soup photo covers the player's window until the video is
      // ready (and again as it closes), so the frame never looks empty.
      let cover;
      let sheet;
      // "Ready" is when the player says it is playing (TikTok's player posts
      // messages), or a little after its page loads if it never says so.
      let shown = false;
      const showVideo = () => {
        if (shown || !player || !arrived || !loaded) return;
        shown = true;
        if (player.tagName === 'VIDEO') {
          // Sound on (the visitor has just clicked play); muted if the browser insists.
          player.play().catch(() => { player.muted = true; player.play().catch(() => {}); });
        }
        for (const el of [cover, sheet && content.querySelector('.cloud-photo:not(.video-sheet):not(.video-cover)')]) {
          el?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, easing: 'ease-out', fill: 'forwards' });
        }
      };
      let fallback;
      const onPlayerMessage = (event) => {
        if (!player || event.source !== player.contentWindow) return;
        const text = typeof event.data === 'string' ? event.data : JSON.stringify(event.data || '');
        if (/onStateChange[^}]*"value"\s*:\s*1|"playing"|onPlayerReady/i.test(text)) {
          clearTimeout(fallback);
          fallback = setTimeout(() => { loaded = true; showVideo(); }, /onPlayerReady/i.test(text) ? 500 : 0);
        }
      };
      if (kind === 'video') addEventListener('message', onPlayerMessage);
      const loadVideo = () => {
        if (kind !== 'video' || player) return;
        const playerWindow = document.createElement('div');
        playerWindow.className = 'postcard-player-window';
        if (SOUP_VIDEO) {
          player = document.createElement('video');
          player.className = 'postcard-player is-file';
          player.setAttribute('aria-label', t('Seabaron lobster soup video'));
          player.controls = true;
          player.playsInline = true;
          player.preload = 'auto';
          player.addEventListener('canplay', () => { loaded = true; showVideo(); }, { once: true });
          player.src = SOUP_VIDEO;
        } else {
          player = document.createElement('iframe');
          player.className = 'postcard-player';
          player.title = t('Seabaron lobster soup video');
          player.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
          player.allowFullscreen = true;
          player.referrerPolicy = 'strict-origin-when-cross-origin';
          player.addEventListener('load', () => {
            fallback = setTimeout(() => { loaded = true; showVideo(); }, 1800);
          }, { once: true });
          player.src = TIKTOK_VIDEO;
        }
        playerWindow.append(player);
        const photo = content.querySelector('.cloud-photo');
        if (photo) {
          // Under the player: the same frame as a plain cream sheet. The video
          // sits on it exactly where the photo's window is; once it plays the
          // soup photo fades away, so nothing of the photo shows round the
          // video's edges on any screen.
          sheet = photo.cloneNode(true);
          sheet.classList.add('video-sheet');
          sheet.removeAttribute('data-photo');
          sheet.setAttribute('aria-hidden', 'true');
          // <source> too: the AVIF versions would otherwise still show the photo.
          sheet.querySelectorAll('img, source').forEach((img) => {
            if (img.tagName === 'IMG') img.alt = '';
            for (const attr of ['src', 'srcset']) {
              const value = img.getAttribute(attr);
              if (value) img.setAttribute(attr, value.replace(/v\d+\/signature_soup-image(_mobile)?\.png/g, (m, mobile) => (mobile ? VIDEO_SHEET.mobile : VIDEO_SHEET.desktop)));
            }
          });
          sheet.append(playerWindow);
          photo.before(sheet);
        } else {
          content.append(playerWindow);
        }
        if (photo) {
          cover = photo.cloneNode(true);
          cover.classList.add('video-cover');
          cover.removeAttribute('data-photo');
          cover.setAttribute('aria-hidden', 'true');
          content.append(cover);
        }
      };
      const startVideo = () => { arrived = true; showVideo(); };
      loadVideo();

      const cleanupContacts = copyContacts(frame);
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      const motion = !reducedMotion();
      // Tilt of the card on the page (Figma), plus any drift it has right now.
      const baseTilt = kind === 'video' ? (isMobile ? -9 : 1.36) : 0;
      const measured = card.querySelector('[data-photo="postcard2"]') || card;
      const pageTilt = () => {
        const drift = card.closest('[data-drift]')?.style.transform.match(/rotate\((-?[\d.]+)deg\)/);
        return baseTilt + (drift ? parseFloat(drift[1]) : 0);
      };
      // The flight between the card's place on the page and the middle of the
      // screen, as one unbroken movement sampled from smooth curves (so the
      // speed never jumps): it lifts a touch, grows and straightens on the
      // way, and sways a hair past level near the middle. `out` runs it from
      // the page to the middle; otherwise it runs the very same path back.
      const flightPath = (out) => {
        const now = measured.getBoundingClientRect();
        const to = frame.getBoundingClientRect();
        const dx = now.left + now.width / 2 - to.left - to.width / 2;
        const dy = now.top + now.height / 2 - to.top - to.height / 2;
        // Layout widths, so the card's tilt does not inflate the size.
        const k0 = (parseFloat(getComputedStyle(measured).width) || measured.offsetWidth) / (parseFloat(getComputedStyle(frame).width) || frame.offsetWidth);
        const tilt = pageTilt();
        const ease = cubicBezier(0.42, 0, 0.12, 1);
        const sway = tilt >= 0 ? -0.7 : 0.7;
        const keyframes = [];
        for (let i = 0; i <= 60; i++) {
          const e = out ? ease(i / 60) : 1 - ease(i / 60);
          const lift = 1 + 0.035 * Math.sin(Math.PI * Math.min(1, e * 1.15));
          const k = (k0 + (1 - k0) * e) * lift;
          const r = tilt * (1 - e) ** 1.4 + sway * Math.sin(Math.PI * e) * e ** 2;
          keyframes.push({ transform: `translate(${(dx * (1 - e)).toFixed(2)}px,${(dy * (1 - e)).toFixed(2)}px) scale(${k.toFixed(5)}) rotate(${r.toFixed(3)}deg)` });
        }
        return keyframes;
      };
      const FLIGHT = 1100;
      let flight;
      let closing = false;

      closeOpen = () => {
        if (closing) return;
        closing = true;
        const finish = () => {
          dialog.close();
          dialog.remove();
          if (kind === 'video') card.style.visibility = '';
          removeEventListener('message', onPlayerMessage);
          clearTimeout(fallback);
          cleanupContacts();
          removeEventListener('resize', fit);
          document.body.style.overflow = previousOverflow;
          returnFocus?.focus({ preventScroll: true });
          closeOpen = undefined;
        };
        if (!motion || !dialog.isConnected) { finish(); return; }
        // Back to its place on the page along the same path, just as slowly
        // and smoothly as it came; the video fades first, then the veil lifts.
        flight?.cancel();
        // The soup photo comes back over the video before the card flies home.
        for (const el of [cover, content.querySelector('.cloud-photo:not(.video-sheet):not(.video-cover)')]) {
          if (!el) continue;
          const shown = getComputedStyle(el).opacity;
          el.getAnimations().forEach((a) => a.cancel());
          el.animate([{ opacity: shown }, { opacity: 1 }], { duration: 220, fill: 'forwards' });
        }
        close.style.opacity = '0';
        frame.style.willChange = 'transform';
        dialog.classList.add('is-veiled');
        const back = frame.animate(flightPath(false), { duration: FLIGHT, easing: 'linear', fill: 'forwards' });
        back.finished.then(finish, finish);
      };
      dialog.addEventListener('cancel', (e) => { e.preventDefault(); closeOpen?.(); });
      dialog.addEventListener('click', (e) => { if (e.target === dialog) closeOpen?.(); });

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'postcard-close';
      // A word, like the menu's and the policies' Close, not a × sign.
      close.textContent = t('Close');
      close.onclick = () => closeOpen?.();
      dialog.append(close);
      if (motion) dialog.classList.add('is-veiled');
      dialog.showModal();
      close.focus({ preventScroll: true });

      if (!motion) { surfaceNotes(); startVideo(); return; }


      // The card leaves the page and glides to the middle of the screen.
      if (kind === 'video') card.style.visibility = 'hidden';
      frame.style.willChange = 'transform';
      flight = frame.animate(flightPath(true), { duration: FLIGHT, easing: 'linear' });
      flight.finished.then(() => { frame.style.willChange = ''; }, () => {});
      requestAnimationFrame(() => dialog.classList.remove('is-veiled'));
      close.animate([{ opacity: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 1 }], { duration: FLIGHT });
      flight.finished.then(startVideo, () => {});
      flight.finished.then(surfaceNotes, () => {});
    }

    const videoCard = root.querySelector('.f453,.f94');
    if (videoCard) {
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'video-link';
      play.setAttribute('aria-label', 'Play lobster soup video');
      play.onclick = () => open(videoCard, 'video');
      // Warm up the connection to the video host as soon as someone heads for the button.
      const warm = () => {
        if (document.querySelector('link[data-warm="tiktok"]')) return;
        for (const href of SOUP_VIDEO ? [new URL(SOUP_VIDEO).origin] : ['https://www.tiktok.com', 'https://lf16-tiktok-web.tiktokcdn-us.com']) {
          const link = document.createElement('link');
          link.rel = 'preconnect';
          link.href = href;
          link.crossOrigin = '';
          link.dataset.warm = 'tiktok';
          document.head.append(link);
        }
      };
      play.addEventListener('pointerenter', warm, { once: true });
      play.addEventListener('focus', warm, { once: true });
      play.addEventListener('touchstart', warm, { once: true, passive: true });
      videoCard.append(play);
      cleanups.push(() => play.remove());
    }

    const reservation = root.querySelector('.f560,[data-js="reservation-postcard"]');
    if (reservation) {
      const photo = reservation.querySelector('[data-photo="postcard2"]');
      photo.tabIndex = 0;
      photo.setAttribute('role', 'button');
      photo.setAttribute('aria-label', 'Open reservation postcard');
      const click = (e) => { if (!e.target.closest('button,a')) open(reservation, 'reservation'); };
      const key = (e) => {
        if (e.target === photo && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          open(reservation, 'reservation');
        }
      };
      reservation.addEventListener('click', click);
      photo.addEventListener('keydown', key);
      cleanups.push(() => {
        reservation.removeEventListener('click', click);
        photo.removeEventListener('keydown', key);
      });
    }

    return () => { closeOpen?.(); cleanups.forEach((fn) => fn()); };
  }

  /* ------------------------------------------------------------------ */
  /* Hero: the opening scene                                             */
  /* ------------------------------------------------------------------ */

  // Played once, on arrival at the top of the page. The whole opening scene
  // (photo, heading, text, button and the header over it) starts a little
  // smaller and slightly turned, then grows and straightens into place as one
  // piece, the same loose movement the other photos have on scroll.
  let heroPlayed = false;

  function heroIntro(root) {
    if (heroPlayed) return noop;
    heroPlayed = true;
    if (reducedMotion() || scrollY > innerHeight * 0.5) return noop;
    const hero = root.querySelector('#hero');
    if (!hero) return noop;

    // One movement, about one centre: the header lives outside the hero, so
    // it gets the same transform with its origin moved to the hero's centre.
    const box = hero.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const scene = [
      // 0.01, not 0: looks the same, but browsers then count the hero as
      // shown from the first frame (page-speed scores wait for it otherwise).
      { opacity: 0.01, transform: `translate3d(0, ${(box.height * 0.06).toFixed(1)}px, 0) rotate(-3.2deg) scale(.74)`, offset: 0 },
      { opacity: 1, offset: 0.22 },
      { opacity: 1, transform: 'translate3d(0, 0, 0) rotate(0deg) scale(1)', offset: 1 },
    ];
    // Long and very soft at the end, so it comes to rest without a jolt.
    const timing = { duration: 2600, easing: 'cubic-bezier(.16,.84,.24,1)', fill: 'backwards' };
    const animations = [];
    const header = document.querySelector('header.design-header');
    // On phones and tablets the header rides inside the hero while the scene
    // plays: one element, one animation, so the two can never drift apart
    // (iPhone Safari let them slide past each other). It goes back after.
    let putBack = noop;
    if (header?.classList.contains('mobile')) {
      const home = { parent: header.parentNode, next: header.nextSibling };
      hero.prepend(header);
      putBack = () => {
        putBack = noop;
        if (header.parentNode === hero) home.parent.insertBefore(header, home.next);
      };
    }
    const moving = putBack === noop ? [hero, header] : [hero];
    // Scrolling well down before it is over ends the scene at once.
    const onScroll = () => { if (scrollY > innerHeight * 0.4) animations.forEach((a) => a.finish()); };
    addEventListener('scroll', onScroll, { passive: true });
    for (const el of moving) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      el.style.transformOrigin = `${(cx - r.left).toFixed(1)}px ${(cy - r.top).toFixed(1)}px`;
      el.style.willChange = 'transform, opacity';
      const a = el.animate(scene, timing);
      a.pause(); // shows the first frame (hidden) until we start
      a.finished.then(() => { el.style.transformOrigin = ''; el.style.willChange = ''; }, () => {});
      animations.push(a);
    }
    hero.dataset.intro = 'playing';
    // Start once the page has painted and the hero photo is decoded, so no
    // frames are lost to the page still loading (that made it stutter).
    const photo = hero.querySelector('[data-photo="hero"] img');
    const ready = Promise.race([
      photo?.decode?.().catch(() => {}) ?? Promise.resolve(),
      new Promise((r) => setTimeout(r, 1200)),
    ]);
    let started = false;
    ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (started) return;
      started = true;
      animations.forEach((a) => a.play());
      Promise.all(animations.map((a) => a.finished)).then(() => {
        removeEventListener('scroll', onScroll);
        putBack();
        delete hero.dataset.intro;
        dispatchEvent(new Event('hero:intro-end'));
      }, () => {});
    })));
    return () => {
      started = true;
      removeEventListener('scroll', onScroll);
      animations.forEach((a) => a.finish());
      putBack();
      delete hero.dataset.intro;
    };
  }

  /* ------------------------------------------------------------------ */
  /* Mobile menu: dish cards drift like the photos                        */
  /* ------------------------------------------------------------------ */

  // No entrance: every card is always in place, exactly as designed when it is
  // in the middle of the screen. Like the vintage photos, each one turns a
  // touch and slides a little as the page scrolls, with a soft lag, every
  // other card the opposite way.
  function dishesDrift(root) {
    if (reducedMotion()) return noop;
    const cards = [...root.querySelectorAll('.mobile #menu .f485, .mobile #menu [data-name="drinks"]')];
    if (!cards.length) return noop;
    const items = cards.map((el, i) => {
      el.dataset.drift = '';
      const side = i % 2 ? 1 : -1;
      return { el, plan: [side * 0.012, -0.025, side * 1.4], x: 0, y: 0, r: 0 };
    });
    const measure = () => withoutDrift(root, () => {
      for (const p of items) {
        const r = p.el.getBoundingClientRect();
        p.w = r.width;
        p.h = r.height;
        p.cy = r.top + r.height / 2 + scrollY;
      }
    });
    measure();
    let frame = 0;
    const tick = () => {
      frame = 0;
      const half = innerHeight / 2;
      let moving = false;
      for (const p of items) {
        const c = p.cy - clampedY();
        const near = c > -p.h - innerHeight * 0.25 && c < innerHeight * 1.25 + p.h;
        const s = Math.max(-1.2, Math.min(1.2, (half - c) / (half + p.h / 2)));
        const tx = s * p.plan[0] * p.w, ty = s * p.plan[1] * innerHeight, tr = s * p.plan[2];
        if (!near) { p.x = tx; p.y = ty; p.r = tr; } else {
          p.x += (tx - p.x) * 0.085;
          p.y += (ty - p.y) * 0.085;
          p.r += (tr - p.r) * 0.085;
          if (Math.abs(tx - p.x) + Math.abs(ty - p.y) > 0.05 || Math.abs(tr - p.r) > 0.002) moving = true;
        }
        p.el.style.transform = `translate3d(${p.x.toFixed(2)}px,${p.y.toFixed(2)}px,0) rotate(${p.r.toFixed(3)}deg)`;
      }
      if (moving) frame = requestAnimationFrame(tick);
    };
    const wake = () => { if (!frame) frame = requestAnimationFrame(tick); };
    let timer = 0;
    const remeasure = () => { clearTimeout(timer); timer = setTimeout(() => { measure(); wake(); }, 150); };
    addEventListener('scroll', wake, { passive: true });
    addEventListener('resize', remeasure);
    addEventListener('load', remeasure, { once: true });
    const late = setTimeout(remeasure, 1500);
    // Snap straight to the right pose for where the page is now (no lag on load).
    for (const p of items) {
      const half = innerHeight / 2, c = p.cy - clampedY();
      const s = Math.max(-1.2, Math.min(1.2, (half - c) / (half + p.h / 2)));
      p.x = s * p.plan[0] * p.w; p.y = s * p.plan[1] * innerHeight; p.r = s * p.plan[2];
    }
    wake();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      clearTimeout(late);
      removeEventListener('scroll', wake);
      removeEventListener('resize', remeasure);
      items.forEach((p) => { p.el.style.transform = ''; delete p.el.dataset.drift; });
    };
  }

  /* ------------------------------------------------------------------ */
  /* Vintage photos drift like old prints slid across a table            */
  /* ------------------------------------------------------------------ */

  // Each framed photo sits exactly where Figma puts it when it is in the
  // middle of the screen. Above and below that, it drifts a little further in
  // its own direction and turns a touch, and follows the scroll with a soft lag.
  // The whole frame moves together with anything written on it (captions,
  // the postcard), and the Visit us stack moves as one pile.
  // [sideways, as part of the frame's width; up, as part of the screen height; turn in degrees]
  const DRIFT = {
    hero: [0.008, -0.05, 0.9], // the whole opening scene moves as one
    // A curved path: comes in from the right while the page scrolls down,
    // tilted further (left side up), and settles leftwards into its place.
    signature_soup: [-0.03, 0.035, -1.6, 0.025, -0.02, 0.8],
    interior1: [-0.02, -0.06, -2],
    // Stays against the right edge of the content as designed: only drifts
    // right a touch, never in towards the middle.
    interior2: [0.008, -0.06, 3, 0.008, 0, 0],
    interior3: [-0.035, -0.09, -2.6],
    postcard1: [-0.028, -0.07, -2.2],
    visitus1: [0.028, -0.07, 2.4],
  };

  function photoDrift(root) {
    if (reducedMotion()) return noop;
    const driftStart = performance.now();
    const scale = root.querySelector('.mobile') ? 0.6 : 1;
    const frames = new Map();
    for (const [name, plan] of Object.entries(DRIFT)) {
      const photo = root.querySelector(`[data-photo="${name}"]`);
      const section = photo?.closest('section');
      if (!section) continue;
      // The frame: the photo's outermost wrapper inside its section (for the
      // hero, the whole section, so its text moves with the photo).
      let el = photo;
      if (name === 'hero') el = section;
      else while (el.parentElement && el.parentElement !== section) el = el.parentElement;
      if (!frames.has(el)) frames.set(el, { el, section, plan, x: 0, y: 0, r: 0, s: 0, hero: name === 'hero' });
    }
    const items = [...frames.values()];
    if (!items.length) return noop;

    // Some wrappers are only groupings (display: contents) and cannot move.
    // They become a full-size, click-through layer over the section, so the
    // photo and its caption (or the whole pile) move and turn as one piece.
    const restore = [];
    for (const p of items) {
      p.el.dataset.drift = '';
      if (getComputedStyle(p.el).display !== 'contents') continue;
      const kids = [...p.el.children].map((kid) => [kid, kid.style.pointerEvents, getComputedStyle(kid).pointerEvents]);
      p.el.classList.add('drift-group');
      kids.forEach(([kid, , computed]) => { kid.style.pointerEvents = computed; });
      restore.push(() => {
        p.el.classList.remove('drift-group');
        kids.forEach(([kid, inline]) => { kid.style.pointerEvents = inline; });
      });
    }

    // Where each frame rests (no drift): its centre on the page and its size.
    const measure = () => withoutDrift(root, () => {
      for (const p of items) {
        const own = p.el.getBoundingClientRect();
        const parts = own.width && own.height && !p.el.classList.contains('drift-group') ? [own] : [...p.el.children].map((c) => c.getBoundingClientRect());
        if (!own.width && !own.height && !p.el.classList.contains('drift-group')) parts.push(own);
        const box = parts.filter((r) => r.width || r.height);
        if (!box.length) { p.w = 0; continue; }
        const left = Math.min(...box.map((r) => r.left));
        const right = Math.max(...box.map((r) => r.right));
        const top = Math.min(...box.map((r) => r.top));
        const bottom = Math.max(...box.map((r) => r.bottom));
        p.w = right - left;
        p.h = bottom - top;
        p.cy = (top + bottom) / 2 + scrollY;
        // Turn about the middle of what is drawn, not the middle of the layer.
        // (Not while the opening scene plays: it turns the hero about its own
        // centre, and moving that centre mid-way makes the hero jump.)
        if (p.hero && p.el.dataset.intro) continue;
        // The pivot is kept while the width stays (a turned-over photo pile
        // or the phone's browser bars must not shift it mid-drift: that jolts).
        // (For the first moments the layout may still settle: follow it.)
        if (p.originWidth === innerWidth && performance.now() - driftStart > 2500) continue;
        p.originWidth = innerWidth;
        p.el.style.transformOrigin = `${((left + right) / 2 - own.left).toFixed(1)}px ${((top + bottom) / 2 - own.top).toFixed(1)}px`;
      }
    });
    measure();

    const visible = new Set();
    let frame = 0;
    const tick = () => {
      frame = 0;
      const half = innerHeight / 2;
      let moving = false;
      for (const p of items) {
        if (p.hero && p.el.dataset.intro) { moving = true; continue; }
        if (visible.has(p.section) && p.w) {
          // -1 while the frame comes in at the bottom, 0 in the middle, 1 as it leaves at the top.
          // The hero starts at the top of the page: 0 there (exactly as designed),
          // drifting only as the page scrolls down.
          p.s = p.hero
            ? Math.min(1.2, clampedY() / Math.max(1, p.h))
            : Math.max(-1.2, Math.min(1.2, (half - (p.cy - clampedY())) / (half + p.h / 2)));
        }
        // Optional 4th-6th numbers bend the path (s² terms), so a photo can
        // go one way and then the other instead of along one straight line.
        const s2 = p.s * p.s;
        const tx = (p.s * p.plan[0] + s2 * (p.plan[3] || 0)) * (p.w || 0) * scale;
        const ty = (p.s * p.plan[1] + s2 * (p.plan[4] || 0)) * innerHeight * scale;
        const tr = (p.s * p.plan[2] + s2 * (p.plan[5] || 0)) * scale;
        p.x += (tx - p.x) * 0.085;
        p.y += (ty - p.y) * 0.085;
        p.r += (tr - p.r) * 0.085;
        if (Math.abs(tx - p.x) + Math.abs(ty - p.y) > 0.05 || Math.abs(tr - p.r) > 0.002) moving = true;
        p.el.style.transform = `translate3d(${p.x.toFixed(2)}px,${p.y.toFixed(2)}px,0) rotate(${p.r.toFixed(3)}deg)`;
      }
      if (visible.size || moving) frame = requestAnimationFrame(tick);
    };
    const wake = () => { if (!frame) frame = requestAnimationFrame(tick); };

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target);
      }
      items.forEach((p) => { p.el.style.willChange = visible.has(p.section) ? 'transform' : ''; });
      wake();
    }, { rootMargin: '25% 0px' });
    new Set(items.map((p) => p.section)).forEach((section) => observer.observe(section));
    let timer = 0;
    const remeasure = () => { clearTimeout(timer); timer = setTimeout(() => { measure(); wake(); }, 150); };
    addEventListener('scroll', wake, { passive: true });
    addEventListener('resize', remeasure);
    addEventListener('load', remeasure, { once: true });
    addEventListener('hero:intro-end', remeasure);
    document.fonts?.ready.then(remeasure);
    // Layout below can still settle (images, section spacing): check again.
    const late = setTimeout(remeasure, 1500);

    return () => {
      observer.disconnect();
      clearTimeout(timer);
      clearTimeout(late);
      removeEventListener('scroll', wake);
      removeEventListener('resize', remeasure);
      removeEventListener('hero:intro-end', remeasure);
      cancelAnimationFrame(frame);
      items.forEach((p) => {
        p.el.style.transform = '';
        p.el.style.transformOrigin = '';
        p.el.style.willChange = '';
        delete p.el.dataset.drift;
      });
      restore.forEach((fn) => fn());
    };
  }

  /* ------------------------------------------------------------------ */
  /* Handwritten notes surface from under the paper                      */
  /* ------------------------------------------------------------------ */

  // Each note comes up through the paper like ink soaking through from the
  // back, or a photo developing: first faint, blurred blotches, which spread
  // and darken until the writing is crisp. An SVG filter thresholds a cloudy
  // noise pattern that sweeps from "nothing" to "everything" over the note.
  // Nothing changes in the text itself, so translations, links and copy
  // buttons keep working.
  // Phones: the writing starts sooner (a smaller part of a note in view
  // is enough) and is written a little quicker.
  const PHONE_INK = matchMedia('(max-width: 599px)').matches;
  const INK_DURATION = PHONE_INK ? 1400 : 1700;
  const easeOutSine = (x) => Math.sin((x * Math.PI) / 2);
  const easeInOutSine = (x) => -(Math.cos(Math.PI * x) - 1) / 2;
  let inkFilters;
  let inkCount = 0;

  function inkBox(el) {
    const box = el.getBoundingClientRect();
    const sx = el.offsetWidth / box.width || 1;
    const sy = el.offsetHeight / box.height || 1;
    const range = document.createRange();
    range.selectNodeContents(el);
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      x0 = Math.min(x0, (r.left - box.left) * sx);
      y0 = Math.min(y0, (r.top - box.top) * sy);
      x1 = Math.max(x1, (r.right - box.left) * sx);
      y1 = Math.max(y1, (r.bottom - box.top) * sy);
    }
    return x0 === Infinity ? null : { x0, y0, x1, y1 };
  }

  function inkFilter(region, size) {
    if (!inkFilters) {
      inkFilters = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      inkFilters.setAttribute('aria-hidden', 'true');
      inkFilters.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
      document.body.append(inkFilters);
    }
    const id = `ink-${++inkCount}`;
    const pad = size * 0.8;
    // Cloud size follows the lettering: roughly two letters per blotch.
    const frequency = (0.9 / size).toFixed(4);
    inkFilters.insertAdjacentHTML('beforeend', `
      <filter id="${id}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"
        x="${(region.x0 - pad).toFixed(0)}" y="${(region.y0 - pad).toFixed(0)}"
        width="${(region.x1 - region.x0 + 2 * pad).toFixed(0)}" height="${(region.y1 - region.y0 + 2 * pad).toFixed(0)}">
        <feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="3" seed="${inkCount * 7}" result="cloud"/>
        <feColorMatrix in="cloud" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1.4 0 0 0 0" result="cloudAlpha"/>
        <feComponentTransfer in="cloudAlpha" result="reveal"><feFuncA type="linear" slope="8" intercept="-9.2"/></feComponentTransfer>
        <feGaussianBlur in="SourceGraphic" stdDeviation="0" result="soft"/>
        <feComposite in="soft" in2="reveal" operator="in" result="seeped"/>
        <feComponentTransfer in="seeped"><feFuncA type="linear" slope="0.4"/></feComponentTransfer>
      </filter>`);
    const filter = inkFilters.lastElementChild;
    const [, , threshold, blur, , fade] = filter.children;
    return {
      id,
      set(p) {
        threshold.firstElementChild.setAttribute('intercept', (-9.2 + 8.6 * p).toFixed(3));
        blur.setAttribute('stdDeviation', (size * 0.09 * (1 - p) ** 1.5).toFixed(2));
        fade.firstElementChild.setAttribute('slope', (0.4 + 0.6 * p).toFixed(3));
      },
      remove() { filter.remove(); },
    };
  }

  const RESERVATION_INK_DELAY = PHONE_INK ? 60 : 120; // ms
  // Safari's engine (all iPhone browsers, desktop Safari) gets the simpler reveal.
  const SIMPLE_INK = /Apple/.test(navigator.vendor || '');
  // Set while inkWriting runs: lets a pop-up show handwriting surfacing (see postcards).
  let inkApi = null;

  /**
   * Safari's version of the ink: soft blots of ink spread through the writing
   * until it is all there, like the SVG filter elsewhere (no blur), drawn as a
   * mask of gradient spots that grow frame by frame. The note gets a little padding
   * while it plays (moved back by a margin), so tall letters are not cut off
   * by the mask's edge.
   */
  function inkMask(el, size) {
    const style = el.style;
    // Everything set here goes on with !important (some layouts pin these
    // with !important) and is put back exactly as it was at the end.
    const PROPS = ['width', 'height', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right', 'transform',
      'mask-image', 'mask-size', 'mask-position', 'mask-repeat', '-webkit-mask-image', '-webkit-mask-size',
      '-webkit-mask-position', '-webkit-mask-repeat'];
    const saved = PROPS.map((k) => [k, style.getPropertyValue(k), style.getPropertyPriority(k)]);
    const put = (k, v) => style.setProperty(k, v, 'important');
    const textBox = () => {
      const range = document.createRange();
      range.selectNodeContents(el);
      let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
      for (const r of range.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue;
        x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
      }
      return { x0, y0, x1, y1 };
    };
    const cs = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const k = el.offsetWidth / (box.width || 1); // layout px per screen px
    const text = textBox();
    const room = size * 0.15;
    const grow = {
      top: Math.max(0, (box.top - text.y0) * k) + room,
      bottom: Math.max(0, (text.y1 - box.bottom) * k) + room,
      left: Math.max(0, (box.left - text.x0) * k) + room,
      right: Math.max(0, (text.x1 - box.right) * k) + room,
    };
    // The box keeps its size (so no line rewraps) and grows by the padding;
    // the writing is then moved back exactly where it was with a transform
    // (works whichever edges the note is pinned by).
    const border = cs.boxSizing === 'border-box';
    const base = {
      width: parseFloat(cs.width), height: parseFloat(cs.height),
      pt: parseFloat(cs.paddingTop), pb: parseFloat(cs.paddingBottom),
      pl: parseFloat(cs.paddingLeft), pr: parseFloat(cs.paddingRight),
    };
    put('width', `${base.width + (border ? grow.left + grow.right : 0)}px`);
    put('height', `${base.height + (border ? grow.top + grow.bottom : 0)}px`);
    put('padding-top', `${base.pt + grow.top}px`);
    put('padding-bottom', `${base.pb + grow.bottom}px`);
    put('padding-left', `${base.pl + grow.left}px`);
    put('padding-right', `${base.pr + grow.right}px`);
    const baseTransform = cs.transform === 'none' ? '' : cs.transform;
    let tx = 0;
    let ty = 0;
    for (let pass = 0; pass < 3; pass++) {
      const now = textBox();
      const dx = (now.x0 - text.x0) * k;
      const dy = (now.y0 - text.y0) * k;
      if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) break;
      tx -= dx;
      ty -= dy;
      put('transform', `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) ${baseTransform}`.trim());
    }

    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // Ink blots: round spots, each starting at its own moment and spreading
    // until they join up. Drawn with CSS gradients (no images to load).
    const rand = Math.random;
    const r0 = size * 0.62; // full size of a blot
    const blots = [];
    const cols = Math.max(2, Math.round(w / (size * 0.9)));
    const rows = Math.max(1, Math.round(h / (size * 0.9)));
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        blots.push({
          x: ((i + 0.15 + rand() * 0.7) / cols) * w,
          y: ((j + 0.15 + rand() * 0.7) / rows) * h,
          r: r0 * (0.8 + rand() * 0.6),
          at: rand() * 0.5, // when it starts (share of the whole)
        });
      }
    }
    const set = (name, value) => { put(name, value); put(`-webkit-${name}`, value); };
    set('mask-repeat', 'no-repeat');
    set('mask-size', '100% 100%');
    set('mask-position', '0 0');
    const draw = (p) => {
      const ink = (0.45 + 0.55 * p).toFixed(3);
      const layers = [];
      for (const b of blots) {
        const q = Math.max(0, Math.min(1, (p - b.at) / 0.5));
        if (q <= 0) continue;
        // Each blot swells from a speck and darkens as it does, so none
        // pops in.
        const r = b.r * (0.08 + 0.92 * easeOutSine(q));
        const a = (Number(ink) * Math.min(1, q * 2.5)).toFixed(3);
        layers.push(`radial-gradient(circle ${r.toFixed(1)}px at ${b.x.toFixed(1)}px ${b.y.toFixed(1)}px, rgba(0,0,0,${a}) 55%, rgba(0,0,0,0) 100%)`);
      }
      // At the very end the last gaps fill in.
      const fill = Math.max(0, (p - 0.75) / 0.25);
      layers.push(`linear-gradient(rgba(0,0,0,${(fill * Number(ink)).toFixed(3)}), rgba(0,0,0,${(fill * Number(ink)).toFixed(3)}))`);
      set('mask-image', layers.join(','));
    };
    draw(0);
    return {
      set: draw,
      remove() { saved.forEach(([key, value, priority]) => { style.removeProperty(key); if (value) style.setProperty(key, value, priority); }); },
    };
  }

  function inkWriting(root) {
    if (reducedMotion()) return noop;
    const notes = [];
    for (const el of root.querySelectorAll('div')) {
      if (!normalize(el.textContent || '')) continue;
      if (notes.some((n) => n.contains(el))) continue;
      if (!/Belle Aurore/.test(getComputedStyle(el).fontFamily)) continue;
      notes.push(el);
    }
    if (!notes.length) return noop;
    notes.forEach((el) => { el.dataset.ink = ''; el.classList.add('ink-pending'); });

    const queue = [];
    const live = new Set();
    let running = false;
    let stopped = false;

    const reveal = (el) => {
      el.classList.remove('ink-pending');
      el.style.removeProperty('filter');
      if (!el.dataset.inkDone) {
        el.dataset.inkDone = '';
        el.dispatchEvent(new CustomEvent('ink:done', { bubbles: true }));
      }
    };

    // Resolves once the note is far enough along for the next one to begin.
    const surface = (el) => new Promise((handOn) => {
      const region = inkBox(el);
      if (!region) { reveal(el); handOn(); return; }
      if (SIMPLE_INK) {
        // Safari (and every browser on iPhone): its SVG filters are too slow
        // here, so the same ink blots are drawn into a mask instead (see inkMask).
        const size = parseFloat(getComputedStyle(el.querySelector('p, span') || el).fontSize) || 24;
        el.dispatchEvent(new CustomEvent('ink:start', { bubbles: true }));
        const mask = inkMask(el, size);
        el.classList.remove('ink-pending');
        let frame = 0;
        let begin;
        let handed = false;
        const job = { finish };
        live.add(job);
        function finish() {
          live.delete(job);
          cancelAnimationFrame(frame);
          mask.remove();
          reveal(el);
          if (!handed) { handed = true; handOn(); }
        }
        const step = (now) => {
          begin ??= now;
          const t = (now - begin) / INK_DURATION;
          mask.set(easeOutSine(Math.min(1, t)) * 0.75 + easeInOutSine(Math.min(1, t)) * 0.25);
          if (!handed && t >= 0.3) { handed = true; handOn(); }
          if (t >= 1) finish();
          else frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
        return;
      }
      const size = parseFloat(getComputedStyle(el.querySelector('p, span') || el).fontSize) || 24;
      const filter = inkFilter(region, size);
      filter.set(0);
      el.dispatchEvent(new CustomEvent('ink:start', { bubbles: true }));
      el.style.filter = `url(#${filter.id})`;
      el.classList.remove('ink-pending');
      let frame = 0;
      let begin;
      let handed = false;
      const watch = new MutationObserver(() => finish());
      watch.observe(el, { subtree: true, childList: true, characterData: true });
      const job = { finish };
      live.add(job);
      function finish() {
        live.delete(job);
        watch.disconnect();
        cancelAnimationFrame(frame);
        reveal(el);
        filter.remove();
        if (!handed) { handed = true; handOn(); }
      }
      const step = (now) => {
        begin ??= now;
        const t = (now - begin) / INK_DURATION;
        filter.set(easeOutSine(Math.min(1, t)) * 0.75 + easeInOutSine(Math.min(1, t)) * 0.25);
        if (!handed && t >= 0.3) { handed = true; handOn(); }
        if (t >= 1) finish();
        else frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    });

    const run = async () => {
      if (running) return;
      running = true;
      await document.fonts?.ready;
      while (queue.length && !stopped) {
        // Page order: top to bottom, then left to right.
        const at = (el) => { const r = el.getBoundingClientRect(); return [r.top, r.left]; };
        queue.sort((a, b) => { const [ta, la] = at(a); const [tb, lb] = at(b); return Math.abs(ta - tb) > 12 ? ta - tb : la - lb; });
        const next = queue.shift();
        // Notes on the reservation postcard surface all at once.
        const group = groupOf(next);
        const together = group ? [next, ...queue.filter((el) => groupOf(el) === group)] : [next];
        together.forEach((el) => { const i = queue.indexOf(el); if (i >= 0) queue.splice(i, 1); });
        // The postcard is looked at for a moment before its writing appears.
        if (group) await new Promise((r) => setTimeout(r, RESERVATION_INK_DELAY));
        await Promise.all(together.map(surface));
      }
      running = false;
    };

    const groupOf = (el) => el.closest('#reservations');
    const enqueue = (el) => {
      if (queued.has(el)) return;
      queued.add(el);
      observer.unobserve(el);
      queue.push(el);
    };
    const queued = new Set();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const group = groupOf(entry.target);
        // The reservation postcard starts writing as soon as a fifth of a note shows.
        if (!group && !PHONE_INK && entry.intersectionRatio < 0.59) continue;
        enqueue(entry.target);
        if (group) notes.filter((n) => groupOf(n) === group).forEach(enqueue);
      }
      run();
    }, { threshold: PHONE_INK ? 0.2 : [0.2, 0.6] });
    notes.forEach((el) => observer.observe(el));

    inkApi = {
      // Not surfaced on the page yet (and not on its way)?
      pending: (el) => notes.includes(el) && !el.dataset.inkDone && el.classList.contains('ink-pending'),
      // Shown on the page straight away, already written, from now on.
      settle: (el) => {
        if (!notes.includes(el) || el.dataset.inkDone) return;
        queued.add(el);
        observer.unobserve(el);
        const i = queue.indexOf(el);
        if (i >= 0) queue.splice(i, 1);
        el.dispatchEvent(new CustomEvent('ink:start', { bubbles: true }));
        reveal(el);
      },
      // Surface a copy of a note (in a pop-up) the same way as on the page.
      surface: (el) => { el.dataset.ink = ''; return surface(el); },
    };

    return () => {
      inkApi = null;
      stopped = true;
      observer.disconnect();
      [...live].forEach((job) => job.finish());
      notes.forEach((el) => {
        el.classList.remove('ink-pending');
        el.style.removeProperty('filter');
        delete el.dataset.ink;
        delete el.dataset.inkDone;
      });
    };
  }

  /* ------------------------------------------------------------------ */
  /* Reservation postcard: stamp stuck on, then postmarked               */
  /* ------------------------------------------------------------------ */

  // Where the stamp and the postmark sit on the postcard picture, as parts of
  // its width and height (Figma: desktop card 1261.5×841, mobile 370×265).
  // The stamp and postmark images are Figma renders of those two layers; once
  // they are on, the layer fades back to the full-resolution postcard picture.
  const STAMP_URL = 'assets/postcard-stamp.webp';
  const POSTMARK_URL = 'assets/postcard-postmark.webp';
  const STAMP_SMALL = { 'assets/postcard-stamp.webp': 'assets/postcard-stamp-96.webp', 'assets/postcard-postmark.webp': 'assets/postcard-postmark-96.webp' };
  const POSTCARD_MARKS = {
    desktop: {
      card: [1261.5, 841],
      stamp: [1053.28, 38.34, 154.83, 200.96],
      postmark: [989, 94, 156, 156],
      patch: [950, 8, 300, 282],
      from: -300, // a clean stretch of paper this far to the left
    },
    mobile: {
      card: [370, 265],
      stamp: [314.83, 12.93, 45.81, 59.46],
      postmark: [299.52, 28.53, 46.16, 46.16],
      patch: [287, 2, 83, 86],
      from: -88,
    },
  };

  function postcardStamps(root) {
    if (reducedMotion()) return noop;
    const card = root.querySelector('#reservations [data-photo="postcard2"]');
    const image = card?.querySelector('img');
    if (!card || !image) return noop;
    const spec = POSTCARD_MARKS[root.querySelector('.mobile') ? 'mobile' : 'desktop'];
    const [cw, ch] = spec.card;
    // A 96px copy for phones; the browser picks it by the size shown.
    const small = (url, [, , w]) => {
      const full = url === STAMP_URL ? 155 : 156;
      const shown = Math.max(1, Math.round((w / cw) * card.offsetWidth));
      return `src="${ROOT}${url}" srcset="${ROOT}${STAMP_SMALL[url]} 96w, ${ROOT}${url} ${full}w" sizes="${shown}px"`;
    };
    const pct = ([x, y, w, h]) => `left:${(x / cw) * 100}%;top:${(y / ch) * 100}%;width:${(w / cw) * 100}%;height:${(h / ch) * 100}%`;

    const layer = document.createElement('div');
    layer.className = 'postcard-marks';
    layer.setAttribute('aria-hidden', 'true');
    layer.innerHTML = `
      <div class="postcard-patch" style="${pct(spec.patch)}"></div>
      <img class="postcard-stamp" alt="" ${small(STAMP_URL, spec.stamp)} style="${pct(spec.stamp)}">
      <img class="postcard-postmark" alt="" ${small(POSTMARK_URL, spec.postmark)} style="${pct(spec.postmark)}">`;
    const [patch, stamp, postmark] = layer.children;
    card.append(layer);

    // The patch shows a clean bit of the same postcard picture, so the stamp
    // and postmark printed on it stay hidden until they are put on.
    const fitPatch = () => {
      const box = card.getBoundingClientRect();
      if (!box.width) return;
      const k = card.offsetWidth / box.width;
      const img = image.getBoundingClientRect();
      const px = (spec.patch[0] / cw) * card.offsetWidth;
      const py = (spec.patch[1] / ch) * card.offsetHeight;
      const shift = (spec.from / cw) * card.offsetWidth;
      // Only once the (lazy) photo has loaded: its src alone is the
      // full-size original, which would be downloaded with the page.
      if (!image.currentSrc) return;
      patch.style.backgroundImage = `url("${image.currentSrc}")`;
      patch.style.backgroundSize = `${img.width * k}px ${img.height * k}px`;
      patch.style.backgroundPosition = `${(img.left - box.left) * k - px - shift}px ${(img.top - box.top) * k - py}px`;
    };
    const resize = new ResizeObserver(fitPatch);
    resize.observe(card);
    image.addEventListener('load', fitPatch);
    fitPatch();

    let played = false;
    let timer;
    const animations = [];
    const play = async () => {
      if (played) return;
      played = true;
      await ready;
      // The stamp is laid on from a little above, pressed flat and smoothed down.
      animations.push(stamp.animate([
        { opacity: 0, transform: 'translate(-14%, -22%) rotate(-9deg) scale(1.22)', filter: 'drop-shadow(0 18px 14px rgba(34,27,20,.35))', offset: 0 },
        { opacity: 1, transform: 'translate(-3%, -4%) rotate(-2deg) scale(1.06)', filter: 'drop-shadow(0 8px 8px rgba(34,27,20,.3))', offset: 0.45 },
        { opacity: 1, transform: 'translate(0, 0) rotate(0) scale(0.985)', filter: 'drop-shadow(0 1px 1px rgba(34,27,20,.2))', offset: 0.78 },
        { opacity: 1, transform: 'none', filter: 'drop-shadow(0 0 0 rgba(34,27,20,0))', offset: 1 },
      ], { duration: 900, easing: 'cubic-bezier(.3,0,.25,1)', fill: 'both' }));
      // The postmark is struck at the same moment: a quick press and the ink is there.
      animations.push(postmark.animate([
        { opacity: 0, transform: 'scale(1.18) rotate(-6deg)', filter: 'blur(1.5px)', offset: 0 },
        { opacity: 0.95, transform: 'scale(0.98) rotate(0)', filter: 'blur(0)', offset: 0.22, easing: 'ease-out' },
        { opacity: 1, transform: 'none', filter: 'blur(0)', offset: 1 },
      ], { duration: 900, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'both' }));
      // The card gives a little under the knock.
      animations.push(card.animate([
        { transform: 'none', offset: 0 },
        { transform: 'translateY(1.5px) scale(.998)', offset: 0.2 },
        { transform: 'none', offset: 0.4 },
      ], { duration: 900, composite: 'add' }));
      await Promise.all(animations.map((a) => a.finished.catch(() => {})));
      // Hand back to the original artwork: same stamp, same place.
      const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, easing: 'ease-in-out', fill: 'forwards' });
      await fade.finished.catch(() => {});
      layer.remove();
    };
    // Decoded ahead of time, so they can go on the moment the writing starts.
    const ready = Promise.all([stamp, postmark].map((img) => img.decode().catch(() => {})));
    // Stamp, postmark and handwriting all appear together.
    const started = () => { if (!timer && !played) timer = setTimeout(play, 0); };
    card.parentElement.addEventListener('ink:start', started);

    return () => {
      clearTimeout(timer);
      resize.disconnect();
      image.removeEventListener('load', fitPatch);
      card.parentElement.removeEventListener('ink:start', started);
      animations.forEach((a) => a.cancel());
      layer.remove();
    };
  }

  /* ------------------------------------------------------------------ */
  /* Hand-lettered button labels (SVG masks)                             */
  /* ------------------------------------------------------------------ */

  function letteredButtons(root) {
    root.querySelectorAll('.f59,.f305,.f436,.f641').forEach((wrapper) => {
      const link = wrapper.querySelector('a');
      if (!link) return;
      const isMaps = wrapper.matches('.f305,.f641');
      const isDesktop = wrapper.matches('.f59,.f305');
      link.setAttribute('aria-label', normalize(link.textContent || ''));
      const ink = document.createElement('span');
      ink.className = 'button-lettering';
      ink.setAttribute('aria-hidden', 'true');
      const LABELS = {
        maps: 'assets/button-maps-label.svg',
        mapsDesktop: 'assets/button-maps-desktop-label.svg',
        explore: 'assets/button-explore-label.svg',
        exploreDesktop: 'assets/button-explore-desktop-label.svg',
      };
      ink.style.maskImage = `url('${ROOT}${LABELS[(isMaps ? 'maps' : 'explore') + (isDesktop ? 'Desktop' : '')]}')`;
      ink.style.setProperty('--ink-width', String(isDesktop ? (isMaps ? 176 : 126) : (isMaps ? 110 : 79)));
      // The label is exactly as wide as its lettering (see styles: buttons hug the label).
      wrapper.style.setProperty('--label-width', ink.style.getPropertyValue('--ink-width'));
      ink.style.setProperty('--ink-height', String(isDesktop ? 26 : 17));
      const text = document.createElement('span');
      text.className = 'button-text';
      text.textContent = link.textContent || '';
      text.style.setProperty('--ink-height', String(isDesktop ? 26 : 17));
      link.replaceChildren(ink, text);
    });

    const stamps = [...root.querySelectorAll('[data-name="Button/M"]')];
    const clicks = [];
    stamps.forEach((stamp) => {
      stamp.classList.add('stamp-edge');
      // The whole stamp (and a little round it) opens the link, not only the words.
      const link = stamp.querySelector('a');
      if (!link) return;
      const click = (e) => { if (!e.target.closest('a')) link.click(); };
      stamp.addEventListener('click', click);
      clicks.push([stamp, click]);
    });
    return () => {
      clicks.forEach(([stamp, click]) => stamp.removeEventListener('click', click));
    };
  }

  /* ------------------------------------------------------------------ */
  /* Sticky header: hides on scroll down, shows on scroll up             */
  /* ------------------------------------------------------------------ */

  // Scroll position without the elastic overscroll at the very top/bottom of the page (iOS),
  // so scroll-driven motion does not twitch when the page bounces at its end.
  function clampedY() {
    return Math.max(0, Math.min(scrollY, document.documentElement.scrollHeight - innerHeight));
  }

  function headerState(scrollY, lastY, threshold, wasVisible) {
    if (scrollY < threshold) return { sticky: false, visible: false };
    const delta = scrollY - lastY;
    return { sticky: true, visible: delta < -2 ? true : delta > 2 ? false : wasVisible };
  }

  function stickyHeader(root) {
    const isMobile = !!root.querySelector('.mobile');
    // In reading order (left to right), so keyboard focus follows the layout.
    const navItems = Array.from(root.querySelectorAll(
      isMobile ? '#hero>.f424,#hero>.f429,#hero>.f430' : '#hero .f70'))
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    const intro = root.querySelector('#intro');
    if (!navItems.length || !intro) return noop;

    const header = document.createElement('header');
    header.className = `design ${isMobile ? 'mobile' : 'desktop'} design-header`;
    header.setAttribute('aria-label', 'Main navigation');
    const moved = navItems.map((node) => {
      const marker = document.createComment('navigation');
      node.before(marker);
      header.append(node);
      return { marker, node };
    });
    // First in the page, so keyboard users reach the navigation first.
    document.body.prepend(header);
    // Before it, a "Skip to content" link that only shows on keyboard focus.
    if (!document.querySelector('.skip-link')) {
      const skip = document.createElement('a');
      skip.className = 'skip-link';
      skip.href = '#hero';
      skip.textContent = t('Skip to content');
      skip.addEventListener('click', (event) => {
        event.preventDefault();
        const main = document.querySelector('.site #hero') || document.querySelector('.site');
        if (!main) return;
        main.setAttribute('tabindex', '-1');
        main.focus({ preventScroll: true });
        scrollTo({ top: 0, behavior: 'instant' });
      });
      document.body.prepend(skip);
    }

    let lastY = Math.max(0, scrollY);
    let visible = false;
    let threshold = 0;

    const onScroll = () => {
      const y = Math.max(0, scrollY);
      const state = headerState(y, lastY, threshold, visible);
      if (root.querySelector('.menu-scroll-pin')?.dataset.scrollActive === 'true') state.visible = false;
      lastY = y;
      visible = state.visible;
      header.classList.toggle('is-sticky', state.sticky);
      header.classList.toggle('is-hidden', state.sticky && !state.visible);
      header.inert = state.sticky && !state.visible;
      document.documentElement.style.setProperty('--navigation-height',
        `${state.sticky && state.visible ? header.getBoundingClientRect().height : 0}px`);
    };

    const onResize = () => {
      const rect = root.getBoundingClientRect();
      header.style.setProperty('--header-unit', `${rect.width / (isMobile ? 390 : 1440)}px`);
      header.style.width = `${rect.width}px`;
      header.style.left = `${rect.left}px`;
      threshold = intro.getBoundingClientRect().top + scrollY;
      onScroll();
    };

    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(header);
    resizeObserver.observe(root);
    onResize();
    addEventListener('scroll', onScroll, { passive: true });

    return () => {
      removeEventListener('scroll', onScroll);
      resizeObserver.disconnect();
      document.documentElement.style.removeProperty('--navigation-height');
      moved.forEach(({ marker, node }) => marker.replaceWith(node));
      header.remove();
    };
  }

  const TABLET_QUERY = '(min-width: 600px) and (max-width: 999px)';

  /* ------------------------------------------------------------------ */
  /* Page background: each section's Figma slice starts at its section   */
  /* ------------------------------------------------------------------ */

  function sectionBackgrounds(root) {
    const main = root.querySelector('main.design');
    if (!main) return noop;
    const sections = Array.from(main.querySelectorAll(':scope > section, :scope > footer'));
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = main.getBoundingClientRect().top;
      for (const section of sections) {
        // Only when it changed: each write makes the browser restyle the page.
        const value = `${Math.round(section.getBoundingClientRect().top - top)}px`;
        if (main.style.getPropertyValue(`--bg-${section.id}`) !== value) main.style.setProperty(`--bg-${section.id}`, value);
      }
    };
    const schedule = () => { frame ||= requestAnimationFrame(update); };
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(main);
    sections.forEach((section) => resizeObserver.observe(section));
    update();
    return () => { cancelAnimationFrame(frame); resizeObserver.disconnect(); };
  }

  /* ------------------------------------------------------------------ */
  /* Desktop: footer close under the Visit us photos                     */
  /* ------------------------------------------------------------------ */

  // The footer's first line sits 16 design px below the lowest Visit us photo.
  function desktopFooterGap(root) {
    const main = root.querySelector('main.design.desktop');
    const footer = main?.querySelector(':scope > #footer, :scope > footer');
    const visit = main?.querySelector('#visit');
    if (!footer || !visit) return noop;
    const update = () => withoutDrift(main, () => {
      footer.style.marginTop = '';
      let photos = 0;
      for (const plane of visit.querySelectorAll('.cloud-photo-plane')) photos = Math.max(photos, plane.getBoundingClientRect().bottom);
      let first = Infinity;
      for (const el of footer.querySelectorAll('p, a, img')) {
        const r = el.getBoundingClientRect();
        if (r.height > 2) first = Math.min(first, r.top);
      }
      if (!photos || first === Infinity) return;
      const unit = main.offsetWidth / 1440;
      footer.style.marginTop = `${148 * unit - (first - photos)}px`;
    });
    let timer = 0;
    const schedule = () => { clearTimeout(timer); timer = setTimeout(update, 120); };
    update();
    document.fonts?.ready.then(update);
    addEventListener('load', update, { once: true });
    addEventListener('resize', schedule);
    return () => { clearTimeout(timer); removeEventListener('resize', schedule); footer.style.marginTop = ''; };
  }

  /* ------------------------------------------------------------------ */
  /* Tablet: the same space between every section                        */
  /* ------------------------------------------------------------------ */

  // Each section is placed so the gap between the last thing in one section
  // and the first thing in the next is always the same (about 115px on a
  // 768px-wide tablet, growing with the screen).
  function tabletRhythm(root) {
    const main = root.querySelector('main.design.mobile');
    if (!main) return noop;
    const sections = Array.from(main.querySelectorAll(':scope > section, :scope > footer'));
    const query = matchMedia(TABLET_QUERY);

    const extent = (section) => {
      const box = section.getBoundingClientRect();
      let top = Infinity;
      let bottom = -Infinity;
      for (const el of section.querySelectorAll('img, svg, p, h1, h2, [role="heading"], button, a')) {
        if (el.closest('.categories-backdrop')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        top = Math.min(top, r.top);
        bottom = Math.max(bottom, r.bottom);
      }
      if (top === Infinity) return { top: 0, bottom: 0 };
      return { top: top - box.top, bottom: box.bottom - bottom };
    };

    const update = () => {
      sections.forEach((s) => { s.style.marginTop = ''; });
      if (!query.matches) return;
      const gap = Math.round(Math.min(160, Math.max(96, innerWidth * 0.15)));
      const ext = withoutDrift(main, () => sections.map(extent));
      // Set margins top-down; a margin moves everything below, not the gaps.
      for (let i = 1; i < sections.length; i += 1) {
        // The intro sits closer under the hero, as in the tablet design (~70px at 800).
        const g = sections[i].id === 'intro' ? Math.round(Math.max(56, innerWidth * 0.088)) : gap;
        sections[i].style.marginTop = `${g - ext[i - 1].bottom - ext[i].top}px`;
      }
    };

    let timer = 0;
    const schedule = () => { clearTimeout(timer); timer = setTimeout(update, 120); };
    update();
    document.fonts?.ready.then(update);
    addEventListener('load', update, { once: true });
    addEventListener('resize', schedule);
    return () => {
      clearTimeout(timer);
      removeEventListener('resize', schedule);
      sections.forEach((s) => { s.style.marginTop = ''; });
    };
  }

  /* ------------------------------------------------------------------ */
  /* Mobile: sticky menu categories with the page texture behind them    */
  /* ------------------------------------------------------------------ */

  function stickyCategories(root) {
    const categories = root.querySelector('.mobile .f481');
    const background = root.querySelector('.mobile>.f401');
    if (!categories || !background) return noop;

    const wrapper = document.createElement('div');
    wrapper.className = 'sticky-categories';
    categories.before(wrapper);
    const backdrop = document.createElement('div');
    backdrop.className = 'categories-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.append(cloneTemplate('mobile-texture'));
    wrapper.append(backdrop, categories);

    let frame = 0;
    const update = () => {
      frame = 0;
      const bg = background.getBoundingClientRect();
      const box = wrapper.getBoundingClientRect();
      backdrop.style.setProperty('--texture-y', `${bg.top - box.top}px`);
      backdrop.style.setProperty('--texture-height', `${bg.height}px`);
    };
    const schedule = () => { frame ||= requestAnimationFrame(update); };
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(background);
    resizeObserver.observe(wrapper);
    addEventListener('scroll', schedule, { passive: true });
    addEventListener('resize', schedule);
    update();

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      removeEventListener('scroll', schedule);
      removeEventListener('resize', schedule);
      wrapper.before(categories);
      wrapper.remove();
    };
  }

  /* ------------------------------------------------------------------ */
  /* Privacy Policy and Cookie Policy pop-ups (footer)                   */
  /* ------------------------------------------------------------------ */

  // Formal, and true to the site as it is: no forms, accounts, analytics or
  // cookies; hosting by Cloudflare, photos by Cloudinary, the video by TikTok
  // (only when played), the language choice in local storage and the scroll
  // position in session storage. If any of
  // that changes (e.g. Google Analytics is added), change these texts too.
  const POLICY_CONTACT = 'Sægreifinn (Seabaron), Geirsgata 8, 101 Reykjavík, Iceland, email: '
    + '<a href="mailto:seabaron8@gmail.com">seabaron8@gmail.com</a>, telephone: <a href="tel:+3545531500">+354 553 1500</a>';
  const POLICY_CONTACT_IS = 'Sægreifinn, Geirsgata 8, 101 Reykjavík, netfang: '
    + '<a href="mailto:seabaron8@gmail.com">seabaron8@gmail.com</a>, sími: <a href="tel:+3545531500">+354 553 1500</a>';

  const POLICIES = {
    en: {
      close: 'Close',
      updated: 'Effective date: 22 December 2026',
      privacy: {
        title: 'Privacy Policy',
        intro: 'This Privacy Policy describes how Sægreifinn (Seabaron) processes personal data in connection with the website seabaron.is (the “Website”), in accordance with Regulation (EU) 2016/679 (General Data Protection Regulation) and the Icelandic Act No. 90/2018 on Data Protection and the Processing of Personal Data.',
        sections: [
          ['1. Controller', `The controller responsible for the processing of personal data is ${POLICY_CONTACT}.`],
          ['2. Personal data collected', 'The Website does not contain forms, user accounts, newsletters, analytics or advertising tools, and does not itself collect personal data. Where a person contacts the Controller by telephone or email, including for the purpose of a reservation, the personal data provided (name, telephone number, email address and the content of the request) is processed solely in order to respond to the request and administer the reservation, and is retained only for as long as necessary for that purpose.'],
          ['3. Processors and third-party services', 'The Website is hosted by Cloudflare, Inc. and its images are delivered by Cloudinary Ltd. In the course of delivering the Website, these providers process technical data, including IP addresses, browser information and the time of access, for the purposes of delivery and security. Such processing may take place outside the European Economic Area, subject to appropriate safeguards under Chapter V of the GDPR, including the Standard Contractual Clauses adopted by the European Commission. The video embedded on the Website is provided by TikTok and is loaded only upon the user’s request to play it, whereupon the processing is governed by <a href="https://www.tiktok.com/legal/privacy-policy-eea" target="_blank" rel="noopener noreferrer">TikTok’s Privacy Policy</a>.'],
          ['4. Legal basis', 'Technical data is processed on the basis of the Controller’s legitimate interest in the secure operation of the Website (Article 6(1)(f) GDPR). Data relating to reservations is processed in order to take steps at the request of the data subject prior to entering into a contract (Article 6(1)(b) GDPR).'],
          ['5. Rights of the data subject', 'Data subjects have the right of access, rectification, erasure, restriction of processing, objection and data portability, in accordance with Articles 15 to 21 GDPR. Requests may be submitted to <a href="mailto:seabaron8@gmail.com">seabaron8@gmail.com</a>. Data subjects also have the right to lodge a complaint with the Icelandic Data Protection Authority, Persónuvernd (<a href="https://www.personuvernd.is" target="_blank" rel="noopener noreferrer">www.personuvernd.is</a>).'],
          ['6. Amendments', 'The Controller reserves the right to amend this Privacy Policy. The current version is published on the Website with its effective date.'],
        ],
      },
      cookie: {
        title: 'Cookie Policy',
        intro: 'This Cookie Policy describes the use of cookies and similar technologies on the website seabaron.is (the “Website”), operated by Sægreifinn (Seabaron).',
        sections: [
          ['1. Cookies', 'The Website does not place any cookies on the user’s device. No analytics, tracking or advertising cookies are used.'],
          ['2. Local and session storage', 'The Website stores a single entry in the browser’s local storage under the key “seabaron-lang”, recording the language selected by the user (English or Icelandic). The entry is strictly necessary to provide the language function requested by the user, contains no personal data, is not transmitted to the Controller or any third party, and remains on the user’s device until deleted through the browser settings. In addition, an entry under the key “sb-scroll” in session storage records the scroll position, so that reloading the page returns the user to the same place; it contains no personal data, is not transmitted, and is deleted when the browser tab is closed.'],
          ['3. Third-party content', 'The video embedded on the Website is provided by TikTok and is loaded only upon the user’s request to play it. TikTok may thereafter place cookies in accordance with <a href="https://www.tiktok.com/legal/page/global/cookie-policy/en" target="_blank" rel="noopener noreferrer">TikTok’s Cookie Policy</a>. External links to Google Maps, Instagram, Facebook and TikTok are subject to the cookie policies of the respective providers.'],
          ['4. Management', 'Users may delete or block cookies and stored data at any time through the settings of their browser.'],
          ['5. Contact', `${POLICY_CONTACT}.`],
        ],
      },
    },
    is: {
      close: 'Loka',
      updated: 'Gildistaka: 22. desember 2026',
      privacy: {
        title: 'Persónuverndarstefna',
        intro: 'Persónuverndarstefna þessi lýsir vinnslu Sægreifans á persónuupplýsingum í tengslum við vefsíðuna seabaron.is („vefsíðan“), í samræmi við reglugerð (ESB) 2016/679 (almenna persónuverndarreglugerðin) og lög nr. 90/2018 um persónuvernd og vinnslu persónuupplýsinga.',
        sections: [
          ['1. Ábyrgðaraðili', `Ábyrgðaraðili vinnslu persónuupplýsinga er ${POLICY_CONTACT_IS}.`],
          ['2. Söfnun persónuupplýsinga', 'Á vefsíðunni eru hvorki eyðublöð, notendareikningar, fréttabréf né greiningar- eða auglýsingatól og vefsíðan safnar ekki sjálf persónuupplýsingum. Þegar einstaklingur hefur samband við ábyrgðaraðila í síma eða með tölvupósti, þ.m.t. vegna borðapöntunar, eru þær persónuupplýsingar sem veittar eru (nafn, símanúmer, netfang og efni erindis) eingöngu unnar í þeim tilgangi að svara erindinu og annast pöntunina, og eru ekki varðveittar lengur en nauðsynlegt er í þeim tilgangi.'],
          ['3. Vinnsluaðilar og þjónusta þriðju aðila', 'Vefsíðan er hýst hjá Cloudflare, Inc. og myndir hennar eru afhentar af Cloudinary Ltd. Við afhendingu vefsíðunnar vinna þessir aðilar tæknilegar upplýsingar, þ.m.t. IP-tölur, upplýsingar um vafra og tímasetningu heimsókna, í þágu afhendingar og öryggis. Slík vinnsla getur farið fram utan Evrópska efnahagssvæðisins með viðeigandi verndarráðstöfunum samkvæmt V. kafla persónuverndarreglugerðarinnar, þ.m.t. stöðluðum samningsákvæðum framkvæmdastjórnar ESB. Myndband á vefsíðunni er frá TikTok og er aðeins sótt þegar notandi óskar eftir að spila það, en þá gildir <a href="https://www.tiktok.com/legal/privacy-policy-eea" target="_blank" rel="noopener noreferrer">persónuverndarstefna TikTok</a> um vinnsluna.'],
          ['4. Heimild til vinnslu', 'Tæknilegar upplýsingar eru unnar á grundvelli lögmætra hagsmuna ábyrgðaraðila af öruggum rekstri vefsíðunnar (f-liður 1. mgr. 6. gr. persónuverndarreglugerðarinnar). Upplýsingar vegna borðapantana eru unnar til að gera ráðstafanir að beiðni hins skráða áður en samningur er gerður (b-liður 1. mgr. 6. gr. persónuverndarreglugerðarinnar).'],
          ['5. Réttindi hins skráða', 'Hinn skráði á rétt á aðgangi, leiðréttingu, eyðingu, takmörkun vinnslu, andmælum og flutningi eigin gagna samkvæmt 15.–21. gr. persónuverndarreglugerðarinnar. Beiðnir skulu sendar á <a href="mailto:seabaron8@gmail.com">seabaron8@gmail.com</a>. Hinn skráði á einnig rétt á að leggja fram kvörtun hjá Persónuvernd (<a href="https://www.personuvernd.is" target="_blank" rel="noopener noreferrer">www.personuvernd.is</a>).'],
          ['6. Breytingar', 'Ábyrgðaraðili áskilur sér rétt til að breyta persónuverndarstefnu þessari. Gildandi útgáfa er birt á vefsíðunni ásamt gildistökudegi.'],
        ],
      },
      cookie: {
        title: 'Vafrakökustefna',
        intro: 'Vafrakökustefna þessi lýsir notkun vafrakaka og sambærilegrar tækni á vefsíðunni seabaron.is („vefsíðan“), sem rekin er af Sægreifanum.',
        sections: [
          ['1. Vafrakökur', 'Vefsíðan vistar engar vafrakökur í tæki notanda. Engar greiningar-, rakningar- eða auglýsingavafrakökur eru notaðar.'],
          ['2. Staðbundin geymsla', 'Vefsíðan vistar eina færslu í staðbundinni geymslu vafrans undir lyklinum „seabaron-lang“ sem geymir tungumálaval notanda (enska eða íslenska). Færslan er nauðsynleg til að veita þá tungumálavirkni sem notandi óskar eftir, inniheldur engar persónuupplýsingar, er ekki send ábyrgðaraðila eða þriðja aðila og helst í tæki notanda þar til henni er eytt í stillingum vafrans. Auk þess er færsla undir lyklinum „sb-scroll“ vistuð í lotugeymslu vafrans (session storage) sem geymir skrunstöðu síðunnar, svo að notandi haldi sínum stað þegar síðan er endurhlaðin; hún inniheldur engar persónuupplýsingar, er ekki send áfram og eyðist þegar vafraflipanum er lokað.'],
          ['3. Efni þriðju aðila', 'Myndband á vefsíðunni er frá TikTok og er aðeins sótt þegar notandi óskar eftir að spila það. TikTok kann eftir það að vista vafrakökur í samræmi við <a href="https://www.tiktok.com/legal/page/global/cookie-policy/en" target="_blank" rel="noopener noreferrer">vafrakökustefnu TikTok</a>. Um ytri tengla á Google Maps, Instagram, Facebook og TikTok gilda vafrakökustefnur viðkomandi aðila.'],
          ['4. Stjórnun', 'Notandi getur hvenær sem er eytt eða lokað á vafrakökur og geymd gögn í stillingum vafrans.'],
          ['5. Samband', `${POLICY_CONTACT_IS}.`],
        ],
      },
    },
  };

  let policyDialog = null;

  function openPolicy(kind) {
    if (policyDialog) return;
    const text = POLICIES[lang] || POLICIES.en;
    const policy = text[kind];
    const opener = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'policy-dialog';
    dialog.setAttribute('aria-labelledby', 'policy-title');
    dialog.setAttribute('translate', 'no');
    dialog.lang = POLICIES[lang] ? lang : 'en';
    dialog.innerHTML = `
      <div class="policy-sheet">
        <button type="button" class="policy-close">${text.close}</button>
        <h2 id="policy-title" class="policy-title">${policy.title}</h2>
        <p class="policy-updated">${text.updated}</p>
        <p class="policy-intro">${policy.intro}</p>
        ${policy.sections.map(([heading, body]) => `<section><h3>${heading}</h3><p>${body}</p></section>`).join('')}
      </div>`;
    document.body.append(dialog);
    policyDialog = dialog;
    const sheet = dialog.firstElementChild;
    const motion = !reducedMotion();
    const finish = () => {
      dialog.close();
      dialog.remove();
      document.documentElement.style.overflow = '';
      policyDialog = null;
      opener?.focus?.({ preventScroll: true });
    };
    let closing = false;
    const close = () => {
      if (closing) return;
      closing = true;
      if (!motion) { finish(); return; }
      dialog.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-in', fill: 'forwards' });
      sheet.animate([{ transform: 'none' }, { transform: 'translateY(24px) rotate(.6deg)' }],
        { duration: 260, easing: 'ease-in', fill: 'forwards' }).finished.then(finish, finish);
    };
    dialog.querySelector('.policy-close').addEventListener('click', close);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    // A tap on the dimmed page around the sheet closes it too.
    dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
    document.documentElement.style.overflow = 'hidden';
    dialog.showModal();
    sheet.scrollTop = 0;
    dialog.querySelector('.policy-close').focus({ preventScroll: true });
    if (motion) {
      dialog.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: 'ease-out' });
      // Laid down like a sheet of paper on the table.
      sheet.animate([
        { transform: 'translateY(36px) rotate(-1.2deg) scale(.98)' },
        { transform: 'none' },
      ], { duration: 520, easing: 'cubic-bezier(.2,.7,.25,1)' });
    }
  }

  function policyLinks(root) {
    const cleanups = [];
    for (const p of root.querySelectorAll('footer p')) {
      // By the English text (the page may already show the Icelandic one).
      const node = [...p.childNodes].find((n) => n.nodeType === 3 && n.data.trim());
      const label = normalize((node && englishText.get(node)) || p.textContent || '');
      const kind = label === 'Privacy Policy' ? 'privacy' : label === 'Cookie Policy' ? 'cookie' : null;
      if (!kind || p.querySelector('button')) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'text-button policy-link';
      button.setAttribute('aria-haspopup', 'dialog');
      wrapContents(p, button);
      const onClick = () => openPolicy(kind);
      button.addEventListener('click', onClick);
      cleanups.push(() => button.removeEventListener('click', onClick));
    }
    return () => cleanups.forEach((fn) => fn());
  }

  /* ------------------------------------------------------------------ */
  /* Touch targets: at least 44×44 px on phones and tablets              */
  /* ------------------------------------------------------------------ */

  // Small text links and buttons get an invisible tap area around them (a
  // ::after, nothing visible changes). It grows towards 44×44 px but stops
  // halfway to the next link, so a tap never lands on the wrong one.
  function tapAreas(root) {
    if (!root.querySelector('.mobile')) return noop;
    const SELECTOR = 'a, button, [role="button"]';
    const MIN = 44;
    const scopes = () => [root, document.querySelector('header.design-header')].filter(Boolean);
    const fit = () => {
      const els = scopes().flatMap((s) => [...s.querySelectorAll(SELECTOR)])
        .filter((el) => !el.closest('.cloud-photo') && !el.matches('.cloud-photo, .video-link, .logo-link'));
      const rects = new Map(els.map((el) => [el, el.getBoundingClientRect()]));
      for (const el of els) {
        const r = rects.get(el);
        if (!r.width || !r.height || (r.width >= MIN && r.height >= MIN)) {
          el.classList.remove('tap-area');
          continue;
        }
        let ex = Math.max(0, (MIN - r.width) / 2);
        let ey = Math.max(0, (MIN - r.height) / 2);
        for (const [other, q] of rects) {
          if (other === el || !q.width || other.contains(el) || el.contains(other)) continue;
          const sideBySide = q.top < r.bottom + ey && q.bottom > r.top - ey;
          const stacked = q.left < r.right + ex && q.right > r.left - ex;
          if (stacked) {
            const gap = q.top >= r.bottom ? q.top - r.bottom : r.top >= q.bottom ? r.top - q.bottom : -1;
            if (gap >= 0) ey = Math.min(ey, gap / 2);
          }
          if (sideBySide) {
            const gap = q.left >= r.right ? q.left - r.right : r.left >= q.right ? r.left - q.right : -1;
            if (gap >= 0) ex = Math.min(ex, gap / 2);
          }
        }
        if (ex < 0.5 && ey < 0.5) { el.classList.remove('tap-area'); continue; }
        if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
        el.classList.add('tap-area');
        el.style.setProperty('--tap-x', `${ex.toFixed(1)}px`);
        el.style.setProperty('--tap-y', `${ey.toFixed(1)}px`);
      }
    };
    let timer = 0;
    const refit = () => { clearTimeout(timer); timer = setTimeout(fit, 150); };
    fit();
    addEventListener('resize', refit);
    addEventListener('hero:intro-end', refit);
    document.fonts?.ready.then(refit);
    return () => {
      clearTimeout(timer);
      removeEventListener('resize', refit);
      removeEventListener('hero:intro-end', refit);
    };
  }

  /* ------------------------------------------------------------------ */
  /* Put it together                                                     */
  /* ------------------------------------------------------------------ */

  function enhance(root, openNav, closeNav) {
    // The early paint held the hero at the intro's first frame; from here
    // heroIntro takes over (in this same task, so nothing flashes).
    const early = root.querySelector('#hero[data-pre-intro]');
    if (early) {
      early.style.opacity = early.style.transform = early.style.transformOrigin = '';
      delete early.dataset.preIntro;
    }
    enhanceText(root, openNav, closeNav);
    // What the first screen needs is set up right away...
    const cleanups = [
      scrollEffects(root),
      letteredButtons(root),
      inkWriting(root),
      postcardStamps(root),
      stickyHeader(root),
      stickyCategories(root),
      // After stickyHeader: the header must exist to move with the hero.
      heroIntro(root),
      // Tablet spacing moves the sections, so it goes before the first paint.
      tabletRhythm(root),
      sectionBackgrounds(root),
      languageSwitch(root),
    ];
    // ...the rest just after the page is first painted, one piece at a time,
    // so the phone is never busy for long in one go (it keeps scrolling and
    // responding to taps while the page sets itself up).
    const later = [
      () => sliders(root),
      () => copyContacts(root),
      () => postcards(root),
      () => desktopMenuCarousel(root),
      () => visitPhotoStack(root),
      () => photoDrift(root),
      () => dishesDrift(root),
      () => desktopFooterGap(root),
      () => policyLinks(root),
      () => tapAreas(root),
    ];
    let stopped = false;
    let timer = 0;
    const next = () => {
      timer = 0;
      if (stopped || !later.length) return;
      cleanups.push(later.shift()());
      if (later.length) timer = setTimeout(next, 0);
    };
    const firstPaint = requestAnimationFrame(() => { timer = setTimeout(next, 0); });
    return () => {
      stopped = true;
      cancelAnimationFrame(firstPaint);
      clearTimeout(timer);
      cleanups.forEach((fn) => fn());
    };
  }

  const site = document.querySelector('.site');
  const mobileQuery = matchMedia(MOBILE_QUERY);
  let cleanupLayout = noop;
  let navDialog = null;
  let navReturnFocus = null;

  /*
   * Mobile menu as a paper scroll. Opening: a roll of paper starts in the
   * top-left corner and unrolls diagonally to the bottom-right, leaving the
   * menu sheet behind it; it gets thinner as the paper runs out. Closing: the
   * sheet rolls back up from the bottom-right corner to the top-left one, the
   * roll growing as it gathers the paper, and the page shows again.
   */
  const SCROLL_OPEN = 1500;
  const SCROLL_CLOSE = 1300;

  function paperRoll(dialog) {
    const roll = document.createElement('div');
    roll.className = 'menu-roll';
    roll.setAttribute('aria-hidden', 'true');
    dialog.append(roll);
    return roll;
  }

  /** Clip `sheet` to a polygon given in screen coordinates. */
  function clipSheet(sheet, points) {
    const box = sheet.getBoundingClientRect();
    sheet.style.clipPath = `polygon(${points.map(([x, y]) => `${(x - box.left).toFixed(1)}px ${(y - box.top).toFixed(1)}px`).join(',')})`;
  }

  /**
   * Sweep the paper roll along the top-left → bottom-right diagonal.
   * `open`: the sheet appears behind the roll; otherwise it disappears into it.
   */
  function sweepSheet(dialog, sheet, open) {
    // One sweep at a time per menu: a new one (the menu tapped again half-way)
    // takes over from wherever the paper is now, instead of two fighting.
    dialog.sweepCancel?.();
    const roll = dialog.querySelector('.menu-roll') || paperRoll(dialog);
    // The sweep runs across the sheet itself: the whole screen on phones, a
    // phone-sized card on tablets. (Worked out in the sheet's own box, then
    // placed on the screen.)
    const box = sheet.getBoundingClientRect();
    const ox = box.left;
    const oy = box.top;
    const W = box.width || innerWidth;
    const H = box.height || innerHeight;
    const n = Math.hypot(W, H);
    const dx = W / n;
    const dy = H / n;
    const along = (x, y) => x * dx + y * dy;
    const corners = [[0, 0], [W, 0], [W, H], [0, H]];
    const pad = 60;
    const first = -pad;
    const last = along(W, H) + pad;
    const from = dialog.sweepAt ?? (open ? first : last);
    const to = open ? last : first;
    const ease = open ? cubicBezier(0.45, 0.05, 0.25, 1) : cubicBezier(0.4, 0, 0.3, 1);
    const duration = (open ? SCROLL_OPEN : SCROLL_CLOSE) * Math.max(0.25, Math.abs(to - from) / (last - first));
    const angle = Math.atan2(dx, -dy) * 180 / Math.PI; // the roll lies across the diagonal
    const len = n + (W < innerWidth ? 40 : 160);
    let begin;
    let frame = 0;
    return new Promise((done) => {
      dialog.sweepCancel = () => { cancelAnimationFrame(frame); dialog.sweepCancel = null; };
      const step = (now) => {
        begin ??= now;
        const t = Math.min(1, (now - begin) / duration);
        const k = from + (to - from) * ease(t);
        dialog.sweepAt = k;
        // The sheet is the part of the screen behind the roll (towards top-left).
        const pts = [];
        for (let i = 0; i < 4; i++) {
          const p1 = corners[i];
          const p2 = corners[(i + 1) % 4];
          const v1 = k - along(...p1);
          const v2 = k - along(...p2);
          if (v1 >= 0) pts.push(p1);
          if ((v1 >= 0) !== (v2 >= 0)) {
            const f = v1 / (v1 - v2);
            pts.push([p1[0] + (p2[0] - p1[0]) * f, p1[1] + (p2[1] - p1[1]) * f]);
          }
        }
        clipSheet(sheet, pts.length >= 3 ? pts.map(([x, y]) => [x + ox, y + oy]) : [[ox, oy], [ox, oy], [ox, oy]]);
        // A thick roll that thins as it unrolls (or grows as it gathers paper).
        const unrolled = (k - first) / (last - first);
        const thick = 22 + 52 * (1 - unrolled);
        const mid = along(W / 2, H / 2) - k;
        const cx = W / 2 - dx * mid + dx * thick * 0.35;
        const cy = H / 2 - dy * mid + dy * thick * 0.35;
        const fade = Math.max(0, Math.min(1, open ? (1 - unrolled) / 0.12 : unrolled / 0.1));
        roll.style.cssText = `width:${len}px;height:${thick}px;left:${ox + cx - len / 2}px;top:${oy + cy - thick / 2}px;transform:rotate(${angle}deg);opacity:${fade}`;
        if (t < 1) frame = requestAnimationFrame(step);
        else {
          dialog.sweepCancel = null;
          roll.remove();
          if (open) sheet.style.clipPath = '';
          done();
        }
      };
      frame = requestAnimationFrame(step);
    });
  }

  let navClosing = false;

  // The navigation sheet on phones is the Figma frame at the page's own scale:
  // "Close" sits exactly where the header's "Menu" is, same size, and the
  // links and contacts are as designed. When the screen is shorter than the
  // design (a phone browser's own bars take some of the height), the empty
  // space between the blocks shrinks a little, and only the wordmark at the
  // bottom gets smaller if that still isn't enough. Tablets keep the
  // stylesheet's sizing. Design (390×844): Close at the top, links from 93,
  // contacts from 500, wordmark from 711 to 845.
  function fitNavSheet(sheet) {
    const burger = sheet.querySelector('.design.burger');
    if (!burger) return;
    const width = sheet.clientWidth;
    const height = sheet.clientHeight;
    if (!width || !height) return;
    const pieces = [...burger.querySelectorAll('*')].filter((el) => el.offsetParent === burger);
    pieces.forEach((el) => { el.style.marginTop = ''; });
    burger.style.marginLeft = '';
    burger.style.marginRight = '';
    // The wordmark sits 32 design px under the end of the info group, however
    // tall the group comes out (fonts, Icelandic texts).
    const placeWordmark = () => {
      const info = burger.querySelector('.f674');
      if (!info) return;
      const k = burger.offsetWidth / 390;
      const end = (info.getBoundingClientRect().bottom - burger.getBoundingClientRect().top) / k;
      burger.style.setProperty('--nav-info-end', end.toFixed(2));
    };
    if (innerWidth >= 600) { burger.style.removeProperty('--u'); placeWordmark(); return; }

    const main = document.querySelector('.site main.design');
    const u = (main?.offsetWidth || width) / 390;
    burger.style.setProperty('--u', `${u}px`);
    // Line "Close" up with the header's "Menu" (the burger is centred like the page).
    const menu = document.querySelector('header.design-header [data-js="menu-trigger"]');
    const close = burger.querySelector('.f660');
    if (menu && close) {
      const a = menu.getBoundingClientRect();
      const b = close.getBoundingClientRect();
      if (a.width) {
        burger.style.marginLeft = `${(width - 390 * u) / 2 + (a.left - b.left)}px`;
        burger.style.marginRight = '0';
        const dy = a.top - b.top;
        if (Math.abs(dy) > 0.2) {
          pieces.forEach((el) => { if (el.offsetTop / u < 60) el.style.marginTop = `${parseFloat(getComputedStyle(el).marginTop) + dy}px`; });
        }
      }
    }

    // Below the header line everything stays exactly as in the Figma frame
    // (390×844); on a shorter screen the sheet scrolls.
    placeWordmark();
  }

  let navCleanup = noop;

  function openNav() {
    // Tapped again while it rolls away: roll it back out from where it is.
    if (navDialog && navClosing && !reducedMotion()) {
      const dialog = navDialog;
      navClosing = false;
      document.body.style.overflow = 'hidden';
      dialog.classList.add('is-rolling');
      sweepSheet(dialog, dialog.querySelector('.menu-sheet'), true).then(() => dialog.classList.remove('is-rolling'));
      return;
    }
    if (navDialog) return;
    navReturnFocus = document.activeElement;
    navDialog = document.createElement('dialog');
    navDialog.className = 'navigation-dialog';
    navDialog.setAttribute('aria-label', 'Navigation');
    navDialog.addEventListener('cancel', (e) => { e.preventDefault(); closeNav(); });
    // Tablets: a tap on the dimmed page beside the sheet closes the menu.
    navDialog.addEventListener('click', (e) => { if (e.target === e.currentTarget) closeNav(); });
    const sheet = document.createElement('div');
    sheet.className = 'menu-sheet';
    sheet.append(cloneTemplate('nav-sheet'));
    navDialog.append(sheet);
    document.body.append(navDialog);

    const motion = !reducedMotion();
    if (motion) {
      navDialog.classList.add('is-rolling');
      clipSheet(sheet, [[0, 0], [0, 0], [0, 0]]);
    }
    navDialog.showModal();
    fitNavSheet(sheet);
    const refit = () => fitNavSheet(sheet);
    addEventListener('resize', refit);
    requestAnimationFrame(refit); // after the language swap and fonts settle
    document.fonts?.ready.then(refit);
    navDialog.addEventListener('close', () => removeEventListener('resize', refit), { once: true });
    if (motion) {
      const dialog = navDialog;
      sweepSheet(dialog, sheet, true).then(() => dialog.classList.remove('is-rolling'));
    }
    document.body.style.overflow = 'hidden';
    navCleanup = enhance(navDialog, noop, closeNav);
    navDialog.querySelector('button')?.focus({ preventScroll: true });
  }

  function closeNav() {
    if (!navDialog || navClosing) return;
    const dialog = navDialog;
    const finish = () => {
      if (!navClosing && !reducedMotion()) return; // reopened meanwhile
      navCleanup();
      navCleanup = noop;
      dialog.close();
      dialog.remove();
      if (navDialog === dialog) navDialog = null;
      navClosing = false;
      navReturnFocus?.focus({ preventScroll: true });
    };
    // The page can move (a menu link scrolls it) while the sheet rolls away.
    document.body.style.overflow = '';
    if (reducedMotion()) { finish(); return; }
    navClosing = true;
    dialog.classList.add('is-rolling');
    sweepSheet(dialog, dialog.querySelector('.menu-sheet'), false).then(finish);
  }

  let mountToken = 0;
  function mountLayout() {
    cleanupLayout();
    cleanupLayout = noop;
    closeNav();
    const token = ++mountToken;
    const id = mobileQuery.matches ? 'layout-mobile' : 'layout-desktop';
    // The small script at the end of index.html may already have put this
    // layout in, with the hero at the intro's first frame. Then the browser
    // first paints it (that is the page's first, and largest, paint) and the
    // setting-up waits for the frame after.
    const early = site.dataset.layout === id && !site.dataset.mounted;
    if (!early) site.replaceChildren(cloneTemplate(id));
    site.dataset.layout = id;
    site.dataset.mounted = '';
    const finish = () => {
      if (token !== mountToken) return;
      cleanupLayout = enhance(site, openNav, closeNav);
      applying = true;
      applyLanguage(document.body);
      languageObserver.takeRecords();
      applying = false;
      if (lang !== 'en') requestAnimationFrame(() => dispatchEvent(new Event('resize')));
    };
    if (early) requestAnimationFrame(() => setTimeout(finish, 0));
    else finish();
  }

  mobileQuery.addEventListener('change', mountLayout);
  matchMedia(TABLET_QUERY).addEventListener('change', mountLayout);
  mountLayout();
  languageObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ATTRS });
})();
