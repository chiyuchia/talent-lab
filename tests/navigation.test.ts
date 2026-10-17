import assert from "node:assert/strict";
import { test } from "node:test";

import { safeReturnPath } from "../src/lib/navigation";

test("login returns to local routes with query strings and fragments", () => {
  assert.equal(safeReturnPath("/resumes/new"), "/resumes/new");
  assert.equal(safeReturnPath("/resumes?view=card#list"), "/resumes?view=card#list");
  assert.equal(safeReturnPath("/jobs/../resumes"), "/resumes");
  assert.equal(safeReturnPath(null), "/");
});

test("login never follows external, malformed, or recursive return URLs", () => {
  for (const value of [
    "https://example.com", "//example.com", "/\\example.com", "/\n/example.com",
    "/\t/example.com", "javascript:alert(1)", "///", "/login?next=/jobs",
  ]) {
    assert.equal(safeReturnPath(value), "/", value);
  }
});
