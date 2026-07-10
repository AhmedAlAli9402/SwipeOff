alter table restaurant_image
  add column if not exists is_selected boolean not null default true;
