import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseNaturalLanguageIntent } from "./whatsapp-bot.js";

describe("parseNaturalLanguageIntent", () => {
  it("detects natural-language timetable and event queries", () => {
    assert.deepEqual(parseNaturalLanguageIntent("What is my next class?"), {
      kind: "timetable",
    });
    assert.deepEqual(parseNaturalLanguageIntent("Show today's schedule"), {
      kind: "timetable",
    });
    assert.deepEqual(parseNaturalLanguageIntent("Any upcoming events?"), {
      kind: "events",
    });
  });

  it("detects natural-language student instructions and semester announcements", () => {
    assert.deepEqual(
      parseNaturalLanguageIntent("Tell Aarav Sharma to submit his lab report by 5pm"),
      {
        kind: "notify_student",
        query: "Aarav Sharma",
        message: "submit his lab report by 5pm",
      },
    );

    assert.deepEqual(
      parseNaturalLanguageIntent(
        "Inform all semester S3 students that tomorrow's lecture is cancelled",
      ),
      {
        kind: "announce_semester",
        semesterQuery: "S3",
        message: "tomorrow's lecture is cancelled",
      },
    );
  });

  it("detects natural-language event scheduling", () => {
    assert.deepEqual(
      parseNaturalLanguageIntent("Schedule hackathon Winter Jam on 2026-12-20 at 10:00"),
      {
        kind: "schedule_event",
        eventType: "hackathon",
        title: "Winter Jam",
        dateIso: "2026-12-20T10:00:00.000Z",
      },
    );
  });
});
