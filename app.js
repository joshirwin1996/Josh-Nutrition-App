'use strict';

const APP_VERSION = '1.1.2';
const STORAGE_KEY = 'aitherealNutritionStateV1';
const MEALS = ['Breakfast', 'Morning snack', 'Lunch', 'Afternoon snack', 'Dinner', 'Evening snack', 'Late-night', 'Custom'];
const DEFAULT_SETTINGS = {
  targetCalories: 2200,
  targetProtein: 140,
  targetCarbs: 250,
  targetFat: 75,
  targetFiber: 30,
  targetWater: 80,
  targetCaffeine: 400,
  foodBudget: 300,
  hideCalories: false,
  showSpending: true,
  theme: 'dark'
};

const state = loadState();
let selectedDate = localDateISO(new Date());
let currentView = 'today';
let quickMode = false;
let deferredInstallPrompt = null;
let toastTimer = null;

const $ = (id) => document.getElementById(id);

function initialState() {
  return {
    entries: [],
    waterEntries: [],
    checkins: {},
    savedFoods: [],
    settings: { ...DEFAULT_SETTINGS },
    demoLoaded: false
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return initialState();
    const parsed = JSON.parse(raw);
    return {
      ...initialState(),
      ...parsed,
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      waterEntries: Array.isArray(parsed.waterEntries) ? parsed.waterEntries : [],
      savedFoods: Array.isArray(parsed.savedFoods) ? parsed.savedFoods : [],
      checkins: parsed.checkins && typeof parsed.checkins === 'object' ? parsed.checkins : {}
    };
  } catch (error) {
    console.error('Could not load saved data', error);
    return initialState();
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function uid(prefix = 'id') {
  if (crypto && typeof crypto.randomUUID === 'function') return `${prefix}_${crypto.randomUUID()}`;
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function localDateISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseLocalDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(iso, amount) {
  const date = parseLocalDate(iso);
  date.setDate(date.getDate() + amount);
  return localDateISO(date);
}

function formatDate(iso, options = { weekday: 'long', month: 'long', day: 'numeric' }) {
  return new Intl.DateTimeFormat('en-US', options).format(parseLocalDate(iso));
}

function formatMoney(value) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(value) || 0);
}

function cleanNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function round(value, places = 1) {
  const power = 10 ** places;
  return Math.round((Number(value) + Number.EPSILON) * power) / power;
}

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function entryTotals(entry) {
  const quantity = Number(entry.quantity) || 1;
  const fields = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'caffeine', 'cost'];
  const totals = {};
  fields.forEach((field) => {
    totals[field] = entry[field] === null || entry[field] === undefined || entry[field] === ''
      ? null
      : Number(entry[field]) * quantity;
  });
  return totals;
}

function dayEntries(date = selectedDate) {
  return state.entries
    .filter((entry) => entry.date === date)
    .sort((a, b) => `${a.time}`.localeCompare(`${b.time}`));
}

function dayWater(date = selectedDate) {
  return state.waterEntries.filter((item) => item.date === date).reduce((sum, item) => sum + Number(item.amount || 0), 0);
}

function summarizeEntries(entries) {
  const summary = {
    calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, caffeine: 0, cost: 0,
    impulseCost: 0, count: entries.length, known: {}
  };
  ['calories', 'protein', 'carbs', 'fat', 'fiber', 'caffeine', 'cost'].forEach((field) => summary.known[field] = 0);
  entries.forEach((entry) => {
    const totals = entryTotals(entry);
    Object.keys(summary.known).forEach((field) => {
      if (totals[field] !== null) {
        summary[field] += totals[field];
        summary.known[field] += 1;
      }
    });
    if (entry.planningStatus === 'Impulse purchase' && totals.cost !== null) summary.impulseCost += totals.cost;
  });
  return summary;
}

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
}

function setView(viewName) {
  currentView = viewName;
  document.querySelectorAll('.view').forEach((view) => view.classList.toggle('active', view.dataset.view === viewName));
  document.querySelectorAll('.nav-button').forEach((button) => button.classList.toggle('active', button.dataset.target === viewName));
  $('floatingLogBtn').classList.toggle('hidden', viewName === 'log');
  if (viewName === 'today') renderToday();
  if (viewName === 'log') renderShortcuts();
  if (viewName === 'history') renderHistory();
  if (viewName === 'insights') renderInsights();
  if (viewName === 'settings') populateSettings();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  $('appMain').focus({ preventScroll: true });
}

function applyTheme() {
  const setting = state.settings.theme;
  let theme = setting;
  if (setting === 'system') theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  $('themeToggle').textContent = theme === 'dark' ? '☀' : '☾';
  document.querySelector('meta[name="theme-color"]').setAttribute('content', theme === 'dark' ? '#0d1514' : '#eef4f2');
}

function renderToday() {
  $('selectedDate').value = selectedDate;
  $('friendlyDate').textContent = formatDate(selectedDate);
  const entries = dayEntries();
  const summary = summarizeEntries(entries);
  const water = dayWater();
  renderSummaryCards(summary, water);
  renderMeals(entries);
  renderCheckin();
  $('entryCountBadge').textContent = `${entries.length} ${entries.length === 1 ? 'item' : 'items'}`;
  $('waterHeadline').textContent = `${round(water, 0)} / ${state.settings.targetWater} oz`;
  $('waterProgress').style.width = `${Math.min(100, state.settings.targetWater ? water / state.settings.targetWater * 100 : 0)}%`;
}

