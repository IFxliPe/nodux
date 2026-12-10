import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { scheduleFlag } from "./useDelayedFlag";

// The hook is `useEffect(() => scheduleFlag(active, ms, setLate), [active, ms])`
// and returns `active && late`; these tests drive the same lifecycle by hand
// (the test setup has no DOM to render hooks in).
describe("scheduleFlag", () => {
  let late: boolean;
  const set = (value: boolean) => {
    late = value;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    late = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("turns on after the delay and off as soon as the activity stops", () => {
    const cleanup = scheduleFlag(true, 4000, set);
    vi.advanceTimersByTime(3999);
    expect(late).toBe(false);
    vi.advanceTimersByTime(1);
    expect(late).toBe(true);
    cleanup(); // `active` became false: React runs the cleanup
    expect(late).toBe(false);
  });

  it("stays off when the activity is shorter than the delay", () => {
    const cleanup = scheduleFlag(true, 4000, set);
    vi.advanceTimersByTime(2000);
    cleanup();
    vi.advanceTimersByTime(5000);
    expect(late).toBe(false);
  });

  it("does nothing while inactive", () => {
    const cleanup = scheduleFlag(false, 4000, set);
    vi.advanceTimersByTime(10_000);
    expect(late).toBe(false);
    cleanup();
    expect(late).toBe(false);
  });
});
