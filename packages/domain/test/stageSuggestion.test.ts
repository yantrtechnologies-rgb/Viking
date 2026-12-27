import { describe, expect, it } from 'vitest';
import { suggestStage, type SuggestionVisit } from '../src/stageSuggestion.js';

const at = (min: number) => new Date(Date.UTC(2026, 11, 22, 4, 0) + min * 60_000).toISOString();
const visit = (name: string, from: number, to: number | null, purpose: SuggestionVisit['purpose'] = 'CUSTOMER_SITE'): SuggestionVisit => ({ geofenceName: name, purpose, enteredAt: at(from), leftAt: to === null ? null : at(to) });

describe('stage suggestions from GPS', () => {
  it('offers "truck arrived" when an assigned truck reaches a marked place', () => {
    expect(suggestStage('ASSIGNED', at(0), [visit('Angul plant', 40, null)])).toEqual({ status: 'TRUCK_ARRIVED', at: at(40), place: 'Angul plant', what: 'ARRIVED_AT' });
    // Already standing there when it was assigned: the time is the assignment, not earlier.
    expect(suggestStage('ASSIGNED', at(0), [visit('Angul plant', -90, null)])).toMatchObject({ status: 'TRUCK_ARRIVED', at: at(0) });
    // A place it had left before being assigned says nothing.
    expect(suggestStage('ASSIGNED', at(0), [visit('Angul plant', -90, -10)])).toBeNull();
  });

  it('offers "in transit" when a loaded truck leaves the place it was loaded at', () => {
    expect(suggestStage('LOADED', at(100), [visit('Angul plant', 40, 130)])).toEqual({ status: 'IN_TRANSIT', at: at(130), place: 'Angul plant', what: 'LEFT' });
    expect(suggestStage('LOADED', at(100), [visit('Angul plant', 40, null)])).toBeNull(); // still there
  });

  it('offers "arrived" when a truck on the road reaches a marked place, but not the one it has just left', () => {
    expect(suggestStage('IN_TRANSIT', at(130), [visit('Angul plant', 132, 134), visit('Paradip port gate', 400, null)])).toEqual({ status: 'ARRIVED', at: at(400), place: 'Paradip port gate', what: 'ARRIVED_AT' });
  });

  it('ignores fuel stations, checkpoints and no-go areas, and stages GPS cannot speak to', () => {
    expect(suggestStage('IN_TRANSIT', at(0), [visit('HP pump', 60, 70, 'FUEL_STATION'), visit('Toll', 90, 91, 'CHECKPOINT'), visit('Mine road', 100, 110, 'NO_GO')])).toBeNull();
    expect(suggestStage('LOADING', at(0), [visit('Angul plant', -10, null)])).toBeNull();
    expect(suggestStage('UNLOADING', at(0), [visit('Paradip', -10, 30)])).toBeNull();
  });
});