function renderSummaryCards(summary, water) {
  const settings = state.settings;
  const cards = [];
  if (!settings.hideCalories) cards.push(metricCard('Calories', summary.calories, settings.targetCalories, 'kcal', summary.known.calories));
  cards.push(metricCard('Protein', summary.protein, settings.targetProtein, 'g', summary.known.protein));
  cards.push(metricCard('Carbs', summary.carbs, settings.targetCarbs, 'g', summary.known.carbs));
  cards.push(metricCard('Fat', summary.fat, settings.targetFat, 'g', summary.known.fat));
  cards.push(metricCard('Fiber', summary.fiber, settings.targetFiber, 'g', summary.known.fiber));
  cards.push(metricCard('Water', water, settings.targetWater, 'oz', water > 0 ? 1 : 0));
  cards.push(metricCard('Caffeine', summary.caffeine, settings.targetCaffeine, 'mg', summary.known.caffeine, true));
  if (settings.showSpending) {
    cards.push(moneyCard('Food spending', summary.cost, `Monthly target ${formatMoney(settings.foodBudget)}`));
    cards.push(moneyCard('Impulse spending', summary.impulseCost, summary.impulseCost > 0 ? 'Unplanned food purchases' : 'None logged today'));
  }
  $('summaryGrid').innerHTML = cards.join('');
}

function metricCard(label, value, target, unit, knownCount, referenceOnly = false) {
  const safeValue = round(value || 0, unit === 'kcal' || unit === 'mg' || unit === 'oz' ? 0 : 1);
  const percentage = target ? Math.min(100, safeValue / target * 100) : 0;
  const unknownText = knownCount === 0 ? 'No values recorded' : `${round(percentage, 0)}% of ${target}${unit}`;
  const trackClass = !referenceOnly && percentage > 100 ? 'over' : referenceOnly && percentage > 100 ? 'warning' : '';
  return `<article class="summary-card">
    <div class="summary-label">${escapeHtml(label)}</div>
    <div class="summary-value">${safeValue}<small>${escapeHtml(unit)}</small></div>
    <div class="summary-sub">${escapeHtml(unknownText)}</div>
    <div class="progress-track ${trackClass}"><span style="width:${percentage}%"></span></div>
  </article>`;
}

function moneyCard(label, value, sub) {
  return `<article class="summary-card">
    <div class="summary-label">${escapeHtml(label)}</div>
    <div class="summary-value">${formatMoney(value)}</div>
    <div class="summary-sub">${escapeHtml(sub)}</div>
  </article>`;
}

function renderMeals(entries) {
  const groups = MEALS.map((meal) => ({ meal, entries: entries.filter((entry) => entry.meal === meal) })).filter((group) => group.entries.length);
  $('emptyToday').classList.toggle('hidden', entries.length > 0);
  $('mealGroups').innerHTML = groups.map((group) => {
    const totals = summarizeEntries(group.entries);
    const metricText = [
      !state.settings.hideCalories && totals.known.calories ? `${round(totals.calories, 0)} kcal` : '',
      totals.known.protein ? `${round(totals.protein)}g protein` : '',
      state.settings.showSpending && totals.known.cost ? formatMoney(totals.cost) : ''
    ].filter(Boolean).join(' · ');
    return `<article class="meal-group">
      <div class="meal-header"><div><h3>${escapeHtml(group.meal)}</h3><p>${escapeHtml(metricText || `${group.entries.length} logged`)}</p></div><span class="badge">${group.entries.length}</span></div>
      <div class="entry-list">${group.entries.map(renderFoodEntry).join('')}</div>
    </article>`;
  }).join('');
}

function renderFoodEntry(entry) {
  const totals = entryTotals(entry);
  const details = [
    `${entry.quantity} ${entry.unit}`,
    entry.brand,
    totals.protein !== null ? `${round(totals.protein)}g protein` : '',
    entry.planningStatus === 'Impulse purchase' ? 'Impulse purchase' : ''
  ].filter(Boolean);
  const right = [
    !state.settings.hideCalories && totals.calories !== null ? `${round(totals.calories, 0)} kcal` : '',
    state.settings.showSpending && totals.cost !== null ? formatMoney(totals.cost) : ''
  ].filter(Boolean);
  return `<div class="food-entry">
    <div><h4>${escapeHtml(entry.name)}</h4><p>${details.map((item) => item === 'Impulse purchase' ? `<span class="impulse-tag">${item}</span>` : escapeHtml(item)).join(' · ')}</p></div>
    <div class="entry-metrics"><strong>${escapeHtml(right[0] || '')}</strong><span class="muted">${escapeHtml(right[1] || entry.time)}</span></div>
    <div class="entry-actions">
      <button data-entry-action="copy" data-id="${entry.id}">Copy</button>
      <button data-entry-action="edit" data-id="${entry.id}">Edit</button>
      <button data-entry-action="delete" data-id="${entry.id}">Delete</button>
    </div>
  </div>`;
}

