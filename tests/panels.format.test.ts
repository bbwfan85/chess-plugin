import * as impl from '../src/panels';
import type { PanelsModule } from '../src/panels/api';
import { assert, test } from './_harness';

const api: PanelsModule = impl;

test('formatClock', () => {
  assert.equal(api.formatClock(3723.4), '1:02:03');
  assert.equal(api.formatClock(65), '1:05');
  assert.equal(api.formatClock(59.9), '0:59');
  assert.equal(api.formatClock(3600), '1:00:00');
  assert.equal(api.formatClock(0), '0:00');
  assert.equal(api.formatClock(-3), '0:00');
  assert.equal(api.formatClock(null), '--:--');
  assert.equal(api.formatClock(NaN), '--:--');
});

test('formatScore in centipawns', () => {
  const cp = (value: number): string => api.formatScore({ type: 'cp', value });
  assert.equal(cp(30), '+0.3');
  assert.equal(cp(-120), '-1.2');
  assert.equal(cp(0), '0.0');
  assert.equal(cp(4), '0.0');
  assert.equal(cp(-4), '0.0');
  assert.equal(cp(1234), '+12.3');
});

test('formatScore for mates', () => {
  assert.equal(api.formatScore({ type: 'mate', moves: 5, winner: 'w' }), 'M5');
  assert.equal(api.formatScore({ type: 'mate', moves: 2, winner: 'b' }), '-M2');
  assert.equal(api.formatScore({ type: 'mate', moves: 0, winner: 'w' }), '#');
  assert.equal(api.formatScore({ type: 'mate', moves: 0, winner: 'b' }), '-#');
});

test('scoreToPercent', () => {
  const cp = (value: number): number => api.scoreToPercent({ type: 'cp', value });
  assert.equal(cp(0), 50);
  assert.ok(Math.abs(cp(250) - 73.106) < 0.001);
  assert.ok(Math.abs(cp(300) + cp(-300) - 100) < 1e-9);
  assert.equal(api.scoreToPercent({ type: 'mate', moves: 0, winner: 'w' }), 100);
  assert.equal(api.scoreToPercent({ type: 'mate', moves: 4, winner: 'b' }), 0);
});

test('formatTitle', () => {
  const player = (name: string | null) => ({ name, elo: null });
  assert.equal(api.formatTitle(player('Carlsen'), player('Nepo')), 'Carlsen vs Nepo');
  assert.equal(api.formatTitle(player('Carlsen'), player(null)), 'Carlsen vs Black');
  assert.equal(api.formatTitle(player('?'), player('Nepo')), 'White vs Nepo');
  assert.equal(api.formatTitle(player('?'), player(' ')), null);
  assert.equal(api.formatTitle(player(null), player(null)), null);
});
