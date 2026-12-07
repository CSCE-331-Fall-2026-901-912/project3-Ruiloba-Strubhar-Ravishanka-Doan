import { useState } from "react";
import { isFixedIceBaseType, sweetnessMaxForBaseType, normalizeSweetness } from "../utils/drinkOptions.js";

export default function useOrder() {
  const [items, setItems] = useState([]);
  const [tip, setTip] = useState(0);

  const SALES_TAX_RATE = 0.0825; // tax rate 8.25% 

  const addDrink = (drink, size, toppings = [], options = {}) => {
    const toppingList = (Array.isArray(toppings) ? toppings : [toppings])
      .map(value => String(value).trim())
      .filter(value => value && value !== 'None');
    const uniqueToppings = [...new Set(toppingList)].sort();
    const toppingLabel = uniqueToppings.join(', ') || 'None';
    const actualIce = options.temperature === 'Iced'
      ? (isFixedIceBaseType(drink.base_item_type) ? 'Regular' : (options.iceLevel || 'Regular'))
      : null;
    const actualSweetness = options.sweetnessLevel == null
      ? null
      : normalizeSweetness(options.sweetnessLevel, sweetnessMaxForBaseType(drink.base_item_type));
    setItems((prevItems) => {
      const existingIndex = prevItems.findIndex(
        (i) => i.drink_name === drink.item_name && i.size === size && (i.topping || 'None') === toppingLabel && i.temperature === options.temperature && i.iceLevel === actualIce && i.sweetnessLevel === actualSweetness
      );

      if (existingIndex > -1) {
        const updated = [...prevItems];
        updated[existingIndex].quantity += 1;
        return updated;
      }

      return [
        ...prevItems,
        {
          id: drink.itemid,
          drink_name: drink.item_name,
          item_cost: parseFloat(drink.item_cost),
          size: size,
          topping: toppingLabel,
          toppings: uniqueToppings,
          quantity: 1,
          temperature: options.temperature, iceLevel: actualIce, sweetnessLevel: actualSweetness,
          base_item_type: drink.base_item_type ?? null,
          item_category: drink.item_category ?? null,
        },
      ];
    });
  };

  const incrementQuantity = (index) => {
    const updated = [...items];
    updated[index].quantity += 1;
    setItems(updated);
  };

  const decrementQuantity = (index) => {
    const updated = [...items];
    if (updated[index].quantity > 1) {
      updated[index].quantity -= 1;
    } else {
      updated.splice(index, 1);
    }
    setItems(updated);
  };

  const updateItem = (index, item) => {
    setItems((prev) => {
      if (index < 0 || index >= prev.length) return prev;
      const updated = [...prev];
      updated[index] = item;
      return updated;
    });
  };

  const clear = () => {
    setItems([]);
    setTip(0);
  };

  // pricing calculations 
  const subtotal = items.reduce((acc, item) => acc + (item.item_cost * item.quantity), 0);
  const tax = subtotal * SALES_TAX_RATE;
  const total = subtotal + tax + tip;
  const count = items.reduce((acc, item) => acc + item.quantity, 0);

  return {
    items,
    tip,
    setTip,
    addDrink,
    updateItem,
    incrementQuantity,
    decrementQuantity,
    clear,
    subtotal: parseFloat(subtotal.toFixed(2)),
    tax: parseFloat(tax.toFixed(2)),
    total: parseFloat(total.toFixed(2)),
    count,
  };
}
