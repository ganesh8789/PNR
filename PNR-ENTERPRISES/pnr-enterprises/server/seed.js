// Starter catalogue (prices in rupees). Loaded once when the products table is empty.
// Edit or delete these from the admin dashboard after first start.
const CATEGORIES = [
  'Fruits & Vegetables', 'Dairy & Eggs', 'Rice, Atta & Dal', 'Oils & Masala',
  'Snacks & Biscuits', 'Beverages', 'Household', 'Personal Care'
];

// [name, categoryIndex, icon, unit, retailPrice, wholesalePrice, minWholesaleUnits, stock]
const PRODUCTS = [
  ['Tomato', 0, '🍅', '1 kg', 38, 30, 10, 120], ['Onion', 0, '🧅', '1 kg', 42, 34, 25, 200], ['Potato', 0, '🥔', '1 kg', 36, 28, 25, 180],
  ['Banana Robusta', 0, '🍌', '1 dozen', 60, 48, 10, 60], ['Apple Shimla', 0, '🍎', '1 kg', 180, 150, 10, 40], ['Coriander Leaves', 0, '🌿', '1 bunch', 15, 11, 20, 8],
  ['Toned Milk', 1, '🥛', '500 ml', 29, 26, 24, 150], ['Fresh Curd', 1, '🥣', '400 g', 35, 30, 12, 70], ['Paneer', 1, '🧀', '200 g', 95, 82, 10, 36],
  ['Salted Butter', 1, '🧈', '100 g', 58, 52, 20, 45], ['Farm Eggs', 1, '🥚', 'pack of 12', 84, 72, 10, 60],
  ['Sona Masoori Rice', 2, '🍚', '5 kg', 349, 305, 5, 50], ['Whole Wheat Atta', 2, '🌾', '5 kg', 239, 212, 5, 64], ['Toor Dal', 2, '🫘', '1 kg', 165, 148, 10, 90],
  ['Sugar', 2, '🍬', '1 kg', 48, 43, 25, 140], ['Iodised Salt', 2, '🧂', '1 kg', 26, 22, 20, 200],
  ['Sunflower Oil', 3, '🛢️', '1 L', 145, 132, 12, 80], ['Groundnut Oil', 3, '🥜', '1 L', 210, 192, 12, 40], ['Turmeric Powder', 3, '🟡', '200 g', 55, 47, 20, 70],
  ['Red Chilli Powder', 3, '🌶️', '200 g', 78, 68, 20, 66], ['Garam Masala', 3, '🫙', '100 g', 72, 62, 20, 5],
  ['Aloo Bhujia', 4, '🥨', '200 g', 52, 45, 24, 90], ['Cream Biscuits', 4, '🍪', '150 g', 30, 26, 36, 150], ['Salted Chips', 4, '🍟', '90 g', 20, 17, 48, 120], ['Masala Noodles', 4, '🍜', 'pack of 4', 58, 50, 12, 75],
  ['Tea Leaves', 5, '🍵', '250 g', 125, 108, 12, 60], ['Instant Coffee', 5, '☕', '100 g', 260, 230, 10, 30], ['Cola', 5, '🥤', '2 L', 95, 84, 12, 48],
  ['Mixed Fruit Juice', 5, '🧃', '1 L', 110, 96, 12, 40], ['Packaged Water', 5, '💧', '1 L, pack of 12', 150, 130, 5, 25],
  ['Washing Powder', 6, '🧺', '1 kg', 120, 104, 10, 55], ['Dishwash Liquid', 6, '🧴', '500 ml', 99, 86, 12, 42], ['Floor Cleaner', 6, '🧽', '1 L', 175, 152, 10, 35], ['Tissue Rolls', 6, '🧻', 'pack of 6', 129, 112, 10, 50],
  ['Bath Soap', 7, '🧼', 'pack of 4', 140, 122, 12, 80], ['Shampoo', 7, '🚿', '340 ml', 210, 185, 12, 40], ['Toothpaste', 7, '🪥', '150 g', 95, 82, 24, 90], ['Hand Wash', 7, '🫧', '250 ml', 85, 72, 12, 60]
];

module.exports = { CATEGORIES, PRODUCTS };
