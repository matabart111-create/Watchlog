'use strict';

const $ = selector => document.querySelector(selector);
const icon = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const escapeText = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const normalize = value => value.trim().toLowerCase().replace(/\s+/g, ' ');
const key = 'watchlog.library.v1';
const statuses = ['All', 'Watching', 'Watchlist', 'Completed'];
const statusOf = item => !item.watched.length ? 'Watchlist' : item.watched.length === item.total ? 'Completed' : 'Watching';
const seriesName = item => item.season ? `${item.title} · Season ${item.season}` : item.title;
const isDuplicate = (a, b) => normalize(a.title) === normalize(b.title) && a.season === b.season;
const range = count => Array.from({length: count}, (_, i) => i + 1);
const validNumber = (n, min = 1, max = 9999) => Number.isInteger(n) && n >= min && n <= max;
const modal = $('#modal');
const form = $('#entry');
let library = [];
let filter = 'All';
let editing = null;
let movie = false;
let undoTimer;
let lastState = null;

function validate(items) {
  if (!Array.isArray(items)) throw Error('Expected a list');
  const unique = new Set();
  return items.map(({title, season, total, watched}) => {
    if (typeof title !== 'string' || !title.trim() || title.length > 120 ||
        !validNumber(season, 0) || !validNumber(total) || (!season && total !== 1) ||
        !Array.isArray(watched) || watched.some(n => !validNumber(n, 1, total)) ||
        new Set(watched).size !== watched.length) throw Error('Invalid title');
    const id = season + ':' + normalize(title);
    if (unique.has(id)) throw Error('Duplicate title');
    unique.add(id);
    return {title: title.trim(), season, total, watched};
  });
}

function readLibrary() {
  try {
    library = validate(JSON.parse(localStorage.getItem(key) ?? '[]'));
    $('#error').hidden = true;
  } catch {
    $('#error').textContent = 'Cannot read your library. Check browser storage or restore a backup.';
    $('#error').hidden = false;
  }
  render();
}

function notify(message, undoState = null) {
  clearTimeout(undoTimer);
  lastState = undoState;
  $('#toast span').textContent = message;
  $('#toast button').hidden = !undoState;
  $('#toast').hidden = false;
  undoTimer = setTimeout(hideToast, 6000);
}

function hideToast() {
  $('#toast').hidden = true;
  lastState = null;
}

function warning(message) {
  const node = $(modal.open ? '#body .warning' : '#entry .warning');
  node.hidden = false;
  node.textContent = message;
}

function save(items, message, {reset = false, keepOpen = false, undo = true, restore = false} = {}) {
  if (!$('#error').hidden && !restore) {
    const message = 'Cannot save until the library is readable. Check browser storage or restore a backup.';
    if (modal.open || !library.length) warning(message);
    else notify(message);
    return false;
  }
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    const message = 'Could not save changes. Check browser permissions and available space.';
    if (modal.open || !library.length) warning(message);
    else notify(message);
    return false;
  }
  const before = library;
  library = items;
  $('#error').hidden = true;
  if (reset) resetFilters();
  if (!keepOpen) {
    closeModal();
    render();
    if (message) notify(message, undo ? before : null);
  }
  return true;
}

function replace(index, item, message, options) {
  return save(library.map((old, i) => i === index ? item : old), message, options);
}

$('#toast button').onclick = () => {
  if (lastState) save(lastState, 'Change undone', {undo:false});
};

function closeModal() {
  if (modal.open) modal.close();
  $('#first').append(form);
  $('#body').replaceChildren();
}

function openModal(title, content) {
  hideToast();
  $('#heading').textContent = title;
  if (typeof content === 'string') $('#body').innerHTML = content + '<p class="warning" role="alert" hidden></p>';
  else $('#body').replaceChildren(content);
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}

$('#dismiss').onclick = closeModal;
modal.oncancel = event => {
  event.preventDefault();
  closeModal();
};
modal.onclick = event => {
  if (event.target !== modal) return;
  const box = modal.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) closeModal();
};

