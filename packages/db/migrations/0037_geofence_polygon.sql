-- A marked place can be drawn as a boundary instead of a circle: a yard is rarely round.
-- `shape` is the corners as [longitude, latitude], in order. When it is set, the centre and
-- radius are kept as the middle of the shape and the distance to its farthest corner.
alter table geofence add column shape jsonb check (shape is null or (jsonb_typeof(shape) = 'array' and jsonb_array_length(shape) between 3 and 50));
