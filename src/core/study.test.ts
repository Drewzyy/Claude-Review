import { describe, it, expect } from "vitest";
import { pretty } from "./study";

describe("pretty", () => {
  it("shows underscores in a variable name as spaces", () => {
    expect(pretty("surgery_date")).toBe("surgery date");
    expect(pretty("ecog_at_baseline")).toBe("ecog at baseline");
  });
  it("leaves a name with no underscores alone and does not touch the real value", () => {
    expect(pretty("age")).toBe("age");
    // trailing/leading separators should not leave stray spaces
    expect(pretty("date_")).toBe("date");
  });
});