function setType(isMovie) {
  movie = isMovie;
  $('#series').setAttribute('aria-pressed', !movie);
  $('#movie').setAttribute('aria-pressed', movie);
  $('#nameLabel').textContent = movie ? 'Movie title' : 'Series title';
  $('#name').placeholder = movie ? 'e.g. Interstellar' : 'e.g. Severance';
  $('#totals').hidden = $('#options').hidden = movie;
  $('#total').disabled = $('#season').disabled = movie;
  $('#seen').disabled = movie || editing !== null;
  $('#entry .warning').hidden = true;
}

function prepareForm(index = null, previous = null) {
  editing = index;
  const current = library[index];
  form.reset();
  $('#entry .switch').hidden = !!(current || previous);
  $('#name').value = current?.title ?? previous?.title ?? '';
  $('#total').value = current?.total ?? '';
  $('#season').value = current?.season || (previous ? previous.season + 1 : 1);
  $('#seen').value = 0;
  $('#seen').parentElement.hidden = !!current;
  $('#options').open = !!(current || previous);
  $('#options summary').innerHTML = icon('down') + (current ? 'Season' : 'Season &amp; progress');
  $('#submit span').textContent = current ? 'Save changes' : previous ? 'Add season' : 'Start tracking';
  setType(current ? !current.season : false);
  if (library.length) {
    openModal(current ? 'Edit title' : previous ? 'Add season' : 'Add title', form);
    $(previous ? '#total' : '#name').focus();
  }
}

$('#series').onclick = () => setType(false);
$('#movie').onclick = () => setType(true);
$('#add').onclick = () => prepareForm();
form.addEventListener('invalid', event => {
  if (event.target.closest('details')) $('#options').open = true;
}, true);
form.onsubmit = event => {
  event.preventDefault();
  const title = $('#name').value.trim();
  const total = movie ? 1 : $('#total').valueAsNumber;
  const season = movie ? 0 : $('#season').valueAsNumber;
  const seen = movie ? 0 : $('#seen').valueAsNumber;
  const current = library[editing];
  if (!title) return warning('Enter a title.');
  if (seen > total) {
    $('#options').open = true;
    return warning('Already watched cannot exceed the episode count.');
  }
  if (current?.watched.some(n => n > total)) return warning('Uncheck watched episodes above the new total first.');
  const item = {title, season, total, watched:current?.watched ?? range(seen)};
  if (library.some((other, i) => i !== editing && isDuplicate(other, item))) {
    if (!movie) $('#options').open = true;
    return warning(movie ? 'This movie is already in your library.' : 'This season is already in your library. Choose another season number.');
  }
  if (current) replace(editing, item, 'Changes saved', {reset:true});
  else save([item, ...library], 'Added to library', {reset:true, undo:false});
};

function nextEpisode(item) {
  const watched = new Set(item.watched);
  for (let n = 1; n <= item.total; n++) if (!watched.has(n)) return n;
  return null;
}

// Original mini posters. A title keeps its color and landscape across seasons.
const palettes = [
  ['#ffc878','#ffecb9','#e66a36','#9f3524','#432324'],
  ['#193849','#f7d595','#587782','#355662','#142a32'],
  ['#b6d9cb','#fff6cb','#659e91','#357368','#143a3b'],
  ['#e6b0af','#ffeaba','#ae6061','#753c55','#32243b'],
  ['#acb9e4','#fff1d1','#7177a3','#474375','#23233c']
];
function poster(title) {
  let hash = 0;
  for (const char of normalize(title)) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  const [sky, sun, far, mid, near] = palettes[hash % palettes.length];
  const x = 21 + (hash % 36);
  const peak = 31 + (hash % 16);
  const trees = range(19).map(i => {
    const h = 6 + ((hash >>> i) % 17) + Math.abs(9-i);
    return `M${i*4-6} 90l4 -${h} 4 ${h}Z`;
  }).join('');
  return `<svg class="poster" viewBox="0 0 76 100" aria-hidden="true">
    <rect width="76" height="100" fill="${sky}"/>
    <circle cx="${x}" cy="28" r="15" fill="${sun}"/>
    <path fill="${far}" d="M0 52 23 ${peak} 35 47 58 28 76 44V100H0Z"/>
    <path fill="${mid}" d="M0 43Q12 45 41 65L76 48V100H0Z"/>
    <path fill="${near}" d="${trees}M0 85H76V100H0Z"/>
    <path fill="none" stroke="${near}" stroke-width="1.3" d="M10 21q3 0 4 3 1-3 4-3m2-6q2 0 3 2 1-2 3-2"/>
    </svg>`;
}

