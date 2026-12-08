import {
  menuTemperature,
  initialTemperature,
  isSmoothieBaseType,
  isFixedIceBaseType,
  sweetnessMaxForBaseType,
  sweetnessStepForBaseType,
  normalizeSweetness,
} from "../utils/drinkOptions.js";
import React, { useState, useEffect, useRef } from "react";
import useOrder from "../hooks/useOrder.js";

// COMPLETE EMOJI MATCHING MATRIX
const getDrinkEmoji = (name) => {
  const lower = String(name || '').toLowerCase();
  if (lower.includes('waffle')) return "🧇";
  if (lower.includes('oreo')) return "🍪";
  if (lower.includes('honey')) return "🍯";
  if (lower.includes('melon')) return "🍉";
  if (lower.includes('chocolate') || lower.includes('cocoa')) return "🍫";
  if (lower.includes('milk strike') || lower.includes('milk')) return "🥛";
  if (lower.includes('brown sugar') || lower.includes('classic')) return "🧋";
  if (lower.includes('strawberry') || lower.includes('berry')) return "🍓";
  if (lower.includes('matcha')) return "𫁖";
  if (lower.includes('taro')) return "🍠";
  if (lower.includes('mango')) return "🥭";
  if (lower.includes('peach')) return "🍑";
  if (lower.includes('oolong')) return "🍃";
  if (lower.includes('lemonade') || lower.includes('citrus')) return "🍋";
  if (lower.includes('green tea') || lower.includes('black tea')) return "🍵";
  if (lower.includes('slush')) return "🍧";
  return "🥤";
};

const getItemEmoji = (item) => {
  const category = item?.item_category ? String(item.item_category).toLowerCase().trim() : "";
  if (category === "food") return "🧇";
  return getDrinkEmoji(item?.item_name || item?.drink_name);
};

const isFoodItem = (item) => String(item?.item_category || "").toLowerCase().trim() === "food";

