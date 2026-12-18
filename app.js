'use strict';

/* =========================================
   CALORIE TRACKER
   Local database: IndexedDB
========================================= */

const DB_NAME = 'calorieTrackerLocal';
const DB_VERSION = 1;

const STORES = {
  products: 'products',
  recipes: 'recipes',
  diary: 'diary',
  weights: 'weights',
  settings: 'settings'
};

let db;
let currentDate = dateKey(new Date());
let selectedFoodType = 'product';
let selectedFood = null;
let editingProductId = null;
let editingRecipeId = null;
let recipeRows = [];
let toastTimer = null;
let selectedStatsPeriod = 7;
let recipePreviewRevision = 0;

let productsFilter = 'all';
let recipesFilter = 'all';

const MEALS = [
  { id: 'breakfast', name: 'Завтрак' },
  { id: 'lunch', name: 'Обед' },
  { id: 'dinner', name: 'Ужин' },
  { id: 'snack', name: 'Перекус' }
];

const DEFAULT_GOALS = {
  kcal: 1700,
  protein: 100,
  fat: 60,
  carbs: 180,
  meals: {}
};

const $ = (id) => document.getElementById(id);

function uid() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function dateKey(date) {
  const d = new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayLabel(key) {
  return new Date(`${key}T12:00:00`).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round(value, digits = 1) {
  const p = 10 ** digits;
  return Math.round(number(value) * p) / p;
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function formatNumber(value) {
  return round(value, 1).toLocaleString('ru-RU', {
    maximumFractionDigits: 1
  });
}

function calculateNutrition(nutrition, grams) {
  const factor = number(grams) / 100;
  return {
    kcal: round(number(nutrition.kcal) * factor, 4),
    protein: round(number(nutrition.protein) * factor, 4),
    fat: round(number(nutrition.fat) * factor, 4),
    carbs: round(number(nutrition.carbs) * factor, 4)
  };
}

function emptyNutrition() {
  return { kcal: 0, protein: 0, fat: 0, carbs: 0 };
}

function addNutrition(a, b) {
  return {
    kcal: round(number(a.kcal) + number(b.kcal), 4),
    protein: round(number(a.protein) + number(b.protein), 4),
    fat: round(number(a.fat) + number(b.fat), 4),
    carbs: round(number(a.carbs) + number(b.carbs), 4)
  };
}

function percent(value, goal) {
  if (!number(goal)) return 0;
  return Math.min(100, Math.max(0, number(value) / number(goal) * 100));
}

/* =========================================
   ПЕРЕСЧЁТ РЕЦЕПТА
========================================= */

async function recalculateRecipeNutrition(recipe) {
  if (!recipe || !Array.isArray(recipe.ingredients)) return recipe;

  let total = emptyNutrition();

  for (const ingredient of recipe.ingredients) {
    const product = await getOne(STORES.products, ingredient.productId);
    if (product) {
      const nutrition = calculateNutrition(product.nutrition, ingredient.grams);
      total = addNutrition(total, nutrition);
      ingredient.nutrition = nutrition;
      ingredient.name = product.name;
    }
  }

  recipe.totalNutrition = total;
  const cookedWeight = number(recipe.cookedWeight);
  recipe.nutritionPer100 = cookedWeight > 0
    ? {
        kcal: round(total.kcal * 100 / cookedWeight, 4),
        protein: round(total.protein * 100 / cookedWeight, 4),
        fat: round(total.fat * 100 / cookedWeight, 4),
        carbs: round(total.carbs * 100 / cookedWeight, 4)
      }
    : emptyNutrition();

  return recipe;
}

/* =========================================
   INDEXED DB
========================================= */

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(STORES.products)) {
        const store = database.createObjectStore(STORES.products, {
          keyPath: 'id'
        });
        store.createIndex('name', 'name', { unique: false });
      }

      if (!database.objectStoreNames.contains(STORES.recipes)) {
        database.createObjectStore(STORES.recipes, {
          keyPath: 'id'
        });
      }

      if (!database.objectStoreNames.contains(STORES.diary)) {
        const store = database.createObjectStore(STORES.diary, {
          keyPath: 'id'
        });
        store.createIndex('date', 'date', { unique: false });
      }

      if (!database.objectStoreNames.contains(STORES.weights)) {
        const store = database.createObjectStore(STORES.weights, {
          keyPath: 'id'
        });
        store.createIndex('date', 'date', { unique: false });
      }

      if (!database.objectStoreNames.contains(STORES.settings)) {
        database.createObjectStore(STORES.settings, {
          keyPath: 'key'
        });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transaction(storeNames, mode = 'readonly') {
  return db.transaction(storeNames, mode);
}

function getAll(storeName) {
  return new Promise((resolve, reject) => {
    const request = transaction([storeName])
      .objectStore(storeName)
      .getAll();

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function getOne(storeName, id) {
  return new Promise((resolve, reject) => {
    const request = transaction([storeName])
      .objectStore(storeName)
      .get(id);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function put(storeName, value) {
  return new Promise((resolve, reject) => {
    const tx = transaction([storeName], 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function remove(storeName, id) {
  return new Promise((resolve, reject) => {
    const tx = transaction([storeName], 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

async function getSetting(key, fallback = null) {
  const item = await getOne(STORES.settings, key);
  return item ? item.value : fallback;
}

async function saveSetting(key, value) {
  return put(STORES.settings, { key, value });
}

/* =========================================
   SETTINGS AND GOALS
========================================= */

let goals = structuredClone(DEFAULT_GOALS);

async function loadGoals() {
  goals = await getSetting('goals', structuredClone(DEFAULT_GOALS));

  if (!goals.meals) goals.meals = {};

  for (const meal of MEALS) {
    if (!goals.meals[meal.id]) {
      goals.meals[meal.id] = {
        kcal: 0,
        protein: 0,
        fat: 0,
        carbs: 0
      };
    }
  }

  updateGoalsUI();
}

async function saveGoals() {
  await saveSetting('goals', goals);
  updateGoalsUI();
  renderDiary();
  showToast('Нормы сохранены');
}

function updateGoalsUI() {
  setText('dailyGoalKcal', formatNumber(goals.kcal));
  setText('dailyGoalProtein', formatNumber(goals.protein));
  setText('dailyGoalFat', formatNumber(goals.fat));
  setText('dailyGoalCarbs', formatNumber(goals.carbs));

  setValue('inputGoalKcal', goals.kcal);
  setValue('inputGoalProtein', goals.protein);
  setValue('inputGoalFat', goals.fat);
  setValue('inputGoalCarbs', goals.carbs);
}

function setText(id, value) {
  const element = $(id);
  if (element) element.textContent = value;
}

function setValue(id, value) {
  const element = $(id);
  if (element) element.value = value ?? '';
}

function openDialog(id) {
  const dialog = $(id);
  if (!dialog) return;

  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

function closeDialog(id) {
  const dialog = $(id);
  if (!dialog) return;

  if (typeof dialog.close === 'function') {
    dialog.close();
  } else {
    dialog.removeAttribute('open');
  }
}

/* =========================================
   TOAST
========================================= */

function showToast(message) {
  const element = $('toast');
  if (!element) return;

  element.textContent = message;
  element.classList.add('show');

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    element.classList.remove('show');
  }, 2500);
}

/* =========================================
   DIARY
========================================= */

function diaryForDate(date = currentDate) {
  return getAll(STORES.diary).then(items =>
    items.filter(item => item.date === date)
  );
}

async function getDailyTotals(date = currentDate) {
  const items = await diaryForDate(date);
  let total = emptyNutrition();

  for (const item of items) {
    total = addNutrition(total, item.nutrition);
  }

  return total;
}

async function renderDiary() {
  setValue('diaryDate', currentDate);

  const items = await diaryForDate();
  const total = await getDailyTotals();

  setText('eatenKcal', formatNumber(total.kcal));
  setText('goalKcal', formatNumber(goals.kcal));
  const remaining = round(number(goals.kcal) - total.kcal);
  setText('remainingKcal', remaining >= 0
    ? `Осталось ${formatNumber(remaining)} ккал`
    : `Превышение на ${formatNumber(Math.abs(remaining))} ккал`);

  setText('eatenProtein', `${formatNumber(total.protein)} / ${formatNumber(goals.protein)} г`);
  setText('eatenFat', `${formatNumber(total.fat)} / ${formatNumber(goals.fat)} г`);
  setText('eatenCarbs', `${formatNumber(total.carbs)} / ${formatNumber(goals.carbs)} г`);

  updateProgress('dailyProgress', total.kcal, goals.kcal);
  updateProgress('proteinProgress', total.protein, goals.protein);
  updateProgress('fatProgress', total.fat, goals.fat);
  updateProgress('carbsProgress', total.carbs, goals.carbs);

  renderMeals(items);
}

function updateProgress(id, value, target) {
  if (id === 'dailyProgress') {
    const ring = document.getElementById('dailyRing');
    if (!ring) return;
    const circumference = 2 * Math.PI * 52;
    const p = percent(value, target);
    ring.style.strokeDasharray = `${circumference}`;
    ring.style.strokeDashoffset = `${circumference - (p / 100) * circumference}`;
    return;
  }

  const element = $(id);
  if (!element) return;

  element.style.width = `${percent(value, target)}%`;
}

function renderMeals(items) {
  const container = $('mealContainer');
  if (!container) return;

  container.innerHTML = MEALS.map(meal => {
    const mealItems = items.filter(item => item.meal === meal.id);
    const total = mealItems.reduce(
      (sum, item) => addNutrition(sum, item.nutrition),
      emptyNutrition()
    );

    const target = goals.meals[meal.id] || {};
    const hasTarget = number(target.kcal) > 0;

    return `
      <section class="meal-card card" data-meal="${meal.id}">
        <div class="meal-title">
          <div>
            <h3>${meal.name}</h3>
            <div class="meal-kcal">
              ${formatNumber(total.kcal)} ккал
              ${hasTarget
                ? `/ ${formatNumber(target.kcal)} ккал`
                : '· Норма не задана'}
            </div>
          </div>
          <button class="small-button meal-goal-button"
            data-meal-goal="${meal.id}" type="button">Норма</button>
        </div>

        ${hasTarget ? `
          <div class="meal-progress progress-track">
            <i class="progress-fill"
              style="width:${percent(total.kcal, target.kcal)}%"></i>
          </div>` : ''}

        <div class="meal-food">
          ${mealItems.map(item => `
            <div class="food-row">
              <div class="food-row-info">
                <strong>${escapeHTML(item.name)}</strong>
                <small>${formatNumber(item.grams)} г · ${formatNumber(item.nutrition.kcal)} ккал</small>
              </div>
              <button class="food-row-delete delete-diary-item"
                data-id="${escapeHTML(item.id)}" type="button"
                aria-label="Удалить запись">×</button>
            </div>
          `).join('')}
        </div>

        <button class="meal-add primary-button"
          data-add-meal="${meal.id}" type="button">
          + Добавить продукт
        </button>
      </section>
    `;
  }).join('');
}

async function addDiaryEntry(food, grams, meal) {
  const nutrition = calculateNutrition(food.nutrition, grams);

  const entry = {
    id: uid(),
    date: currentDate,
    meal,
    source: food.source,
    sourceId: food.id,
    name: food.name,
    grams: number(grams),
    nutrition: { ...nutrition },
    createdAt: new Date().toISOString()
  };

  await put(STORES.diary, entry);

  const recent = await getSetting('recentFoods', []);
  const updated = [
    { source: food.source, id: food.id, name: food.name },
    ...recent.filter(item =>
      !(item.source === food.source && item.id === food.id)
    )
  ].slice(0, 15);

  await saveSetting('recentFoods', updated);
  await renderDiary();

  showToast('Добавлено в дневник');
}

async function deleteDiaryEntry(id) {
  if (!confirm('Удалить эту запись из дневника?')) return;

  await remove(STORES.diary, id);
  await renderDiary();
  showToast('Запись удалена');
}

/* =========================================
   MEAL GOALS
========================================= */

function showMealGoalDialog(mealId) {
  const meal = MEALS.find(item => item.id === mealId);
  if (!meal) return;

  const old = goals.meals[mealId] || {};

  let dialog = $('mealGoalDialog');

  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'mealGoalDialog';
    dialog.className = 'modal';
    document.body.appendChild(dialog);
  }

  dialog.innerHTML = `
    <form id="mealGoalForm" class="modal-content">
      <div class="modal-heading">
        <h2>Норма: ${meal.name}</h2>
        <button type="button" class="close-button"
          data-close-meal-goal aria-label="Закрыть"></button>
      </div>

      <label>Калории, ккал
        <input name="kcal" type="number" inputmode="decimal" min="0" step="1"
          value="${number(old.kcal)}">
      </label>
      <label>Белки, г
        <input name="protein" type="number" inputmode="decimal" min="0" step="0.1"
          value="${number(old.protein)}">
      </label>
      <label>Жиры, г
        <input name="fat" type="number" inputmode="decimal" min="0" step="0.1"
          value="${number(old.fat)}">
      </label>
      <label>Углеводы, г
        <input name="carbs" type="number" inputmode="decimal" min="0" step="0.1"
          value="${number(old.carbs)}">
      </label>

      <button class="primary-button" type="submit">Сохранить</button>
    </form>
  `;

  openDialog('mealGoalDialog');

  $('mealGoalForm').addEventListener('submit', async event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);

    goals.meals[mealId] = {
      kcal: number(data.get('kcal')),
      protein: number(data.get('protein')),
      fat: number(data.get('fat')),
      carbs: number(data.get('carbs'))
    };

    await saveGoals();
    closeDialog('mealGoalDialog');
  });
}

/* =========================================
   PRODUCTS
========================================= */

async function renderProducts() {
  const container = $('productsList');
  if (!container) return;

  const query = ($('productSearch')?.value || '').trim().toLowerCase();
  const products = await getAll(STORES.products);

  const filtered = products
    .filter(item => {
      if (productsFilter === 'fav' && !item.favorite) return false;
      return String(item.name || '').toLowerCase().includes(query);
    })
    .sort((a, b) => {
      if (!!b.favorite !== !!a.favorite) return b.favorite ? 1 : -1;
      return a.name.localeCompare(b.name, 'ru');
    });

  $('productsEmpty')?.classList.toggle('hidden', filtered.length > 0);

  container.innerHTML = filtered.map(product => `
    <article class="list-item">
      <div>
        <strong>${escapeHTML(product.name)}</strong>
        <small>
          ${formatNumber(product.nutrition.kcal)} ккал ·
          Б ${formatNumber(product.nutrition.protein)} ·
          Ж ${formatNumber(product.nutrition.fat)} ·
          У ${formatNumber(product.nutrition.carbs)}
          на 100 г
        </small>
      </div>
      <div class="item-actions">
        <button class="small-button favourite-button"
          data-favourite-product="${product.id}" type="button">
          ${product.favorite ? '★' : '☆'}
        </button>
        <button class="small-button edit-product"
          data-edit-product="${escapeHTML(product.id)}" type="button">Изменить</button>
        <button class="small-button delete-product"
          data-delete-product="${escapeHTML(product.id)}" type="button">×</button>
        <button class="small-button add-product"
          data-pick-product="${product.id}" type="button">+</button>
      </div>
    </article>
  `).join('');
}

async function saveProductFromForm(event) {
  event.preventDefault();

  const product = {
    id: editingProductId || uid(),
    name: $('inputProductName').value.trim(),
    nutrition: {
      kcal: number($('inputProductKcal').value),
      protein: number($('inputProductProtein').value),
      fat: number($('inputProductFat').value),
      carbs: number($('inputProductCarbs').value)
    },
    favorite: false,
    updatedAt: new Date().toISOString()
  };

  if (!product.name) {
    showToast('Введи название продукта');
    return;
  }

  if (editingProductId) {
    const old = await getOne(STORES.products, editingProductId);
    product.favorite = old?.favorite || false;
  }

  await put(STORES.products, product);

  editingProductId = null;
  $('productForm').reset();
  closeDialog('productDialog');

  await renderProducts();
  await renderFoodPicker();
  showToast('Продукт сохранён');
}

async function editProduct(id) {
  const product = await getOne(STORES.products, id);
  if (!product) return;

  editingProductId = id;
  setText('productModalTitle', 'Изменить продукт');
  setValue('inputProductName', product.name);
  setValue('inputProductKcal', product.nutrition.kcal);
  setValue('inputProductProtein', product.nutrition.protein);
  setValue('inputProductFat', product.nutrition.fat);
  setValue('inputProductCarbs', product.nutrition.carbs);

  openDialog('productDialog');
}

async function toggleFavorite(id) {
  const product = await getOne(STORES.products, id);
  if (!product) return;

  product.favorite = !product.favorite;
  await put(STORES.products, product);
  await renderProducts();
  await renderFoodPicker();
}

async function deleteProduct(id) {
  if (!confirm('Удалить продукт из базы? Уже добавленные записи дневника останутся без изменений.')) return;

  await remove(STORES.products, id);
  await renderProducts();
  await renderFoodPicker();
  showToast('Продукт удалён');
}

/* =========================================
   RECIPES
========================================= */

async function renderRecipes() {
  const container = $('recipesList');
  if (!container) return;

  const query = ($('recipeSearch')?.value || '').trim().toLowerCase();
  const recipes = await getAll(STORES.recipes);

  const filtered = recipes
    .filter(item => {
      if (recipesFilter === 'fav' && !item.favorite) return false;
      return String(item.name || '').toLowerCase().includes(query);
    })
    .sort((a, b) => {
      if (!!b.favorite !== !!a.favorite) return b.favorite ? 1 : -1;
      return a.name.localeCompare(b.name, 'ru');
    });

  $('recipesEmpty')?.classList.toggle('hidden', filtered.length > 0);

  container.innerHTML = filtered.map(recipe => `
    <article class="list-item">
      <div>
        <strong>${escapeHTML(recipe.name)}</strong>
        <small>
          ${formatNumber(recipe.nutritionPer100.kcal)} ккал
          на 100 г · Готовый вес: ${formatNumber(recipe.cookedWeight)} г
        </small>
      </div>
      <div class="item-actions">
        <button class="small-button favourite-button"
          data-favourite-recipe="${recipe.id}" type="button">
          ${recipe.favorite ? '★' : '☆'}
        </button>
        <button class="small-button edit-recipe"
          data-edit-recipe="${escapeHTML(recipe.id)}" type="button">Изменить</button>
        <button class="small-button delete-recipe"
          data-delete-recipe="${escapeHTML(recipe.id)}" type="button">×</button>
        <button class="small-button add-recipe"
          data-pick-recipe="${recipe.id}" type="button">+</button>
      </div>
    </article>
  `).join('');
}

async function createIngredientRow(productId = '', grams = '') {
  const row = document.createElement('div');
  row.className = 'recipe-ingredient-row';
  row.innerHTML = `
    <select class="ingredient-product" aria-label="Продукт">
      <option value="">Выбери продукт</option>
    </select>
    <input class="ingredient-grams" type="number" inputmode="decimal"
      min="0.1" step="0.1" placeholder="Граммы" value="${escapeHTML(grams)}">
    <button class="small-button remove-ingredient"
      type="button" aria-label="Удалить ингредиент">×</button>
  `;

  $('recipeIngredients').appendChild(row);
  const select = row.querySelector('.ingredient-product');
  const products = await getAll(STORES.products);
  select.innerHTML = '<option value="">Выбери продукт</option>' +
    products.map(product => `
      <option value="${escapeHTML(product.id)}">${escapeHTML(product.name)}</option>
    `).join('');
  select.value = products.some(product => product.id === productId) ? productId : '';

  row.addEventListener('change', updateRecipePreview);
  row.addEventListener('input', updateRecipePreview);
  row.querySelector('.remove-ingredient').addEventListener('click', () => {
    row.remove();
    updateRecipePreview();
  });
  await updateRecipePreview();
  return row;
}

async function updateRecipePreview() {
  const revision = ++recipePreviewRevision;
  const rows = [...$('recipeIngredients').querySelectorAll('.recipe-ingredient-row')];
  let total = emptyNutrition();

  for (const row of rows) {
    const productId = row.querySelector('.ingredient-product').value;
    const grams = number(row.querySelector('.ingredient-grams').value);
    if (!productId || grams <= 0) continue;
    const product = await getOne(STORES.products, productId);
    if (product) total = addNutrition(total, calculateNutrition(product.nutrition, grams));
  }

  if (revision !== recipePreviewRevision) return;
  const cookedWeight = number($('inputCookedWeight')?.value);
  const per100 = cookedWeight > 0
    ? Object.fromEntries(Object.entries(total).map(([key, value]) => [key, round(value * 100 / cookedWeight, 4)]))
    : emptyNutrition();
  const preview = $('recipePreview');
  if (!preview) return;

  preview.innerHTML = `
    <strong>Сумма ингредиентов</strong>
    <p>${formatNumber(total.kcal)} ккал · Б ${formatNumber(total.protein)} г · Ж ${formatNumber(total.fat)} г · У ${formatNumber(total.carbs)} г</p>
    <strong>На 100 г готового блюда</strong>
    <p>${cookedWeight > 0
      ? `${formatNumber(per100.kcal)} ккал · Б ${formatNumber(per100.protein)} г · Ж ${formatNumber(per100.fat)} г · У ${formatNumber(per100.carbs)} г`
      : 'Укажи итоговый вес готового блюда'}</p>
  `;
}

async function saveRecipeFromForm(event) {
  event.preventDefault();

  const name = $('inputRecipeName').value.trim();
  const cookedWeight = number($('inputCookedWeight').value);

  if (!name) {
    showToast('Введи название рецепта');
    return;
  }

  if (cookedWeight <= 0) {
    showToast('Укажи вес готового блюда');
    return;
  }

  const rows = [...$('recipeIngredients').querySelectorAll('.recipe-ingredient-row')];
  const ingredients = [];
  let total = emptyNutrition();

  for (const row of rows) {
    const productId = row.querySelector('.ingredient-product').value;
    const grams = number(row.querySelector('.ingredient-grams').value);

    if (!productId && !row.querySelector('.ingredient-grams').value) continue;
    if (!productId || grams <= 0) {
      showToast('Выбери продукт и укажи его вес для каждого ингредиента');
      return;
    }

    const product = await getOne(STORES.products, productId);
    if (!product) {
      showToast('Один из выбранных продуктов больше не существует');
      return;
    }

    const nutrition = calculateNutrition(product.nutrition, grams);

    ingredients.push({
      productId,
      name: product.name,
      grams,
      nutrition
    });

    total = addNutrition(total, nutrition);
  }

  if (!ingredients.length) {
    showToast('Добавь хотя бы один ингредиент');
    return;
  }

  let favorite = false;
  if (editingRecipeId) {
    const old = await getOne(STORES.recipes, editingRecipeId);
    favorite = old?.favorite || false;
  }

  const recipe = {
    id: editingRecipeId || uid(),
    name,
    ingredients,
    cookedWeight,
    totalNutrition: total,
    nutritionPer100: {
      kcal: round(total.kcal * 100 / cookedWeight, 4),
      protein: round(total.protein * 100 / cookedWeight, 4),
      fat: round(total.fat * 100 / cookedWeight, 4),
      carbs: round(total.carbs * 100 / cookedWeight, 4)
    },
    favorite,
    updatedAt: new Date().toISOString()
  };

  await put(STORES.recipes, recipe);

  editingRecipeId = null;
  $('recipeForm').reset();
  $('recipeIngredients').innerHTML = '';
  closeDialog('recipeDialog');

  await renderRecipes();
  await renderFoodPicker();
  showToast('Рецепт сохранён');
}

async function editRecipe(id) {
  const recipe = await getOne(STORES.recipes, id);
  if (!recipe) return;

  await recalculateRecipeNutrition(recipe);

  editingRecipeId = id;
  const recipeTitle = $('recipeDialog')?.querySelector('.modal-heading h2');
  if (recipeTitle) recipeTitle.textContent = 'Изменить рецепт';
  setValue('inputRecipeName', recipe.name);
  setValue('inputCookedWeight', recipe.cookedWeight);
  $('recipeIngredients').innerHTML = '';

  for (const ingredient of recipe.ingredients || []) {
    await createIngredientRow(ingredient.productId, ingredient.grams);
  }

  openDialog('recipeDialog');
  await updateRecipePreview();
}

async function toggleFavoriteRecipe(id) {
  const recipe = await getOne(STORES.recipes, id);
  if (!recipe) return;

  recipe.favorite = !recipe.favorite;
  await put(STORES.recipes, recipe);
  await renderRecipes();
  await renderFoodPicker();
}

async function deleteRecipe(id) {
  if (!confirm('Удалить рецепт из базы? Старые записи дневника сохранят свои КБЖУ.')) return;

  await remove(STORES.recipes, id);
  await renderRecipes();
  await renderFoodPicker();
  showToast('Рецепт удалён');
}

/* =========================================
   FOOD PICKER
========================================= */

function getFoodById(type, id) {
  return getOne(
    type === 'product' ? STORES.products : STORES.recipes,
    id
  );
}

async function renderFoodPicker() {
  const container = $('foodPickerList');
  if (!container) return;

  const query = ($('foodSearch')?.value || '').trim().toLowerCase();

  const items = selectedFoodType === 'product'
    ? await getAll(STORES.products)
    : await getAll(STORES.recipes);

  const filtered = items
    .filter(item => item.name.toLowerCase().includes(query))
    .sort((a, b) => {
      if (!!b.favorite !== !!a.favorite) return b.favorite ? 1 : -1;
      return a.name.localeCompare(b.name, 'ru');
    });

  container.innerHTML = filtered.map(item => {
    const nutrition = selectedFoodType === 'product'
      ? item.nutrition
      : item.nutritionPer100;

    return `
      <button class="list-item food-choice"
        type="button"
        data-food-id="${item.id}">
        <span>
          <strong>${escapeHTML(item.name)}</strong>
          <small>${formatNumber(nutrition.kcal)} ккал на 100 г</small>
        </span>
        <span>Выбрать</span>
      </button>
    `;
  }).join('');
}

async function chooseFood(id) {
  const food = await getFoodById(selectedFoodType, id);
  if (!food) return;

  if (selectedFoodType === 'recipe') {
    await recalculateRecipeNutrition(food);
  }

  selectedFood = {
    id: food.id,
    name: food.name,
    source: selectedFoodType,
    nutrition: selectedFoodType === 'product'
      ? { ...food.nutrition }
      : { ...food.nutritionPer100 }
  };

  setText('selectedFoodInfo', food.name);
  setValue('foodAmount', 100);
  const confirmButton = $('addFoodConfirm');
  if (confirmButton) confirmButton.disabled = false;
  updateFoodPreview();
}

function updateFoodPreview() {
  if (!selectedFood) return;

  const grams = number($('foodAmount')?.value);
  const nutrition = calculateNutrition(selectedFood.nutrition, grams);

  const preview = $('foodPreview');
  if (!preview) return;

  preview.textContent =
    `${formatNumber(nutrition.kcal)} ккал · ` +
    `Б ${formatNumber(nutrition.protein)} г · ` +
    `Ж ${formatNumber(nutrition.fat)} г · ` +
    `У ${formatNumber(nutrition.carbs)} г`;
}

function showFoodDialog(mealId) {
  selectedFood = null;
  window.activeMeal = mealId;
  const confirmButton = $('addFoodConfirm');
  if (confirmButton) confirmButton.disabled = true;
  setText('foodPreview', '');

  setText('foodModalTitle',
    `Добавить в ${MEALS.find(m => m.id === mealId)?.name || 'дневник'}`);

  setText('selectedFoodInfo', 'Сначала выбери продукт или рецепт');
  setValue('foodAmount', 100);

  if ($('foodSearch')) $('foodSearch').value = '';

  selectedFoodType = 'product';
  document.querySelectorAll('[data-food-type]').forEach(button => {
    button.classList.toggle(
      'selected',
      button.dataset.foodType === selectedFoodType
    );
  });

  renderFoodPicker();
  openDialog('foodDialog');
}

/* =========================================
   WEIGHT
========================================= */

async function renderWeight() {
  const records = await getAll(STORES.weights);
  records.sort((a, b) => b.date.localeCompare(a.date));

  const latest = records[0];

  setText('currentWeight', latest ? formatNumber(latest.weight) : '—');
  setText('weightDate', latest
    ? `Последняя запись: ${todayLabel(latest.date)}`
    : 'Добавь первую запись');
}

async function saveWeight(event) {
  event.preventDefault();

  const weight = number($('inputWeight').value);
  const date = $('weightEntryDate')?.value || currentDate;

  if (weight <= 0 || weight > 500) {
    showToast('Проверь введённый вес');
    return;
  }

  const records = await getAll(STORES.weights);
  const existing = records.find(item => item.date === date);

  await put(STORES.weights, {
    id: existing?.id || uid(),
    date,
    weight
  });

  closeDialog('weightDialog');
  await renderWeight();
  await renderStats();
  showToast('Вес сохранён');
}

/* =========================================
   STATISTICS
========================================= */

async function renderStats() {
  const weights = await getAll(STORES.weights);
  weights.sort((a, b) => a.date.localeCompare(b.date));

  const statsEnd = new Date(`${currentDate}T12:00:00`);
  const statsStart = new Date(statsEnd);
  statsStart.setDate(statsStart.getDate() - selectedStatsPeriod + 1);
  const statsStartKey = dateKey(statsStart);
  const periodWeights = weights.filter(item =>
    item.date >= statsStartKey && item.date <= currentDate
  );

  const weightChart = $('weightChart');

  if (weightChart) {
    if (!periodWeights.length) {
      weightChart.innerHTML = '<p>Пока нет записей о весе</p>';
    } else {
      const values = periodWeights.map(item => number(item.weight));
      const min = Math.min(...values);
      const max = Math.max(...values);
      const range = Math.max(max - min, 0.5);
      const width = 320;
      const height = 132;
      const padX = 12;
      const padY = 16;
      const points = periodWeights.map((item, index) => {
        const x = periodWeights.length === 1
          ? width / 2
          : padX + index * (width - padX * 2) / (periodWeights.length - 1);
        const y = height - padY - (number(item.weight) - min) / range * (height - padY * 2);
        return { x, y, item };
      });
      const polyline = points.map(point => `${point.x},${point.y}`).join(' ');
      const dots = points.map(point =>
        `<circle cx="${point.x}" cy="${point.y}" r="3.5" fill="#d9fff8" stroke="#244e53" stroke-width="1.5"><title>${escapeHTML(todayLabel(point.item.date))}: ${formatNumber(point.item.weight)} кг</title></circle>`
      ).join('');
      const first = periodWeights[0];
      const last = periodWeights[periodWeights.length - 1];
      const delta = round(number(last.weight) - number(first.weight), 1);
      const deltaLabel = delta > 0 ? `+${formatNumber(delta)}` : formatNumber(delta);
      weightChart.innerHTML = `
        <div class="chart-summary">
          <strong>${formatNumber(last.weight)} кг</strong>
          <span>${periodWeights.length > 1 ? `${deltaLabel} кг за период` : 'Первая запись'}</span>
        </div>
        <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="График изменения веса" style="display:block;width:100%;height:auto;overflow:visible">
          <line x1="${padX}" y1="${height-padY}" x2="${width-padX}" y2="${height-padY}" stroke="rgba(230,255,250,.2)" stroke-width="1" />
          <polyline points="${polyline}" fill="none" stroke="#b9fff0" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
          ${dots}
        </svg>
        <div class="chart-labels"><span>${escapeHTML(first.date)}</span><span>${escapeHTML(last.date)}</span></div>
        <div class="chart-records">
          ${[...periodWeights].reverse().map(item => `
            <div class="stat-row"><span>${todayLabel(item.date)}</span><strong>${formatNumber(item.weight)} кг</strong></div>
          `).join('')}
        </div>
      `;
    }
  }

  const diary = await getAll(STORES.diary);
  const byDate = {};

  diary.forEach(item => {
    if (!byDate[item.date]) byDate[item.date] = emptyNutrition();
    byDate[item.date] = addNutrition(byDate[item.date], item.nutrition);
  });

  const dates = Object.keys(byDate).sort();
  const periodDates = dates.filter(date =>
    date >= statsStartKey && date <= currentDate
  );

  const averages = periodDates.reduce((sum, date) =>
    addNutrition(sum, byDate[date]), emptyNutrition());

  if (periodDates.length) {
    averages.kcal = round(averages.kcal / periodDates.length);
    averages.protein = round(averages.protein / periodDates.length);
    averages.fat = round(averages.fat / periodDates.length);
    averages.carbs = round(averages.carbs / periodDates.length);
  }

  const stats = $('nutritionStats');

  if (stats) {
    stats.innerHTML = `
      <div class="stat-row"><span>Средняя калорийность</span>
        <strong>${formatNumber(averages.kcal)} ккал</strong></div>
      <div class="stat-row"><span>Белки</span>
        <strong>${formatNumber(averages.protein)} г</strong></div>
      <div class="stat-row"><span>Жиры</span>
        <strong>${formatNumber(averages.fat)} г</strong></div>
      <div class="stat-row"><span>Углеводы</span>
        <strong>${formatNumber(averages.carbs)} г</strong></div>
      <small>Среднее по ${periodDates.length} дням с записями</small>
    `;
  }

  const calorieChart = $('calorieChart');

  if (calorieChart) {
    if (!periodDates.length) {
      calorieChart.innerHTML = '<p>Пока недостаточно данных</p>';
    } else {
      const maxKcal = Math.max(1, ...periodDates.map(date => number(byDate[date].kcal)));
      calorieChart.innerHTML = periodDates.slice(-14).map(date => `
        <div class="calorie-bar-row">
          <span>${escapeHTML(new Date(`${date}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }))}</span>
          <div class="calorie-bar-track"><i style="width:${Math.max(0, Math.min(100, number(byDate[date].kcal) / maxKcal * 100))}%"></i></div>
          <strong>${formatNumber(byDate[date].kcal)}</strong>
        </div>
      `).join('');
    }
  }
}

/* =========================================
   COPY FOOD FROM ANOTHER DAY
========================================= */

async function copyPreviousDay() {
  const previous = new Date(`${currentDate}T12:00:00`);
  previous.setDate(previous.getDate() - 1);

  const sourceDate = dateKey(previous);
  const sourceItems = await diaryForDate(sourceDate);

  if (!sourceItems.length) {
    showToast('За предыдущий день нет записей');
    return;
  }

  if (!confirm('Скопировать рацион предыдущего дня?')) return;

  for (const item of sourceItems) {
    await put(STORES.diary, {
      ...item,
      id: uid(),
      date: currentDate,
      createdAt: new Date().toISOString()
    });
  }

  await renderDiary();
  showToast('Рацион скопирован');
}

/* =========================================
   EXPORT / IMPORT
========================================= */

async function exportData() {
  const data = {
    app: 'CALORIE TRACKER',
    version: 1,
    exportedAt: new Date().toISOString(),
    products: await getAll(STORES.products),
    recipes: await getAll(STORES.recipes),
    diary: await getAll(STORES.diary),
    weights: await getAll(STORES.weights),
    settings: await getAll(STORES.settings)
  };

  const blob = new Blob(
    [JSON.stringify(data, null, 2)],
    { type: 'application/json' }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = `calorie-tracker-backup-${currentDate}.json`;
  link.click();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Резервная копия создана');
}

async function importData(file) {
  if (!file) return;

  const MAX_BACKUP_SIZE = 20 * 1024 * 1024;
  const required = ['products', 'recipes', 'diary', 'weights', 'settings'];
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const hasId = item => isObject(item) && (typeof item.id === 'string' || typeof item.id === 'number');

  try {
    if (file.size > MAX_BACKUP_SIZE) {
      throw new Error('Файл резервной копии слишком большой');
    }

    const raw = await file.text();
    const data = JSON.parse(raw);

    if (!isObject(data) || data.app !== 'CALORIE TRACKER' || ![1].includes(Number(data.version))) {
      throw new Error('Неизвестный формат резервной копии');
    }

    if (!required.every(key => Array.isArray(data[key]))) {
      throw new Error('В резервной копии отсутствуют необходимые разделы');
    }

    if (!data.products.every(item => hasId(item) && typeof item.name === 'string' && isObject(item.nutrition))) {
      throw new Error('В резервной копии есть некорректные продукты');
    }
    if (!data.recipes.every(item => hasId(item) && typeof item.name === 'string' && isObject(item.nutritionPer100))) {
      throw new Error('В резервной копии есть некорректные рецепты');
    }
    if (!data.diary.every(item => hasId(item) && typeof item.date === 'string' && typeof item.meal === 'string' && isObject(item.nutrition))) {
      throw new Error('В резервной копии есть некорректные записи дневника');
    }
    if (!data.weights.every(item => hasId(item) && typeof item.date === 'string' && Number.isFinite(Number(item.weight)))) {
      throw new Error('В резервной копии есть некорректные записи веса');
    }
    if (!data.settings.every(item => isObject(item) && typeof item.key === 'string' && Object.prototype.hasOwnProperty.call(item, 'value'))) {
      throw new Error('В резервной копии есть некорректные настройки');
    }

    const totalRecords = required.reduce((sum, key) => sum + data[key].length, 0);
    if (totalRecords > 100000) throw new Error('Слишком много записей в резервной копии');

    if (!confirm(
      `В резервной копии найдено записей: ${totalRecords}. Импорт добавит их и обновит записи с совпадающими ID. Остальные данные на устройстве сохранятся. Продолжить?`
    )) return;

    await new Promise((resolve, reject) => {
      const tx = db.transaction(required, 'readwrite');
      for (const storeName of required) {
        const store = tx.objectStore(storeName);
        for (const item of data[storeName]) store.put(item);
      }
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Ошибка записи базы данных'));
      tx.onabort = () => reject(tx.error || new Error('Импорт отменён базой данных'));
    });

    await initializeApp();
    showToast('Данные восстановлены');
  } catch (error) {
    console.error('Ошибка импорта резервной копии:', error);
    showToast(error.message || 'Не удалось прочитать резервную копию');
  }
}

/* =========================================
   NAVIGATION
========================================= */

function showPage(pageId) {
  document.querySelectorAll('.page').forEach(page => {
    page.classList.toggle('active', page.id === pageId);
  });

  document.querySelectorAll('[data-page]').forEach(button => {
    button.classList.toggle('active', button.dataset.page === pageId);
  });

  if (pageId === 'productsPage') renderProducts();
  if (pageId === 'recipesPage') renderRecipes();
  if (pageId === 'statsPage') renderStats();
}

/* =========================================
   EVENT LISTENERS
========================================= */

function bindEvents() {
  $('editGoalsBtn')?.addEventListener('click', () => {
    updateGoalsUI();
    openDialog('goalsDialog');
  });

  $('goalsForm')?.addEventListener('submit', async event => {
    event.preventDefault();

    goals.kcal = number($('inputGoalKcal').value);
    goals.protein = number($('inputGoalProtein').value);
    goals.fat = number($('inputGoalFat').value);
    goals.carbs = number($('inputGoalCarbs').value);

    await saveGoals();
    closeDialog('goalsDialog');
  });

  $('settingsBtn')?.addEventListener('click', () =>
    openDialog('settingsDialog')
  );

  $('createProductBtn')?.addEventListener('click', () => {
    editingProductId = null;
    setText('productModalTitle', 'Новый продукт');
    $('productForm')?.reset();
    openDialog('productDialog');
  });

  $('productForm')?.addEventListener('submit', saveProductFromForm);
  $('productSearch')?.addEventListener('input', renderProducts);

  $('allProductsBtn')?.addEventListener('click', () => {
    productsFilter = 'all';
    $('allProductsBtn')?.classList.add('active');
    $('favProductsBtn')?.classList.remove('active');
    renderProducts();
  });

  $('favProductsBtn')?.addEventListener('click', () => {
    productsFilter = 'fav';
    $('favProductsBtn')?.classList.add('active');
    $('allProductsBtn')?.classList.remove('active');
    renderProducts();
  });

  $('createRecipeBtn')?.addEventListener('click', async () => {
    editingRecipeId = null;
    const recipeTitle = $('recipeDialog')?.querySelector('.modal-heading h2');
    if (recipeTitle) recipeTitle.textContent = 'Новый рецепт';
    $('recipeForm')?.reset();
    $('recipeIngredients').innerHTML = '';
    await createIngredientRow();
    openDialog('recipeDialog');
  });

  $('recipeForm')?.addEventListener('submit', saveRecipeFromForm);
  $('addIngredientBtn')?.addEventListener('click', () => createIngredientRow());
  $('inputCookedWeight')?.addEventListener('input', updateRecipePreview);
  $('recipeSearch')?.addEventListener('input', renderRecipes);

  $('allRecipesBtn')?.addEventListener('click', () => {
    recipesFilter = 'all';
    $('allRecipesBtn')?.classList.add('active');
    $('favRecipesBtn')?.classList.remove('active');
    renderRecipes();
  });

  $('favRecipesBtn')?.addEventListener('click', () => {
    recipesFilter = 'fav';
    $('favRecipesBtn')?.classList.add('active');
    $('allRecipesBtn')?.classList.remove('active');
    renderRecipes();
  });

  $('sumIngredientsBtn')?.addEventListener('click', () => {
    const rows = [...$('recipeIngredients').querySelectorAll('.recipe-ingredient-row')];
    let totalGrams = 0;
    rows.forEach(row => {
      totalGrams += number(row.querySelector('.ingredient-grams').value);
    });
    if (totalGrams <= 0) {
      showToast('Добавь ингредиенты с весом');
      return;
    }
    setValue('inputCookedWeight', round(totalGrams, 1));
    updateRecipePreview();
  });

  $('addWeightBtn')?.addEventListener('click', () => {
    $('weightForm')?.reset();
    setValue('weightEntryDate', currentDate);
    openDialog('weightDialog');
  });

  $('weightForm')?.addEventListener('submit', saveWeight);

  document.querySelectorAll('[data-period]').forEach(button => {
    button.addEventListener('click', () => {
      selectedStatsPeriod = Number(button.dataset.period) || 7;
      document.querySelectorAll('[data-period]').forEach(item => {
        item.classList.toggle('selected', item === button);
      });
      renderStats();
    });
  });

  $('foodSearch')?.addEventListener('input', renderFoodPicker);
  $('foodAmount')?.addEventListener('input', updateFoodPreview);

  $('addFoodConfirm')?.addEventListener('click', async () => {
    if (!selectedFood) {
      showToast('Сначала выбери продукт или рецепт');
      return;
    }

    const grams = number($('foodAmount').value);

    if (grams <= 0) {
      showToast('Укажи вес в граммах');
      return;
    }

    await addDiaryEntry(selectedFood, grams, window.activeMeal);
    closeDialog('foodDialog');
  });

  $('quickProductBtn')?.addEventListener('click', () => {
    closeDialog('foodDialog');
    editingProductId = null;
    setText('productModalTitle', 'Новый продукт');
    $('productForm')?.reset();
    openDialog('productDialog');
  });

  $('exportBtn')?.addEventListener('click', exportData);

  $('importBtn')?.addEventListener('click', () =>
    $('importFile')?.click()
  );

  $('importFile')?.addEventListener('change', event => {
    importData(event.target.files?.[0]);
    event.target.value = '';
  });

  $('prevDate')?.addEventListener('click', () => changeDate(-1));
  $('nextDate')?.addEventListener('click', () => changeDate(1));

  $('todayBtn')?.addEventListener('click', () => {
    currentDate = dateKey(new Date());
    renderDiary();
  });

  $('diaryDate')?.addEventListener('change', event => {
    if (!event.target.value) return;
    currentDate = event.target.value;
    renderDiary();
  });

  $('copyPreviousDayBtn')?.addEventListener('click', copyPreviousDay);

  document.querySelectorAll('[data-page]').forEach(button => {
    button.addEventListener('click', () =>
      showPage(button.dataset.page)
    );
  });

  document.addEventListener('click', async event => {
    const target = event.target.closest('button');
    if (!target) return;

    if (target.dataset.addMeal) {
      showFoodDialog(target.dataset.addMeal);
    }

    if (target.dataset.mealGoal) {
      showMealGoalDialog(target.dataset.mealGoal);
    }

    if (target.dataset.foodType) {
      selectedFoodType = target.dataset.foodType;
      document.querySelectorAll('[data-food-type]').forEach(button => {
        button.classList.toggle(
          'selected',
          button.dataset.foodType === selectedFoodType
        );
      });

      selectedFood = null;
      const confirmButton = $('addFoodConfirm');
      if (confirmButton) confirmButton.disabled = true;
      setText('selectedFoodInfo', 'Выбери продукт или рецепт');
      setText('foodPreview', '');
      renderFoodPicker();
    }

    if (target.dataset.foodId) {
      chooseFood(target.dataset.foodId);
    }

    if (target.dataset.pickProduct) {
      selectedFoodType = 'product';
      showFoodDialog(window.activeMeal || 'breakfast');
      setTimeout(() => chooseFood(target.dataset.pickProduct), 100);
    }

    if (target.dataset.pickRecipe) {
      selectedFoodType = 'recipe';
      showFoodDialog(window.activeMeal || 'breakfast');
      setTimeout(() => chooseFood(target.dataset.pickRecipe), 100);
    }

    if (target.dataset.editProduct) {
      editProduct(target.dataset.editProduct);
    }

    if (target.dataset.favouriteProduct) {
      toggleFavorite(target.dataset.favouriteProduct);
    }

    if (target.dataset.deleteProduct) {
      deleteProduct(target.dataset.deleteProduct);
    }

    if (target.dataset.editRecipe) {
      editRecipe(target.dataset.editRecipe);
    }

    if (target.dataset.favouriteRecipe) {
      toggleFavoriteRecipe(target.dataset.favouriteRecipe);
    }

    if (target.dataset.deleteRecipe) {
      deleteRecipe(target.dataset.deleteRecipe);
    }

    if (target.dataset.id && target.classList.contains('delete-diary-item')) {
      deleteDiaryEntry(target.dataset.id);
    }

    if (target.hasAttribute('data-close-meal-goal')) {
      closeDialog('mealGoalDialog');
    }

    if (target.hasAttribute('data-close')) {
      const dialog = target.closest('dialog');
      if (dialog?.open) dialog.close();
    }
  });

  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
  });
}

function changeDate(offset) {
  const date = new Date(`${currentDate}T12:00:00`);
  date.setDate(date.getDate() + offset);
  currentDate = dateKey(date);
  renderDiary();
}

/* =========================================
   INITIALIZATION
========================================= */

async function initializeApp() {
  await loadGoals();

  await Promise.all([
    renderDiary(),
    renderProducts(),
    renderRecipes(),
    renderWeight(),
    renderStats()
  ]);
}

async function startApp() {
  try {
    db = await openDatabase();
    bindEvents();
    await initializeApp();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./service-worker.js')
        .catch(error => console.warn('Service worker:', error));
    }

    console.info('CALORIE TRACKER started');
  } catch (error) {
    console.error('CALORIE TRACKER error:', error);
    showToast('Не удалось открыть базу данных');
  }
}

document.addEventListener('DOMContentLoaded', startApp);