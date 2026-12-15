import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCalendarOverrides,
  buildDerivedUploadCalendar,
  calendarSlotKey,
  resolveResearchCalendarSlots,
  shiftDateISO,
  type DatedResearchCalendarSlot,
} from './researchContext';

function derivedSlots(): DatedResearchCalendarSlot[] {
  const ideas = [
    { title: 'Ide A' },
    { title: 'Ide B' },
    { title: 'Ide C' },
  ];
  return buildDerivedUploadCalendar({
    ideas,
    postingFrequency: '2-3x/minggu',
    platform: 'youtube_shorts',
    referenceDate: new Date(2026, 11, 14), // Senin
  }).slots;
}

test('kalender terkelola: tanpa override semua slot direncanakan di tanggal asal', () => {
  const managed = applyCalendarOverrides(derivedSlots(), {});
  assert.deepEqual(
    managed.map((s) => s.dateISO),
    ['2026-12-14', '2026-12-16', '2026-12-18']
  );
  assert.ok(managed.every((s) => s.status === 'planned'));
  assert.ok(managed.every((s) => s.shifted === false));
  assert.equal(managed[0].originalDateISO, '2026-12-14');
});

test('kalender terkelola: tandai sudah dibuat / batal, dan geser tanggal ±1 hari', () => {
  const slots = derivedSlots();
  const keyA = calendarSlotKey(slots[0]);
  const keyB = calendarSlotKey(slots[1]);
  const managed = applyCalendarOverrides(slots, {
    [keyA]: { status: 'done' },
    [keyB]: { status: 'cancelled', dateISO: '2026-12-17' },
  });
  assert.equal(managed[0].status, 'done');
  assert.equal(managed[0].dateISO, '2026-12-14');
  assert.equal(managed[1].status, 'cancelled');
  assert.equal(managed[1].dateISO, '2026-12-17');
  assert.equal(managed[1].shifted, true);
  assert.equal(managed[1].originalDateISO, '2026-12-16');
  assert.equal(managed[2].status, 'planned');
});

test('kalender terkelola: kunci override memakai tanggal asal, jadi tandaan ikut saat digeser', () => {
  const slots = derivedSlots();
  const keyA = calendarSlotKey(slots[0]);
  const overrides = { [keyA]: { status: 'done' as const, dateISO: '2026-12-15' } };
  const shifted = applyCalendarOverrides(slots, overrides);
  assert.equal(shifted[0].dateISO, '2026-12-15');
  assert.equal(shifted[0].status, 'done');
  // Override yang sama diterapkan ulang ke slot asal (mis. setelah riset
  // dijalankan ulang) tetap menandai slot itu — kunci memakai tanggal asal.
  const reapplied = applyCalendarOverrides(derivedSlots(), overrides);
  assert.equal(reapplied[0].status, 'done');
  assert.equal(reapplied[0].dateISO, '2026-12-15');
});

test('kalender terkelola: slot tanpa tanggal tidak bisa digeser (tanggal tidak dikarang)', () => {
  const dateless = resolveResearchCalendarSlots([
    { day: 'Hari 1', topic: 'Tanpa tanggal', platform: 'youtube_shorts' },
  ]);
  assert.equal(dateless[0].dateISO, null);
  const managed = applyCalendarOverrides(dateless, {
    [calendarSlotKey(dateless[0])]: { status: 'done', dateISO: '2026-12-20' },
  });
  assert.equal(managed[0].status, 'done');
  assert.equal(managed[0].dateISO, null);
  assert.equal(managed[0].shifted, false);
});

test('shiftDateISO geser maju/mundur melewati batas bulan', () => {
  assert.equal(shiftDateISO('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDateISO('2026-12-14', -1), '2026-12-13');
  assert.equal(shiftDateISO('2026-12-14', 0), '2026-12-14');
  assert.equal(shiftDateISO('bukan-tanggal', 1), 'bukan-tanggal');
});
