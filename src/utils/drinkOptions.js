export const menuTemperature = value => { const v = String(value || '').trim().toLowerCase(); return v === 'hot' ? 'Hot' : v === 'iced' ? 'Iced' : 'User Preference'; };
export const isSlushBaseType = value => String(value || '').trim().toLowerCase().includes('slush');
export const initialTemperature = value => menuTemperature(value) === 'Hot' ? 'Hot' : 'Iced';
export const normalizeIce = value => ['None','Less','Regular','More'].includes(value) ? value : 'Regular';
export const normalizeSweetness = value => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
