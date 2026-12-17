/* CALORIE TRACKER — local-first foundation, IndexedDB schema v1 */
(() => {
  "use strict";
  const DB_NAME = "calorie-tracker-db";
  const DB_VERSION = 1;
  let db;
  let productMode = "per100";
  let editingProduct = null;
  let editingRecipe = null;
  let activeTab = "products";
  let toastTimer;

  const $ = (id) => document.getElementById(id);
  const number = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
  const round = (v, d=1) => Number((number(v)).toFixed(d));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("products")) {
          const s = d.createObjectStore("products", {keyPath:"id"});
          s.createIndex("name", "name", {unique:false});
        }
        if (!d.objectStoreNames.contains("recipes")) {
          const s = d.createObjectStore("recipes", {keyPath:"id"});
          s.createIndex("name", "name", {unique:false});
        }
        if (!d.objectStoreNames.contains("diary")) d.createObjectStore("diary", {keyPath:"id"});
        if (!d.objectStoreNames.contains("weights")) d.createObjectStore("weights", {keyPath:"id"});
        if (!d.objectStoreNames.contains("settings")) d.createObjectStore("settings", {keyPath:"key"});
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function store(name, mode="readonly") { return db.transaction(name, mode).objectStore(name); }
  function all(name) {
    return new Promise((resolve,reject) => { const r=store(name).getAll(); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
  }
  function get(name,id) {
    return new Promise((resolve,reject) => { const r=store(name).get(id); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
  }
  function put(name,value) {
    return new Promise((resolve,reject) => { const tx=db.transaction(name,"readwrite"); tx.objectStore(name).put(value); tx.oncomplete=()=>resolve(value); tx.onerror=()=>reject(tx.error); });
  }
  function del(name,id) {
    return new Promise((resolve,reject) => { const tx=db.transaction(name,"readwrite"); tx.objectStore(name).delete(id); tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error); });
  }
  function toast(message) {
    const el=$("toast"); el.textContent=message; el.classList.add("show");
    clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove("show"),2400);
  }
  function nutritionFromInput(values, mode, mass) {
    const factor = mode === "actual" ? 100 / mass : 1;
    return {kcal:round(values.kcal*factor,4), protein:round(values.protein*factor,4), fat:round(values.fat*factor,4), carbs:round(values.carbs*factor,4)};
  }
  function scaleNutrition(n, grams) {
    const f=grams/100;
    return {kcal:n.kcal*f,protein:n.protein*f,fat:n.fat*f,carbs:n.carbs*f};
  }
  function sumNutrition(items) {
    return items.reduce((a,x)=>({kcal:a.kcal+x.kcal,protein:a.protein+x.protein,fat:a.fat+x.fat,carbs:a.carbs+x.carbs}),{kcal:0,protein:0,fat:0,carbs:0});
  }
  async function recipeNutrition(recipe) {
    const products=await all("products");
    const byId=new Map(products.map(p=>[p.id,p]));
    let totals={kcal:0,protein:0,fat:0,carbs:0}, ingredientWeight=0;
    for(const ing of recipe.ingredients||[]) {
      const p=byId.get(ing.productId); if(!p) continue;
      const n=scaleNutrition(p.per100,number(ing.grams));
      totals.kcal+=n.kcal; totals.protein+=n.protein; totals.fat+=n.fat; totals.carbs+=n.carbs;
      ingredientWeight+=number(ing.grams);
    }
    const finalWeight=number(recipe.cookedWeight)>0?number(recipe.cookedWeight):ingredientWeight;
    const per100=finalWeight>0?{kcal:totals.kcal*100/finalWeight,protein:totals.protein*100/finalWeight,fat:totals.fat*100/finalWeight,carbs:totals.carbs*100/finalWeight}:{kcal:0,protein:0,fat:0,carbs:0};
    return {totals,ingredientWeight,finalWeight,per100};
  }
  function macrosMarkup(n) {
    return `<div class="detail-macros"><div><small>Ккал</small><b>${round(n.kcal,1)}</b></div><div><small>Белки</small><b>${round(n.protein,1)} г</b></div><div><small>Жиры</small><b>${round(n.fat,1)} г</b></div><div><small>Углеводы</small><b>${round(n.carbs,1)} г</b></div></div>`;
  }

  async function renderProducts() {
    const list=$("productList"), q=$("productSearch").value.trim().toLocaleLowerCase("ru");
    const products=(await all("products")).sort((a,b)=>a.name.localeCompare(b.name,"ru")).filter(p=>p.name.toLocaleLowerCase("ru").includes(q));
    $("productCount").textContent=(await all("products")).length;
    list.innerHTML=products.map(p=>`<article class="food-card" data-product="${p.id}">
      <div class="food-icon">◈</div><div class="food-info"><b>${esc(p.name)}</b><small>Б ${round(p.per100.protein,1)} · Ж ${round(p.per100.fat,1)} · У ${round(p.per100.carbs,1)} г / 100 г</small></div>
      <div class="food-kcal"><b>${round(p.per100.kcal,1)}</b><small>ккал / 100 г</small></div>
      <button class="star ${p.favorite?"on":""}" data-favorite-product="${p.id}" title="Избранное">★</button></article>`).join("");
    $("productEmpty").classList.toggle("show",products.length===0);
    $("productEmpty").querySelector("h3").textContent=q?"Ничего не найдено":"Твоя база начинается здесь";
    $("productEmpty").querySelector("p").textContent=q?"Попробуй изменить поисковый запрос.":"Добавь первый продукт — укажи калории и БЖУ, и он останется в твоей библиотеке.";
    $("emptyAddProduct").style.display=q?"none":"";
  }
  async function renderRecipes() {
    const list=$("recipeList"), q=$("recipeSearch").value.trim().toLocaleLowerCase("ru");
    const recipes=(await all("recipes")).sort((a,b)=>a.name.localeCompare(b.name,"ru")).filter(r=>r.name.toLocaleLowerCase("ru").includes(q));
    $("recipeCount").textContent=(await all("recipes")).length;
    const rows=[];
    for(const r of recipes){const n=await recipeNutrition(r);rows.push(`<article class="food-card" data-recipe="${r.id}">
      <div class="food-icon">♨</div><div class="food-info"><b>${esc(r.name)}</b><small>${(r.ingredients||[]).length} ингредиентов · Б ${round(n.per100.protein,1)} · Ж ${round(n.per100.fat,1)} · У ${round(n.per100.carbs,1)} г / 100 г</small></div>
      <div class="food-kcal"><b>${round(n.per100.kcal,1)}</b><small>ккал / 100 г</small></div>
      <button class="star ${r.favorite?"on":""}" data-favorite-recipe="${r.id}" title="Избранное">★</button></article>`);}
    list.innerHTML=rows.join("");
    $("recipeEmpty").classList.toggle("show",recipes.length===0);
    $("recipeEmpty").querySelector("h3").textContent=q?"Ничего не найдено":"Пока нет рецептов";
    $("recipeEmpty").querySelector("p").textContent=q?"Попробуй изменить поисковый запрос.":"Собери блюдо из продуктов своей базы. Мы автоматически рассчитаем его калорийность и БЖУ.";
    $("emptyAddRecipe").style.display=q?"none":"";
  }
  async function render(){await renderProducts();await renderRecipes();}

  function openProduct(product=null) {
    editingProduct=product; productMode="per100";
    $("productForm").reset(); $("productId").value=product?.id||"";
    $("productDialogTitle").textContent=product?"Изменить продукт":"Новый продукт";
    $("productName").value=product?.name||"";
    $("productKcal").value=product?product.per100.kcal:"";
    $("productProtein").value=product?product.per100.protein:"";
    $("productFat").value=product?product.per100.fat:"";
    $("productCarbs").value=product?product.per100.carbs:"";
    $("actualMass").value=100; setProductMode("per100");
    $("productDialog").showModal();
  }
  function setProductMode(mode) {
    productMode=mode;
    document.querySelectorAll("[data-mode]").forEach(b=>b.classList.toggle("selected",b.dataset.mode===mode));
    $("actualMassWrap").classList.toggle("hidden",mode!=="actual");
  }
  $("productForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const name=$("productName").value.trim();
    const vals={kcal:number($("productKcal").value),protein:number($("productProtein").value),fat:number($("productFat").value),carbs:number($("productCarbs").value)};
    const mass=productMode==="actual"?number($("actualMass").value):100;
    if(!name||Object.values(vals).some(v=>v<0)||mass<=0){toast("Проверь название, показатели и массу.");return;}
    const old=editingProduct;
    const product={id:old?.id||uid(),name,per100:nutritionFromInput(vals,productMode,mass),favorite:old?.favorite||false,createdAt:old?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
    await put("products",product); $("productDialog").close(); await render(); toast("Продукт сохранён");
  });

  function ingredientRow(selectedId="",grams=100) {
    const row=document.createElement("div");row.className="ingredient-row";
    row.innerHTML=`<select aria-label="Продукт"><option value="">Выбери продукт</option></select><input type="number" min="0.01" step="any" value="${grams}" aria-label="Граммы"><button type="button" class="remove-ingredient" title="Удалить ингредиент">×</button>`;
    const select=row.querySelector("select");
    all("products").then(products=>{
      products.sort((a,b)=>a.name.localeCompare(b.name,"ru")).forEach(p=>{const o=document.createElement("option");o.value=p.id;o.textContent=p.name;select.append(o);});
      select.value=selectedId;
      updateRecipePreview();
    });
    row.querySelectorAll("select,input").forEach(el=>el.addEventListener("input",updateRecipePreview));
    row.querySelector(".remove-ingredient").addEventListener("click",()=>{row.remove();updateRecipePreview();});
    return row;
  }
  async function updateRecipePreview() {
    const products=await all("products"),byId=new Map(products.map(p=>[p.id,p]));
    let total={kcal:0,protein:0,fat:0,carbs:0},weight=0;
    document.querySelectorAll(".ingredient-row").forEach(row=>{
      const p=byId.get(row.querySelector("select").value),g=number(row.querySelector("input").value);
      if(!p||g<=0)return;const n=scaleNutrition(p.per100,g);
      total.kcal+=n.kcal;total.protein+=n.protein;total.fat+=n.fat;total.carbs+=n.carbs;weight+=g;
    });
    const cooked=number($("cookedWeight").value)||weight, factor=cooked>0?100/cooked:0;
    $("ingredientWeight").textContent=`${round(weight,1)} г`;
    $("recipeTotalKcal").textContent=`${round(total.kcal,1)} ккал`;
    $("previewKcal").textContent=round(total.kcal*factor,1);
    $("previewProtein").textContent=`${round(total.protein*factor,1)} г`;
    $("previewFat").textContent=`${round(total.fat*factor,1)} г`;
    $("previewCarbs").textContent=`${round(total.carbs*factor,1)} г`;
  }
  async function openRecipe(recipe=null) {
    editingRecipe=recipe;$("recipeForm").reset();$("recipeId").value=recipe?.id||"";
    $("recipeDialogTitle").textContent=recipe?"Изменить рецепт":"Новый рецепт";
    $("recipeName").value=recipe?.name||"";$("cookedWeight").value=recipe?.cookedWeight||"";
    $("ingredientRows").innerHTML="";
    if(recipe?.ingredients?.length){for(const i of recipe.ingredients)$("ingredientRows").append(ingredientRow(i.productId,i.grams));}
    else $("ingredientRows").append(ingredientRow());
    $("recipeDialog").showModal();setTimeout(updateRecipePreview,30);
  }
  $("recipeForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const name=$("recipeName").value.trim(),ingredients=[];
    document.querySelectorAll(".ingredient-row").forEach(row=>{
      const productId=row.querySelector("select").value,grams=number(row.querySelector("input").value);
      if(productId&&grams>0)ingredients.push({productId,grams});
    });
    if(!name){toast("Укажи название рецепта.");return;}
    if(!ingredients.length){toast("Добавь хотя бы один ингредиент из своей базы.");return;}
    const products=await all("products"),ids=new Set(products.map(p=>p.id));
    if(ingredients.some(i=>!ids.has(i.productId))){toast("Один из продуктов больше не существует.");return;}
    const cookedWeight=number($("cookedWeight").value);
    if(cookedWeight<0){toast("Проверь итоговый вес.");return;}
    const old=editingRecipe;
    const recipe={id:old?.id||uid(),name,ingredients,cookedWeight,favorite:old?.favorite||false,createdAt:old?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
    await put("recipes",recipe);$("recipeDialog").close();await render();toast("Рецепт сохранён");
  });

  async function showProduct(id) {
    const p=await get("products",id);if(!p)return;
    $("detailContent").innerHTML=`<div class="modal-head"><div><p class="eyebrow">ПРОДУКТ · НА 100 Г</p><h2>${esc(p.name)}</h2></div><button class="close-btn" data-detail-close>×</button></div>${macrosMarkup(p.per100)}<div class="detail-actions"><button class="secondary-btn" id="editDetail">Изменить</button><button class="secondary-btn" id="deleteDetail">Удалить</button></div>`;
    $("detailDialog").showModal();$("detailContent").querySelector("[data-detail-close]").onclick=()=>$("detailDialog").close();
    $("editDetail").onclick=()=>{$("detailDialog").close();openProduct(p);};
    $("deleteDetail").onclick=async()=>{if(confirm(`Удалить продукт «${p.name}»? Он также будет недоступен в составе рецептов.`)){await del("products",id);$("detailDialog").close();await render();toast("Продукт удалён");}};
  }
  async function showRecipe(id) {
    const r=await get("recipes",id);if(!r)return;const n=await recipeNutrition(r),products=await all("products"),byId=new Map(products.map(p=>[p.id,p]));
    const ing=r.ingredients.map(i=>`<div class="food-card"><div class="food-info"><b>${esc(byId.get(i.productId)?.name||"Удалённый продукт")}</b><small>${round(i.grams,1)} г</small></div></div>`).join("");
    $("detailContent").innerHTML=`<div class="modal-head"><div><p class="eyebrow">РЕЦЕПТ · НА 100 Г</p><h2>${esc(r.name)}</h2></div><button class="close-btn" data-detail-close>×</button></div>${macrosMarkup(n.per100)}<p class="hint">Общий вес ингредиентов: ${round(n.ingredientWeight,1)} г · Расчётный вес блюда: ${round(n.finalWeight,1)} г</p><b style="font-size:12px">Состав</b><div style="display:grid;gap:6px;margin-top:8px">${ing}</div><div class="detail-actions"><button class="secondary-btn" id="editDetail">Изменить</button><button class="secondary-btn" id="deleteDetail">Удалить</button></div>`;
    $("detailDialog").showModal();$("detailContent").querySelector("[data-detail-close]").onclick=()=>$("detailDialog").close();
    $("editDetail").onclick=()=>{$("detailDialog").close();openRecipe(r);};
    $("deleteDetail").onclick=async()=>{if(confirm(`Удалить рецепт «${r.name}»?`)){await del("recipes",id);$("detailDialog").close();await render();toast("Рецепт удалён");}};
  }

  document.querySelectorAll("[data-tab]").forEach(b=>b.addEventListener("click",()=>{activeTab=b.dataset.tab;document.querySelectorAll("[data-tab]").forEach(x=>x.classList.toggle("active",x===b));$("productsPanel").classList.toggle("hidden",activeTab!=="products");$("recipesPanel").classList.toggle("hidden",activeTab!=="recipes");}));
  $("addProductBtn").onclick=$("emptyAddProduct").onclick=()=>openProduct();
  $("addRecipeBtn").onclick=$("emptyAddRecipe").onclick=()=>openRecipe();
  $("addIngredientBtn").onclick=async()=>{if(!(await all("products")).length){toast("Сначала добавь продукты в свою базу.");return;}$("ingredientRows").append(ingredientRow());};
  document.querySelectorAll("[data-mode]").forEach(b=>b.addEventListener("click",()=>setProductMode(b.dataset.mode)));
  $("cookedWeight").addEventListener("input",updateRecipePreview);
  $("productSearch").addEventListener("input",renderProducts);$("recipeSearch").addEventListener("input",renderRecipes);
  document.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>b.closest("dialog").close()));
  document.addEventListener("click",async e=>{
    const pc=e.target.closest("[data-product]"),rc=e.target.closest("[data-recipe]");
    if(e.target.closest("[data-favorite-product]")){e.stopPropagation();const id=e.target.closest("[data-favorite-product]").dataset.favoriteProduct,p=await get("products",id);p.favorite=!p.favorite;await put("products",p);await renderProducts();return;}
    if(e.target.closest("[data-favorite-recipe]")){e.stopPropagation();const id=e.target.closest("[data-favorite-recipe]").dataset.favoriteRecipe,r=await get("recipes",id);r.favorite=!r.favorite;await put("recipes",r);await renderRecipes();return;}
    if(pc&&!e.target.closest("button"))showProduct(pc.dataset.product);
    if(rc&&!e.target.closest("button"))showRecipe(rc.dataset.recipe);
  });
  $("backupBtn").onclick=async()=>{
    const backup={format:"calorie-tracker-backup",version:1,exportedAt:new Date().toISOString(),products:await all("products"),recipes:await all("recipes"),diary:await all("diary"),weights:await all("weights"),settings:await all("settings")};
    const blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download=`calorie-tracker-backup-${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(url);toast("Резервная копия подготовлена");
  };
  $("restoreBtn").onclick=()=>$("restoreFile").click();
  $("restoreFile").onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    try{
      const data=JSON.parse(await file.text());
      if(data.format!=="calorie-tracker-backup"||!Array.isArray(data.products)||!Array.isArray(data.recipes))throw new Error("Неверный формат резервной копии");
      if(!confirm("Импорт заменит текущую базу продуктов, рецептов, дневника и веса. Продолжить?"))return;
      const tx=db.transaction(["products","recipes","diary","weights","settings"],"readwrite");
      for(const name of ["products","recipes","diary","weights","settings"]){const s=tx.objectStore(name);s.clear();(data[name]||[]).forEach(item=>s.put(item));}
      tx.oncomplete=async()=>{await render();toast("База успешно восстановлена");};
      tx.onerror=()=>toast("Не удалось импортировать базу");
    }catch(err){alert("Не удалось прочитать резервную копию: "+err.message);}
    finally{e.target.value="";}
  };

  (async()=>{try{db=await openDB();await render();}catch(err){console.error(err);alert("Не удалось открыть локальную базу. Проверь, что браузер поддерживает IndexedDB и сайт открыт через HTTPS.");}})();
})();