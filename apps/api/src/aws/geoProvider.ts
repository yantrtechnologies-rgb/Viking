/** Amazon Location place search and route planning, signed with the function's own role. */
import { AutocompleteCommand, GetPlaceCommand, GeoPlacesClient } from '@aws-sdk/client-geo-places';
import { CalculateRoutesCommand, GeoRoutesClient } from '@aws-sdk/client-geo-routes';
import type { LngLat } from '@viking/domain';
import type { GeoProvider, RouteOption } from '../routes/geo.js';

const places = new GeoPlacesClient({});
const routes = new GeoRoutesClient({});

/** Trucks in India: a medium goods vehicle profile so the planner avoids roads closed to trucks. */
const TRUCK = { GrossWeight: 16_000, Height: 380, Width: 250, Length: 1_000, AxleCount: 2 };

export const awsGeoProvider: GeoProvider = {
  async suggest(text, near) {
    const res = await places.send(
      new AutocompleteCommand({ QueryText: text, BiasPosition: near, Filter: { IncludeCountries: ['IND'] }, MaxResults: 6, Language: 'en', PoliticalView: 'IND' }),
    );
    return (res.ResultItems ?? []).filter((i) => i.PlaceId).map((i) => ({ id: i.PlaceId!, title: i.Title ?? '', address: i.Address?.Label ?? null }));
  },

  async place(id) {
    // Stored as a geofence centre or a route end, so the results are requested for storage.
    const res = await places.send(new GetPlaceCommand({ PlaceId: id, IntendedUse: 'Storage', Language: 'en', PoliticalView: 'IND' }));
    if (!res.Position || res.Position.length < 2) return null;
    return { id, name: res.Title ?? res.Address?.Label ?? 'Place', address: res.Address?.Label ?? null, position: [res.Position[0]!, res.Position[1]!] as LngLat };
  },

  async routes(from, to, via) {
    const res = await routes.send(
      new CalculateRoutesCommand({
        Origin: from,
        Destination: to,
        Waypoints: via.map((Position) => ({ Position, PassThrough: true })),
        TravelMode: 'Truck',
        TravelModeOptions: { Truck: TRUCK },
        MaxAlternatives: via.length ? 0 : 2,
        LegGeometryFormat: 'Simple',
        DepartNow: true,
      }),
    );
    const out: RouteOption[] = [];
    for (const r of res.Routes ?? []) {
      const line: LngLat[] = [];
      for (const leg of r.Legs ?? []) for (const p of leg.Geometry?.LineString ?? []) if (p.length >= 2) line.push([p[0]!, p[1]!]);
      if (line.length < 2) continue;
      const label = (r.MajorRoadLabels ?? []).map((l) => l.RouteNumber?.Value ?? l.RoadName?.Value).filter((x): x is string => !!x).slice(0, 2).join(' and ');
      out.push({
        line,
        distanceKm: Math.round((r.Summary?.Distance ?? 0) / 100) / 10,
        durationMinutes: Math.max(1, Math.round((r.Summary?.Duration ?? 0) / 60)),
        roadLabel: label || null,
      });
    }
    return out;
  },
};
