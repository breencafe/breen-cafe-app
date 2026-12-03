-- Starter menu, suppliers and inventory (UGX). Safe to edit; run once after the migrations.
insert into public.menu_items (name, category, price, cost, emoji, description, available, track_stock, stock) values
 ('Harvest Blend Espresso','Coffee',6000,1800,'☕','Signature dark roast',true,false,0),
 ('Cappuccino','Coffee',9000,2800,'☕','Velvety microfoam over double espresso',true,false,0),
 ('Iced Caramel Latte','Coffee',11000,3500,'🧊','Cold brew with house caramel',true,false,0),
 ('Flat White','Coffee',9000,2700,'☕','Ristretto with silky steamed milk',true,false,0),
 ('Chamomile Calm','Tea',5000,1200,'🍵','Chamomile with honey & lemon',true,false,0),
 ('Masala Chai','Tea',6000,1600,'🫖','Spiced chai with whole milk',true,false,0),
 ('Green Matcha Latte','Tea',10000,3800,'🍵','Matcha with oat milk',true,false,0),
 ('Cinnamon Roll','Pastries',6000,2200,'🥐','Baked fresh with cream cheese glaze',true,true,12),
 ('Blueberry Muffin','Pastries',5000,1800,'🫐','Fresh blueberries',true,true,8),
 ('Almond Croissant','Pastries',7000,2800,'🥐','Buttery layers with almond cream',false,true,0),
 ('Rolex','Meals',5000,2000,'🌯','Chapati rolled with eggs & vegetables',true,false,0),
 ('Avocado Toast','Meals',18000,7000,'🥑','Sourdough, avocado, poached egg',true,false,0),
 ('Harvest Bowl','Meals',22000,9000,'🥗','Grain bowl with roasted veg',true,false,0),
 ('Club Sandwich','Meals',20000,8500,'🥪','Chicken, bacon & lettuce',true,false,0),
 ('Tropical Sunrise','Juices',8000,2800,'🍊','Mango, passion fruit & orange',true,false,0),
 ('Green Detox','Juices',9000,3000,'🥒','Spinach, cucumber, apple & ginger',true,false,0),
 ('Sunday Brunch Plate','Specials',30000,12000,'🍳','Full brunch plate',true,false,0);

insert into public.suppliers (name) values ('Mountain Roasters Ltd'), ('Kampala Fresh Produce');

insert into public.inventory (name, unit, current, min_quantity, cost_per_unit, supplier_id) values
 ('Coffee beans (Arabica)','kg',4.2,2,45000,(select id from public.suppliers where name='Mountain Roasters Ltd')),
 ('Oat milk','L',6,4,12000,(select id from public.suppliers where name='Kampala Fresh Produce')),
 ('Whole milk','L',12,5,3500,(select id from public.suppliers where name='Kampala Fresh Produce')),
 ('Sourdough bread','loaves',3,2,8000,(select id from public.suppliers where name='Kampala Fresh Produce')),
 ('Avocados','pcs',15,10,1500,(select id from public.suppliers where name='Kampala Fresh Produce')),
 ('Eggs','tray',2,3,12000,(select id from public.suppliers where name='Kampala Fresh Produce')),
 ('Sugar','kg',5,2,4500,(select id from public.suppliers where name='Kampala Fresh Produce')),
 ('Matcha powder','g',180,100,300,(select id from public.suppliers where name='Mountain Roasters Ltd'));
