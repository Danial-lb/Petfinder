(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const list = byId('records');
  const count = byId('count');
  const query = byId('query');
  const species = byId('species');
  const lifecycle = byId('lifecycle');
  const moreFilters = byId('more-filters');
  const navigation = byId('navigation');
  const menuButton = byId('menu-button');
  const views = {
    home: byId('home-view'), flow: byId('flow-root'), pet: byId('detail-view'),
    guide: byId('guide-view'), about: byId('about-view')
  };
  const titles = {
    home: 'поиск питомцев в Талдыкоргане', catalog: 'объявления', guide: 'памятка по поиску',
    about: 'о сервисе', add: 'подать объявление', matches: 'похожие объявления',
    edit: 'редактирование', manage: 'мои объявления', pet: 'объявление'
  };
  const dateFormat = new Intl.DateTimeFormat('ru-KZ', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
  const normalize = value => value.toLowerCase().replaceAll('ё', 'е').trim();
  const noticeId = id => /^[a-f0-9]{24}$/.test(id);
  const flowRoutes = new Set(['add', 'matches', 'edit', 'manage']);
  let records = null;
  let request = null;
  let connectionError = false;
  let selectedStatus = 'all';
  let routeVersion = 0;
  let currentView = null;
  let lastCatalogScroll = null;
  let pageSize = 12;

  function node(tag, css, value) {
    const el = document.createElement(tag);
    if (css) el.className = css;
    if (value !== undefined) el.textContent = value;
    return el;
  }

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const use = document.createElementNS(ns, 'use');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }

  function link(label, href, css, iconName) {
    const anchor = node('a', css);
    anchor.href = href;
    anchor.append(label);
    if (iconName) anchor.append(icon(iconName));
    return anchor;
  }

  function action(label, callback, css, iconName) {
    const button = node('button', css);
    button.type = 'button';
    button.append(label);
    if (iconName) button.append(icon(iconName));
    button.addEventListener('click', callback);
    return button;
  }

  function state(title, body, glyph, control) {
    const card = node('section', 'empty-state');
    const symbol = node('div', 'empty-symbol');
    symbol.append(icon(glyph));
    card.append(symbol, node('h3', '', title), node('p', '', body));
    if (control) card.append(control);
    return card;
  }

  async function fetchData(path) {
    const response = await fetch(path, {headers: {'Accept': 'application/json'}, cache: 'no-store'});
    if (!response.ok) {
      const error = new Error('Не удалось загрузить объявления.');
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  function refreshCatalog() {
    if (request) return request;
    list.setAttribute('aria-busy', 'true');
    if (!records) {
      list.replaceChildren(node('p', 'loading', 'Загружаем объявления…'));
    }
    connectionError = false;
    request = fetchData('/api/records')
      .then(data => { records = data.records; })
      .catch(() => { connectionError = true; })
      .finally(() => {
        request = null;
        list.setAttribute('aria-busy', 'false');
        renderCatalog();
      });
    return request;
  }

  function date(value) {
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isNaN(+parsed) ? '' : dateFormat.format(parsed);
  }

  function name(record) {
    return record.name || (record.status === 'lost' ? 'Пропавший питомец' : 'Найденный питомец');
  }

  function statusPill(record) {
    const status = record.resolved ? 'closed' : record.status;
    const labels = {lost: 'Пропажа', found: 'Находка', closed: 'Поиск завершён'};
    return node('span', 'status-pill ' + status, labels[status]);
  }

  function visual(record, css) {
    const box = node('div', css);
    if (record.photo && /^\/media\/[a-f0-9]{24}\/[a-f0-9]{24}\.jpg$/.test(record.photo)) {
      const photo = node('img');
      photo.alt = 'Фото из объявления «' + name(record) + '»';
      photo.loading = css === 'pet-visual' ? 'lazy' : 'eager';
      photo.addEventListener('error', () => photo.replaceWith(icon('paw')), {once: true});
      photo.src = record.photo;
      box.append(photo);
    } else {
      box.append(icon('paw'));
    }
    return box;
  }

  function metadata(record) {
    const row = node('div', 'pet-meta');
    const when = date(record.date);
    row.append(icon('pin'), node('span', '', record.district));
    if (when) row.append(node('span', '', '·'), node('time', '', when));
    if (when) row.lastElementChild.dateTime = record.date;
    return row;
  }

  function petCard(record) {
    const article = node('article', 'pet-card');
    const anchor = node('a');
    anchor.href = '#pet/' + record.id;
    const image = visual(record, 'pet-visual');
    image.append(statusPill(record));
    const copy = node('div', 'card-copy');
    copy.append(node('h3', '', name(record)), metadata(record));
    const traits = [record.species, record.color, record.size].filter(Boolean);
    if (traits.length) copy.append(node('p', '', traits.join(' · ')));
    anchor.append(image, copy);
    article.append(anchor);
    return article;
  }

  function resetFilters() {
    query.value = '';
    species.value = '';
    lifecycle.value = 'open';
    selectedStatus = 'all';
    listFilters();
  }

  function listFilters() {
    for (const button of document.querySelectorAll('[data-status]')) {
      button.setAttribute('aria-pressed', String(button.dataset.status === selectedStatus));
    }
    document.querySelector('.filter-dot').hidden = !species.value && lifecycle.value === 'open';
    pageSize = 12;
    renderCatalog();
  }

  function renderCatalog() {
    if (connectionError) {
      count.textContent = '';
      const localFile = location.protocol === 'file:';
      list.replaceChildren(state(
        localFile ? 'Откройте сайт через сервер' : 'Каталог временно недоступен',
        localFile ? 'Запустите server.py и откройте адрес из инструкции.' : 'Проверьте подключение и попробуйте загрузить объявления ещё раз.',
        'search', localFile ? null : action('Повторить загрузку', refreshCatalog, 'arrow-link', 'arrow')
      ));
      return;
    }
    if (!records) return;
    const terms = normalize(query.value).split(/\s+/).filter(Boolean);
    const rows = records.filter(record => {
      if (lifecycle.value !== 'all' && (lifecycle.value === 'closed') !== record.resolved) return false;
      if (selectedStatus !== 'all' && selectedStatus !== record.status) return false;
      if (species.value && record.species !== species.value) return false;
      const text = normalize([record.name, record.district, record.description, record.species, record.color, record.size, record.mark].join(' '));
      return terms.every(term => text.includes(term));
    });
    const filtered = terms.length || species.value || selectedStatus !== 'all' || lifecycle.value !== 'open';
    count.textContent = rows.length ? 'Объявлений: ' + rows.length : '';
    if (!rows.length) {
      list.replaceChildren(filtered
        ? state('Ничего не найдено', 'Попробуйте указать другую кличку, район или примету.', 'search', action('Сбросить фильтры', resetFilters, 'arrow-link', 'arrow'))
        : state('Пока нет активных объявлений', 'Сообщите о пропаже или находке. Новая запись появится здесь.', 'paw', link('Подать объявление', '#add', 'arrow-link', 'arrow')));
      return;
    }
    list.replaceChildren(...rows.slice(0, pageSize).map(petCard));
    if (rows.length > pageSize) {
      const more = action('Показать ещё', () => {
        const firstNew = pageSize;
        pageSize += 12;
        renderCatalog();
        list.querySelectorAll('.pet-card a')[firstNew]?.focus({preventScroll:true});
      }, 'arrow-link load-more', 'down');
      list.append(more);
    }
  }

  function contactLink(text) {
    if (/^\+?[0-9 ()-]{6,25}$/.test(text) && text.replace(/\D/g, '').length >= 6) {
      return link(text, 'tel:' + text.replace(/[^+0-9]/g, ''));
    }
    if (/^[a-z\d._%+-]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(text)) {
      return link(text, 'mailto:' + text);
    }
    if (/^@[a-z_][a-z\d_]{4,31}$/i.test(text)) {
      return link(text, 'https://t.me/' + text.slice(1));
    }
    return node('p', '', text);
  }

  async function copyLink(holder, status) {
    const address = new URL(location.href).href;
    try {
      await navigator.clipboard.writeText(address);
      status.textContent = 'Ссылка скопирована.';
    } catch {
      const field = holder.querySelector('input') || node('input', 'share-fallback');
      field.readOnly = true;
      field.setAttribute('aria-label', 'Ссылка на объявление');
      field.value = address;
      holder.append(field);
      field.focus();
      field.select();
      status.textContent = 'Скопируйте адрес из поля.';
    }
  }

  async function openPet(id, version) {
    const target = views.pet;
    const back = link('К объявлениям', '#catalog', 'back-link', 'back');
    target.replaceChildren(back, node('p', 'loading', 'Загружаем объявление…'));
    try {
      if (!noticeId(id)) throw Object.assign(new Error(), {status: 404});
      const {record} = await fetchData('/api/records/' + id);
      if (version !== routeVersion) return;
      const layout = node('article', 'detail-layout');
      const content = node('div', 'detail-content');
      const title = name(record);
      document.title = title + ' — PetFinder AI';
      const description = node('p', '', record.description);
      content.append(statusPill(record), node('h1', '', title), metadata(record), node('h2', '', 'Описание'), description);
      const facts = node('dl', 'detail-facts');
      const labels = {species: 'Вид', color: 'Окрас', size: 'Размер', mark: 'Особые приметы'};
      for (const [field, label] of Object.entries(labels)) {
        if (record[field]) facts.append(node('dt', '', label), node('dd', '', record[field]));
      }
      if (facts.childNodes.length) content.append(facts);
      if (record.contactPublic && record.contact && !record.resolved) {
        const contact = node('section', 'contact-row');
        contact.append(node('h2', '', 'Связаться с автором'), contactLink(record.contact));
        content.append(contact);
      }
      const controls = node('div', 'detail-actions');
      const share = node('p', 'share-status');
      share.setAttribute('role', 'status');
      if (!record.resolved) controls.append(link('Найти совпадения', '#matches/' + id, 'button solid-green', 'search'));
      if (window.PetFlow?.owns(id)) controls.append(link('Управлять объявлением', '#manage/' + id, 'button outline-button'));
      controls.append(action('Скопировать ссылку', () => copyLink(controls, share), 'button outline-button', 'link'));
      content.append(controls, share);
      layout.append(visual(record, 'detail-image'), content);
      target.replaceChildren(back, layout);
    } catch (error) {
      if (version !== routeVersion) return;
      const missing = error.status === 404;
      target.replaceChildren(back, state(
        missing ? 'Объявление не найдено' : 'Объявление недоступно',
        missing ? 'Возможно, автор уже удалил запись.' : 'Попробуйте открыть объявление ещё раз.',
        'search', missing ? link('В каталог', '#catalog', 'arrow-link', 'arrow')
          : action('Повторить загрузку', () => openPet(id, version), 'arrow-link', 'arrow')
      ));
    }
  }

  function setMenu(open) {
    navigation.classList.toggle('open', open);
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
    menuButton.replaceChildren(icon(open ? 'close' : 'menu'));
  }

  function showRoute(initial = false) {
    const version = ++routeVersion;
    const [fragment, id = ''] = location.hash.slice(1).replace(/^\//, '').split('/');
    const aliases = {main: 'home', match: 'matches'};
    const page = aliases[fragment] || (Object.hasOwn(titles, fragment) ? fragment : 'home');
    const key = flowRoutes.has(page) ? 'flow' : page === 'catalog' ? 'home' : page;
    const previous = currentView;
    if (previous === 'home' && key === 'pet') lastCatalogScroll = window.scrollY;
    if (previous === 'flow' && key === 'home') {
      resetFilters();
      lastCatalogScroll = null;
    }
    currentView = key;
    setMenu(false);
    for (const [view, element] of Object.entries(views)) element.hidden = view !== key;
    for (const nav of navigation.querySelectorAll('a')) {
      if (nav.hash === '#' + page || (page === 'pet' && nav.hash === '#catalog')) nav.setAttribute('aria-current', 'page');
      else nav.removeAttribute('aria-current');
    }
    document.title = 'PetFinder AI — ' + titles[page];
    if (key === 'home') {
      refreshCatalog();
    } else if (key === 'flow') {
      if (window.PetFlow) window.PetFlow.render(location.hash);
      else views.flow.replaceChildren(state('Не удалось открыть страницу', 'Обновите сайт и попробуйте снова.', 'search'));
    } else if (key === 'pet') {
      openPet(id, version);
    }
    requestAnimationFrame(() => {
      if (routeVersion !== version) return;
      if (!initial) byId('main').focus({preventScroll:true});
      if (page === 'catalog') {
        if (previous === 'pet' && lastCatalogScroll !== null) window.scrollTo(0, lastCatalogScroll);
        else byId('catalog-section').scrollIntoView();
      } else {
        window.scrollTo(0, 0);
      }
    });
  }

  for (const button of document.querySelectorAll('[data-status]')) {
    button.addEventListener('click', () => {
      selectedStatus = button.dataset.status;
      listFilters();
    });
  }
  moreFilters.addEventListener('click', () => {
    const filters = byId('extra-filters');
    filters.hidden = !filters.hidden;
    moreFilters.setAttribute('aria-expanded', String(!filters.hidden));
  });
  byId('reset-filters').addEventListener('click', resetFilters);
  query.addEventListener('input', listFilters);
  species.addEventListener('change', listFilters);
  lifecycle.addEventListener('change', listFilters);
  menuButton.addEventListener('click', () => setMenu(!navigation.classList.contains('open')));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !navigation.classList.contains('open')) return;
    setMenu(false);
    menuButton.focus();
  });
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const path = event.composedPath();
    if (!path.includes(navigation) && !path.includes(menuButton) && navigation.classList.contains('open')) {
      setMenu(false);
    }
    const anchor = event.target.closest('a');
    if (anchor && anchor.getAttribute('href') === location.hash && ['#home', '#catalog'].includes(location.hash)) {
      event.preventDefault();
      showRoute();
    }
  });
  byId('skip-link').addEventListener('click', event => {
    event.preventDefault();
    byId('main').focus();
  });
  window.addEventListener('hashchange', () => showRoute());
  window.addEventListener('petfinder:changed', () => {
    records = null;
    lastCatalogScroll = null;
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && currentView === 'home') refreshCatalog();
  });
  showRoute(true);
})();
