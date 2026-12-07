const normalizeBaseType = value => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
export const menuTemperature = value => { const v = String(value || '').trim().toLowerCase(); return v === 'hot' ? 'Hot' : v === 'iced' ? 'Iced' : 'User Preference'; };
export const isSlushBaseType = value => normalizeBaseType(value).includes('slush');
export const isSmoothieBaseType = value => normalizeBaseType(value).includes('smoothie');
export const isMilkTeaBaseType = value => normalizeBaseType(value).includes('milktea');
export const isFixedIceBaseType = value => isSlushBaseType(value) || isSmoothieBaseType(value);
export const initialTemperature = value => menuTemperature(value) === 'Hot' ? 'Hot' : 'Iced';
export const normalizeIce = value => ['None','Less','Regular','More'].includes(value) ? value : 'Regular';
export const sweetnessMaxForBaseType = value => isMilkTeaBaseType(value) ? 150 : 100;
export const sweetnessStepForBaseType = value => isMilkTeaBaseType(value) ? 10 : 20;
export const normalizeSweetness = (value, max = 100) => {
  const parsed = Number(String(value ?? '').replace('%', '').trim());
  return Math.max(0, Math.min(max, Math.round(Number.isFinite(parsed) ? parsed : 0)));
};
