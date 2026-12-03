import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  resolveCurrentAndNextClass,
  toTimetableCellDto,
  type VisibleTimetableEntry,
} from "./timetable.js";

function makeEntry(
  id: string,
  dayOfWeek: number,
  startHour: number,
  endHour: number,
  subjectName = "Algorithms",
): VisibleTimetableEntry {
  return {
    id,
    sectionId: "sec-1",
    subjectId: `sub-${id}`,
    teacherId: "tea-1",
    semesterId: "sem-1",
    dayOfWeek,
    startsAt: new Date(Date.UTC(2026, 5, 1, startHour, 0, 0)),
    endsAt: new Date(Date.UTC(2026, 5, 1, endHour, 0, 0)),
    subject: {
      id: `sub-${id}`,
      name: subjectName,
      code: `CS-${id}`,
      colorSlot: { slot: 1, name: "blue", hexColor: "#2563EB" },
    },
  };
}

describe("resolveCurrentAndNextClass", () => {
  const monMorning = makeEntry("mon-1", 1, 9, 10, "Programming");
  const monLate = makeEntry("mon-2", 1, 11, 12, "Databases");
  const wedMorning = makeEntry("wed-1", 3, 10, 11, "Networks");

  it("resolves current class and same-day next class", () => {
    // 2026-06-01 is a Monday (ISO day 1)
    const at = new Date("2026-06-01T09:30:00.000Z");
    const result = resolveCurrentAndNextClass([monMorning, monLate, wedMorning], at);
    assert.equal(result.currentClass?.id, "mon-1");
    assert.equal(result.nextClass?.id, "mon-2");
  });

  it("wraps to a future day when no more classes remain today", () => {
    const at = new Date("2026-06-01T15:00:00.000Z");
    const result = resolveCurrentAndNextClass([monMorning, monLate, wedMorning], at);
    assert.equal(result.currentClass, null);
    assert.equal(result.nextClass?.id, "wed-1");
  });

  it("wraps across Sunday to Monday", () => {
    // 2026-06-07 is a Sunday (ISO day 7)
    const at = new Date("2026-06-07T12:00:00.000Z");
    const result = resolveCurrentAndNextClass([monMorning, wedMorning], at);
    assert.equal(result.currentClass, null);
    assert.equal(result.nextClass?.id, "mon-1");
  });

  it("returns nulls when timetable is empty", () => {
    const result = resolveCurrentAndNextClass([], new Date());
    assert.deepEqual(result, { currentClass: null, nextClass: null });
  });
});

describe("toTimetableCellDto", () => {
  it("omits room numbers and preserves the server-owned color slot", () => {
    const dto = toTimetableCellDto(makeEntry("1", 1, 9, 10, "Operating Systems"));
    assert.equal("room" in dto, false);
    assert.equal(dto.subject.name, "Operating Systems");
    assert.equal(dto.subject.colorSlot.hexColor, "#2563EB");
  });
});
