const recipeIngredients = new Map([
  ['brown sugar milk tea', ['brown_sugar_syrup']],
  ['matcha milk tea', ['matcha_powder']],
  ['matcha latte', ['matcha_powder']],
  ['thai milk tea', ['thai_tea_mix', 'condensed_milk']],
  ['cocoa cream wow', ['cocoa_powder']],
  ['hot chocolate', ['cocoa_powder']],
  ['grapefruit green tea', ['grapefruit_syrup']],
  ['passion fruit green tea', ['passion_fruit_syrup']],
  ['mango green tea', ['mango_syrup']],
  ['winter melon milk tea', ['winter_melon_syrup']],
  ['winter melon tea cap', ['winter_melon_syrup']],
  ['honey tea cap', ['honey_syrup']],
  ['oreo slush', ['OREOS']],
  ['oreo wow', ['OREOS']],
  ['red bean wow', ['red_bean']],
]);

const freshMilkDrinks = new Set([
  'cocoa cream wow',
  'hot chocolate',
  'matcha latte',
  'oreo wow',
  'red bean wow',
]);

const toppingInventory = new Map([
  ['regular boba', 'tapioca_pearls'],
  ['aloe vera jelly', 'aloe_vera_jelly'],
  ['coconut jelly', 'coconut_jelly'],
  ['herbal grass jelly', 'herbal_grass_jelly'],
  ['pudding', 'egg_pudding_mix'],
  ['egg pudding', 'egg_pudding_mix'],
  ['red bean', 'red_bean'],
  ['lychee jelly', 'lychee_jelly'],
  ['grape popping boba', 'grape_popping_boba'],
  ['mango popping boba', 'mango_popping_boba'],
  ['strawberry popping boba', 'strawberry_popping_boba'],
  ['cheese foam', 'cheese_foam_powder'],
  ['oreos', 'OREOS'],
]);

const wideStrawToppings = new Set([
  'regular boba',
  'aloe vera jelly',
  'coconut jelly',
  'herbal grass jelly',
  'pudding',
  'egg pudding',
  'red bean',
  'lychee jelly',
  'grape popping boba',
  'mango popping boba',
  'strawberry popping boba',
  'oreos',
]);

const normalizedName = value => String(value || '').trim().toLowerCase();
const normalizedBaseType = value => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

function addNeed(needs, supplyName, amount) {
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2147483647) {
    throw new Error('Invalid drink quantity');
  }
  if (amount === 0) return;
  const key = normalizedName(supplyName);
  const current = needs.get(key);
  const total = (current?.amount || 0) + amount;
  if (!Number.isSafeInteger(total) || total > 2147483647) {
    throw new Error('Invalid drink quantity');
  }
  needs.set(key, { name: current?.name || supplyName, amount: total });
}

export function createInventoryNeeds() {
  return new Map();
}

export function addDrinkInventoryNeeds(needs, menuItem, size, quantity, toppings = []) {
  if (menuItem.item_category === 'food') return 0;
  const sizeMultiplier = size === 'L' ? 2 : 1;
  const drinkCount = quantity;

  addNeed(needs, size === 'L' ? 'L_cups' : 'M_cups', quantity);
  addNeed(needs, 'lids', quantity);
  addNeed(needs, 'napkins', quantity);

  const name = normalizedName(menuItem.item_name);
  const baseIngredients = recipeIngredients.get(name) || [];
  for (const ingredient of baseIngredients) {
    addNeed(needs, ingredient, quantity * sizeMultiplier);
  }

  if (normalizedBaseType(menuItem.base_item_type).includes('milktea')) {
    addNeed(needs, 'Milk', quantity * sizeMultiplier);
  } else if (freshMilkDrinks.has(name)) {
    addNeed(needs, 'fresh_milk', quantity * sizeMultiplier);
  }

  const selectedToppings = [...new Set(
    (Array.isArray(toppings) ? toppings : [toppings])
      .map(normalizedName)
      .filter(Boolean)
  )];
  const needsWideStraw = selectedToppings.some(topping => wideStrawToppings.has(topping));
  addNeed(needs, needsWideStraw ? 'boba_straws' : 'regular_straws', quantity);

  for (const topping of selectedToppings) {
    const inventoryName = toppingInventory.get(topping);
    if (inventoryName) addNeed(needs, inventoryName, quantity);
  }

  return drinkCount;
}

export function addOrderPackagingNeeds(needs, drinkCount) {
  addNeed(needs, 'takeout_bags', 1);
  if (drinkCount < 2) return;

  const fourDrinkCarriers = Math.floor(drinkCount / 4);
  const remainder = drinkCount % 4;
  const fourCarriers = fourDrinkCarriers + (remainder === 3 ? 1 : 0);
  const twoCarriers = remainder === 1 || remainder === 2 ? 1 : 0;
  addNeed(needs, '4_drink_cardboard_takeout', fourCarriers);
  addNeed(needs, '2_drink_cardboard_takeout', twoCarriers);
}

export async function deductInventory(client, needs) {
  const deductions = [...needs.values()].filter(item => item.amount > 0);
  if (!deductions.length) return;

  const names = deductions.map(item => normalizedName(item.name));
  const locked = await client.query(
    `SELECT supply_id, supply_name, supply_qty
     FROM inventory
     WHERE is_active = TRUE AND LOWER(supply_name) = ANY($1::text[])
     ORDER BY supply_id
     FOR UPDATE`,
    [names]
  );
  const supplyByName = new Map();
  for (const supply of locked.rows) {
    const key = normalizedName(supply.supply_name);
    if (!supplyByName.has(key)) supplyByName.set(key, supply);
  }

  for (const deduction of deductions) {
    const supply = supplyByName.get(normalizedName(deduction.name));
    if (!supply) {
      throw new Error(`Insufficient stock for ${deduction.name}: inventory item is unavailable`);
    }
    if (!Number.isSafeInteger(Number(supply.supply_qty)) || Number(supply.supply_qty) < deduction.amount) {
      throw new Error(`Insufficient stock for ${deduction.name}`);
    }
  }

  for (const deduction of deductions) {
    const supply = supplyByName.get(normalizedName(deduction.name));
    const updated = await client.query(
      `UPDATE inventory
       SET supply_qty = supply_qty - $1, change_type = 'usage', recorded_at = NOW()
       WHERE supply_id = $2 AND is_active = TRUE AND supply_qty >= $1
       RETURNING supply_id, supply_qty`,
      [deduction.amount, supply.supply_id]
    );
    if (!updated.rowCount) throw new Error(`Insufficient stock for ${deduction.name}`);
    await client.query(
      `INSERT INTO inventory_history(supply_id,quantity_change,quantity_after,change_type,recorded_at)
       VALUES ($1,$2,$3,'usage',NOW())`,
      [updated.rows[0].supply_id, -deduction.amount, updated.rows[0].supply_qty]
    );
  }
}
