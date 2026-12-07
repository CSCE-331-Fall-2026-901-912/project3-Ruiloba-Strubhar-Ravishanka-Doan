import {
  menuTemperature,
  initialTemperature,
  isSmoothieBaseType,
  isFixedIceBaseType,
  sweetnessMaxForBaseType,
  sweetnessStepForBaseType,
  normalizeSweetness,
} from '../utils/drinkOptions.js';
import DrinkAnimation from './DrinkAnimation.jsx';
import React, { useEffect, useRef, useState } from 'react';

export default function KioskCustomizeModal({
  drink,
  toppings,
  onClose,
  onAdd,
  editingItem = null,
  isHighContrast = false,
}) {
  const isFood = String(drink.item_category || '').toLowerCase() === 'food';
  const initialIds = editingItem?.toppingIds
    ? editingItem.toppingIds.map(String)
    : (editingItem?.toppingId != null ? [String(editingItem.toppingId)] : []);
  const [selectedToppingIds, setSelectedToppingIds] = useState(isFood ? [] : initialIds);
  const [size, setSize] = useState(isFood ? null : (editingItem?.size ?? 'M'));
  const [quantity, setQuantity] = useState(editingItem?.quantity ?? 1);
  const allowedTemperature = menuTemperature(drink.temperature);
  const isSmoothieDrink = isSmoothieBaseType(drink.base_item_type);
  const usesFixedIce = isFixedIceBaseType(drink.base_item_type);
  const sweetnessMax = sweetnessMaxForBaseType(drink.base_item_type);
  const sweetnessStep = sweetnessStepForBaseType(drink.base_item_type);
  const sweetnessTicks = Array.from({ length: 6 }, (_, index) => (sweetnessMax / 5) * index);
  const fixedIceLabel = isSmoothieDrink ? 'smoothies' : 'slush drinks';
  const [temperature, setTemperature] = useState(isFood ? null : (editingItem?.temperature ?? initialTemperature(drink.temperature)));
  const [iceLevel, setIceLevel] = useState(isFood ? null : (usesFixedIce ? 'Regular' : (editingItem?.iceLevel ?? 'Regular')));
  const [sweetnessLevel, setSweetnessLevel] = useState(isFood ? null : Math.min(sweetnessMax, Math.round(normalizeSweetness(editingItem?.sweetnessLevel ?? 100, sweetnessMax) / sweetnessStep) * sweetnessStep));
  const [descriptionTopping, setDescriptionTopping] = useState(null);
  const [sealing, setSealing] = useState(false);
  const sealTimer = useRef(null);

  const modalRef = useRef(null);
  const closeRef = useRef(null);
  const infoCloseRef = useRef(null);
  const lastTriggerRef = useRef(null);

  const closeDescriptionDialog = () => {
    setDescriptionTopping(null);
    requestAnimationFrame(() => {
      if (lastTriggerRef.current && typeof lastTriggerRef.current.focus === 'function') {
        lastTriggerRef.current.focus();
      }
    });
  };

  useEffect(() => {
    if (descriptionTopping) {
      infoCloseRef.current?.focus();
    } else if (!lastTriggerRef.current) {
      closeRef.current?.focus();
    }
  }, [descriptionTopping]);

  useEffect(() => {
    const handleKey = event => {
      if (event.key === 'Escape') {
        if (descriptionTopping) closeDescriptionDialog();
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, descriptionTopping]);

  useEffect(() => () => clearTimeout(sealTimer.current), []);

  const handleModalKeyDown = (event) => {
    if (event.key !== 'Tab' || !modalRef.current) return;

    if (descriptionTopping) {
      if (infoCloseRef.current) {
        infoCloseRef.current.focus();
        event.preventDefault();
      }
      return;
    }

    const focusableElements = modalRef.current.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    if (focusableElements.length === 0) return;

    const firstElement = focusableElements[0];
    const lastElement = focusableElements[focusableElements.length - 1];

    if (event.shiftKey) {
      if (document.activeElement === firstElement) {
        lastElement.focus();
        event.preventDefault();
      }
    } else {
      if (document.activeElement === lastElement) {
        firstElement.focus();
        event.preventDefault();
      }
    }
  };

  const hotAllowed = item => /whipped\s*cream/i.test(item.item_name || '');

  const toggleTopping = (id) => {
    if (temperature === "Hot" && !hotAllowed(toppings.find(t => String(t.itemid) === id) || {})) return;
    const isChecked = selectedToppingIds.includes(id);
    if (isChecked) {
      setSelectedToppingIds(prev => prev.filter(value => value !== id));
    } else {
      setSelectedToppingIds(prev => [...prev, id]);
    }
  };

  const selectedToppings = isFood
    ? []
    : toppings.filter(t => selectedToppingIds.includes(String(t.itemid)) && (temperature !== 'Hot' || hotAllowed(t)));
  const toppingPrice = selectedToppings.reduce((sum, item) => sum + Number(item.item_cost ?? 0), 0);
  const unit = Number(drink.item_cost) + (isFood ? 0 : toppingPrice + (size === 'L' ? 0.50 : 0));

  return (
    <div className="pg-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section
        ref={modalRef}
        onKeyDown={handleModalKeyDown}
        className={`pg-modal ${isHighContrast ? 'high-contrast' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pg-customize-title"
      >
        <button ref={closeRef} className="pg-close" type="button" onClick={onClose} aria-label="Close customization">×</button>
        <p className="pg-eyebrow">{editingItem ? (isFood ? 'EDIT YOUR ITEM' : 'EDIT YOUR DRINK') : 'MAKE IT YOURS'}</p>
        <h2 id="pg-customize-title">{drink.item_name}</h2>
        <p className="pg-muted">Base price ${Number(drink.item_cost).toFixed(2)}</p>

        <div className="pg-customize-layout">
          <div className="pg-customize-preview">
            {!isFood && <>
            <DrinkAnimation baseDrink={drink} toppings={selectedToppings} size={size} sealing={sealing} temperature={temperature} iceLevel={usesFixedIce ? 'Regular' : iceLevel} />
            <div className="pg-drink-options">
              {allowedTemperature === 'User Preference' && (
                <fieldset className="pg-option-field" style={{ border: "none", padding: 0, margin: 0 }}>
                  <legend style={{ fontWeight: isHighContrast ? "800" : "600", fontSize: "18px", marginBottom: "8px", color: isHighContrast ? "#ffffff" : undefined }}>
                    Temperature
                  </legend>
                  <div style={{ display: "flex", gap: "10px" }}>
                    {['Iced', 'Hot'].map(tempOption => {
                      const isSelected = temperature === tempOption;
                      return (
                        <button
                          key={tempOption}
                          type="button"
                          onClick={() => setTemperature(tempOption)}
                          className={isSelected ? 'active' : ''}
                          aria-pressed={isSelected}
                          aria-label={`${tempOption} temperature`}
                          style={isHighContrast ? {
                            flex: 1,
                            padding: "10px 12px",
                            borderRadius: "10px",
                            border: isSelected ? "3px solid #ffb3df" : "2px solid #ffffff",
                            background: isSelected ? "#ffffff" : "#120024",
                            color: isSelected ? "#120024" : "#ffffff",
                            fontWeight: "900",
                            fontSize: "0.95rem",
                            cursor: "pointer",
                            transition: "all 0.15s ease"
                          } : {
                            flex: 1,
                            padding: "10px 12px",
                            borderRadius: "10px",
                            border: isSelected ? "2px solid #b78bc6" : "1px solid #d5b5e4",
                            background: isSelected ? "#c49bd0" : "#fff",
                            color: isSelected ? "#fff" : "#392c53",
                            fontWeight: "700",
                            fontSize: "0.95rem",
                            cursor: "pointer",
                            transition: "all 0.15s ease"
                          }}
                        >
                          {tempOption}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}
              {temperature === 'Iced' && (usesFixedIce ? (
                <p className="pg-muted" role="status"><strong>Ice level:</strong> Regular (fixed for {fixedIceLabel})</p>
              ) : (
                <fieldset className="pg-ice-field">
                  <legend>Ice level</legend>
                  <div className="pg-ice-options">{['None', 'Less', 'Regular', 'More'].map(level => <label key={level}><input type="radio" name="pg-ice" value={level} checked={iceLevel === level} onChange={() => setIceLevel(level)} />{level}</label>)}</div>
                </fieldset>
              ))}
              <div className="pg-option-field">
                <label htmlFor="pg-sweetness">Sweetness: <output htmlFor="pg-sweetness">{sweetnessLevel}%</output></label>
                <input id="pg-sweetness" type="range" min="0" max={sweetnessMax} step={sweetnessStep} value={sweetnessLevel} onChange={event => setSweetnessLevel(Number(event.target.value))} />
                <div className="pg-range-ends">{sweetnessTicks.map(tick => <span key={tick}>{tick}%</span>)}</div>
              </div>
            </div>
            </>}
            {isFood && <div className="pg-food-preview" aria-hidden="true" style={{ fontSize: '6rem', lineHeight: 1.1, textAlign: 'center', padding: '24px 0' }}>🧇</div>}
          </div>
          <div className="pg-customize-controls">
            {drink.description && (
              <div style={{ marginBottom: "16px" }}>
                <h3
                  className="pg-label-heading"
                  style={{
                    margin: "0 0 6px 0",
                    fontSize: "20px",
                    fontWeight: isHighContrast ? "1000" : "800",
                    color: isHighContrast ? "#ffffff" : undefined,
                  }}
                >
                  {isFood ? 'Item Description' : 'Drink Description'}
                </h3>
                <p className="pg-right-description" style={{ margin: 0 }}>{drink.description}</p>
              </div>
            )}
            {!isFood && (<div style={{ marginBottom: "20px" }}>
              <span
                id="pg-toppings-label"
                className="pg-label-heading"
                style={{
                  display: "block",
                  marginBottom: "6px",
                  fontSize: "18px",
                  fontWeight: isHighContrast ? "800" : "600",
                  color: isHighContrast ? "#ffffff" : undefined,
                }}
              >
                Toppings
              </span>
              {temperature === "Hot" && (
                <p
                  id="pg-hot-toppings-notice"
                  role="status"
                  aria-live="polite"
                  style={isHighContrast ? {
                    margin: "0 0 10px 0",
                    padding: "10px 12px",
                    borderRadius: "8px",
                    backgroundColor: "#120024",
                    color: "#ffb3df",
                    fontSize: "14px",
                    fontWeight: "800",
                    border: "2px solid #ffb3df",
                  } : {
                    margin: "0 0 8px 0",
                    padding: "8px 10px",
                    borderRadius: "8px",
                    backgroundColor: "#fff1f5",
                    color: "#9f1239",
                    fontSize: "13px",
                    fontWeight: "600",
                    border: "1px solid #fecdd3",
                  }}
                >
                  Only Whipped Cream is available for hot drinks.
                </p>
              )}
              <div
                role="group"
                aria-labelledby="pg-toppings-label"
                aria-describedby={temperature === "Hot" ? "pg-hot-toppings-notice" : undefined}
                className="pg-toppings-list-box"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                  maxHeight: "180px",
                  overflowY: "auto",
                  WebkitOverflowScrolling: "touch",
                  touchAction: "pan-y",
                  border: isHighContrast ? "3px solid #ffffff" : "1px solid #d5b5e4",
                  backgroundColor: isHighContrast ? "#120024" : undefined,
                  borderRadius: "10px",
                  padding: "12px",
                }}
              >
                {toppings.map(item => {
                  const itemIdStr = String(item.itemid);
                  const isDisabledForHot = temperature === "Hot" && !hotAllowed(item);
                  const textColor = isHighContrast
                    ? (isDisabledForHot ? "#e2d4f0" : "#ffffff")
                    : (isDisabledForHot ? "#4b5563" : undefined);
                  return (
                    <div key={item.itemid} className="pg-topping-row">
                      <label
                        className="pg-customize-label"
                        title={isDisabledForHot ? "Not available for hot drinks" : undefined}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "8px",
                          fontSize: "14px",
                          fontWeight: isHighContrast ? "700" : undefined,
                          color: textColor,
                          cursor: isDisabledForHot ? "not-allowed" : "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={selectedToppings.some(t => String(t.itemid) === itemIdStr)}
                          disabled={isDisabledForHot}
                          aria-disabled={isDisabledForHot}
                          onChange={() => toggleTopping(itemIdStr)}
                          style={isHighContrast ? { accentColor: "#ffb3df", outline: isDisabledForHot ? "1px dashed #e2d4f0" : "1px solid #ffffff" } : undefined}
                          aria-label={`${item.item_name} (+${Number(item.item_cost).toFixed(2)})${isDisabledForHot ? ', unavailable for hot drinks' : ''}`}
                        />
                        <span
                          style={{
                            textDecoration: isDisabledForHot ? "line-through" : "none",
                            textDecorationThickness: isDisabledForHot ? "2px" : undefined,
                          }}
                        >
                          {item.item_name} (+${Number(item.item_cost).toFixed(2)})
                        </span>
                        {isDisabledForHot && (
                          <span
                            style={{
                              fontSize: "12px",
                              fontWeight: isHighContrast ? "800" : "600",
                              color: isHighContrast ? "#ffb3df" : "#9f1239",
                            }}
                          >
                            (Unavailable for hot drinks)
                          </span>
                        )}
                      </label>
                      {item.description && (
                        <button
                          type="button"
                          className="pg-topping-info"
                          aria-label={`Details about ${item.item_name}`}
                          title={`Details about ${item.item_name}`}
                          onClick={event => {
                            lastTriggerRef.current = event.currentTarget;
                            setDescriptionTopping(item);
                          }}
                        >
                          Details
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>)}

            {!isFood && (<fieldset className="pg-size" style={{ border: "none", padding: 0, margin: "0 0 24px 0" }}>
              <legend style={{ fontWeight: isHighContrast ? "800" : "600", fontSize: "18px", marginBottom: "10px", color: isHighContrast ? "#ffffff" : undefined }}>Size</legend>
              <div style={{ display: "flex", gap: "12px" }}>
                <button
                  type="button"
                  onClick={() => setSize('M')}
                  className={size === 'M' ? 'active' : ''}
                  aria-pressed={size === 'M'}
                  aria-label="Medium"
                  style={isHighContrast ? {
                    flex: 1,
                    padding: "12px",
                    borderRadius: "12px",
                    border: size === 'M' ? "3px solid #ffb3df" : "2px solid #ffffff",
                    background: size === 'M' ? "#ffffff" : "#120024",
                    color: size === 'M' ? "#120024" : "#ffffff",
                    fontWeight: "900",
                    fontSize: "1rem",
                    cursor: "pointer",
                    transition: "all 0.15s ease"
                  } : {
                    flex: 1,
                    padding: "12px",
                    borderRadius: "12px",
                    border: size === 'M' ? "2px solid #b78bc6" : "1px solid #d5b5e4",
                    background: size === 'M' ? "#c49bd0" : "#fff",
                    color: size === 'M' ? "#fff" : "#392c53",
                    fontWeight: "700",
                    fontSize: "1rem",
                    cursor: "pointer",
                    transition: "all 0.15s ease"
                  }}
                >
                  Medium
                </button>
                <button
                  type="button"
                  onClick={() => setSize('L')}
                  className={size === 'L' ? 'active' : ''}
                  aria-pressed={size === 'L'}
                  aria-label="Large (+$0.50)"
                  style={isHighContrast ? {
                    flex: 1,
                    padding: "12px",
                    borderRadius: "12px",
                    border: size === 'L' ? "3px solid #ffb3df" : "2px solid #ffffff",
                    background: size === 'L' ? "#ffffff" : "#120024",
                    color: size === 'L' ? "#120024" : "#ffffff",
                    fontWeight: "900",
                    fontSize: "1rem",
                    cursor: "pointer",
                    transition: "all 0.15s ease"
                  } : {
                    flex: 1,
                    padding: "12px",
                    borderRadius: "12px",
                    border: size === 'L' ? "2px solid #b78bc6" : "1px solid #d5b5e4",
                    background: size === 'L' ? "#c49bd0" : "#fff",
                    color: size === 'L' ? "#fff" : "#392c53",
                    fontWeight: "700",
                    fontSize: "1rem",
                    cursor: "pointer",
                    transition: "all 0.15s ease"
                  }}
                >
                  Large (+$0.50)
                </button>
              </div>
            </fieldset>)}

            <div className="pg-quantity">
              <span style={{ fontSize: '18px', fontWeight: isHighContrast ? "800" : "600" }}>Quantity</span>


              <div>
                <button type="button" onClick={() => setQuantity(Math.max(1, quantity - 1))} aria-label="Decrease quantity">−</button>
                <strong>{quantity}</strong>
                <button type="button" onClick={() => setQuantity(quantity + 1)} aria-label="Increase quantity">+</button>
              </div>
            </div>

            <button
              className="pg-primary"
              type="button"
              onClick={() => {
                if (isFood) {
                  onAdd({ drink, toppings: [], size: null, quantity, temperature: null, iceLevel: null, sweetnessLevel: null });
                  return;
                }
                if (sealing) return;
                setSealing(true);
                sealTimer.current = setTimeout(() => onAdd({ drink, toppings: selectedToppings, size, quantity, temperature, iceLevel: temperature === "Iced" ? (usesFixedIce ? 'Regular' : iceLevel) : null, sweetnessLevel }), 1000);
              }}
              disabled={sealing}
              aria-label={`${editingItem ? 'Save changes' : 'Add to order'}. Total price is $${(unit * quantity).toFixed(2)}`}
            >
              {sealing ? 'Sealing your drink…' : editingItem ? 'Save changes' : 'Add to order'} · ${(unit * quantity).toFixed(2)}
            </button>
          </div>
        </div>
        {descriptionTopping && <div className="pg-info-overlay" onMouseDown={event => { if (event.target === event.currentTarget) closeDescriptionDialog(); }}>
          <section
            className={`pg-info-dialog ${isHighContrast ? 'high-contrast' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="pg-info-title"
            aria-describedby="pg-info-description"
            style={{ position: "relative", paddingTop: "56px" }}
          >
            <button
              ref={infoCloseRef}
              type="button"
              className="pg-info-close"
              aria-label="Close topping description"
              onClick={closeDescriptionDialog}
              style={{
                position: "absolute",
                top: "14px",
                right: "14px",
                left: "auto",
                margin: 0,
              }}
            >
              ×
            </button>
            <h3 id="pg-info-title" style={{ marginTop: 0, paddingRight: "48px" }}>{descriptionTopping.item_name}</h3>
            <p id="pg-info-description" style={{ marginBottom: 0 }}>{descriptionTopping.description}</p>
          </section>
        </div>}
      </section>
    </div>
  );
}
