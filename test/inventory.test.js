import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDrinkInventoryNeeds,
  addOrderPackagingNeeds,
  createInventoryNeeds,
  deductInventory,
} from '../inventory.js';

const needsObject = needs => Object.fromEntries(
  [...needs.values()].map(({ name, amount }) => [name, amount])
);

test('medium Thai milk tea quantities include its confirmed ingredients and selected toppings', () => {
  const needs = createInventoryNeeds();
  const drinkCount = addDrinkInventoryNeeds(
    needs,
    { item_name: 'Thai Milk Tea', item_category: 'base_drink', base_item_type: 'Milk Tea' },
    'M',
    2,
    ['Regular Boba', 'Pudding']
  );
  addOrderPackagingNeeds(needs, drinkCount);

  assert.deepEqual(needsObject(needs), {
    M_cups: 2,
    lids: 2,
    napkins: 2,
    thai_tea_mix: 2,
    condensed_milk: 2,
    Milk: 2,
    boba_straws: 2,
    tapioca_pearls: 2,
    egg_pudding_mix: 2,
    takeout_bags: 1,
    '2_drink_cardboard_takeout': 1,
  });
});

test('large lattes use large cups and fresh milk; cheese foam uses a regular straw', () => {
  const needs = createInventoryNeeds();
  const drinkCount = addDrinkInventoryNeeds(
    needs,
    { item_name: 'Matcha latte', item_category: 'seasonal_drink', base_item_type: 'Latte' },
    'L',
    2,
    ['Cheese Foam']
  );
  addOrderPackagingNeeds(needs, drinkCount);

  assert.deepEqual(needsObject(needs), {
    L_cups: 2,
    lids: 2,
    napkins: 2,
    matcha_powder: 4,
    fresh_milk: 4,
    regular_straws: 2,
    cheese_foam_powder: 2,
    takeout_bags: 1,
    '2_drink_cardboard_takeout': 1,
  });
});

test('carrier policy matches the confirmed drink-count examples', () => {
  const expected = new Map([
    [1, {}],
    [2, { '2_drink_cardboard_takeout': 1 }],
    [4, { '4_drink_cardboard_takeout': 1 }],
    [6, { '2_drink_cardboard_takeout': 1, '4_drink_cardboard_takeout': 1 }],
    [8, { '4_drink_cardboard_takeout': 2 }],
    [10, { '2_drink_cardboard_takeout': 1, '4_drink_cardboard_takeout': 2 }],
  ]);

  for (const [drinkCount, carriers] of expected) {
    const needs = createInventoryNeeds();
    addOrderPackagingNeeds(needs, drinkCount);
    const actual = needsObject(needs);
    delete actual.takeout_bags;
    assert.deepEqual(actual, carriers, `${drinkCount} drinks`);
  }
});

test('unmapped recipes and unsupported toppings do not consume unrelated ingredients', () => {
  const needs = createInventoryNeeds();
  addDrinkInventoryNeeds(
    needs,
    { item_name: 'Mango Smoothie', item_category: 'base_drink', base_item_type: 'Smoothie' },
    'M',
    1,
    ['Crema', 'Whipped Cream']
  );

  assert.deepEqual(needsObject(needs), {
    M_cups: 1,
    lids: 1,
    napkins: 1,
    regular_straws: 1,
  });
});

test('inventory usage writes history and insufficient stock prevents updates', async () => {
  const needs = createInventoryNeeds();
  addDrinkInventoryNeeds(
    needs,
    { item_name: 'Matcha Milk Tea', item_category: 'base_drink', base_item_type: 'Milk Tea' },
    'M',
    1
  );

  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('SELECT supply_id')) {
        return {
          rows: [
            { supply_id: 1, supply_name: 'M_cups', supply_qty: 5 },
            { supply_id: 2, supply_name: 'lids', supply_qty: 5 },
            { supply_id: 3, supply_name: 'napkins', supply_qty: 5 },
            { supply_id: 4, supply_name: 'matcha_powder', supply_qty: 5 },
            { supply_id: 5, supply_name: 'Milk', supply_qty: 5 },
            { supply_id: 6, supply_name: 'regular_straws', supply_qty: 5 },
          ],
        };
      }
      if (sql.includes('UPDATE inventory')) {
        return { rowCount: 1, rows: [{ supply_id: params[1], supply_qty: 4 }] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  await deductInventory(client, needs);
  assert.equal(calls.filter(call => call.sql.includes('UPDATE inventory')).length, 6);
  assert.equal(calls.filter(call => call.sql.includes('INSERT INTO inventory_history')).length, 6);
  assert.ok(calls.filter(call => call.sql.includes('UPDATE inventory')).every(call => call.sql.includes("change_type = 'usage'")));

  const noUpdateClient = {
    async query(sql) {
      if (sql.includes('SELECT supply_id')) {
        return { rows: [{ supply_id: 1, supply_name: 'M_cups', supply_qty: 0 }] };
      }
      assert.fail('Insufficient stock must be detected before any inventory update.');
    },
  };
  await assert.rejects(deductInventory(noUpdateClient, needs), /Insufficient stock/);
});