function card(item, index) {
  const next = nextEpisode(item);
  const finished = !next;
  const label = item.season ? 'Series · Season ' + item.season : 'Movie';
  const action = item.season ? (next ? 'Mark E' + next + ' watched' : 'Completed') : (next ? 'Mark watched' : 'Watched');
  const hint = finished && !item.season ? 'Move back to watchlist' : finished ? 'View episodes' : action;
  const percent = item.watched.length * 100 / item.total;
  return `<article class="card${finished ? ' finished' : ''}" data-index="${index}">
    <button class="info" data-do="open">
      ${poster(item.title)}
      <span class="copy">
        <span class="metadata">${icon(item.season ? 'tv' : 'film')}${label}</span>
        <span class="title">${escapeText(item.title)}</span>
        <span class="progress">${item.season ?
          `<span class="track"><i style="width:${percent}%"></i></span>${item.watched.length} / ${item.total} watched` :
          (finished ? 'Completed' : 'Watchlist')}</span>
      </span>
    </button>
    <div class="actions">
      <button class="action" title="${hint}" data-do="${finished && item.season ? 'open' : 'toggle'}">${icon('tick')}${action}</button>
      <button class="icon" data-do="open" aria-label="Title options">${icon('more')}</button>
    </div>
  </article>`;
}

function resetFilters() {
  filter = 'All';
  $('#query').value = '';
}

function render() {
  $('#library').hidden = !library.length;
  $('#welcome').hidden = !!library.length;
  if (!library.length) {
    resetFilters();
    prepareForm();
    return;
  }
  $('#filters').innerHTML = statuses.map(name => {
    const count = name === 'All' ? library.length : library.filter(item => statusOf(item) === name).length;
    return `<button aria-pressed="${filter === name}" data-status="${name}">${name}<span>${count}</span></button>`;
  }).join('');
  showTitles();
}

function showTitles() {
  const query = normalize($('#query').value);
  $('#titles').innerHTML = library.map((item, i) =>
    (filter === 'All' || filter === statusOf(item)) && normalize(seriesName(item)).includes(query)
      ? card(item, i) : ''
  ).join('');
  $('#noResults').hidden = !!$('#titles').childElementCount;
}

$('#filters').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  filter = button.dataset.status;
  render();
  $(`[data-status="${filter}"]`).focus({preventScroll:true});
};
$('#query').oninput = showTitles;
$('#clear').onclick = () => { resetFilters(); render(); };

$('#titles').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  const index = Number(button.closest('article').dataset.index);
  if (button.dataset.do === 'open') return details(index);
  const item = library[index];
  const next = nextEpisode(item);
  const watched = next ? [...item.watched, next] : [];
  const message = item.season ? 'Episode ' + next + ' watched' : next ? 'Movie watched' : 'Back on watchlist';
  if (replace(index, {...item, watched}, message)) {
    $(`[data-index="${index}"] .action`)?.focus({preventScroll:true});
  }
};

