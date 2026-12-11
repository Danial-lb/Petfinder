const Matching = (() => {
  const speciesPatterns = [
    ['Кошка', /^(кот(?:а|у|ом|ы|ов|ик[а-я]*|ят[а-я]*|ен[а-я]*)?|кош(?:к|ек|еч|ач)[а-я]*)$/u],
    ['Собака', /^(собак.*|собач.*|пес(?:ик.*)?|пс[ауые]|щен.*|овчарк.*|шпиц.*|хаски|мопс.*|такс[ауы]|лабрадор.*|пудел.*)$/u],
    ['Другое', /^(попуга.*|птиц.*|кролик.*|хомяк.*|хомяч.*|черепах.*|хорек|хорьк.*|шиншилл.*|свинк.*)$/u]
  ];
  const colors = [
    ['Пятнистый', /^(пятнист|трехцвет|разноцвет|черепахов)/u],
    ['Рыжий', /^(рыж|оранжев)/u], ['Чёрный', /^черн/u],
    ['Белый', /^бел(?:ый|ая|ое|ые|ого|ому|ой|ую|ым|ых|еньк|осн)/u],
    ['Серый', /^сер(?:ый|ая|ое|ые|ого|ому|ой|ую|ым|ых|еньк|ебрист)/u],
    ['Коричневый', /^(коричнев|шоколад|бур(?:ый|ая|ое|ого|ую))/u]
  ];
  const sizes = [
    ['Маленький', /^(маленьк|небольш|мелк|миниатюр|крошечн)/u],
    ['Средний', /^средн/u], ['Большой', /^(больш|крупн|огромн)/u]
  ];
  function words(value) {
    return String(value || '').toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\d]+/gu) || [];
  }
  function trait(tokens, patterns) {
    const found = patterns.filter(([, expression]) => tokens.some(word => expression.test(word)));
    return found.length === 1 ? found[0][0] : '';
  }
  function suggest(description, name, imageData) {
    const tokens = words(description);
    const color = trait(tokens, colors);
    return {
      species: trait(tokens, speciesPatterns) || trait(words(name), speciesPatterns),
      color: color || (tokens.some(word => colors.some(([, re]) => re.test(word))) ? '' : imageData?.color || ''),
      size: trait(tokens, sizes)
    };
  }
  function pixelColor(red, green, blue) {
    const maximum = Math.max(red, green, blue);
    const minimum = Math.min(red, green, blue);
    if (maximum < 62) return 'Чёрный';
    if (maximum - minimum < 30) return minimum > 188 ? 'Белый' : 'Серый';
    if (red > green * 1.15 && green > blue * 1.12) return red > 145 ? 'Рыжий' : 'Коричневый';
    return '';
  }
  function describeImage(canvas) {
    const histogram = Array(64).fill(0);
    const frequencies = new Map();
    const width = Math.max(1, Math.floor(canvas.width * .65));
    const height = Math.max(1, Math.floor(canvas.height * .65));
    const x = Math.floor((canvas.width - width) / 2);
    const y = Math.floor((canvas.height - height) / 2);
    const pixels = canvas.getContext('2d', {willReadFrequently:true}).getImageData(x,y,width,height).data;
    const stride = Math.max(1, Math.floor(Math.min(width,height) / 64));
    let total = 0;
    for (let row = 0; row < height; row += stride) {
      for (let column = 0; column < width; column += stride) {
        const i = 4 * (row * width + column);
        if (pixels[i+3] < 160) continue;
        const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
        histogram[(r >> 6)*16 + (g >> 6)*4 + (b >> 6)]++;
        const color = pixelColor(r,g,b);
        if (color) frequencies.set(color, (frequencies.get(color) || 0) + 1);
        total++;
      }
    }
    const common = [...frequencies].sort((a,b) => b[1] - a[1])[0];
    return {
      color: common && common[1] > total * .57 ? common[0] : '',
      histogram: histogram.map(count => total ? count / total : 0)
    };
  }
  const stopWords = /^(пропа|потер|найд|нашл|видел|заметил|животн|питом|район|микрорайон|улиц|помог|ищем|ищу|этот|этой|около|очень|была|было|были|есть|вчера|сегодня)/u;
  function tokens(value, omitTraits) {
    const result = new Set();
    for (let word of words(value)) {
      if (word.length < 3 || stopWords.test(word)) continue;
      if (omitTraits && [...speciesPatterns, ...colors, ...sizes].some(([, pattern]) => pattern.test(word))) continue;
      word = word.replace(/(иями|ами|ями|ого|его|ему|ому|ыми|ими|ая|яя|ое|ее|ый|ий|ой|ую|ом|ем|ах|ях|ам|ям|ов|ев|а|ы|и|у|ю)$/u, '');
      if (word.length >= 3) result.add(word);
    }
    return result;
  }
  function overlap(left, right) {
    if (!left.size || !right.size) return 0;
    const common = [...left].filter(word => right.has(word)).length;
    return 2 * common / (left.size + right.size);
  }
  function dateNumber(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + 'T00:00:00Z') / 86400000 : NaN;
  }
  function paletteOverlap(a,b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== 64 || b.length !== 64) return 0;
    let similarity = 0;
    for (let i = 0; i < 64; i++) {
      if (!Number.isFinite(a[i]) || !Number.isFinite(b[i]) || a[i] < 0 || b[i] < 0) return 0;
      similarity += Math.min(a[i],b[i]);
    }
    return Math.min(1,similarity);
  }
  function compare(a,b) {
    const reasons = [];
    let score = 0;
    let appearance = false;
    const comparable = (x,y) => x && y && x !== 'Другой' && y !== 'Другой';
    if (comparable(a.species,b.species)) {
      if (a.species !== b.species) return null;
      if (a.species !== 'Другое') {
        score += 12;
        reasons.push('Один вид животного');
      }
    }
    if (comparable(a.color,b.color)) {
      if (a.color === b.color) {
        score += 20;
        appearance = true;
        reasons.push('Одинаковый окрас');
      } else score -= 9;
    }
    if (comparable(a.size,b.size)) {
      if (a.size === b.size) {
        score += 10;
        reasons.push('Совпадает размер');
      } else score -= 4;
    }
    const placeA = tokens(a.district,false), placeB = tokens(b.district,false);
    const place = overlap(placeA,placeB);
    const exactPlace = words(a.district).length > 0 && words(a.district).join(' ') === words(b.district).join(' ');
    if (exactPlace || place >= .5) {
      score += exactPlace ? 17 : Math.round(15 * place);
      reasons.push(exactPlace ? 'Одно и то же место' : 'Есть сходство в описании места');
    }
    const days = dateNumber(a.status === 'lost' ? b.date : a.date) - dateNumber(a.status === 'lost' ? a.date : b.date);
    if (days < -3) return null;
    if (days >= -3 && days <= 31) {
      score += days === 0 ? 11 : (days >= 0 && days <= 7 ? 9 : 4);
      reasons.push(days === 0 ? 'Даты совпадают' : 'Даты близки');
    }
    const name = words(a.name).join(' ');
    if (name.length > 2 && name === words(b.name).join(' ') && !trait(words(name),speciesPatterns) && !/неизвест|без имени|без клички/u.test(name)) {
      score += 10;
      appearance = true;
      reasons.push('Совпадает кличка');
    }
    const textA = tokens([a.description,a.mark].join(' '),true);
    const textB = tokens([b.description,b.mark].join(' '),true);
    const commonText = overlap(textA,textB);
    if (commonText >= .25) {
      score += Math.round(14 * commonText);
      if (commonText >= .45) appearance = true;
      reasons.push('Есть общие детали в описаниях');
    }
    const palette = paletteOverlap(a.photoHistogram,b.photoHistogram);
    if (palette >= .62) {
      score += Math.round(6 * palette);
      reasons.push('Похожи цвета на фотографиях');
    }
    if (!appearance || score < 34) return null;
    return {record:b, score:Math.min(100,score), reasons};
  }
  function rank(reference,candidates) {
    if (!reference || reference.resolved) return [];
    const target = reference.status === 'lost' ? 'found' : 'lost';
    return candidates.filter(record => !record.resolved && record.status === target && record.id !== reference.id)
      .map(record => compare(reference,record))
      .filter(Boolean)
      .sort((left,right) => right.score - left.score || String(left.record.id).localeCompare(String(right.record.id)));
  }
  return {suggest,describeImage,rank};
})();

