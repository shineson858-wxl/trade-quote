import { describe, expect, it } from "vitest";
import { LOCK_MS, MAX_FAILURES, lockedMinutes, recordFailure, recordSuccess } from "@/lib/loginGuard";

describe("login lockout", () => {
  it("locks a username after 5 wrong passwords for 15 minutes; success clears the count", () => {
    const t = 1_000_000;
    for (let i = 0; i < MAX_FAILURES - 1; i++) recordFailure("Sales1", t + i);
    expect(lockedMinutes("sales1", t + 10)).toBe(0);
    recordSuccess("sales1");
    for (let i = 0; i < MAX_FAILURES - 1; i++) recordFailure("sales1", t + i);
    expect(lockedMinutes("sales1", t + 10)).toBe(0);
    recordFailure("sales1", t + 20);
    expect(lockedMinutes("SALES1", t + 30)).toBe(15);
    expect(lockedMinutes("sales1", t + 20 + LOCK_MS + 1)).toBe(0);
    expect(lockedMinutes("other", t + 30)).toBe(0);
  });
});
