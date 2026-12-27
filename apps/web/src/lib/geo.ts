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

type FenceShape = Pick<Geofence, 'id' | 'name' | 'purpose' | 'lat' | 'lng' | 'radiusMetres' | 'shape'>;

/** Draws (or redraws) geofence circles with their names; safe to call before the style loads. */
export function drawGeofences(map: MlMap, fences: FenceShape[]) {
  const data = {
    type: 'FeatureCollection' as const,
    features: fences.map((f) => ({
      type: 'Feature' as const,
      properties: { name: f.name, colour: purposeColour[f.purpose] },
      geometry: { type: 'Polygon' as const, coordinates: [f.shape && f.shape.length >= 3 ? [...f.shape, f.shape[0]!] : circleRing(f.lat, f.lng, f.radiusMetres)] },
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

export interface RouteShape {
  id: string;
  line: Array<[number, number]>;
  colour: string;
  selected?: boolean;
}

/** Colours for route alternatives, in the order the planner returns them. */
export const ROUTE_COLOURS = ['#1e5b3f', '#2c5e9e', '#8a4fb0'];

/** Draws (or redraws) route lines; the selected one on top and thicker. Safe before the style loads. */
export function drawRoutes(map: MlMap, routes: RouteShape[], fit = false) {
  const ordered = [...routes].sort((a, b) => Number(Boolean(a.selected)) - Number(Boolean(b.selected)));
  const data = {
    type: 'FeatureCollection' as const,
    features: ordered.map((r) => ({
      type: 'Feature' as const,
      properties: { id: r.id, colour: r.colour, width: r.selected ? 6 : 4, opacity: routes.some((x) => x.selected) && !r.selected ? 0.45 : 0.95 },
      geometry: { type: 'LineString' as const, coordinates: r.line },
    })),
  };
  const apply = () => {
    const src = map.getSource('routes') as GeoJSONSource | undefined;
    if (src) src.setData(data);
    else {
      map.addSource('routes', { type: 'geojson', data });
      map.addLayer({ id: 'route-casing', type: 'line', source: 'routes', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['+', ['get', 'width'], 3], 'line-opacity': ['get', 'opacity'] } });
      map.addLayer({ id: 'route-line', type: 'line', source: 'routes', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'colour'], 'line-width': ['get', 'width'], 'line-opacity': ['get', 'opacity'] } });
    }
    if (fit && routes.length) {
      const pts = routes.flatMap((r) => r.line);
      const lngs = pts.map((p) => p[0]);
      const lats = pts.map((p) => p[1]);
      map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 40, duration: 400, maxZoom: 14 });
    }
  };
  if (map.isStyleLoaded()) apply();
  else map.once('load', apply);
}
