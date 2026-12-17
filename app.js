/* CALORIE TRACKER — local-first foundation, IndexedDB schema v1 */
(() => {
  "use strict";
  const DB_NAME = "calorie-tracker-db";
  const DB_VERSION = 1;
  let db;
  let productMode = "per100";
  let editingProduct = null;
  let editingRecipe = null;
  let activeTab = "diary";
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
  async function render(){await renderProducts();await renderRecipes();await renderDiary();}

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
    const normalized=nutritionFromInput(vals,productMode,mass);
    const macroMass=normalized.protein+normalized.fat+normalized.carbs;
    const expectedKcal=normalized.protein*4+normalized.fat*9+normalized.carbs*4;
    const energyGap=Math.abs(normalized.kcal-expectedKcal);
    if(macroMass>100.5 && !confirm(`Проверь значения: сумма БЖУ составляет ${round(macroMass,1)} г на 100 г продукта. Это возможно только при ошибке ввода. Всё равно сохранить?`))return;
    if(expectedKcal>20 && energyGap>Math.max(35,expectedKcal*0.35) && !confirm(`Калории не очень согласуются с БЖУ. По указанным БЖУ получается примерно ${round(expectedKcal,0)} ккал, а введено ${round(normalized.kcal,0)} ккал. Всё равно сохранить?`))return;
    const old=editingProduct;
    const product={id:old?.id||uid(),name,per100:normalized,favorite:old?.favorite||false,createdAt:old?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
    try { await put("products",product); } catch(err) { console.error(err); toast("Не удалось сохранить продукт. Проверь свободное место в браузере."); return; }
    $("productDialog").close(); await render();
    if(creatingProductFromFood){
      creatingProductFromFood=false;foodSource="products";selectedFood=product;
      document.querySelectorAll("[data-food-source]").forEach(b=>b.classList.toggle("selected",b.dataset.foodSource==="products"));
      await renderFoodChoices();$("foodSearch").value=product.name;await renderFoodChoices();
      toast("Продукт создан — укажи граммы");
    } else toast("Продукт сохранён");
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


  const MEALS=[{id:"breakfast",name:"Завтрак",emoji:"☀️"},{id:"lunch",name:"Обед",emoji:"🥗"},{id:"dinner",name:"Ужин",emoji:"🌙"},{id:"snack",name:"Перекусы",emoji:"🍓"}];
  let selectedMeal="breakfast", foodSource="products", selectedFood=null, creatingProductFromFood=false;
  const localDate=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;};
  async function setting(key, fallback=null){const x=await get("settings",key);return x?x.value:fallback;}
  async function saveSetting(key,value){await put("settings",{key,value});}
  async function currentNutrition(entry){
    if(entry.itemType==="product"){const p=await get("products",entry.itemId);return p?scaleNutrition(p.per100,entry.grams):null;}
    const r=await get("recipes",entry.itemId);if(!r)return null;
    const n=await recipeNutrition(r);return scaleNutrition(n.per100,entry.grams);
  }
  async function renderDiary(){
    if(!$("diaryDate"))return;
    const date=$("diaryDate").value||localDate(),targets=await setting("dailyTargets",{kcal:0,protein:0,fat:0,carbs:0});
    $("targetKcalLabel").textContent=number(targets.kcal)>0?round(targets.kcal,0).toLocaleString("ru-RU"):"Не задано";
    $("targetMacrosLabel").textContent=`Б ${round(targets.protein,1)} г　 Ж ${round(targets.fat,1)} г　 У ${round(targets.carbs,1)} г`;
    const entries=(await all("diary")).filter(x=>x.date===date);
    const enriched=[];
    for(const entry of entries){const n=await currentNutrition(entry);if(n)enriched.push({entry,n});}
    const total=sumNutrition(enriched.map(x=>x.n));
    $("dayKcal").textContent=round(total.kcal,0).toLocaleString("ru-RU");
    $("dayKcalTarget").textContent=`/ ${number(targets.kcal)>0?round(targets.kcal,0):"—"} ккал`;
    const kcalPct=number(targets.kcal)>0?Math.min(100,total.kcal/targets.kcal*100):0;
    $("dayKcalBar").style.width=`${kcalPct}%`;
    $("dayRemaining").textContent=number(targets.kcal)>0?(targets.kcal-total.kcal>=0?`Осталось ${round(targets.kcal-total.kcal,0)} ккал`:`Превышение ${round(total.kcal-targets.kcal,0)} ккал`):"Укажи свою норму калорий";
    $("dayMacroProgress").innerHTML=[["Белки",total.protein,targets.protein],["Жиры",total.fat,targets.fat],["Углеводы",total.carbs,targets.carbs]].map(([label,val,target])=>`<div class="macro-box"><small>${label}</small><b>${round(val,1)} / ${number(target)>0?round(target,1):"—"} г</b><div class="macro-mini"><i style="width:${number(target)>0?Math.min(100,val/target*100):0}%"></i></div></div>`).join("");
    const mealHtml=[];
    for(const meal of MEALS){
      const rows=enriched.filter(x=>x.entry.meal===meal.id);
      const n=sumNutrition(rows.map(x=>x.n));
      const mt=await setting("mealTargets_"+meal.id,{kcal:0,protein:0,fat:0,carbs:0});
      const pct=number(mt.kcal)>0?Math.max(0,Math.min(100,n.kcal/mt.kcal*100)):0;
      const foods=[];
      for(const row of rows){
        const obj=row.entry.itemType==="product"?await get("products",row.entry.itemId):await get("recipes",row.entry.itemId);
        foods.push(`<div class="meal-food-row"><span>${esc(obj?.name||"Удалённая запись")} · ${round(row.entry.grams,1)} г · ${round(row.n.kcal,1)} ккал</span><button data-remove-diary="${row.entry.id}" title="Удалить">×</button></div>`);
      }
      mealHtml.push(`<article class="meal-card"><div class="meal-top"><div class="meal-name"><span class="meal-emoji">${meal.emoji}</span><h3>${meal.name}</h3></div><div class="meal-consumed"><b>${round(n.kcal,0)}</b> / ${number(mt.kcal)>0?round(mt.kcal,0):"—"} ккал</div></div><div class="meal-targets">Б ${round(n.protein,1)} / ${number(mt.protein)>0?round(mt.protein,1):"—"} г　 Ж ${round(n.fat,1)} / ${number(mt.fat)>0?round(mt.fat,1):"—"} г　 У ${round(n.carbs,1)} / ${number(mt.carbs)>0?round(mt.carbs,1):"—"} г</div><div class="meal-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${pct}%;"></i></div><div class="meal-foods">${foods.join("")||'<span class="hint">Пока ничего не добавлено</span>'}</div><div class="meal-bottom"><button class="text-btn edit-meal-targets" data-meal-target="${meal.id}">Настроить норму</button><button class="add-meal-btn" data-add-meal="${meal.id}">Добавить еду</button></div></article>`);
    }
    $("mealList").innerHTML=mealHtml.join("");
    const weights=(await all("weights")).sort((a,b)=>b.date.localeCompare(a.date));
    $("weightValue").textContent=weights.length?round(weights[0].kg,1).toLocaleString("ru-RU"):"—";
    $("weightLatest").textContent=weights.length?`Последняя запись · ${weights[0].date}`:"Добавь первую запись";
  }
  function openTargets(){
    setting("dailyTargets",{kcal:0,protein:0,fat:0,carbs:0}).then(t=>{
      $("targetKcal").value=t.kcal||"";$("targetProtein").value=t.protein||"";$("targetFat").value=t.fat||"";$("targetCarbs").value=t.carbs||"";
      $("targetsDialog").showModal();
    });
  }
  $("editTargetsBtn").onclick=openTargets;
  $("targetsForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const t={kcal:number($("targetKcal").value),protein:number($("targetProtein").value),fat:number($("targetFat").value),carbs:number($("targetCarbs").value)};
    if(Object.values(t).some(v=>v<0)){toast("Значения не могут быть отрицательными.");return;}
    await saveSetting("dailyTargets",t);$("targetsDialog").close();await renderDiary();toast("Суточные нормы сохранены");
  });
  let editingMealTarget="breakfast";
  $("mealTargetsForm").addEventListener("submit",async e=>{
    e.preventDefault();const t={kcal:number($("mealTargetKcal").value),protein:number($("mealTargetProtein").value),fat:number($("mealTargetFat").value),carbs:number($("mealTargetCarbs").value)};
    await saveSetting("mealTargets_"+editingMealTarget,t);$("mealTargetsDialog").close();await renderDiary();toast("Норма приёма пищи сохранена");
  });
  async function openMealTargets(mealId){
    editingMealTarget=mealId;const m=MEALS.find(x=>x.id===mealId),t=await setting("mealTargets_"+mealId,{kcal:0,protein:0,fat:0,carbs:0});
    $("mealTargetsTitle").textContent=`Норма: ${m.name}`;$("mealTargetKcal").value=t.kcal||"";$("mealTargetProtein").value=t.protein||"";$("mealTargetFat").value=t.fat||"";$("mealTargetCarbs").value=t.carbs||"";
    $("mealTargetsDialog").showModal();
  }
  async function renderFoodChoices(){
    const q=$("foodSearch").value.trim().toLocaleLowerCase("ru"),items=foodSource==="products"?await all("products"):await all("recipes");
    const filtered=items.filter(x=>x.name.toLocaleLowerCase("ru").includes(q)).sort((a,b)=>a.name.localeCompare(b.name,"ru"));
    $("foodChoices").innerHTML=filtered.map(x=>`<button class="food-choice ${selectedFood?.id===x.id?"selected":""}" data-choice-id="${x.id}">${esc(x.name)}<small>${foodSource==="products"?"Продукт":"Рецепт"}</small></button>`).join("")||'<div class="food-choice-empty">Ничего не найдено. Можно создать продукт прямо здесь.</div>';
    updateFoodPreview();
  }
  async function updateFoodPreview(){
    const box=$("foodNutritionPreview");if(!selectedFood){box.innerHTML="";$("foodSelected").textContent="Выбери продукт или рецепт";$("confirmAddFood").disabled=true;return;}
    const grams=number($("foodGrams").value);
    let per100;
    if(foodSource==="products"){const p=await get("products",selectedFood.id);per100=p?.per100;}
    else{const r=await get("recipes",selectedFood.id);per100=r?(await recipeNutrition(r)).per100:null;}
    if(!per100){selectedFood=null;box.innerHTML="";$("confirmAddFood").disabled=true;return;}
    const n=scaleNutrition(per100,grams);
    $("foodSelected").textContent=selectedFood.name;
    box.innerHTML=[["Ккал",n.kcal],["Белки",n.protein],["Жиры",n.fat],["Углеводы",n.carbs]].map(([k,v])=>`<div><small>${k}</small><b>${round(v,1)}${k==="Ккал"?"":" г"}</b></div>`).join("");
    $("confirmAddFood").disabled=!(grams>0);
  }
  async function openAddFood(mealId){
    selectedMeal=mealId;foodSource="products";selectedFood=null;$("foodSearch").value="";$("foodGrams").value=100;
    document.querySelectorAll("[data-food-source]").forEach(b=>b.classList.toggle("selected",b.dataset.foodSource==="products"));
    $("addFoodTitle").textContent=`Добавить в ${MEALS.find(x=>x.id===mealId).name.toLocaleLowerCase("ru")}`;
    $("addFoodDialog").showModal();await renderFoodChoices();
  }
  document.querySelectorAll("[data-food-source]").forEach(b=>b.addEventListener("click",async()=>{
    foodSource=b.dataset.foodSource;selectedFood=null;document.querySelectorAll("[data-food-source]").forEach(x=>x.classList.toggle("selected",x===b));await renderFoodChoices();
  }));
  $("foodSearch").addEventListener("input",renderFoodChoices);
  $("quickCreateProduct").addEventListener("click",()=>{creatingProductFromFood=true;openProduct();});
  $("foodGrams").addEventListener("input",updateFoodPreview);
  $("foodChoices").addEventListener("click",async e=>{
    const b=e.target.closest("[data-choice-id]");if(!b)return;
    const id=b.dataset.choiceId,arr=foodSource==="products"?await all("products"):await all("recipes");
    selectedFood=arr.find(x=>x.id===id)||null;await renderFoodChoices();
  });
  $("confirmAddFood").onclick=async()=>{
    if(!selectedFood)return;const grams=number($("foodGrams").value);if(grams<=0){toast("Укажи количество в граммах.");return;}
    const entry={id:uid(),date:$("diaryDate").value||localDate(),meal:selectedMeal,itemType:foodSource==="products"?"product":"recipe",itemId:selectedFood.id,grams,createdAt:new Date().toISOString()};
    await put("diary",entry);$("addFoodDialog").close();await renderDiary();toast("Добавлено в дневник");
  };
  $("mealList").addEventListener("click",async e=>{
    const add=e.target.closest("[data-add-meal]");if(add){openAddFood(add.dataset.addMeal);return;}
    const target=e.target.closest("[data-meal-target]");if(target){openMealTargets(target.dataset.mealTarget);return;}
    const rem=e.target.closest("[data-remove-diary]");if(rem){await del("diary",rem.dataset.removeDiary);await renderDiary();toast("Запись удалена");}
  });
  $("diaryDate").value=localDate();$("diaryDate").addEventListener("change",renderDiary);
  $("openWeightBtn").onclick=async()=>{
    const date=$("diaryDate").value||localDate(),weights=await all("weights"),existing=weights.find(x=>x.date===date);
    $("weightInput").value=existing?.kg||"";$("weightDialog").showModal();
  };
  $("weightForm").addEventListener("submit",async e=>{
    e.preventDefault();const kg=number($("weightInput").value);if(kg<=0||kg>500){toast("Введи корректный вес в килограммах.");return;}
    const date=$("diaryDate").value||localDate(),weights=await all("weights"),existing=weights.find(x=>x.date===date);
    await put("weights",{id:existing?.id||uid(),date,kg,updatedAt:new Date().toISOString()});$("weightDialog").close();await renderDiary();toast("Вес сохранён");
  });

  document.querySelectorAll("[data-tab]").forEach(b=>b.addEventListener("click",()=>{activeTab=b.dataset.tab;document.querySelectorAll("[data-tab]").forEach(x=>x.classList.toggle("active",x===b));$("diaryPanel").classList.toggle("hidden",activeTab!=="diary");$("productsPanel").classList.toggle("hidden",activeTab!=="products");$("recipesPanel").classList.toggle("hidden",activeTab!=="recipes");if(activeTab==="diary")renderDiary();}));
  $("addProductBtn").onclick=$("emptyAddProduct").onclick=()=>openProduct();
  $("addRecipeBtn").onclick=$("emptyAddRecipe").onclick=()=>openRecipe();
  $("addIngredientBtn").onclick=async()=>{if(!(await all("products")).length){toast("Сначала добавь продукты в свою базу.");return;}$("ingredientRows").append(ingredientRow());};
  document.querySelectorAll("[data-mode]").forEach(b=>b.addEventListener("click",()=>setProductMode(b.dataset.mode)));
  $("cookedWeight").addEventListener("input",updateRecipePreview);
  $("productSearch").addEventListener("input",renderProducts);$("recipeSearch").addEventListener("input",renderRecipes);
  document.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>{const dialog=b.closest("dialog");if(dialog?.id==="productDialog")creatingProductFromFood=false;dialog?.close();}));
  $("productDialog").addEventListener("cancel",()=>{creatingProductFromFood=false;});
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