function renderCheckin() {
  const checkin = state.checkins[selectedDate] || { hunger: 5, energy: 5, focus: 5, digestion: 5, note: '' };
  ['hunger', 'energy', 'focus', 'digestion'].forEach((name) => {
    $(`${name}Check`).value = checkin[name] ?? 5;
    $(`${name}Output`).value = checkin[name] ?? 5;
  });
  $('checkinNote').value = checkin.note || '';
}

function addWater(amount) {
  state.waterEntries.push({ id: uid('water'), date: selectedDate, time: currentTime(), amount: Number(amount) });
  saveState();
  renderToday();
  showToast(`Added ${amount} oz of water`);
}

function currentTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function resetFoodForm() {
  $('foodForm').reset();
  $('entryId').value = '';
  $('foodDate').value = selectedDate;
  $('foodTime').value = currentTime();
  $('quantity').value = 1;
  $('planningStatus').value = 'Planned';
  $('dataConfidence').value = 'User entered';
  $('cancelEditBtn').classList.add('hidden');
  $('formModeBadge').textContent = quickMode ? 'Quick entry' : 'Full entry';
}

function readFoodForm() {
  const name = $('foodName').value.trim();
  if (!name) throw new Error('Food name is required.');
  return {
    id: $('entryId').value || uid('food'),
    name,
    meal: $('mealCategory').value,
    date: $('foodDate').value,
    time: $('foodTime').value,
    quantity: cleanNumber($('quantity').value) || 1,
    unit: $('servingUnit').value,
    brand: $('brand').value.trim(),
    calories: cleanNumber($('calories').value),
    protein: cleanNumber($('protein').value),
    carbs: cleanNumber($('carbs').value),
    fat: cleanNumber($('fat').value),
    fiber: cleanNumber($('fiber').value),
    caffeine: cleanNumber($('caffeine').value),
    cost: cleanNumber($('cost').value),
    spendingCategory: $('spendingCategory').value,
    planningStatus: $('planningStatus').value,
    dataConfidence: $('dataConfidence').value,
    workday: $('workdayEntry').checked,
    notes: $('entryNotes').value.trim(),
    favorite: $('favoriteEntry').checked,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function saveFoodEntry(entry) {
  const existingIndex = state.entries.findIndex((item) => item.id === entry.id);
  if (existingIndex >= 0) {
    entry.createdAt = state.entries[existingIndex].createdAt;
    state.entries[existingIndex] = entry;
  } else {
    state.entries.push(entry);
  }
  if (entry.favorite) upsertSavedFood(entry);
  saveState();
}

function upsertSavedFood(entry) {
  const key = `${entry.name.toLowerCase()}|${entry.brand.toLowerCase()}`;
  const saved = {
    id: uid('saved'), name: entry.name, brand: entry.brand, quantity: entry.quantity, unit: entry.unit,
    calories: entry.calories, protein: entry.protein, carbs: entry.carbs, fat: entry.fat, fiber: entry.fiber,
    caffeine: entry.caffeine, cost: entry.cost, meal: entry.meal, spendingCategory: entry.spendingCategory,
    planningStatus: 'Planned', dataConfidence: entry.dataConfidence, favorite: true, updatedAt: new Date().toISOString()
  };
  const index = state.savedFoods.findIndex((item) => `${item.name.toLowerCase()}|${(item.brand || '').toLowerCase()}` === key);
  if (index >= 0) state.savedFoods[index] = { ...state.savedFoods[index], ...saved, id: state.savedFoods[index].id };
  else state.savedFoods.push(saved);
}

function editEntry(id) {
  const entry = state.entries.find((item) => item.id === id);
  if (!entry) return;
  setView('log');
  const map = {
    entryId: entry.id, foodName: entry.name, mealCategory: entry.meal, foodDate: entry.date, foodTime: entry.time,
    quantity: entry.quantity, servingUnit: entry.unit, brand: entry.brand, calories: entry.calories, protein: entry.protein,
    carbs: entry.carbs, fat: entry.fat, fiber: entry.fiber, caffeine: entry.caffeine, cost: entry.cost,
    spendingCategory: entry.spendingCategory, planningStatus: entry.planningStatus, dataConfidence: entry.dataConfidence,
    entryNotes: entry.notes
  };
  Object.entries(map).forEach(([idName, value]) => { $(idName).value = value ?? ''; });
  $('workdayEntry').checked = Boolean(entry.workday);
  $('favoriteEntry').checked = Boolean(entry.favorite);
  $('cancelEditBtn').classList.remove('hidden');
  $('formModeBadge').textContent = 'Editing';
  $('foodName').focus();
}

function copyEntry(id) {
  const original = state.entries.find((item) => item.id === id);
  if (!original) return;
  const copy = { ...original, id: uid('food'), date: selectedDate, time: currentTime(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  state.entries.push(copy);
  saveState();
  renderToday();
  showToast(`Copied ${original.name} to ${formatDate(selectedDate, { month: 'short', day: 'numeric' })}`);
}

function deleteEntry(id) {
  const entry = state.entries.find((item) => item.id === id);
  if (!entry || !confirm(`Delete “${entry.name}”?`)) return;
  state.entries = state.entries.filter((item) => item.id !== id);
  saveState();
  renderToday();
  if (currentView === 'history') renderHistory();
  showToast('Entry deleted');
}

function renderShortcuts() {
  const recentMap = new Map();
  [...state.entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).forEach((entry) => {
    const key = `${entry.name.toLowerCase()}|${(entry.brand || '').toLowerCase()}`;
    if (!recentMap.has(key)) recentMap.set(key, entry);
  });
  const favorites = state.savedFoods.slice().sort((a, b) => a.name.localeCompare(b.name));
  const recent = [...recentMap.values()].slice(0, 6);
  const items = [...favorites.map((item) => ({ ...item, shortcutType: 'Favorite' })), ...recent.map((item) => ({ ...item, shortcutType: 'Recent' }))]
    .filter((item, index, array) => array.findIndex((x) => x.name.toLowerCase() === item.name.toLowerCase() && (x.brand || '').toLowerCase() === (item.brand || '').toLowerCase()) === index)
    .slice(0, 10);
  $('foodShortcuts').innerHTML = items.length ? items.map((item) => {
    const totals = entryTotals(item);
    return `<button class="shortcut-card" data-shortcut-name="${encodeURIComponent(item.name)}" data-shortcut-brand="${encodeURIComponent(item.brand || '')}">
      <strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.shortcutType)}${totals.calories !== null ? ` · ${round(totals.calories, 0)} kcal` : ''}</span>
    </button>`;
  }).join('') : '<div class="empty-state full-width"><p>Your recent and favorite foods will appear here.</p></div>';
}

function fillFromShortcut(name, brand) {
  const candidates = [...state.savedFoods, ...state.entries].filter((item) => item.name === name && (item.brand || '') === brand);
  const item = candidates.sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''))[0];
  if (!item) return;
  resetFoodForm();
  $('foodName').value = item.name;
  $('brand').value = item.brand || '';
  $('mealCategory').value = item.meal || 'Breakfast';
  $('quantity').value = item.quantity || 1;
  $('servingUnit').value = item.unit || 'serving';
  ['calories', 'protein', 'carbs', 'fat', 'fiber', 'caffeine', 'cost'].forEach((field) => $(field).value = item[field] ?? '');
  $('spendingCategory').value = item.spendingCategory || '';
  $('planningStatus').value = item.planningStatus || 'Planned';
  $('dataConfidence').value = item.dataConfidence || 'User entered';
  $('foodName').focus();
  showToast('Food loaded into the form');
}

function populateHistoryMealOptions() {
  $('historyMeal').innerHTML = '<option value="">All meals</option>' + MEALS.map((meal) => `<option>${meal}</option>`).join('');
}

function filteredHistoryEntries() {
  const from = $('historyFrom').value;
  const to = $('historyTo').value;
  const search = $('historySearch').value.trim().toLowerCase();
  const meal = $('historyMeal').value;
  const planning = $('historyPlanning').value;
  return state.entries.filter((entry) => {
    if (from && entry.date < from) return false;
    if (to && entry.date > to) return false;
    if (meal && entry.meal !== meal) return false;
    if (planning && entry.planningStatus !== planning) return false;
    if (search) {
      const haystack = `${entry.name} ${entry.brand || ''} ${entry.notes || ''}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  }).sort((a, b) => `${b.date}T${b.time}`.localeCompare(`${a.date}T${a.time}`));
}

function renderHistory() {
  const entries = filteredHistoryEntries();
  const summary = summarizeEntries(entries);
  $('historySummary').innerHTML = [
    ['Items', entries.length],
    ['Calories', state.settings.hideCalories ? 'Hidden' : round(summary.calories, 0)],
    ['Protein', `${round(summary.protein)} g`],
    ['Spending', state.settings.showSpending ? formatMoney(summary.cost) : 'Hidden'],
    ['Impulse', state.settings.showSpending ? formatMoney(summary.impulseCost) : 'Hidden']
  ].map(([label, value]) => `<div class="strip-item"><span>${label}</span><strong>${value}</strong></div>`).join('');

  const groups = new Map();
  entries.forEach((entry) => {
    if (!groups.has(entry.date)) groups.set(entry.date, []);
    groups.get(entry.date).push(entry);
  });
  $('historyList').innerHTML = groups.size ? [...groups.entries()].map(([date, items]) => {
    const daySummary = summarizeEntries(items);
    const parts = [
      !state.settings.hideCalories ? `${round(daySummary.calories, 0)} kcal` : '',
      `${round(daySummary.protein)}g protein`,
      state.settings.showSpending ? formatMoney(daySummary.cost) : ''
    ].filter(Boolean).join(' · ');
    return `<article class="history-day"><div class="history-day-header"><div><h3>${escapeHtml(formatDate(date))}</h3><p>${escapeHtml(parts)}</p></div><span class="badge">${items.length}</span></div><div class="entry-list">${items.map(renderFoodEntry).join('')}</div></article>`;
  }).join('') : '<div class="card empty-state"><div class="empty-icon">🔎</div><h3>No matching entries</h3><p>Try a wider date range or fewer filters.</p></div>';
}

function dateRangeEntries(days) {
  const end = parseLocalDate(selectedDate);
  const start = new Date(end);
  start.setDate(start.getDate() - (days - 1));
  const startIso = localDateISO(start);
  return state.entries.filter((entry) => entry.date >= startIso && entry.date <= selectedDate);
}

function renderInsights() {
  const days = Number($('insightRange').value || 7);
  const entries = dateRangeEntries(days);
  const summary = summarizeEntries(entries);
  const datesWithEntries = new Set(entries.map((entry) => entry.date));
  const loggedDays = datesWithEntries.size;
  const divisor = loggedDays || 1;
  const cards = [
    ['Logged days', `${loggedDays}/${days}`, 'Days with at least one entry'],
    ['Average protein', `${round(summary.protein / divisor)}g`, 'Per logged day'],
    ['Average fiber', `${round(summary.fiber / divisor)}g`, 'Per logged day'],
    ['Food spending', formatMoney(summary.cost), `${formatMoney(summary.cost / divisor)} per logged day`]
  ];
  if (!state.settings.hideCalories) cards.splice(1, 0, ['Average calories', round(summary.calories / divisor, 0), 'Per logged day']);
  if (state.settings.showSpending) cards.push(['Impulse spending', formatMoney(summary.impulseCost), `${summary.impulseCost ? round(summary.impulseCost / Math.max(1, summary.cost) * 100, 0) : 0}% of logged food spending`]);
  $('insightCards').innerHTML = cards.map(([label, value, sub]) => `<article class="summary-card"><div class="summary-label">${escapeHtml(label)}</div><div class="summary-value">${escapeHtml(value)}</div><div class="summary-sub">${escapeHtml(sub)}</div></article>`).join('');
  renderTrend(days, entries);
  renderTopFoods(entries);
  renderGeneratedInsights(days, entries);
}

function renderTrend(days, entries) {
  const dayRows = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = addDays(selectedDate, -i);
    const summary = summarizeEntries(entries.filter((entry) => entry.date === date));
    dayRows.push({ date, summary });
  }
  const maxCalories = Math.max(state.settings.targetCalories, ...dayRows.map((row) => row.summary.calories), 1);
  const maxProtein = Math.max(state.settings.targetProtein, ...dayRows.map((row) => row.summary.protein), 1);
  $('trendChart').innerHTML = dayRows.map(({ date, summary }) => {
    const caloriesWidth = Math.min(100, summary.calories / maxCalories * 100);
    const proteinWidth = Math.min(100, summary.protein / maxProtein * 100);
    return `<div class="chart-row"><div class="chart-label">${escapeHtml(formatDate(date, { month: 'short', day: 'numeric' }))}</div><div class="chart-bars">
      ${state.settings.hideCalories ? '' : `<div class="chart-bar calories"><span style="width:${caloriesWidth}%"></span></div>`}
      <div class="chart-bar protein"><span style="width:${proteinWidth}%"></span></div>
    </div><div class="chart-value">${state.settings.hideCalories ? '' : `${round(summary.calories, 0)} · `}${round(summary.protein)}g</div></div>`;
  }).join('');
}

function renderTopFoods(entries) {
  const counts = new Map();
  entries.forEach((entry) => counts.set(entry.name, (counts.get(entry.name) || 0) + 1));
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  $('topFoods').innerHTML = ranked.length ? ranked.map(([name, count], index) => `<div class="rank-item"><span class="rank-number">${index + 1}</span><strong>${escapeHtml(name)}</strong><span class="muted">${count}×</span></div>`).join('') : '<div class="empty-state"><p>Log several meals to reveal recurring foods.</p></div>';
}

function renderGeneratedInsights(days, entries) {
  const insights = [];
  const impulseEntries = entries.filter((entry) => entry.planningStatus === 'Impulse purchase');
  const vendingEntries = entries.filter((entry) => entry.spendingCategory === 'Vending machine');
  const workEntries = entries.filter((entry) => entry.workday);
  const nonWorkEntries = entries.filter((entry) => !entry.workday);
  const proteinKnown = entries.filter((entry) => entry.protein !== null && entry.protein !== undefined);

  if (entries.length < 6) {
    insights.push({ text: 'More data is needed before meaningful patterns can be calculated.', meta: `${entries.length} entries across the selected ${days}-day range` });
  } else {
    if (impulseEntries.length) {
      const cost = summarizeEntries(impulseEntries).cost;
      insights.push({ text: `${impulseEntries.length} food entr${impulseEntries.length === 1 ? 'y was' : 'ies were'} marked as impulse purchases, totaling ${formatMoney(cost)}.`, meta: `${entries.length} entries analyzed · descriptive pattern` });
    }
    if (vendingEntries.length >= 2) {
      const vendingSummary = summarizeEntries(vendingEntries);
      insights.push({ text: `Vending-machine food appeared ${vendingEntries.length} times and accounted for ${formatMoney(vendingSummary.cost)} in logged spending.`, meta: `${vendingEntries.length} observations · moderate confidence in the count` });
    }
    if (workEntries.length >= 3 && nonWorkEntries.length >= 3) {
      const workAverage = summarizeEntries(workEntries).protein / new Set(workEntries.map((item) => item.date)).size;
      const nonWorkAverage = summarizeEntries(nonWorkEntries).protein / new Set(nonWorkEntries.map((item) => item.date)).size;
      const difference = round(workAverage - nonWorkAverage);
      insights.push({ text: `Logged protein averaged ${Math.abs(difference)}g ${difference >= 0 ? 'higher' : 'lower'} on workdays than non-workdays.`, meta: `${workEntries.length} work entries and ${nonWorkEntries.length} non-work entries · association, not causation` });
    }
    if (proteinKnown.length >= 6) {
      const highProtein = proteinKnown.filter((entry) => entryTotals(entry).protein >= 25).length;
      insights.push({ text: `${highProtein} logged items supplied at least 25g of protein. Saved meals built around these foods may make workday logging faster.`, meta: `${proteinKnown.length} entries with protein data` });
    }
    if (!insights.length) insights.push({ text: 'The selected range has entries, but not enough repeated context to support a stronger observation yet.', meta: `${entries.length} entries analyzed` });
  }
  insights.push({ text: 'These are descriptive associations from your own logs. They do not establish medical or nutritional causation.', meta: 'Interpret patterns cautiously' });
  $('generatedInsights').innerHTML = insights.map((item) => `<div class="insight-item"><p>${escapeHtml(item.text)}</p><span class="insight-meta">${escapeHtml(item.meta)}</span></div>`).join('');
}

function populateSettings() {
  const s = state.settings;
  $('targetCalories').value = s.targetCalories;
  $('targetProtein').value = s.targetProtein;
  $('targetCarbs').value = s.targetCarbs;
  $('targetFat').value = s.targetFat;
  $('targetFiber').value = s.targetFiber;
  $('targetWater').value = s.targetWater;
  $('targetCaffeine').value = s.targetCaffeine;
  $('foodBudget').value = s.foodBudget;
  $('hideCalories').checked = s.hideCalories;
  $('showSpending').checked = s.showSpending;
  $('themeSetting').value = s.theme;
}

function saveSettings() {
  state.settings = {
    ...state.settings,
    targetCalories: cleanNumber($('targetCalories').value) || 0,
    targetProtein: cleanNumber($('targetProtein').value) || 0,
    targetCarbs: cleanNumber($('targetCarbs').value) || 0,
    targetFat: cleanNumber($('targetFat').value) || 0,
    targetFiber: cleanNumber($('targetFiber').value) || 0,
    targetWater: cleanNumber($('targetWater').value) || 0,
    targetCaffeine: cleanNumber($('targetCaffeine').value) || 0,
    foodBudget: cleanNumber($('foodBudget').value) || 0,
    hideCalories: $('hideCalories').checked,
    showSpending: $('showSpending').checked,
    theme: $('themeSetting').value
  };
  saveState();
  applyTheme();
  renderToday();
  showToast('Settings saved');
}

function exportJson() {
  const blob = new Blob([JSON.stringify({ app: 'Aithereal Nutrition', version: APP_VERSION, exportedAt: new Date().toISOString(), data: state }, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `aithereal-nutrition-backup-${localDateISO(new Date())}.json`);
}

function exportCsv() {
  const entries = filteredHistoryEntries();
  const headers = ['Date', 'Time', 'Meal', 'Food', 'Brand', 'Quantity', 'Unit', 'Calories', 'Protein_g', 'Carbs_g', 'Fat_g', 'Fiber_g', 'Caffeine_mg', 'Cost_USD', 'Spending_Type', 'Planning', 'Workday', 'Notes'];
  const rows = entries.map((entry) => {
    const totals = entryTotals(entry);
    return [entry.date, entry.time, entry.meal, entry.name, entry.brand, entry.quantity, entry.unit, totals.calories, totals.protein, totals.carbs, totals.fat, totals.fiber, totals.caffeine, totals.cost, entry.spendingCategory, entry.planningStatus, entry.workday ? 'Yes' : 'No', entry.notes];
  });
  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `aithereal-food-diary-${localDateISO(new Date())}.csv`);
}

let statementBusy = false;

function statementStatus(message) {
  const field = $('statementStatus');
  if (field) field.textContent = message || '';
}

function statementRangeBounds() {
  const range = $('statementRange').value;
  const today = localDateISO(new Date());
  if (range === 'all') return { from: null, to: null };
  if (range === 'custom') return { from: $('statementFrom').value || null, to: $('statementTo').value || null };
  if (range === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (range === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  return { from: addDays(today, -(Number(range) - 1)), to: today };
}

function statementSections() {
  return {
    daily: $('statementDaily').checked,
    notes: $('statementNotes').checked,
    water: $('statementWater').checked,
    checkins: $('statementCheckins').checked,
    spending: $('statementSpending').checked,
    frequency: $('statementFrequency').checked,
    insights: $('statementInsights').checked
  };
}

function historyFilterNote() {
  const parts = [];
  const search = $('historySearch').value.trim();
  if (search) parts.push(`search "${search}"`);
  if ($('historyMeal').value) parts.push($('historyMeal').value);
  if ($('historyPlanning').value) parts.push($('historyPlanning').value);
  return parts.join(', ');
}

async function generateStatement(request) {
  if (statementBusy) return;
  const button = request.button || null;
  const originalLabel = button ? button.textContent : '';
  statementBusy = true;
  if (button) { button.disabled = true; button.textContent = 'Building...'; }
  statementStatus('Preparing the statement...');
  try {
    if (typeof AitherealStatement === 'undefined') throw new Error('The statement module did not load. Reload the app and try again.');
    await AitherealStatement.load();
    statementStatus('Laying out pages...');
    await new Promise((resolve) => setTimeout(resolve, 40));
    const result = AitherealStatement.build({
      state,
      entries: request.entries,
      from: request.from,
      to: request.to,
      include: request.include,
      scopeNote: request.scopeNote
    });
    downloadBlob(result.blob, result.filename);
    statementStatus(`Saved ${result.filename} (${result.pages} ${result.pages === 1 ? 'page' : 'pages'}). Check your Downloads folder.`);
    showToast(`Statement ready: ${result.pages} ${result.pages === 1 ? 'page' : 'pages'}`);
  } catch (error) {
    console.error(error);
    statementStatus('');
    alert(error.message || 'The statement could not be built.');
  } finally {
    statementBusy = false;
    if (button) { button.disabled = false; button.textContent = originalLabel; }
  }
}

function exportHistoryPdf() {
  const entries = filteredHistoryEntries();
  if (!entries.length) { showToast('No entries match these filters'); return; }
  generateStatement({
    button: $('exportHistoryPdfBtn'),
    entries,
    from: $('historyFrom').value || null,
    to: $('historyTo').value || null,
    include: { daily: true, notes: true, water: true, checkins: true, spending: true, frequency: true, insights: true },
    scopeNote: historyFilterNote()
  });
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value).replaceAll('"', '""');
  return `"${text}"`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

async function importJson(file) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const imported = parsed.data || parsed;
    if (!imported || !Array.isArray(imported.entries) || !imported.settings) throw new Error('This does not look like a valid Aithereal Nutrition backup.');
    if (!confirm('Replace current app data with this backup?')) return;
    Object.assign(state, initialState(), imported, { settings: { ...DEFAULT_SETTINGS, ...(imported.settings || {}) } });
    saveState();
    applyTheme();
    renderAll();
    showToast('Backup imported');
  } catch (error) {
    alert(error.message || 'Could not import this file.');
  } finally {
    $('importJsonInput').value = '';
  }
}

function loadDemoData() {
  if (state.demoLoaded && !confirm('Demonstration data appears to be loaded already. Add another copy?')) return;
  const today = localDateISO(new Date());
  const samples = [
    { name: 'Greek yogurt and berries', meal: 'Breakfast', time: '08:15', quantity: 1, unit: 'bowl', calories: 310, protein: 26, carbs: 38, fat: 5, fiber: 7, caffeine: 0, cost: 3.4, spendingCategory: 'Groceries', planningStatus: 'Planned', workday: false },
    { name: 'Chicken rice bowl', meal: 'Lunch', time: '13:00', quantity: 1, unit: 'bowl', calories: 620, protein: 48, carbs: 72, fat: 16, fiber: 8, caffeine: 0, cost: 5.75, spendingCategory: 'Groceries', planningStatus: 'Planned', workday: true },
    { name: 'Vending machine chips', meal: 'Afternoon snack', time: '17:30', quantity: 1, unit: 'package', calories: 240, protein: 3, carbs: 26, fat: 14, fiber: 2, caffeine: 0, cost: 2.5, spendingCategory: 'Vending machine', planningStatus: 'Impulse purchase', workday: true },
    { name: 'Coffee with creamer', meal: 'Morning snack', time: '09:45', quantity: 1, unit: 'cup', calories: 90, protein: 1, carbs: 12, fat: 4, fiber: 0, caffeine: 110, cost: 1.25, spendingCategory: 'Groceries', planningStatus: 'Planned', workday: false }
  ];
  samples.forEach((sample, index) => state.entries.push({ id: uid('demo'), date: addDays(today, index < 3 ? 0 : -1), brand: '', dataConfidence: 'Estimated', notes: 'Demonstration entry', favorite: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...sample }));
  state.waterEntries.push({ id: uid('demo-water'), date: today, time: '12:00', amount: 40 });
  state.demoLoaded = true;
  selectedDate = today;
  saveState();
  renderAll();
  showToast('Demonstration data loaded');
}

function clearAllData() {
  if (!confirm('Clear every food entry, water entry, favorite, check-in, and setting? This cannot be undone without a backup.')) return;
  const blank = initialState();
  Object.keys(state).forEach((key) => delete state[key]);
  Object.assign(state, blank);
  saveState();
  selectedDate = localDateISO(new Date());
  applyTheme();
  resetFoodForm();
  renderAll();
  showToast('All data cleared');
}

function renderAll() {
  renderToday();
  renderShortcuts();
  renderHistory();
  renderInsights();
  populateSettings();
}

function attachEvents() {
  document.querySelectorAll('.nav-button').forEach((button) => button.addEventListener('click', () => setView(button.dataset.target)));
  document.querySelectorAll('[data-action="open-log"]').forEach((button) => button.addEventListener('click', () => { resetFoodForm(); setView('log'); }));
  $('floatingLogBtn').addEventListener('click', () => { resetFoodForm(); setView('log'); });

  $('selectedDate').addEventListener('change', (event) => { selectedDate = event.target.value || localDateISO(new Date()); renderToday(); });
  $('prevDay').addEventListener('click', () => { selectedDate = addDays(selectedDate, -1); renderToday(); });
  $('nextDay').addEventListener('click', () => { selectedDate = addDays(selectedDate, 1); renderToday(); });

  document.querySelectorAll('.water-add').forEach((button) => button.addEventListener('click', () => addWater(button.dataset.amount)));
  $('customWaterBtn').addEventListener('click', () => $('waterDialog').showModal());
  $('saveCustomWater').addEventListener('click', (event) => {
    event.preventDefault();
    const amount = cleanNumber($('customWaterAmount').value);
    if (!amount || amount <= 0) return;
    addWater(amount);
    $('waterDialog').close();
  });

  ['hunger', 'energy', 'focus', 'digestion'].forEach((name) => $( `${name}Check`).addEventListener('input', (event) => $( `${name}Output`).value = event.target.value));
  $('checkinForm').addEventListener('submit', (event) => {
    event.preventDefault();
    state.checkins[selectedDate] = {
      hunger: Number($('hungerCheck').value), energy: Number($('energyCheck').value), focus: Number($('focusCheck').value), digestion: Number($('digestionCheck').value), note: $('checkinNote').value.trim()
    };
    saveState();
    showToast('Check-in saved');
  });

  $('quickModeToggle').addEventListener('click', () => {
    quickMode = !quickMode;
    $('foodForm').classList.toggle('quick-mode', quickMode);
    $('quickModeToggle').textContent = quickMode ? 'Full mode' : 'Quick mode';
    $('formModeBadge').textContent = quickMode ? 'Quick entry' : 'Full entry';
  });

  $('foodForm').addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const entry = readFoodForm();
      saveFoodEntry(entry);
      selectedDate = entry.date;
      resetFoodForm();
      renderShortcuts();
      setView('today');
      showToast('Food saved');
    } catch (error) {
      alert(error.message);
    }
  });
  $('cancelEditBtn').addEventListener('click', resetFoodForm);

  $('mealGroups').addEventListener('click', handleEntryAction);
  $('historyList').addEventListener('click', handleEntryAction);
  $('foodShortcuts').addEventListener('click', (event) => {
    const card = event.target.closest('[data-shortcut-name]');
    if (!card) return;
    fillFromShortcut(decodeURIComponent(card.dataset.shortcutName), decodeURIComponent(card.dataset.shortcutBrand));
  });

  ['historyFrom', 'historyTo', 'historySearch', 'historyMeal', 'historyPlanning'].forEach((id) => $(id).addEventListener(id === 'historySearch' ? 'input' : 'change', renderHistory));
  $('clearFiltersBtn').addEventListener('click', () => {
    $('historyFrom').value = '';
    $('historyTo').value = '';
    $('historySearch').value = '';
    $('historyMeal').value = '';
    $('historyPlanning').value = '';
    renderHistory();
  });
  $('exportCsvBtn').addEventListener('click', exportCsv);
  $('exportHistoryPdfBtn').addEventListener('click', exportHistoryPdf);
  $('insightRange').addEventListener('change', renderInsights);

  $('statementRange').addEventListener('change', () => {
    const custom = $('statementRange').value === 'custom';
    $('statementFromField').classList.toggle('hidden', !custom);
    $('statementToField').classList.toggle('hidden', !custom);
  });
  $('statementForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const bounds = statementRangeBounds();
    if ($('statementRange').value === 'custom' && bounds.from && bounds.to && bounds.from > bounds.to) {
      alert('The From date is after the To date. Swap them and try again.');
      return;
    }
    generateStatement({
      button: $('buildStatementBtn'),
      from: bounds.from,
      to: bounds.to,
      include: statementSections()
    });
  });

  $('settingsForm').addEventListener('submit', (event) => { event.preventDefault(); saveSettings(); });
  $('themeToggle').addEventListener('click', () => {
    const active = document.documentElement.dataset.theme;
    state.settings.theme = active === 'dark' ? 'light' : 'dark';
    saveState();
    applyTheme();
    populateSettings();
  });

  $('exportJsonBtn').addEventListener('click', exportJson);
  $('importJsonInput').addEventListener('change', (event) => { if (event.target.files[0]) importJson(event.target.files[0]); });
  $('loadDemoBtn').addEventListener('click', loadDemoData);
  $('clearDataBtn').addEventListener('click', clearAllData);
  $('installBtn').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $('installBtn').disabled = true;
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    $('installBtn').disabled = false;
  });
  window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; $('installBtn').disabled = true; showToast('App installed'); });
}

function handleEntryAction(event) {
  const button = event.target.closest('[data-entry-action]');
  if (!button) return;
  const { entryAction, id } = button.dataset;
  if (entryAction === 'edit') editEntry(id);
  if (entryAction === 'copy') copyEntry(id);
  if (entryAction === 'delete') deleteEntry(id);
}

function initializeDates() {
  $('selectedDate').value = selectedDate;
  $('foodDate').value = selectedDate;
  $('foodTime').value = currentTime();
  $('historyFrom').value = addDays(selectedDate, -29);
  $('historyTo').value = selectedDate;
  $('statementFrom').value = addDays(selectedDate, -29);
  $('statementTo').value = selectedDate;
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;

  // If a worker was already in charge when this page loaded, a handover means a
  // new version just activated, so reload once to pick up the fresh files.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  navigator.serviceWorker.register('./service-worker.js')
    .then((registration) => {
      registration.update();
      setInterval(() => registration.update(), 60 * 60 * 1000);
    })
    .catch((error) => console.warn('Service worker registration failed', error));
}

function init() {
  $('appVersion').textContent = APP_VERSION;
  applyTheme();
  initializeDates();
  populateHistoryMealOptions();
  attachEvents();
  resetFoodForm();
  renderAll();
  registerServiceWorker();
}

document.addEventListener('DOMContentLoaded', init);
