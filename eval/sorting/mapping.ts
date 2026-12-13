import { slots } from "./slots.js";
import type { Answer } from "./model.js";
export const answer = (best: string, ...alsoRight: string[]): Answer => ({ best, alsoRight });
// Map source tags to evaluation categories independently of the engine’s matching rules.
const table: Record<string, Answer> = {};
function map(key: string, values: string, best: string, ...others: string[]) {
  for (const value of values.split(" ")) table[`${key}=${value}`] = answer(best, ...others);
}
map("shop", "butcher cheese convenience dairy deli farm food frozen_food greengrocer seafood supermarket", "groceries");
map("shop", "bakery", "groceries", "coffee-snacks");
map("shop", "chocolate confectionery pastry", "coffee-snacks", "groceries");
map("amenity", "cafe ice_cream", "coffee-snacks");
map("amenity", "food_court restaurant", "eating-out");
map("amenity", "fast_food", "eating-out", "coffee-snacks");
map("amenity", "bar nightclub pub", "going-out");
map("amenity", "biergarten", "going-out", "eating-out");
table["shop=kiosk"] = { ...answer("groceries", "coffee-snacks", "shopping"), personal: true };
map("amenity", "clinic dentist doctors hospital pharmacy", "health");
map("healthcare", "dentist doctor physiotherapist", "health");
map("shop", "hearing_aids medical_supply optician", "health");
map("shop", "chemist", "drugstore", "household", "personal-care");
map("shop", "beauty hairdresser massage", "personal-care");
map("shop", "cosmetics", "personal-care", "drugstore");
map("amenity", "charging_station fuel parking", "car-fuel");
map("shop", "car car_parts car_repair tyres", "car-fuel");
map("tourism", "camp_site guest_house hostel hotel motel", "travel");
map("amenity", "arts_centre cinema theatre", "entertainment");
map("tourism", "attraction zoo", "entertainment");
map("tourism", "museum", "entertainment", "hobbies");
map("leisure", "amusement_arcade", "entertainment");
map("leisure", "fitness_centre sports_centre swimming_pool", "sports-fitness", "memberships");
map("shop", "outdoor sports", "sports-fitness");
map("shop", "bag clothes fashion_accessories shoes", "clothes");
map("shop", "jewelry", "clothes", "shopping");
map("shop", "computer electronics hifi mobile_phone", "electronics");
map("shop", "doityourself furniture garden_centre hardware houseware interior_decoration kitchen", "household");
map("shop", "florist", "household", "gifts");
map("shop", "books craft model musical_instrument", "hobbies");
map("shop", "bicycle", "hobbies", "shopping");
map("shop", "pet pet_grooming", "pets");
map("amenity", "veterinary", "pets");
map("shop", "department_store mall variety_store", "shopping");
map("shop", "gift", "shopping", "gifts");
map("shop", "toys", "shopping", "gifts", "hobbies");
for (const key of ["amenity=bank", "amenity=bureau_de_change"]) table[key] = { personal: true };
table["shop=telecommunication"] = { ...answer("internet-phone", "electronics"), personal: true };
map("office", "insurance", "insurance");
map("office", "energy_supplier", "utilities");
map("amenity", "car_rental", "taxi-sharing", "travel");
map("amenity", "bicycle_rental taxi", "taxi-sharing");
map("amenity", "college driving_school language_school music_school university", "education");
const primaryTags = slots({ amenity: 3, healthcare: 0, leisure: 1, tourism: 2 });
export function fromTags(tags: Record<string, string>): Answer {
  // Generic shop tags give way to the explicit use; incompatible primary uses remain unclear.
  const primary = primaryTags.map((key) => table[`${key}=${tags[key]}`]).filter(Boolean);
  const matches = primary.length ? primary : [table[`shop=${tags.shop}`], table[`office=${tags.office}`]].filter(Boolean);
  if (!matches.length || new Set(matches.map((a) => a.best ?? "unsorted")).size > 1) return { unclear: true };
  return { ...matches[0], alsoRight: [...(matches[0].alsoRight ?? [])] };
}
