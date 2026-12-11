(() => {
  'use strict';

  const oldKey = 'petfinder-ai-v1';
  const importedKey = 'petfinder-imported-v1';
  const panel = document.getElementById('legacy-import');
  const importedHere = new Set();
  let pending = null;

  function read(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  }

  function importedIds() {
    const saved = read(importedKey);
    return new Set([...(Array.isArray(saved) ? saved : []), ...importedHere]);
  }

  function availableRecords() {
    const saved = read(oldKey);
    const imported = importedIds();
    if (!Array.isArray(saved?.records)) return [];
    return saved.records.filter(record =>
      record && typeof record.id === 'string' && record.id.length > 0 &&
      !record.demo && !/^demo/i.test(record.id) && !imported.has(record.id) &&
      (record.status === 'lost' || record.status === 'found')
    );
  }

  function copyDraft(record) {
    const draft = { _legacyId: record.id };
    for (const field of ['status', 'name', 'district', 'date', 'description', 'species', 'color', 'size', 'mark']) {
      draft[field] = typeof record[field] === 'string' ? record[field] : '';
    }
    // The previous form encoded uploads as JPEGs locally. Keep remote URLs out of drafts.
    draft.photo = typeof record.photo === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(record.photo)
      ? record.photo : '';
    return draft;
  }

  function render() {
    if (!panel) return;
    const records = availableRecords();
    panel.replaceChildren();
    panel.hidden = records.length === 0;
    if (panel.hidden) return;

    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Объявления из прежней версии';
    const description = document.createElement('p');
    description.textContent = 'В этом браузере сохранились ваши записи. Выберите одну, проверьте данные и решите, публиковать ли её в общем каталоге. Старая копия сохранится.';
    const form = document.createElement('form');
    form.className = 'legacy-import-form';
    const label = document.createElement('label');
    label.htmlFor = 'legacy-import-select';
    label.textContent = 'Сохранённое объявление';
    const select = document.createElement('select');
    select.id = 'legacy-import-select';
    select.className = 'legacy-import-select';
    for (const record of records) {
      const prefix = record.status === 'found' ? 'Найден' : 'Пропал';
      const parts = [prefix, record.name || record.species, record.district, record.date];
      select.add(new Option(parts.filter(part => typeof part === 'string' && part).join(' · '), record.id));
    }
    const button = document.createElement('button');
    button.type = 'submit';
    button.className = 'legacy-import-action';
    button.textContent = 'Открыть черновик';
    form.addEventListener('submit', event => {
      event.preventDefault();
      const selected = availableRecords().find(record => record.id === select.value);
      if (!selected) {
        render();
        return;
      }
      pending = copyDraft(selected);
      location.hash = '#add/' + selected.status;
    });
    form.append(label, select, button);
    details.append(summary, description, form);
    panel.append(details);
  }

  window.PetLegacy = {
    takeDraft() {
      const draft = pending;
      pending = null;
      return draft;
    },
    markImported(oldId) {
      if (!oldId) return;
      importedHere.add(oldId);
      try {
        localStorage.setItem(importedKey, JSON.stringify([...importedIds()]));
      } catch {
        // The successful publication stays acknowledged in this tab when storage is full.
      }
      render();
    },
  };
  window.addEventListener('storage', event => {
    if (!event.key || event.key === oldKey || event.key === importedKey) render();
  });
  render();
})();