export default function CashierPage({ isHighContrast, setIsHighContrast, fontScale = 1, setFontScale }) {
  const order = useOrder();
  const orderRequestRef = useRef(null);

  // Data State
  const [drinksList, setDrinksList] = useState([]);
  const [toppingsList, setToppingsList] = useState([]);

  // Filtering System State - Aligned with your button layout strings
  const [categoryFilter, setCategoryFilter] = useState("All Drinks");
  const [sortFilter, setSortFilter] = useState("Alphabetical");
  const [availabilityFilter, setAvailabilityFilter] = useState("All");
  const [drinkSearch, setDrinkSearch] = useState("");

  // Interface System States
  const [message, setMessage] = useState("");
  const [activeCustomization, setActiveCustomization] = useState(null);
  const [showTipModal, setShowTipModal] = useState(false);
  const [payType, setPayType] = useState("");
  const [placingOrder, setPlacingOrder] = useState(false);
  const [editingIndex, setEditingIndex] = useState(null);

  // Custom Customization Option Flags
  const [selectedSize, setSelectedSize] = useState("M");
  const [selectedToppings, setSelectedToppings] = useState([]);
  const [selectedTemperature, setSelectedTemperature] = useState('Iced');
  const [selectedIce, setSelectedIce] = useState('Regular');
  const [selectedSweetness, setSelectedSweetness] = useState(100);

  // On-screen Numerical Keyboard Buffers
  const [keypadInput, setKeypadInput] = useState("");

  // Accessibility Focus Trap Refs
  const customModalRef = useRef(null);
  const tipModalRef = useRef(null);

  // 1. Fetch live PostgreSQL dataset rows on load
  useEffect(() => {
    fetch("/api/menu")
      .then((res) => {
        if (!res.ok) throw new Error("Server channel returned error response parameters.");
        return res.json();
      })
      .then((data) => {
        if (!data || !Array.isArray(data)) {
          console.warn("Received empty or malformed dataset format array block.");
          return;
        }

        const normalizedData = data.map((item) => {
          if (!item || typeof item !== "object") return {};
          const cleanObj = {};
          Object.keys(item).forEach((key) => {
            if (key) {
              const lowerKey = key.toLowerCase().trim();
              let value = item[key];
              if (lowerKey === "item_cost" || lowerKey === "item_cal" || lowerKey === "inventory_count") {
                value = value !== null && value !== undefined ? parseFloat(value) : 0;
              }
              if (lowerKey === "itemid") {
                value = value !== null && value !== undefined ? parseInt(value, 10) : 0;
              }
              cleanObj[lowerKey] = value;
            }
          });
          return cleanObj;
        });

        // Catch everything that isn't explicitly a topping!
        const drinks = normalizedData.filter((item) => {
          const category = item.item_category ? String(item.item_category).toLowerCase().trim() : "";
          return category !== "topping";
        });

        const toppings = normalizedData.filter((item) => {
          const category = item.item_category ? String(item.item_category).toLowerCase().trim() : "";
          return category === "topping";
        });

        setDrinksList(drinks);
        setToppingsList(toppings);
      })
      .catch((err) => console.error("Database connection configuration breakdown:", err));
  }, []);

  // Keyboard Accessibility Focus Trap Handler
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key !== "Tab") return;

      let activeModal = null;
      if (activeCustomization) activeModal = customModalRef.current;
      else if (showTipModal) activeModal = tipModalRef.current;

      if (!activeModal) return;

      const focusableElements = activeModal.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusableElements.length === 0) return;

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === firstElement) {
          lastElement.focus();
          e.preventDefault();
        }
      } else {
        if (document.activeElement === lastElement) {
          firstElement.focus();
          e.preventDefault();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [activeCustomization, showTipModal]);

  // Focus inside modal when opened
  useEffect(() => {
    if (activeCustomization && customModalRef.current) {
      const firstBtn = customModalRef.current.querySelector("button");
      if (firstBtn) firstBtn.focus();
    }
  }, [activeCustomization]);

  useEffect(() => {
    if (showTipModal && tipModalRef.current) {
      const firstBtn = tipModalRef.current.querySelector("button");
      if (firstBtn) firstBtn.focus();
    }
  }, [showTipModal]);

  // 2. Reactive Data Filtering Evaluation Matrix (Synchronized with layout buttons)
  const getFilteredDrinks = () => {
    let output = [...drinksList];

    if (categoryFilter === "Food") {
      output = output.filter((d) => {
        const cat = d.item_category ? String(d.item_category).toLowerCase().trim() : "";
        return cat === "food";
      });
    } else if (categoryFilter === "Seasonal Menu") {
      output = output.filter((d) => {
        const cat = d.item_category ? String(d.item_category).toLowerCase().trim() : "";
        return cat === "seasonal_drink";
      });
    } else if (categoryFilter === "Regular Menu") {
      output = output.filter((d) => {
        const cat = d.item_category ? String(d.item_category).toLowerCase().trim() : "";
        return cat === "base_drink";
      });
    } else if (categoryFilter !== "All Drinks") {
      output = output.filter((d) => {
        const type = d.base_item_type ? String(d.base_item_type).toLowerCase().replace(/\s+/g, '') : "";
        const match = categoryFilter.toLowerCase().replace(/\s+/g, '');
        return type === match;
      });
    }

    const searchTerm = drinkSearch.trim().toLowerCase();
    if (searchTerm) {
      output = output.filter((d) => String(d.item_name || "").toLowerCase().includes(searchTerm));
    }

    if (availabilityFilter === "Available Only") {
      output = output.filter((d) => {
        const count = d.inventory_count !== undefined && d.inventory_count !== null ? Number(d.inventory_count) : 1;
        return count > 0;
      });
    }

    if (sortFilter === "Alphabetical") {
      output.sort((a, b) => String(a.item_name || '').localeCompare(String(b.item_name || ''), undefined, { sensitivity: 'base' }));
    } else if (sortFilter === "Reverse Alphabetical") {
      output.sort((a, b) => String(b.item_name || '').localeCompare(String(a.item_name || ''), undefined, { sensitivity: 'base' }));
    }

    return output;
  };

  // 3. Finalize Order & Process Database Pipeline Execution 
  const handleCheckout = async () => {
    if (order.items.length === 0 || !payType || placingOrder) return;
    setPlacingOrder(true);

    try {
      const requestBody = {
        items: order.items,
        subtotal: order.subtotal,
        tax: order.tax,
        tip: order.tip,
        total: order.total,
        payType,
      };
      const serializedBody = JSON.stringify(requestBody);
      if (!orderRequestRef.current || orderRequestRef.current.body !== serializedBody) {
        orderRequestRef.current = { body: serializedBody, key: globalThis.crypto.randomUUID() };
      }
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": orderRequestRef.current.key,
        },
        body: serializedBody,
      });

      if (response.ok) {
        setMessage(`Order placed successfully! ${order.count} ${order.count === 1 ? "drink is" : "drinks are"} on the way.`);
        orderRequestRef.current = null;
        order.clear();
        setPayType("");

        // Scroll the entire window/page back to the top cleanly
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        const data = await response.json();
        alert(data.error || "Server failed to accept ticket parameters.");
      }
    } catch (err) {
      console.error(err);
      alert("Network exception encountered clearing payment routing.");
    } finally {
      setPlacingOrder(false);
    }
  };

  // Numerical Keypad Input Logic
  const handleKeypadPress = (val) => {
    if (val === "Clear") {
      setKeypadInput("");
    } else if (val === ".") {
      if (!keypadInput.includes(".")) setKeypadInput(keypadInput + ".");
    } else {
      const nextInput = keypadInput + val;
      setKeypadInput(nextInput);
    }
  };

  const applyCustomKeypadTip = () => {
    const parsedTip = parseFloat(keypadInput);
    if (!isNaN(parsedTip) && parsedTip >= 0) {
      order.setTip(parsedTip);
    }
    setKeypadInput("");
    setShowTipModal(false);
  };

  const handleEditItemClick = (item, idx) => {
    setEditingIndex(idx);
    const name = item.drink_name || item.item_name;
    const menuDrink = drinksList.find(d => Number(d.itemid) === Number(item.id));
    const baseItemType = item.base_item_type || menuDrink?.base_item_type;
    setActiveCustomization({
      itemid: item.id,
      item_name: name,
      item_cost: item.item_cost, temperature: item.menuTemperature || item.temperature,
      base_item_type: baseItemType,
      item_category: item.item_category || menuDrink?.item_category || null
    });
    setSelectedTemperature(item.temperature || "Iced");
    setSelectedIce(isFixedIceBaseType(baseItemType) ? "Regular" : (item.iceLevel || "Regular"));
    const sweetnessMax = sweetnessMaxForBaseType(baseItemType);
    const sweetnessStep = sweetnessStepForBaseType(baseItemType);
    setSelectedSweetness(Math.min(sweetnessMax, Math.round(normalizeSweetness(item.sweetnessLevel ?? 100, sweetnessMax) / sweetnessStep) * sweetnessStep));
    setSelectedSize(item.size);
    const existingToppings = Array.isArray(item.toppings) ? item.toppings : (item.topping && item.topping !== "None" ? String(item.topping).split(",").map(value => value.trim()).filter(Boolean) : []);
    setSelectedToppings(existingToppings);
  };

  const handleSelectModalSize = (size, labelText) => {
    setSelectedSize(size);
  };

  const handleIncrementOrderQuantity = (item, idx) => {
    order.incrementQuantity(idx);
  };

  const handleDecrementOrderQuantity = (item, idx) => {
    order.decrementQuantity(idx);
  };

  const handleCompletelyRemoveItem = (item, idx) => {
    const countToRemove = item.quantity || 1;
    for (let i = 0; i < countToRemove; i++) {
      order.decrementQuantity(idx);
    }
  };

  const handleSelectDrinkCard = (drink) => {
    setEditingIndex(null);
    setSelectedSize("M");
    setSelectedToppings([]);
    setSelectedTemperature(initialTemperature(drink.temperature));
    setSelectedIce("Regular");
    setSelectedSweetness(100);
    setActiveCustomization({
      itemid: drink.itemid,
      item_name: drink.item_name || "Unnamed Drink",
      item_cost: drink.item_cost || 0, temperature: drink.temperature,
      base_item_type: drink.base_item_type ?? null,
      item_category: drink.item_category ?? null
    });
  };

  const handleToggleToppingSelection = (toppingName) => {
    setSelectedToppings(prev =>
      prev.includes(toppingName)
        ? prev.filter(t => t !== toppingName)
        : [...prev, toppingName]
    );
  };

  // Color Palette Definitions (Specified Aesthetics)
  const colors = {
    white: "#ffffff",
    black: "#111111",
    pink: "#ffecf2",
    pinkDark: "#d6417a",
    purple: "#f3e8ff",
    purpleDark: "#6b21a8",
    blue: "#e0f2fe",
    blueDark: "#0369a1",
    mediumBlue: "#2563eb",
    darkerBlue: "#1e3a8a",
    grayBorder: "#e5e7eb",
    grayBg: "#f9fafb"
  };

  const drinkGridColumns = fontScale >= 1.3
    ? "1fr"
    : fontScale >= 1.1
      ? "repeat(2, minmax(0, 1fr))"
      : "repeat(auto-fill, minmax(min(180px, 100%), 1fr))";
  const usesFixedIceCustomization = isFixedIceBaseType(activeCustomization?.base_item_type);
  const isSmoothieCustomization = isSmoothieBaseType(activeCustomization?.base_item_type);
  const sweetnessMax = sweetnessMaxForBaseType(activeCustomization?.base_item_type);
  const sweetnessStep = sweetnessStepForBaseType(activeCustomization?.base_item_type);
  const isFoodCustomization = isFoodItem(activeCustomization);

  return (
    <main className="content-page" style={{ padding: "24px", fontFamily: "'Inter', system-ui, sans-serif", backgroundColor: colors.white, minHeight: "100vh", color: colors.black }}>

      {/* Visual Notification System Banner */}
      {message && (
        <div
          className="success-message"
          style={{
            background: "#ecfdf5",
            color: "#065f46",
            border: "1px solid #a7f3d0",
            padding: "16px",
            marginBottom: "24px",
            borderRadius: "12px",
            position: "relative",
            fontSize: "18px",
            fontWeight: "500",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center"
          }}
        >
          <span>✨ {message}</span>
          <button onClick={() => setMessage("")} style={{ background: "none", border: "none", fontSize: "22px", color: "#065f46", cursor: "pointer", padding: "0 4px" }}>×</button>
        </div>
      )}

      <div className="pos-layout" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(260px, 400px)", gap: "24px", alignItems: "flex-start" }}>

        {/* LEFT COLUMN: FILTER CONTROLS & DRIVE DRINK BUTTON SELECTION GRID */}
        <section className="menu-section" style={{ backgroundColor: colors.white, minWidth: 0 }}>
          <header style={{ marginBottom: "24px", padding: "16px", borderRadius: "12px", backgroundColor: colors.pink }}>
            <h1 style={{ margin: "0 0 4px 0", fontSize: "28px", fontWeight: "700", color: colors.black, textAlign: "center" }}>
              Cashier Counter
            </h1>
            <p style={{ margin: 0, color: "#666", fontSize: "14px", textAlign: "center" }}>
              Select menu items to customize and add to order ticket.
            </p>
          </header>

          {/* Subheading Group 1: Category Mapping Selectors */}
          <div className="filter-group-row" style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "16px" }}>
            {["All Drinks", ...new Set(drinksList.filter(d => String(d.item_category || "").toLowerCase().trim() !== "food").map(d => d.base_item_type).filter(Boolean)), ...(drinksList.some(d => String(d.item_category || "").toLowerCase().trim() === "food") ? ["Food"] : []), "Regular Menu", "Seasonal Menu"].map((type) => {
              const isSelected = categoryFilter === type;
              return (
                <button
                  key={type}
                  onClick={() => setCategoryFilter(type)}
                  style={{
                    padding: "8px 16px",
                    borderRadius: "20px",
                    border: isSelected ? "1px solid transparent" : `1px solid ${colors.grayBorder}`,
                    background: isSelected ? colors.purpleDark : colors.purple,
                    color: isSelected ? colors.white : colors.purpleDark,
                    fontWeight: "600",
                    fontSize: "14px",
                    cursor: "pointer",
                    transition: "all 0.15s ease-in-out"
                  }}
                >
                  {type === "Food" ? "🧇 Food" : type}
                </button>
              );
            })}
          </div>

          {/* Subheading Group 2: Sorting and Stock Condition Toggles */}
          <div className="filter-group-row" style={{ display: "flex", justifyContent: "center", gap: "8px", marginBottom: "24px" }}>
            <button
              onClick={() => setSortFilter(prev => prev === "Alphabetical" ? "Reverse Alphabetical" : "Alphabetical")}
              style={{
                padding: "8px 14px",
                border: `1px solid ${colors.grayBorder}`,
                background: sortFilter === "Reverse Alphabetical" ? colors.pinkDark : colors.pink,
                color: sortFilter === "Reverse Alphabetical" ? colors.white : colors.pinkDark,
                fontWeight: "600",
                fontSize: "13px",
                cursor: "pointer",
                borderRadius: "20px",
                transition: "all 0.15s ease-in-out"
              }}
            >
              ⇅ Sort: {sortFilter === "Alphabetical" ? "A-Z Order" : "Z-A Order"}
            </button>

            <button
              onClick={() => setAvailabilityFilter(prev => prev === "Available Only" ? "All" : "Available Only")}
              style={{
                padding: "8px 14px",
                border: `1px solid ${colors.grayBorder}`,
                borderRadius: "20px",
                cursor: "pointer",
                background: availabilityFilter === "Available Only" ? colors.blueDark : colors.blue,
                color: availabilityFilter === "Available Only" ? colors.white : colors.blueDark,
                fontWeight: "600",
                fontSize: "13px",
                transition: "all 0.15s ease-in-out"
              }}
            >
              📋 {availabilityFilter === "Available Only" ? "Showing In-Stock Only" : "Showing All Menu Items"}
            </button>
          </div>

          {/* Cashier drink search (works with category, stock, and sorting filters) */}
          <div style={{ position: "relative", marginBottom: "16px" }}>
            <input
              type="search"
              aria-label="Search cashier drinks"
              placeholder="Search for a drink..."
              value={drinkSearch}
              onChange={(event) => setDrinkSearch(event.target.value)}
              style={{ width: "100%", boxSizing: "border-box", padding: "12px 44px 12px 14px", borderRadius: "12px", border: `1px solid ${colors.grayBorder}`, backgroundColor: colors.white, color: colors.black, fontSize: "15px" }}
            />
            {drinkSearch && (
              <button type="button" aria-label="Clear drink search" onClick={() => setDrinkSearch("")}
                style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "transparent", border: "none", color: colors.purpleDark, fontSize: "22px", cursor: "pointer" }}>
                ×
              </button>
            )}
          </div>

          {/* Itemized Grid Layout Mapping */}
          <div className="drinks-grid" style={{ display: "grid", gridTemplateColumns: drinkGridColumns, gap: "16px" }}>
            {getFilteredDrinks().map((drink) => {
              const isSeasonal = drink.item_category ? String(drink.item_category).toLowerCase().includes("seasonal") : false;
              const isOutOfStock = drink.inventory_count !== undefined && Number(drink.inventory_count) <= 0;

              let cardBg = colors.blue;
              let borderStyle = `1px solid ${colors.grayBorder}`;
              if (isOutOfStock) {
                cardBg = "#f3f4f6";
              } else if (isSeasonal) {
                cardBg = colors.pink;
                borderStyle = `1px solid ${colors.pinkDark}20`;
              }

              return (
                <button
                  key={drink.itemid || Math.random()}
                  onClick={() => handleSelectDrinkCard(drink)}
                  disabled={isOutOfStock}
                  style={{
                    padding: "16px",
                    borderRadius: "16px",
                    border: borderStyle,
                    background: cardBg,
                    cursor: isOutOfStock ? "not-allowed" : "pointer",
                    textAlign: "left",
                    minHeight: "140px",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    position: "relative",
                    transition: "transform 0.1s ease, box-shadow 0.1s ease",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
                    minWidth: 0,
                    overflow: "hidden"
                  }}
                  onMouseEnter={(e) => { if (!isOutOfStock) e.currentTarget.style.transform = 'translateY(-2px)'; }}
                  onMouseLeave={(e) => { if (!isOutOfStock) e.currentTarget.style.transform = 'none'; }}
                >
                  <div style={{ display: "flex", gap: "12px", width: "100%", alignItems: "flex-start" }}>
                    <div style={{
                      width: "44px",
                      height: "44px",
                      borderRadius: "12px",
                      backgroundColor: isOutOfStock ? "#e5e7eb" : "rgba(255, 255, 255, 0.8)",
                      boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "22px",
                      flexShrink: 0
                    }}>
                      {getItemEmoji(drink)}
                    </div>

                    <div style={{ flexGrow: 1, overflow: "hidden" }}>
                      <strong style={{ fontSize: "15px", color: isOutOfStock ? "#9ca3af" : colors.black, display: "-webkit-box", WebkitLineClamp: "2", WebkitBoxOrient: "vertical", overflow: "hidden", lineHeight: "1.3", overflowWrap: "anywhere" }}>
                        {drink.item_name || "Unnamed Drink"}
                      </strong>
                      <div style={{ marginTop: "4px", fontSize: "14px", color: isOutOfStock ? "#9ca3af" : "#4b5563", fontWeight: "600" }}>
                        ${parseFloat(drink.item_cost || 0).toFixed(2)}
                      </div>
                    </div>
                  </div>

                  <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginTop: "12px" }}>
                    <div>
                      {isOutOfStock ? (
                        <span style={{ color: "#ef4444", fontSize: "11px", fontWeight: "700", letterSpacing: "0.5px" }}>OUT OF STOCK</span>
                      ) : isSeasonal ? (
                        <span style={{ color: colors.pinkDark, fontSize: "11px", fontWeight: "700", letterSpacing: "0.5px" }}>SEASONAL</span>
                      ) : isFoodItem(drink) ? (
                        <span style={{ color: colors.blueDark, fontSize: "11px", fontWeight: "700", letterSpacing: "0.5px" }}>🧇 FOOD</span>
                      ) : (
                        <span style={{ color: "#4b5563", fontSize: "11px", fontWeight: "500" }}>Regular</span>
                      )}
                    </div>

                    {!isOutOfStock && (
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelectDrinkCard(drink);
                        }}
                        style={{
                          width: "28px",
                          height: "28px",
                          borderRadius: "50%",
                          backgroundColor: colors.mediumBlue,
                          color: colors.white,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "16px",
                          fontWeight: "bold"
                        }}
                      >
                        +
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* RIGHT COLUMN: REAL-TIME TICKET RECEIPT & COST CALCULATIONS */}
        <section className="order-summary-pane" style={{ border: `1px solid ${colors.grayBorder}`, background: colors.purple, borderRadius: "16px", padding: "20px", position: fontScale >= 1.3 ? "static" : "sticky", top: "24px", display: "flex", flexDirection: "column", minWidth: 0 }}>
          <header style={{ borderBottom: `1px solid ${colors.grayBorder}`, paddingBottom: "16px", marginBottom: "16px" }}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center" }}>
              <h2 style={{ margin: "0 0 4px 0", fontSize: "22px", fontWeight: "700" }}>
                Current Ticket
              </h2>
              <span style={{ fontSize: "16px", color: "#4b5563", fontWeight: "500" }}>
                {order.count} {order.count === 1 ? 'drink' : 'drinks'} selected
              </span>
            </div>
          </header>

          <div className="ticket-items-list" style={{ flexGrow: 1, paddingRight: "4px" }}>
            {order.items.length === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "200px", color: "#6b21a8", opacity: 0.6 }}>
                <span style={{ fontSize: "36px", marginBottom: "8px" }}>🧋</span>
                <span style={{ fontSize: "16px", fontWeight: "500" }}>Ticket is empty</span>
              </div>
            ) : (
              order.items.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                    padding: "14px",
                    backgroundColor: colors.white,
                    border: `1px solid ${colors.grayBorder}`,
                    marginBottom: "8px",
                    borderRadius: "12px",
                    transition: "all 0.15s ease"
                  }}
                >
                  <div style={{ display: "flex", gap: "12px" }}>
                    {/* INLINE DRINK EMOJI BOX */}
                    <div style={{ width: "44px", height: "44px", borderRadius: "8px", backgroundColor: colors.grayBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "22px", flexShrink: 0, border: `1px solid ${colors.grayBorder}` }}>
                      {getItemEmoji(item)}
                    </div>

                    <div style={{ flexGrow: 1, minWidth: 0 }}>
                      <h3 style={{ margin: "0 0 4px 0", fontSize: "17px", fontWeight: "600", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.drink_name || item.item_name}</h3>
                      <div style={{ fontSize: "15px", color: "#4b5563" }}>${parseFloat(item.item_cost || 0).toFixed(2)}{isFoodItem(item) ? "" : ` · ${item.size}`}</div>
                      {!isFoodItem(item) && <div className="cashier-ticket-options">{item.temperature || "Iced"} · {item.sweetnessLevel ?? 100}% sweetness{item.temperature === "Iced" ? ` · ${item.iceLevel || "Regular"} ice` : ""}</div>}
                      {!isFoodItem(item) && item.topping !== "None" && <div style={{ fontSize: "14px", color: colors.purpleDark, marginTop: "4px", fontWeight: "500" }}>+ {item.topping}</div>}
                    </div>
                  </div>



                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: `1px solid ${colors.grayBorder}`, paddingTop: "8px", marginTop: "4px", gap: "8px" }}>
                    {/* Group actions together on the left side */}
                    <div style={{ display: "flex", gap: "6px" }}>
                      {/* NEW EXPLICIT KEYBOARD ACCESSIBLE EDIT DRINK BUTTON */}
                      <button
                        type="button"
                        style={{
                          padding: "6px 12px",
                          background: colors.purple,
                          color: colors.purpleDark,
                          border: `1px solid ${colors.grayBorder}`,
                          borderRadius: "8px",
                          fontSize: "13px",
                          fontWeight: "600",
                          cursor: "pointer"
                        }}
                        onClick={() => handleEditItemClick(item, idx)}
                      >
                        ✏️ Edit Drink
                      </button>

                      {/* NEW COMPLETELY REMOVE DRINK BUTTON */}
                      <button
                        type="button"
                        style={{
                          padding: "6px 12px",
                          background: "#fee2e2",
                          color: "#991b1b",
                          border: "1px solid #fca5a5",
                          borderRadius: "8px",
                          fontSize: "13px",
                          fontWeight: "600",
                          cursor: "pointer"
                        }}
                        onClick={() => handleCompletelyRemoveItem(item, idx)} // Pointing to our new cleaner looping helper
                      >
                        🗑️ Remove
                      </button>

                    </div>

                    {/* Quantity selectors will stay perfectly justified on the right side */}
                    <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>




                      <button
                        style={{
                          border: "none",
                          background: colors.blue,
                          color: colors.blueDark,
                          width: "32px",
                          height: "32px",
                          borderRadius: "50%",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                          fontWeight: "700",
                          fontSize: "18px"
                        }}
                        onClick={() => handleDecrementOrderQuantity(item, idx)}
                      >
                        -
                      </button>

                      <span style={{ fontSize: "16px", fontWeight: "600", minWidth: "18px", textAlign: "center" }}>{item.quantity}</span>

                      <button
                        style={{
                          border: "none",
                          background: colors.blue,
                          color: colors.blueDark,
                          width: "32px",
                          height: "32px",
                          borderRadius: "50%",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                          fontWeight: "700",
                          fontSize: "18px"
                        }}
                        onClick={() => handleIncrementOrderQuantity(item, idx)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="pricing-breakdown" style={{ borderTop: `1px solid ${colors.grayBorder}`, paddingTop: "16px", marginTop: "12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "16px", marginBottom: "6px", color: "#4b5563" }}>
              <span>Subtotal</span><span>${order.subtotal.toFixed(2)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "16px", marginBottom: "6px", color: "#4b5563" }}>
              <span>Tax</span><span>${order.tax.toFixed(2)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "16px", marginBottom: "12px", color: "#4b5563" }}>
              <span>Tip</span><span style={{ fontWeight: "600", color: colors.black }}>${order.tip.toFixed(2)}</span>
            </div>

            <button onClick={() => { setShowTipModal(true); }} style={{ width: "100%", padding: "10px", background: colors.white, border: `1px solid ${colors.grayBorder}`, borderRadius: "10px", cursor: "pointer", fontWeight: "600", fontSize: "14px", color: colors.purpleDark, marginBottom: "16px" }}>
              ✏️ Modify Tip Options
            </button>

            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "22px", fontWeight: "700", borderTop: `1px solid ${colors.grayBorder}`, paddingTop: "12px", marginBottom: "16px" }}>
              <span>Total</span><span>${order.total.toFixed(2)}</span>
            </div>
          </div>

          <fieldset className="cashier-payment-options" style={{ border: "none", padding: 0, margin: "0 0 16px" }}>
            <legend style={{ fontWeight: 700, fontSize: "15px", marginBottom: "10px" }}>Payment method</legend>
            <div role="group" aria-label="Select payment method" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "8px" }}>
              {[["mobile", "📱", "Mobile"], ["cash", "💵", "Cash"], ["card", "💳", "Card"]].map(([value, symbol, label]) => (
                <button key={value} type="button" disabled={placingOrder} aria-pressed={payType === value}
                  onClick={() => setPayType(value)}
                  style={{ padding: "12px 4px", borderRadius: "12px", border: payType === value ? `2px solid ${colors.purpleDark}` : `1px solid ${colors.grayBorder}`, background: payType === value ? colors.purple : colors.white, color: colors.purpleDark, fontWeight: 700, cursor: "pointer" }}>
                  <span aria-hidden="true">{symbol}</span> {label}
                </button>
              ))}
            </div>
            {!payType && <small style={{ display: "block", marginTop: "8px", color: "#6b21a8" }}>Select a payment method to place the order.</small>}
          </fieldset>

          <button onClick={handleCheckout} disabled={order.items.length === 0 || !payType || placingOrder} style={{ width: "100%", padding: "14px", background: (order.items.length === 0 || !payType || placingOrder) ? "#cbd5e1" : colors.darkerBlue, color: colors.white, border: "none", borderRadius: "12px", fontSize: "16px", fontWeight: "600", cursor: order.items.length === 0 ? "not-allowed" : "pointer" }}>
            {placingOrder ? "Saving order…" : "Place Customer Order"}
          </button>
        </section>
      </div>

      {/* POPUP MODAL A: COMPONENT & DIMENSIONS CUSTOMIZATION ENGINE WITH FOCUS TRAP */}
      {activeCustomization && (
        <div className="modal-backdrop" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, backdropFilter: "blur(4px)", overflow: "auto", WebkitOverflowScrolling: "touch" }}>
          <div ref={customModalRef} className="modal-content" role="dialog" aria-modal="true" style={{ background: colors.white, padding: "24px", borderRadius: "16px", width: "min(360px, 92vw)", maxHeight: "90vh", overflowY: "auto", WebkitOverflowScrolling: "touch", touchAction: "pan-y", boxShadow: "0px 10px 25px rgba(0,0,0,0.1)", border: `1px solid ${colors.grayBorder}` }}>
            <h3 style={{ margin: "0 0 20px 0", fontSize: "18px", fontWeight: "700" }}>
              {editingIndex !== null ? `Edit: ${activeCustomization.item_name}` : `Customize: ${activeCustomization.item_name}`}
            </h3>

            {!isFoodCustomization && (<div className="cashier-drink-options">
              {menuTemperature(activeCustomization.temperature) === 'User Preference' && <label>Temperature
                <select value={selectedTemperature} onChange={event => setSelectedTemperature(event.target.value)}><option value="Hot">Hot</option><option value="Iced">Iced</option></select>
              </label>}
              {selectedTemperature === 'Iced' && (usesFixedIceCustomization ? (
                <p role="status" style={{ margin: "0 0 12px 0", fontSize: "14px", fontWeight: "600", color: colors.purpleDark }}>Ice level: Regular (fixed for {isSmoothieCustomization ? 'smoothies' : 'slush drinks'})</p>
              ) : (
                <fieldset><legend>Ice level</legend><div className="cashier-ice-options">{['None', 'Less', 'Regular', 'More'].map(level => <label key={level}><input type="radio" name="cashier-ice" checked={selectedIce === level} onChange={() => setSelectedIce(level)} />{level}</label>)}</div></fieldset>
              ))}
              <label>Sweetness: <output>{selectedSweetness}%</output><input type="range" min="0" max={sweetnessMax} step={sweetnessStep} value={selectedSweetness} onChange={event => setSelectedSweetness(Number(event.target.value))} /></label>
            </div>)}
            {!isFoodCustomization && (<div style={{ marginBottom: "20px" }}>
              <span id="size-label" style={{ display: "block", marginBottom: "8px", fontSize: "14px", fontWeight: "600" }}>Select Size</span>
              <div style={{ display: "flex", gap: "8px" }} role="group" aria-labelledby="size-label">
                <button type="button" onClick={() => handleSelectModalSize("M", "Medium")} style={{ flex: 1, padding: "12px", background: selectedSize === "M" ? colors.black : colors.white, color: selectedSize === "M" ? colors.white : colors.black, border: `1px solid ${colors.grayBorder}`, borderRadius: "10px", cursor: "pointer", fontWeight: "600", fontSize: "14px" }}>Medium</button>
                <button type="button" onClick={() => handleSelectModalSize("L", "Large (+$0.50)")} style={{ flex: 1, padding: "12px", background: selectedSize === "L" ? colors.black : colors.white, color: selectedSize === "L" ? colors.white : colors.black, border: `1px solid ${colors.grayBorder}`, borderRadius: "10px", cursor: "pointer", fontWeight: "600", fontSize: "14px" }}>Large (+$0.50)</button>
              </div>
            </div>)}
            {!isFoodCustomization && (<div style={{ marginBottom: "24px" }}>
              <span id="toppings-label" style={{ display: "block", marginBottom: "4px", fontSize: "14px", fontWeight: "600" }}>Select Toppings</span>
              {selectedTemperature === "Hot" && (
                <p
                  role="status"
                  style={{
                    margin: "0 0 8px 0",
                    padding: "8px 10px",
                    borderRadius: "8px",
                    backgroundColor: colors.pink,
                    color: colors.pinkDark,
                    fontSize: "13px",
                    fontWeight: "600",
                    border: `1px solid ${colors.pinkDark}30`
                  }}
                >
                  Only Whipped Cream is available for hot drinks.
                </p>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "180px", overflowY: "auto", WebkitOverflowScrolling: "touch", touchAction: "pan-y", border: `1px solid ${colors.grayBorder}`, borderRadius: "10px", padding: "12px" }} role="group" aria-labelledby="toppings-label">
                {toppingsList.map((top) => {
                  const isWhippedCream = /whipped\s*cream/i.test(top.item_name);
                  const isDisabledForHot = selectedTemperature === "Hot" && !isWhippedCream;
                  return (
                    <label
                      key={top.itemid || Math.random()}
                      title={isDisabledForHot ? "Not available for hot drinks" : undefined}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "14px",
                        cursor: isDisabledForHot ? "not-allowed" : "pointer",
                        color: isDisabledForHot ? "#9ca3af" : colors.black,
                        opacity: isDisabledForHot ? 0.7 : 1
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isDisabledForHot ? false : selectedToppings.includes(top.item_name)}
                        disabled={isDisabledForHot}
                        onChange={() => handleToggleToppingSelection(top.item_name)}
                      />
                      <span style={{ textDecoration: isDisabledForHot ? "line-through" : "none" }}>
                        {top.item_name} (+${parseFloat(top.item_cost || 0).toFixed(2)})
                      </span>
                      {isDisabledForHot && (
                        <span style={{ fontSize: "11px", color: "#9ca3af", fontStyle: "italic" }}>
                          (Not available for hot drinks)
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>)}

            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
              <button type="button" onClick={() => { setActiveCustomization(null); setEditingIndex(null); }} style={{ padding: "10px 16px", background: colors.grayBg, color: colors.black, border: `1px solid ${colors.grayBorder}`, borderRadius: "8px", cursor: "pointer", fontWeight: "500", fontSize: "14px" }}>Cancel</button>
              <button
                type="button"
                onClick={() => {
                  const uniqueToppings = isFoodCustomization ? [] : [...new Set(selectedToppings)].filter(name => selectedTemperature !== "Hot" || /whipped\s*cream/i.test(name)).sort();
                  const toppingLabel = uniqueToppings.join(', ') || 'None';
                  const basePrice = parseFloat(activeCustomization.item_cost || 0);
                  const toppingPrice = uniqueToppings.reduce((sum, name) => {
                    const toppingObj = toppingsList.find(t => t.item_name === name);
                    return sum + (toppingObj ? parseFloat(toppingObj.item_cost || 0) : 0);
                  }, 0);
                  const sizeSurcharge = !isFoodCustomization && selectedSize === "L" ? 0.50 : 0.0;
                  const combinedCost = basePrice + toppingPrice + sizeSurcharge;
                  const itemSize = isFoodCustomization ? null : selectedSize;
                  const itemTemperature = isFoodCustomization ? null : selectedTemperature;
                  const itemIceLevel = isFoodCustomization ? null : (selectedTemperature === "Iced" ? (usesFixedIceCustomization ? "Regular" : selectedIce) : null);
                  const itemSweetness = isFoodCustomization ? null : normalizeSweetness(selectedSweetness, sweetnessMax);

                  if (editingIndex !== null) {
                    const originalQuantity = order.items[editingIndex].quantity;
                    order.updateItem(editingIndex, {
                      id: activeCustomization.itemid,
                      drink_name: activeCustomization.item_name,
                      item_cost: combinedCost,
                      size: itemSize,
                      topping: toppingLabel,
                      toppings: uniqueToppings,
                      quantity: originalQuantity,
                      temperature: itemTemperature, iceLevel: itemIceLevel, sweetnessLevel: itemSweetness, menuTemperature: activeCustomization.temperature,
                      base_item_type: activeCustomization.base_item_type ?? null,
                      item_category: activeCustomization.item_category ?? null
                    });
                  } else {
                    order.addDrink(
                      {
                        itemid: activeCustomization.itemid,
                        item_name: activeCustomization.item_name,
                        drink_name: activeCustomization.item_name,
                        item_cost: combinedCost,
                        base_item_type: activeCustomization.base_item_type ?? null,
                        item_category: activeCustomization.item_category ?? null
                      },
                      itemSize,
                      uniqueToppings,
                      { temperature: itemTemperature, iceLevel: itemIceLevel, sweetnessLevel: itemSweetness }
                    );
                  }

                  setActiveCustomization(null);
                  setEditingIndex(null);
                }}
                style={{ padding: "10px 16px", background: colors.purpleDark, color: colors.white, border: "none", borderRadius: "8px", fontWeight: "600", cursor: "pointer", fontSize: "14px" }}
              >
                {editingIndex !== null ? "Update Item" : "Add To Ticket"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* POPUP MODAL B: TIP INTERFACE SETTINGS WITH FOCUS TRAP */}
      {showTipModal && (
        <div className="modal-backdrop" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1000, backdropFilter: "blur(4px)", overflow: "auto", WebkitOverflowScrolling: "touch" }}>
          <div ref={tipModalRef} className="modal-content" role="dialog" aria-modal="true" style={{ background: colors.white, padding: "24px", borderRadius: "16px", width: "min(360px, 92vw)", maxHeight: "90vh", overflowY: "auto", WebkitOverflowScrolling: "touch", touchAction: "pan-y", boxShadow: "0px 10px 25px rgba(0,0,0,0.1)", border: `1px solid ${colors.grayBorder}` }}>
            <h3 style={{ margin: "0 0 16px 0", fontSize: "18px", fontWeight: "700" }}>Select Tip Amount</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "8px", marginBottom: "20px" }}>
              {[0.05, 0.10, 0.15, 0.20].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => {
                    const tipVal = parseFloat((order.subtotal * rate).toFixed(2));
                    order.setTip(tipVal);
                    setShowTipModal(false);
                  }}
                  style={{ padding: "10px 4px", fontSize: "13px", fontWeight: "600", cursor: "pointer", border: `1px solid ${colors.grayBorder}`, borderRadius: "10px", background: colors.purple, color: colors.purpleDark }}
                >
                  {rate * 100}%<br /><span style={{ fontSize: "11px", opacity: 0.8 }}>${(order.subtotal * rate).toFixed(2)}</span>
                </button>
              ))}
            </div>

            <div style={{ borderTop: `1px solid ${colors.grayBorder}`, paddingTop: "16px" }}>
              <label htmlFor="custom-tip-input" style={{ display: "block", marginBottom: "8px", fontSize: "14px", fontWeight: "600" }}>Enter Custom Dollar Amount</label>
              <input
                id="custom-tip-input"
                type="text"
                readOnly
                value={keypadInput ? `$${keypadInput}` : "$0.00"}
                style={{ width: "100%", padding: "12px", fontSize: "20px", fontWeight: "700", textAlign: "right", marginBottom: "16px", boxSizing: "border-box", border: `1px solid ${colors.grayBorder}`, borderRadius: "10px", background: colors.grayBg }}
              />

              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "8px", marginBottom: "20px" }}>
                {["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "Clear"].map((btn) => (
                  <button
                    key={btn}
                    type="button"
                    onClick={() => handleKeypadPress(btn)}
                    style={{ padding: "12px", fontSize: "15px", fontWeight: "600", cursor: "pointer", background: btn === "Clear" ? colors.pink : colors.grayBg, color: btn === "Clear" ? colors.pinkDark : colors.black, border: `1px solid ${colors.grayBorder}`, borderRadius: "10px" }}
                  >
                    {btn}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
              <button type="button" onClick={() => { setKeypadInput(""); setShowTipModal(false); }} style={{ padding: "10px 16px", background: colors.white, border: `1px solid ${colors.grayBorder}`, borderRadius: "8px", cursor: "pointer", fontSize: "14px", fontWeight: "500" }}>Close</button>
              <button type="button" onClick={applyCustomKeypadTip} disabled={!keypadInput} style={{ padding: "10px 16px", background: colors.black, color: colors.white, border: "none", borderRadius: "8px", fontWeight: "600", cursor: !keypadInput ? "not-allowed" : "pointer", fontSize: "14px" }}>Apply</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
