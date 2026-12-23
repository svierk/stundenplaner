import { describe, expect, it } from "vitest";
import { matchesSearch } from "./search";

describe("matchesSearch", () => {
  const values = ["Jürgen", "Öztürk", undefined, null, "Klasse 1"];

  it.each(["", "  ", "jür", "ÖZTÜRK", "Öztürk, Jürgen", " klasse 1 ", "1 jürgen"])(
    "finds %j",
    (search) => expect(matchesSearch(search, values)).toBe(true),
  );

  it.each(["Klasse 2", "Jürgen Meier", "undefined", "null"])("does not find %j", (search) =>
    expect(matchesSearch(search, values)).toBe(false),
  );
});
