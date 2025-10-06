-- 001_seed.sql
-- Demo restaurants for Bahrain with local image paths

insert into restaurant (id, name, price, cuisines, city, primary_image_url, attributes)
values
  (gen_random_uuid(), 'Cantina Kahlo', '$$', '{Mexican,Street}', 'Manama', '/assets/images/restaurants/cantina_kahlo.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'CUT by Wolfgang Puck', '$$$$', '{Steakhouse,American}', 'Manama', '/assets/images/restaurants/cut.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Em Sherif Sea Café', '$$$', '{Lebanese,Seafood}', 'Manama', '/assets/images/restaurants/em_sherif.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Byblos Bahrain', '$$$', '{Lebanese,Mediterranean}', 'Manama', '/assets/images/restaurants/byblos.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Fusions Bahrain', '$$', '{Modern,Bahraini}', 'Manama', '/assets/images/restaurants/fusions.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Mirai Restaurant & Lounge', '$$$', '{Japanese,PanAsian}', 'Manama', '/assets/images/restaurants/mirai.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Cantine Bahrain', '$$', '{Cafe,Healthy}', 'Manama', '/assets/images/restaurants/cantine.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Masso Bahrain', '$$$', '{Mediterranean,Italian}', 'Manama', '/assets/images/restaurants/masso.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'L’Orto Suzy', '$$', '{Italian,FarmToTable}', 'Adliya', '/assets/images/restaurants/lorto.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Lumee Bahrain', '$$', '{MiddleEast,Global}', 'Seef', '/assets/images/restaurants/lumee.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Lyra Restaurant', '$$$', '{Greek,Mediterranean}', 'Marassi', '/assets/images/restaurants/lyra.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Baia Bahrain', '$$$', '{Italian,Seafood}', 'Bahrain Bay', '/assets/images/restaurants/baia.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'SushiSamba Bahrain', '$$$', '{Japanese,Peruvian}', 'Bahrain Bay', '/assets/images/restaurants/sushisamba.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Fish Lounge', '$$', '{Seafood,Modern}', 'Manama', '/assets/images/restaurants/fish_lounge.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Coco’s Bahrain', '$$', '{Cafe,Global}', 'Juffair', '/assets/images/restaurants/cocos.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Monsoon Restaurant', '$$$', '{Asian,Thai,Seafood}', 'Manama', '/assets/images/restaurants/monsoon.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'McDonald''s', '$', '{FastFood,Burgers}', 'Seef', '/assets/images/restaurants/mcdonalds.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Jasmi''s', '$', '{FastFood,Burgers}', 'Adliya', '/assets/images/restaurants/jasmis.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Healthy Calorie', '$$', '{Healthy,Grill}', 'Manama', '/assets/images/restaurants/healthy_calorie.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'KFC', '$', '{FastFood,FriedChicken}', 'Seef', '/assets/images/restaurants/kfc.jpg', '{}'::jsonb),
  (gen_random_uuid(), 'Nando''s', '$$', '{Portuguese,Grill,Chicken}', 'Juffair', '/assets/images/restaurants/nandos.jpg', '{}'::jsonb);
