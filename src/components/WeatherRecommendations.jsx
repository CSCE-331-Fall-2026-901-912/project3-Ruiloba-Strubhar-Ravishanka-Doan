import React, { useMemo } from 'react';
import { DrinkCup } from './KioskDrinkMenu.jsx';

const preferences = {
  hot: ['Lemonade', 'Slush', 'Green Tea', 'Fruit Tea', 'Milk Strike', 'Milk Tea'],
  warm: ['Green Tea', 'Lemonade', 'Fruit Tea', 'Slush', 'Milk Tea'],
  mild: ['Milk Tea', 'Milk Cap', 'Green Tea', 'Milk Strike', 'Lemonade'],
  cold: ['Milk Tea', 'Milk Cap', 'Milk Strike', 'Chocolate', 'Black Tea'],
  rainy: ['Milk Tea', 'Milk Cap', 'Chocolate', 'Black Tea', 'Milk Strike']
};

function scoreDrink(drink, categories, kind) {
  const category = String(drink.base_item_type || '').toLowerCase();
  const name = String(drink.item_name || '').toLowerCase();
  const description = String(drink.description || '').toLowerCase();
  let score = 0;
  categories.forEach((term, index) => {
    const keyword = term.toLowerCase();
    if (category.includes(keyword)) score = Math.max(score, 120 - index * 17);
    else if (name.includes(keyword)) score = Math.max(score, 95 - index * 14);
    else if (description.includes(keyword)) score = Math.max(score, 45 - index * 6);
  });
  if (kind === 'hot' || kind === 'warm') {
    if (/fruit|mango|berry|passion|lemon|peach|strawberry|lychee/.test(name)) score += 12;
  }
  if (kind === 'cold' || kind === 'rainy') {
    if (/milk|taro|chocolate|coconut|matcha/.test(name)) score += 12;
  }
  return score;
}

export default function WeatherRecommendations({ drinks = [], weather, loading, isHighContrast, fontScale = 1, onSelect }) {
  const temperature = weather?.temperature;
  const kind = weather?.kind === 'rainy' ? 'rainy' : Number.isFinite(temperature)
    ? temperature >= 85 ? 'hot' : temperature >= 70 ? 'warm' : temperature < 55 ? 'cold' : 'mild'
    : 'mild';
  const picks = useMemo(() => {
    const available = drinks.filter(drink =>
      (drink.item_category === 'base_drink' || drink.item_category === 'seasonal_drink') &&
      drink.itemid != null && Number(drink.inventory_count ?? 100) > 0
    );
    return available.map(drink => ({ drink, score: scoreDrink(drink, preferences[kind], kind) }))
      .sort((a, b) => b.score - a.score || Number(a.drink.itemid) - Number(b.drink.itemid))
      .slice(0, 4).map(({ drink }) => drink);
  }, [drinks, kind]);
  const messages = {
    hot: 'Beat the heat with something fruity and refreshing.',
    warm: 'A lovely day for bright, refreshing flavors.',
    mild: 'A little pick-me-up for today’s weather.',
    cold: 'Cozy flavors for a chilly day.',
    rainy: 'Comforting favorites for a rainy day.'
  };
  const labels = { hot: 'Cool & refreshing', warm: 'Fresh pick', mild: 'Today’s favorite', cold: 'Cozy pick', rainy: 'Rainy-day favorite' };
  return (
    <section className="pg-weather-picks" aria-labelledby="pg-weather-picks-title">
      <div className="pg-weather-picks-heading">
        <div>
          <p className="pg-eyebrow">MADE FOR TODAY'S FORECAST</p>
          <h2 id="pg-weather-picks-title">Today's Weather Picks <span aria-hidden="true">{weather?.icon || '🧋'}</span></h2>
          <p>{messages[kind]} {Number.isFinite(temperature) ? `It's ${Math.round(temperature)}°F outside.` : ''}</p>
        </div>
        {!loading && picks.length > 0 && <span className="pg-weather-picks-count">{picks.length} picks for you</span>}
      </div>
      {loading ? <p role="status">Finding your perfect sip…</p> : picks.length === 0 ? <p role="status">No drinks are currently available for recommendations.</p> : (
        <div className="pg-weather-picks-grid" style={fontScale >= 1.3 ? { gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' } : undefined}>
          {picks.map(drink => (
            <article className="pg-weather-pick" key={drink.itemid}>
              <div className="pg-weather-pick-visual"><DrinkCup drink={drink} /></div>
              <div className="pg-weather-pick-body">
                <span className="pg-weather-pick-tag">{labels[kind]}</span>
                <h3>{drink.item_name}</h3>
                <p className="pg-weather-pick-description">{drink.description?.trim() || 'Freshly made and ready to customize.'}</p>
                <div className="pg-weather-pick-bottom">
                  <strong>${Number(drink.item_cost || 0).toFixed(2)}</strong>
                  <button type="button" onClick={() => onSelect(drink)} aria-label={`Customize ${drink.item_name}`}>Customize +</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