function confirmAction(title, text, label, action) {
  openModal(title, `<p>${escapeText(text)}</p>
    <button class="primary wide" id="confirm">${label}</button>
    <button class="secondary wide" id="cancel">Cancel</button>`);
  $('#confirm').onclick = action;
  $('#cancel').onclick = closeModal;
  $('#cancel').focus();
}

function details(index) {
  const item = library[index];
  const next = nextEpisode(item);
  const episodePanel = item.season ? `
    <div class="row">
      <p id="count" aria-live="polite"></p>
      <button id="complete">Mark all watched</button>
    </div>
    <div class="episodes" aria-label="Episodes" role="group"></div>` : '';
  openModal(item.title, `
    <p>${item.season ? 'Season ' + item.season : 'Movie · ' + statusOf(item)}</p>
    ${episodePanel}
    <div class="menu">
      ${item.season && item.season < 9999 ? '<button id="another">' + icon('plus') + 'Add another season</button>' : ''}
      <button id="modify">${icon('edit')}Edit title</button>
      <button class="danger" id="remove">${icon('close')}Remove from library</button>
    </div>`);
  $('#modify').onclick = () => prepareForm(index);
  $('#remove').onclick = () => confirmAction('Remove from library?', seriesName(item) + ' and its progress will be removed.', 'Remove', () =>
    save(library.filter((_, i) => i !== index), 'Title removed'));
  if (!item.season) return;
  if ($('#another')) $('#another').onclick = () => prepareForm(null, item);
  const grid = $('.episodes');
  function drawEpisodes(focus = null) {
    const current = library[index];
    const watched = new Set(current.watched);
    const first = nextEpisode(current);
    $('#count').textContent = watched.size + ' / ' + current.total + ' watched';
    $('#complete').hidden = !first;
    const scroll = grid.scrollTop;
    grid.innerHTML = range(current.total).map(n =>
      `<button data-episode="${n}" aria-label="Episode ${n}" aria-pressed="${watched.has(n)}" class="${n === first ? 'next' : ''}">${watched.has(n) ? icon('tick') : ''}${n}</button>`
    ).join('');
    grid.scrollTop = scroll;
    if (focus) $(`[data-episode="${focus}"]`).focus({preventScroll:true});
  }
  drawEpisodes();
  if (next) $(`[data-episode="${next}"]`).scrollIntoView({block:'nearest'});
  grid.onclick = event => {
    const episode = Number(event.target.dataset.episode);
    if (!episode) return;
    const current = library[index];
    const watched = new Set(current.watched);
    if (watched.has(episode)) watched.delete(episode);
    else watched.add(episode);
    if (replace(index, {...current, watched:[...watched]}, '', {keepOpen:true})) {
      render();
      drawEpisodes(episode);
    }
  };
  $('#complete').onclick = () => replace(index, {...item, watched:range(item.total)}, 'Season completed');
}

$('#backup').onclick = () => {
  openModal('Library backup', $('#backupPanel').content.cloneNode(true));
  $('#save').disabled = !library.length;
  $('#save').onclick = () => {
    const blob = new Blob([JSON.stringify({watchlog:1, items:library}, null, 2)], {type:'application/json'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'Watchlog-' + new Date().toISOString().slice(0, 10) + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  };
  $('#load').onclick = () => $('#file').click();
  $('#file').onchange = async event => {
    const input = event.target;
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!input.isConnected) return;
      if (data.watchlog !== 1) throw Error();
      const items = validate(data.items);
      if (!items.length) throw Error();
      confirmAction('Restore library?', `Replace your current library (${library.length}) with the ${items.length} ${items.length === 1 ? 'entry' : 'entries'} in this backup?`, 'Restore library', () =>
        save(items, 'Library restored', {reset:true, restore:true}));
    } catch {
      if (input.isConnected) warning('Choose a valid Watchlog backup with at least one title.');
    }
  };
};

window.addEventListener('storage', event => {
  if (event.key !== key && event.key !== null) return;
  closeModal();
  hideToast();
  readLibrary();
});
readLibrary();
