// Keep dates relative so the demo shows one recent purchase on any visit.
export function sampleBars(today) {
 const day=86400000;
 const offsets=[23,35,48,59,84,99,122,133,146,175];
 return [
  [1, 20, 9770, "سبيكة سويسرية", 50, "ريم"],
  [2, 5, 2530, "سبيكة محلية"],
  [3, 10, 4690, "سبيكة سويسرية"],
  [4, 2.5, 1210, "سبيكة صغيرة"],
  [5, 25, 10950, "سبيكة محلية", 60, "نورة"],
  [6, 5, 2185, "سبيكة سويسرية"],
  [7, 10, 4270, "سبيكة محلية"],
  [8, 2.5, 1065, "سبيكة صغيرة"],
  [9, 5, 2060, "سبيكة سويسرية"],
  [10, 10, 4090, "سبيكة محلية"]
].map(([id, grams, purchase_price, bar_type, ownership_percentage = 100, name]) => ({
  id, grams, purchase_price, bar_type, purchase_date: new Date(Date.parse(today)-offsets[id-1]*day).toISOString().slice(0,10), ownership_percentage, notes: "",
  participants: name ? [{ participant_name: "أنا", ownership_percentage },
    { participant_name: name, ownership_percentage: 100 - ownership_percentage }] : []
}));
}
