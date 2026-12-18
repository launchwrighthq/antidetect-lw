// The CapSolver question table (captcha puzzle mode spec 2.5).

import { expect, it } from "vitest";
import { capsolverQuestion } from "../../src/solvers/providers/capsolverLabels.ts";

it("matches school bus before bus", () => {
  expect(capsolverQuestion("Select all images with a school bus")).toBe("/m/02yvhj");
  expect(capsolverQuestion("Select all images with school buses")).toBe("/m/02yvhj");
  expect(capsolverQuestion("Select all images with buses")).toBe("/m/01bjv");
});

it("matches singular and plural words, in any case, across line breaks", () => {
  expect(capsolverQuestion("Select all squares with\nTRAFFIC LIGHTS\nIf there are none, click skip")).toBe("/m/015qff");
  expect(capsolverQuestion("Select all images with a fire hydrant")).toBe("/m/01pns0");
  expect(capsolverQuestion("Select all images with cars")).toBe("/m/0k4j");
  expect(capsolverQuestion("Select all images with a car")).toBe("/m/0k4j");
  expect(capsolverQuestion("Select all images with mountains or hills")).toBe("/m/09d_r");
  expect(capsolverQuestion("Select all images with stairs")).toBe("/m/01lynh");
});

it("finds no code for a prompt outside the table or in another language", () => {
  expect(capsolverQuestion("Select all images with vehicles")).toBeUndefined();
  expect(capsolverQuestion("Wählen Sie alle Bilder mit Ampeln aus")).toBeUndefined();
  expect(capsolverQuestion("Select all images with scars")).toBeUndefined();
});
