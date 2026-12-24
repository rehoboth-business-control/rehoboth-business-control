-- REHOBOTH BUSINESS CONTROL — standard measurement catalogue
-- Idempotent seed; preserves all existing measurement_units rows.
insert into public.measurement_units
  (organization_id, code, name, symbol, dimension, is_standard)
select org.id, u.code, u.name, u.symbol, u.dimension, true
from public.organizations org
cross join (values
  ('PCS','Pièce','pc','count'),
  ('UNIT','Unité','u','count'),
  ('DOZEN','Douzaine','dz','count'),
  ('PAIR','Paire','paire','count'),
  ('PACK','Paquet','pkt','count'),
  ('BOX','Boîte','boîte','count'),
  ('CARTON','Carton','ctn','count'),
  ('BAG','Sac','sac','count'),
  ('BOTTLE','Bouteille','btl','count'),
  ('PALLET','Palette','plt','count'),
  ('MG','Milligramme','mg','mass'),
  ('G','Gramme','g','mass'),
  ('KG','Kilogramme','kg','mass'),
  ('TONNE','Tonne','t','mass'),
  ('ML','Millilitre','ml','volume'),
  ('CL','Centilitre','cl','volume'),
  ('L','Litre','L','volume'),
  ('M3','Mètre cube','m³','volume'),
  ('MM','Millimètre','mm','length'),
  ('CM','Centimètre','cm','length'),
  ('M','Mètre','m','length'),
  ('KM','Kilomètre','km','length'),
  ('IN','Pouce','in','length'),
  ('FT','Pied','ft','length'),
  ('M2','Mètre carré','m²','area'),
  ('ARE','Are','a','area'),
  ('HA','Hectare','ha','area'),
  ('MM2','Millimètre carré','mm²','area'),
  ('M3_SOLID','Mètre cube (solide)','m³','volume'),
  ('S','Seconde','s','time'),
  ('MIN','Minute','min','time'),
  ('H','Heure','h','time'),
  ('DAY','Jour','j','time'),
  ('MONTH','Mois','mois','time'),
  ('YEAR','Année','an','time'),
  ('C','Degré Celsius','°C','temperature'),
  ('F','Degré Fahrenheit','°F','temperature'),
  ('ROLL','Rouleau','roul','packaging'),
  ('SHEET','Feuille','feuille','packaging'),
  ('LENGTH','Longueur','long.','packaging'),
  ('SET','Ensemble','ens.','count')
) as u(code,name,symbol,dimension)
where org.id = '368a3cc7-34da-43ba-85dc-e65cf23056e0'::uuid
and not exists (
  select 1 from public.measurement_units existing
  where existing.organization_id = org.id and existing.code = u.code
);