(() => {
  'use strict';

  const keyStore = 'petfinder.manage.v1';
  const transient = Object.create(null);
  function loadKeys() {
    try {
      const saved = JSON.parse(localStorage.getItem(keyStore) || '{}');
      return Object.assign(Object.create(null), saved && !Array.isArray(saved) && typeof saved === 'object' ? saved : {}, transient);
    } catch { return {...transient}; }
  }
  let keys = loadKeys();
  window.addEventListener('storage', event => {
    if (event.key === keyStore || event.key === null) keys = loadKeys();
  });
  let recent = null;
  let renderCounter = 0;
  const species = ['Кошка', 'Собака', 'Другое'];
  const colors = ['Рыжий', 'Чёрный', 'Белый', 'Серый', 'Коричневый', 'Пятнистый', 'Другой'];
  const sizes = ['Маленький', 'Средний', 'Большой'];
  const getRoot = () => document.getElementById('flow-root');
  const owns = id => Object.hasOwn(keys, id) && typeof keys[id] === 'string';
  const manage = id => '#manage/' + encodeURIComponent(id);
  const match = id => '#matches/' + encodeURIComponent(id);
  const detail = id => '#pet/' + encodeURIComponent(id);
  const path = id => '/api/records/' + encodeURIComponent(id);
  const petName = r => r.name || r.species || 'Питомец';
  const kind = r => r.status === 'lost' ? 'Ищут' : 'Нашли';
  const changed = id => window.dispatchEvent(new CustomEvent('petfinder:changed', {detail:{id}}));
  const dateFormat = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'short', year:'numeric'});
  const displayDate = s => s ? dateFormat.format(new Date(s + 'T12:00:00')) : '';
  const today = () => new Intl.DateTimeFormat('sv-SE', {
    timeZone:'Asia/Almaty', year:'numeric', month:'2-digit', day:'2-digit'
  }).format(new Date());
  function remember(id, token) {
    keys = loadKeys();
    keys[id] = token;
    try {
      localStorage.setItem(keyStore, JSON.stringify(keys));
      delete transient[id];
      return true;
    } catch { transient[id] = token; return false; }
  }
  function forget(id) {
    delete transient[id];
    keys = loadKeys();
    delete keys[id];
    try { localStorage.setItem(keyStore, JSON.stringify(keys)); } catch { /* memory cleared */ }
  }
  function node(tag, cls, content) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (content !== undefined) n.textContent = content;
    return n;
  }
  function box(cls, ...children) {
    const n = node('div', cls);
    n.append(...children);
    return n;
  }
  function link(text, href, cls = 'pf-secondary') {
    const a = node('a', cls, text);
    a.href = href;
    return a;
  }
  function button(text, cls, action) {
    const b = node('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', action);
    return b;
  }
  function note(message, isError = false) {
    const n = node('p', 'pf-note' + (isError ? ' pf-error' : ''), message);
    n.setAttribute('role', isError ? 'alert' : 'status');
    return n;
  }
  function header(title, subtitle) {
    const h = node('header', 'pf-heading');
    h.append(link('←  К объявлениям', '#catalog', 'pf-back'), node('h1', '', title));
    if (subtitle) h.append(node('p', '', subtitle));
    return h;
  }
  function section(title) {
    const el = node('section', 'pf-panel');
    el.append(node('h2', '', title));
    return el;
  }
  function empty(title, description, ...actions) {
    return box('pf-empty', node('h2', '', title), node('p', '', description), box('pf-actions', ...actions));
  }
  async function api(url, {method = 'GET', body, token, idempotency} = {}) {
    const headers = {Accept:'application/json'};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    if (idempotency) headers['Idempotency-Key'] = idempotency;
    let res;
    try {
      res = await fetch(url, {method, headers, cache:'no-store', body:body !== undefined ? JSON.stringify(body) : undefined});
    } catch {
      throw new Error('Не удалось связаться с сервисом. Проверьте подключение и повторите попытку.');
    }
    if (res.status === 204) return {};
    let data;
    try { data = await res.json(); }
    catch { throw new Error('Сервер объявлений недоступен. Попробуйте ещё раз позже.'); }
    if (!res.ok) {
      const e = new Error(typeof data.error === 'string' ? data.error : 'Не удалось выполнить запрос.');
      e.status = res.status;
      throw e;
    }
    return data;
  }
  function field(label, control, hint) {
    const out = box('pf-field');
    const l = node('label', '', label);
    l.htmlFor = control.id;
    out.append(l, control);
    if (hint) {
      const help = node('small', 'pf-help', hint);
      help.id = control.id + '-help';
      control.setAttribute('aria-describedby', help.id);
      out.append(help);
    }
    return out;
  }
  function input(key, type, value, {required = false, maxLength, placeholder} = {}) {
    const el = node(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') el.type = type;
    el.name = key;
    el.id = 'pf-' + key;
    el.value = value || '';
    el.required = required;
    if (maxLength) el.maxLength = maxLength;
    if (placeholder) el.placeholder = placeholder;
    return el;
  }
  function select(key, choices, value, first = 'Не знаю') {
    const el = node('select');
    el.id = 'pf-' + key;
    el.name = key;
    for (const [v, t] of [['', first], ...choices.map(x => [x,x])]) {
      const o = node('option', '', t);
      o.value = v;
      el.append(o);
    }
    el.value = value || '';
    return el;
  }
  function checkbox(key, message, checked = false) {
    const el = input(key, 'checkbox', '');
    el.checked = checked;
    el.required = true;
    const l = node('label', 'pf-check');
    l.append(el, node('span', '', message));
    return [l, el];
  }
  function makeKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }

  async function readPhoto(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Выберите фотографию в формате JPG, PNG или WebP.');
    if (file.size > 12 * 1024 * 1024) throw new Error('Фотография слишком большая. Выберите файл до 12 МБ.');
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      try { await img.decode(); } catch { throw new Error('Не удалось открыть фотографию. Попробуйте другой файл.'); }
      const scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Браузеру не удалось обработать фото.');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const info = Matching.describeImage(canvas);
      return {photo:canvas.toDataURL('image/jpeg', .83), photoHistogram:info.histogram, imageInfo:info};
    } finally { URL.revokeObjectURL(url); }
  }
  function safePhoto(src) {
    return typeof src === 'string' && (/^data:image\/jpeg;base64,[a-z\d+/=]+$/i.test(src) || /^\/(?!\/)[^\\?#]*$/.test(src));
  }
  function photoPicker(state, onPending, analyzeDraft = false) {
    const el = node('div', 'pf-field');
    const file = input('photo', 'file', '');
    file.accept = 'image/jpeg,image/png,image/webp';
    file.className = 'pf-file';
    const label = node('label', 'pf-upload-label', state.photo ? 'Заменить фото' : 'Выбрать фото');
    label.htmlFor = file.id;
    const preview = node('img', 'pf-preview');
    preview.alt = 'Выбранная фотография питомца';
    const status = box('pf-live');
    let sequence = 0;
    function update() {
      preview.hidden = !safePhoto(state.photo);
      if (preview.hidden) preview.removeAttribute('src');
      else preview.src = state.photo;
      remove.hidden = !state.photo;
      label.textContent = state.photo ? 'Заменить фото' : 'Выбрать фото';
    }
    const remove = button('Убрать', 'pf-text', () => {
      sequence++;
      Object.assign(state, {photo:'', photoHistogram:null, imageInfo:null});
      file.value = '';
      status.replaceChildren();
      onPending(false);
      update();
    });
    const upload = box('pf-upload', preview, box('pf-upload-copy', node('strong', '', 'Фотография питомца'), node('small', 'pf-help', 'JPG, PNG или WebP, до 12 МБ'), box('pf-actions', file, label, remove)));
    el.append(upload, status);
    file.addEventListener('change', async () => {
      const f = file.files[0];
      if (!f) return;
      const attempt = ++sequence;
      onPending(true);
      status.replaceChildren(note('Обрабатываем фотографию…'));
      try {
        const result = await readPhoto(f);
        if (attempt !== sequence) return;
        Object.assign(state, result);
        update();
        status.replaceChildren(note('Фотография готова.'));
      } catch (error) {
        if (attempt === sequence) status.replaceChildren(note(error.message, true));
      } finally {
        if (attempt === sequence) { file.value = ''; onPending(false); }
      }
    });
    update();
    if (analyzeDraft && safePhoto(state.photo)) {
      const version = sequence;
      const img = new Image();
      img.src = state.photo;
      onPending(true);
      img.decode().then(() => {
        if (version !== sequence) return;
        const sample = document.createElement('canvas');
        sample.width = sample.height = 96;
        sample.getContext('2d').drawImage(img, 0, 0, 96, 96);
        state.imageInfo = Matching.describeImage(sample);
        state.photoHistogram = state.imageInfo.histogram;
      }).catch(() => { /* The original description is still available. */ })
        .finally(() => { if (version === sequence) onPending(false); });
    }
    return el;
  }
  function renderEditor(root, record, initialStatus, draft = null) {
    const editing = Boolean(record);
    const initial = record || draft;
    const state = {photo:initial?.photo || '', photoHistogram:initial?.photoHistogram || null, imageInfo:null};
    let previousBody = '', idempotency = '';
    const h = header(editing ? 'Редактировать объявление' : 'Подать объявление', 'Расскажите о питомце, чтобы его могли узнать и связаться с вами.');
    const form = node('form', 'pf-form');
    const main = box('pf-form-main');
    const progress = node('ol', 'pf-steps');
    progress.setAttribute('aria-label', 'Этапы публикации');
    const step1 = node('li', '', '1. О питомце');
    const step2 = node('li', '', '2. Проверка и контакт');
    progress.append(step1, step2);
    const biography = section('Что произошло?');
    biography.querySelector('h2').tabIndex = -1;
    const group = node('fieldset', 'pf-status-options');
    const legend = node('legend', 'pf-visually-hidden', 'Тип объявления');
    group.append(legend);
    for (const [v, caption] of [['lost', 'Питомец пропал'], ['found', 'Питомец найден']]) {
      const l = node('label');
      const radio = node('input');
      radio.name = 'status'; radio.type = 'radio'; radio.value = v;
      radio.checked = v === (initial?.status || initialStatus || 'lost');
      l.append(radio, node('span', '', caption));
      group.append(l);
    }
    const name = input('name', 'text', initial?.name, {maxLength:100, placeholder:'Если знаете'});
    const district = input('district', 'text', initial?.district, {required:true, maxLength:160, placeholder:'Например, мкр. Каратал, у набережной'});
    const date = input('date', 'date', initial?.date || today(), {required:true});
    date.max = today();
    const description = input('description', 'textarea', initial?.description, {required:true, maxLength:3000, placeholder:'Опишите внешность, поведение и обстоятельства встречи.'});
    description.rows = 4;
    const next = button('Далее →', 'pf-primary', () => setStep(2));
    const picker = photoPicker(state, pending => next.disabled = pending, Boolean(draft?.photo));
    biography.append(group, box('pf-grid2', field('Кличка', name), field('Дата пропажи или находки *', date)), field('Место *', district), field('Описание *', description), picker);
    const traits = section('Проверьте приметы');
    traits.querySelector('h2').tabIndex = -1;
    const suggestNote = node('p', 'pf-intro');
    const type = select('species', species, initial?.species);
    const coat = select('color', colors, initial?.color);
    const scale = select('size', sizes, initial?.size);
    const mark = input('mark','text',initial?.mark, {maxLength:600, placeholder:'Например, надрыв на левом ухе'});
    const [verifiedLabel, verified] = checkbox('verified', 'Я проверил(а) приметы питомца.');
    traits.append(suggestNote, box('pf-grid3', field('Вид', type), field('Окрас', coat), field('Размер', scale)), field('Отличительные приметы', mark), verifiedLabel);
    const contactBox = section('Как с вами связаться?');
    const contact = input('contact','text',initial?.contact, {required:true,maxLength:220,placeholder:'Номер телефона, почта или @имя в Telegram'});
    const [contactLabel, contactConsent] = checkbox('public', 'Разрешаю показать этот контакт в открытом объявлении.', Boolean(initial?.contactPublic));
    contactBox.append(field('Контакт для связи *',contact),contactLabel);
    const review = box('pf-review', traits, contactBox);
    const controls = box('pf-controls');
    const submit = node('button','pf-primary', editing ? 'Сохранить изменения' : 'Опубликовать');
    submit.type = 'submit';
    const back = button('← Назад', 'pf-secondary', () => setStep(1));
    const errors = box('pf-live');
    const formStatus = link('Отмена', editing ? manage(record.id) : '#catalog', 'pf-secondary');
    const tip = node('aside', 'pf-aside');
    const tipTitle = node('h2');
    const tipBody = node('p');
    const tipDetail = node('p');
    tip.append(tipTitle, tipBody, tipDetail);
    main.append(progress, biography, review, errors, controls);
    form.append(main, tip);
    root.replaceChildren(h, form);
    let current = 1;
    let lastSuggested = {};
    let firstReview = true;
    const controlsA = [name, date, district, description];
    const formValid = fields => {
      for (const c of fields) {
        const whitespace = c.required && ['text', 'textarea'].includes(c.type) && !c.value.trim();
        c.setCustomValidity(whitespace ? 'Заполните это поле.' : '');
        if (!c.reportValidity()) return false;
      }
      return true;
    };
    function setStep(i, initial = false) {
      if (i === 2) {
        if (!formValid(controlsA) || next.disabled) return;
        const suggestion = Matching.suggest(description.value, name.value, state.imageInfo);
        for (const [key, ctl] of [['species',type], ['color',coat], ['size',scale]]) {
          if (!ctl.value || (!firstReview && ctl.value === lastSuggested[key])) ctl.value = suggestion[key] || '';
        }
        lastSuggested = suggestion;
        firstReview = false;
        suggestNote.textContent = editing || draft ? 'Проверьте сохранённые признаки и уточните их, если нужно.' : [type,coat,scale].some(c => c.value)
          ? 'Мы подобрали возможные признаки по вашему описанию и фото. Исправьте их, если нужно.'
          : 'Выберите признаки, которые вам известны. Они помогут подобрать похожие объявления.';
        verified.checked = false;
      }
      current = i;
      biography.hidden = i !== 1;
      review.hidden = i !== 2;
      step1.toggleAttribute('data-active', i === 1);
      step2.toggleAttribute('data-active', i === 2);
      step1.removeAttribute('aria-current'); step2.removeAttribute('aria-current');
      (i === 1 ? step1 : step2).setAttribute('aria-current', 'step');
      controls.replaceChildren(...(i === 1 ? [formStatus, next] : [back, submit]));
      errors.replaceChildren();
      tipTitle.textContent = i === 1 ? 'Что поможет в поисках' : 'После публикации';
      tipBody.textContent = i === 1 ? 'Укажите ориентир, по которому легко найти место. Для фотографии выберите чёткий кадр, где хорошо видны морда и окрас.' : 'Вы получите ссылку на карточку питомца и личный код управления. По коду можно изменить объявление и завершить поиск с другого устройства.';
      tipDetail.textContent = i === 1 ? 'Домашний адрес лучше сообщить лично, когда вы свяжетесь с человеком.' : 'Оставьте одну особую примету для личной проверки, когда вам напишут.';
      if (!initial) (i === 1 ? biography : traits).querySelector('h2').focus();
    }
    setStep(1, true);
    form.noValidate = true;
    form.addEventListener('input', e => {
      if (typeof e.target.setCustomValidity === 'function') e.target.setCustomValidity('');
      if ([type, coat, scale, mark].includes(e.target)) verified.checked = false;
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (current === 1) { setStep(2); return; }
      if (submit.disabled || !formValid([verified,contact,contactConsent])) return;
      const originalRoute = location.hash;
      const payload = {
        status:new FormData(form).get('status'), name:name.value.trim(), district:district.value.trim(),
        date:date.value, description:description.value.trim(), species:type.value, color:coat.value, size:scale.value,
        mark:mark.value.trim(), photo:state.photo, photoHistogram:state.photoHistogram,
        contact:contact.value.trim(), contactPublic:contactConsent.checked
      };
      const signature = JSON.stringify(payload);
      if (previousBody !== signature) { idempotency = makeKey(); previousBody = signature; }
      const caption = submit.textContent;
      submit.disabled = back.disabled = true;
      submit.textContent = 'Сохраняем…';
      errors.replaceChildren();
      try {
        const data = editing
          ? await api(path(record.id), {method:'PATCH', body:payload, token:keys[record.id]})
          : await api('/api/records', {method:'POST', body:payload, idempotency});
        const id = data.record.id;
        const saved = editing || remember(id, data.token);
        if (!editing && draft?._legacyId) window.PetLegacy?.markImported?.(draft._legacyId, id);
        recent = {id, message: editing ? 'Изменения сохранены.' : 'Объявление опубликовано.', saved};
        changed(id);
        if (location.hash === originalRoute) location.hash = manage(id);
      } catch (error) {
        errors.replaceChildren(note(error.message, true));
      } finally {
        submit.disabled = back.disabled = false;
        submit.textContent = caption;
      }
    });
  }
  function recovery(root, knownId = '') {
    const panel = section('Восстановить доступ');
    panel.append(node('p','pf-intro','Вставьте личный код, который вы сохранили после публикации. Доступ к объявлению появится в этом браузере.'));
    const form = node('form', 'pf-recovery');
    const code = input('recovery','password','', {required:true, maxLength:400,placeholder:'Личный код управления'});
    code.autocomplete = 'off';
    code.spellcheck = false;
    const save = node('button','pf-primary','Восстановить');
    save.type = 'submit';
    const info = box('pf-live');
    form.append(field('Код управления',code), box('pf-actions', save), info);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      const parts = code.value.trim().split('.');
      const [id, token] = parts.length === 1 && knownId ? [knownId, parts[0]] : parts;
      if (!id || !token || parts.length > 2 || (knownId && id !== knownId)) {
        info.replaceChildren(note('Проверьте код и скопируйте его целиком.',true));
        return;
      }
      save.disabled = true;
      try {
        await api(path(id) + '/decisions', {token});
        const saved = remember(id,token);
        code.value = '';
        recent = {id, saved, message:'Доступ восстановлен.'};
        if (location.hash === manage(id)) render(location.hash);
        else location.hash = manage(id);
      } catch (error) {
        info.replaceChildren(note(error.status === 404 || error.status === 403 || error.status === 401 ? 'Этот код не подошёл. Проверьте, что он скопирован целиком.' : error.message,true));
      } finally { save.disabled = false; }
    });
    panel.append(form);
    root.append(panel);
  }
  function summaryRecord(r) {
    const title = node('h3', '', petName(r));
    const status = node('span','pf-tag',r.resolved ? 'Поиск завершён' : kind(r));
    return box('pf-record', box('pf-record-title',status,title),node('p','pf-meta',[r.district,displayDate(r.date)].filter(Boolean).join(' · ')));
  }
  function copyCode(r) {
    const d = node('details','pf-secret');
    const summary = node('summary','','Сохранить личный код');
    const key = input('manage-key','text',r.id + '.' + keys[r.id]);
    key.readOnly = true;
    key.spellcheck = false;
    key.autocomplete = 'off';
    key.addEventListener('focus',()=>key.select());
    const status = box('pf-live');
    const btn = button('Скопировать код','pf-secondary',async () => {
      try {
        await navigator.clipboard.writeText(key.value);
        status.replaceChildren(note('Код скопирован.'));
      } catch {
        key.focus(); key.select();
        status.replaceChildren(note('Код выделен. Скопируйте его и сохраните в надёжном месте.'));
      }
    });
    d.append(summary,node('p','pf-intro','С кодом можно редактировать и удалить эту запись с любого устройства. Храните его только у себя.'),field('Ваш код',key),btn,status);
    return d;
  }
  function confirmChange(container, title, caption, action, done, danger) {
    const msg = node('p','',title);
    const err = box('pf-live');
    const yes = button(caption, danger ? 'pf-danger' : 'pf-primary',async () => {
      yes.disabled = no.disabled = true;
      try { await action(); done(); }
      catch (e) { err.replaceChildren(note(e.message,true)); yes.disabled = no.disabled = false; }
    });
    const no = button('Отмена','pf-secondary',()=> { container.replaceChildren(); });
    container.replaceChildren(box('pf-confirm',msg,box('pf-actions',no,yes),err));
    no.focus();
  }
  function ownerPanel(root, r) {
    root.append(header('Управление объявлением'));
    if (!owns(r.id)) { recovery(root,r.id); return; }
    const panel = section('Ваше объявление');
    if (recent?.id === r.id) {
      panel.append(note(recent.message));
      if (!recent.saved) panel.append(note('Браузер не смог сохранить доступ. Скопируйте личный код до закрытия страницы.',true));
    }
    panel.append(summaryRecord(r));
    const links = box('pf-actions',link('Открыть карточку',detail(r.id),'pf-primary'),link('Редактировать','#edit/'+encodeURIComponent(r.id)));
    if (!r.resolved) links.append(link('Найти совпадения',match(r.id)));
    panel.append(links);
    const controls = section('Статус поиска');
    controls.append(node('p','pf-intro',r.resolved ? 'Поиск завершён. При необходимости верните объявление в активный каталог.' : 'Когда помощь больше не нужна, завершите поиск. Карточка останется доступной по ссылке.'));
    const confirm = box('pf-live');
    const op = button(r.resolved ? 'Возобновить поиск' : 'Завершить поиск','pf-secondary', () => {
      const caption = r.resolved ? 'Возобновить' : 'Завершить';
      confirmChange(confirm, r.resolved ? 'Вернуть объявление в активный поиск?' : 'Завершить поиск по этому объявлению?',caption,
        () => api(path(r.id),{method:'PATCH',body:{resolved:!r.resolved},token:keys[r.id]}),
        () => { recent = {id:r.id,saved:true,message:r.resolved ? 'Поиск возобновлён.' : 'Поиск завершён.'}; changed(r.id); if (location.hash === manage(r.id)) render(location.hash); });
    });
    const remove = button('Удалить объявление','pf-danger-text', () => {
      confirmChange(confirm, 'Удалить объявление, фотографию и связанные отметки? Восстановить их будет невозможно.', 'Удалить',
        () => api(path(r.id),{method:'DELETE',token:keys[r.id]}),
        () => { forget(r.id); changed(r.id); if (location.hash === manage(r.id)) location.hash = '#catalog'; },true);
    });
    controls.append(box('pf-actions',op,remove),confirm);
    const code = copyCode(r);
    if (recent?.id === r.id && !recent.saved) code.open = true;
    root.append(panel, controls, code);
  }
  function ownerList(root, records) {
    const mine = records.filter(r=>owns(r.id));
    const panel = section('На этом устройстве');
    if (!mine.length) panel.append(node('p','pf-intro','Здесь появятся объявления, которые вы опубликуете или восстановите по личному коду.'), link('Подать объявление','#add','pf-primary'));
    for (const r of mine) panel.append(box('pf-owner-row',summaryRecord(r),link('Управлять',manage(r.id))));
    root.append(header('Мои объявления'),panel);
    recovery(root);
  }
  function matchRow(base, item, decisions, privateReady) {
    const r = item.record;
    const card = node('article','pf-match-card');
    const pic = link('',detail(r.id),'pf-match-picture');
    pic.setAttribute('aria-label','Открыть объявление: ' + petName(r));
    if (safePhoto(r.photo)) {
      const im = node('img'); im.alt = ''; im.loading = 'lazy'; im.src = r.photo; pic.append(im);
    } else pic.append(node('span','pf-no-photo','Без фото'));
    const description = box('pf-match-data');
    const title = node('h3');
    title.append(link(petName(r),detail(r.id),'pf-title-link'));
    description.append(node('span','pf-tag', kind(r)), title, node('p','pf-meta',[r.district,displayDate(r.date)].join(' · ')));
    const reasons = node('ul','pf-reasons');
    for (const why of item.reasons) reasons.append(node('li','',why));
    const score = node('p','pf-score',item.score + ' из 100');
    const foot = box('pf-match-foot',link('Открыть объявление',detail(r.id),'pf-secondary'));
    const owner = box('pf-choose');
    async function set(value) {
      const buttons = Array.from(owner.querySelectorAll('button'));
      buttons.forEach(b => b.disabled = true);
      try {
        await api(path(base.id)+'/decisions/'+encodeURIComponent(r.id),{method:'PUT',body:{decision:value},token:keys[base.id]});
        if (value) decisions[r.id] = value; else delete decisions[r.id];
        refresh();
      } catch (e) {
        owner.querySelector('.pf-error')?.remove();
        owner.append(note(e.message,true));
        buttons.forEach(b => b.disabled = false);
      }
    }
    function refresh() {
      owner.replaceChildren();
      if (!privateReady) return;
      const value = decisions[r.id];
      if (value) owner.append(note(value === 'yes' ? 'Вы подтвердили совпадение.' : 'Вы отклонили совпадение.'),button('Отменить отметку','pf-text',()=>set(null)));
      else owner.append(button('Подтвердить совпадение','pf-secondary',()=>set('yes')),button('Отклонить','pf-text',()=>set('no')));
    }
    refresh();
    description.append(score, reasons, foot, owner);
    card.append(pic,description);
    return card;
  }
  async function renderMatches(root, id, records, valid) {
    root.append(header('Похожие объявления', 'Сравните место, даты и приметы питомцев. Окончательно узнать животное помогает личная проверка.'));
    const active = records.filter(r => !r.resolved);
    const base = id ? records.find(r=>r.id === id) : active.find(r=>owns(r.id));
    if (id && !base) {
      root.append(empty('Объявление не найдено','Возможно, автор удалил его.',link('Открыть каталог','#catalog')));
      return;
    }
    if (base?.resolved) {
      root.append(empty('Поиск завершён','У этого объявления больше нет активного поиска совпадений.',link('Карточка питомца',detail(base.id)),link('Другие объявления','#matches')));
      return;
    }
    if (!active.length) {
      root.append(empty('Пока нет объявлений для сравнения','Опубликуйте информацию о питомце. Когда появится запись с похожими приметами, её можно будет проверить здесь.',link('Подать объявление','#add','pf-primary'),link('Мои объявления','#manage')));
      return;
    }
    const panel = section('Для какого питомца ищем?');
    const choices = node('select');
    choices.id = 'pf-reference';
    const first = node('option','','Выберите объявление'); first.value = '';
    choices.append(first);
    for (const r of active) {
      const op = node('option','',kind(r) + ' · ' + petName(r) + ' · ' + r.district + ' · ' + displayDate(r.date));
      op.value = r.id; choices.append(op);
    }
    choices.value = base?.id || '';
    choices.addEventListener('change',()=>location.hash = choices.value ? match(choices.value) : '#matches');
    panel.append(field('Объявление для сравнения',choices), link('Мои объявления','#manage','pf-text'));
    root.append(panel);
    if (!base) return;
    let decisions = {}, privateReady = false;
    if (owns(base.id)) {
      try {
        ({decisions} = await api(path(base.id)+'/decisions',{token:keys[base.id]}));
        privateReady = true;
      } catch (e) {
        if (!valid()) return;
        root.append(note('Не удалось загрузить ваши отметки. ' + e.message,true));
      }
    }
    if (!valid()) return;
    const results = Matching.rank(base,active);
    if (!results.length) {
      root.append(empty('Подходящих совпадений пока нет','Сейчас в каталоге нет активных объявлений с достаточно похожими признаками. Добавьте подробности о питомце или проверьте каталог позже.',
        link('Открыть каталог','#catalog'), ...(owns(base.id) ? [link('Уточнить приметы','#edit/'+encodeURIComponent(base.id))] : [])));
      return;
    }
    const out = node('section','pf-results');
    out.append(node('h2','','Результаты поиска'),node('p','pf-intro','Сначала идут самые похожие объявления. Балл показывает сходство известных признаков.'));
    for (const item of results) out.append(matchRow(base,item,decisions,privateReady));
    root.append(out);
  }
  async function render(hash = location.hash) {
    const root = getRoot();
    if (!root) return;
    const number = ++renderCounter;
    const valid = () => number === renderCounter && hash === location.hash;
    const parts = hash.replace(/^#\/?/,'').split('/');
    const [route, encodedId] = parts;
    let id = '';
    try { id = decodeURIComponent(encodedId || ''); } catch { /* invalid route */ }
    root.classList.add('pf-flow');
    if (route === 'add') {
      const draft = window.PetLegacy?.takeDraft?.();
      renderEditor(root,null,id === 'found' ? 'found' : 'lost',draft?.status === id ? draft : null);
      return;
    }
    root.replaceChildren(note('Загружаем объявления…'));
    try {
      if (route === 'edit' || (route === 'manage' && id)) {
        const {record} = await api(path(id), {token: owns(id) ? keys[id] : undefined});
        if (!valid()) return;
        root.replaceChildren();
        if (route === 'edit' && owns(id)) renderEditor(root, record);
        else ownerPanel(root, record);
      } else {
        const {records} = await api('/api/records');
        if (!valid()) return;
        root.replaceChildren();
        if (route === 'manage') ownerList(root,records);
        else await renderMatches(root,id,records,valid);
      }
    } catch (error) {
      if (!valid()) return;
      root.replaceChildren(header(route === 'matches' ? 'Похожие объявления' : 'Мои объявления'), empty('Не удалось открыть страницу',error.message,button('Попробовать снова','pf-primary',()=>render(location.hash)),link('В каталог','#catalog')));
    }
  }
  window.PetFlow = {render, owns};
})();
