import type { Map as MlMap, GeoJSONSource } from 'maplibre-gl';
import type { Geofence } from './types';

/** A circle as a polygon ring (MapLibre has no metre-based circles). */
export function circleRing(lat: number, lng: number, radiusMetres: number, steps = 64): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  const dLat = radiusMetres / 111_320;
  const dLng = radiusMetres / (111_320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    ring.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return ring;
}

export const purposeColour: Record<Geofence['purpose'], string> = {
  DEPOT: '#1e5b3f',
  CUSTOMER_SITE: '#2c5e9e',
  FUEL_STATION: '#e3a21a',
  CHECKPOINT: '#66707f',
  NO_GO: '#b83a26',
  OTHER: '#66707f',
};

type FenceShape = Pick<Geofence, 'id' | 'name' | 'purpose' | 'lat' | 'lng' | 'radiusMetres'>;

/** Draws (or redraws) geofence circles with their names; safe to call before the style loads. */
export function drawGeofences(map: MlMap, fences: FenceShape[]) {
  const data = {
    type: 'FeatureCollection' as const,
    features: fences.map((f) => ({
      type: 'Feature' as const,
      properties: { name: f.name, colour: purposeColour[f.purpose] },
      geometry: { type: 'Polygon' as const, coordinates: [circleRing(f.lat, f.lng, f.radiusMetres)] },
    })),
  };
  const apply = () => {
    const src = map.getSource('geofences') as GeoJSONSource | undefined;
    if (src) {
      src.setData(data);
      return;
    }
    map.addSource('geofences', { type: 'geojson', data });
    map.addLayer({ id: 'geofence-fill', type: 'fill', source: 'geofences', paint: { 'fill-color': ['get', 'colour'], 'fill-opacity': 0.12 } });
    map.addLayer({ id: 'geofence-line', type: 'line', source: 'geofences', paint: { 'line-color': ['get', 'colour'], 'line-width': 1.5 } });
    map.addLayer({
      id: 'geofence-label',
      type: 'symbol',
      source: 'geofences',
      minzoom: 10,
      layout: { 'text-field': ['get', 'name'], 'text-size': 12 },
      paint: { 'text-color': '#1c2533', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
    });
  };
  if (map.isStyleLoaded()) apply();
  else map.once('load', apply);
}
