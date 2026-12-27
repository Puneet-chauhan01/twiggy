import { describe, expect, it } from "vitest";
import {
  convertMcpToolsToGeminiDeclarations,
  isUnambiguousAffirmative,
  mergeSearchConstraints,
  normalizeToolArgs,
} from "./genie-agent";

describe("genie-agent native Gemini helpers", () => {
  it("converts MCP tool schemas into Gemini FunctionDeclarations without $schema or additionalProperties", () => {
    const declarations = convertMcpToolsToGeminiDeclarations([
      {
        name: "search_restaurants",
        description: "Search restaurants",
        inputSchema: {
          $schema: "http://json-schema.org/draft-07/schema#",
          type: "object",
          additionalProperties: false,
          properties: {
            city: { type: "string" },
            maxPriceRupees: { type: "number" },
          },
        },
      },
    ]);

    expect(declarations).toHaveLength(1);
    expect(declarations[0]?.name).toBe("search_restaurants");
    const params = declarations[0]?.parametersJsonSchema as Record<string, unknown>;
    expect(params.$schema).toBeUndefined();
    expect(params.additionalProperties).toBeUndefined();
    expect(params.properties).toEqual({
      city: { type: "string" },
      maxPriceRupees: { type: "number" },
    });
  });

  it("normalizes tool args by stripping empty, null, undefined, and addressId=default", () => {
    expect(
      normalizeToolArgs({
        city: "  Bengaluru  ",
        cuisine: "",
        query: "   ",
        addressId: "default",
        maxPriceRupees: 300,
        vegOnly: true,
        empty: null,
        missing: undefined,
      })
    ).toEqual({
      city: "Bengaluru",
      maxPriceRupees: 300,
      vegOnly: true,
    });
  });

  it("recognizes unambiguous affirmative confirmations only", () => {
    expect(isUnambiguousAffirmative("yes")).toBe(true);
    expect(isUnambiguousAffirmative("Yes, place it!")).toBe(true);
    expect(isUnambiguousAffirmative("confirm order")).toBe(true);
    expect(isUnambiguousAffirmative("what would it cost?")).toBe(false);
    expect(isUnambiguousAffirmative("show me the total")).toBe(false);
  });

  it("preserves active maxPriceRupees when follow-up search omits it", () => {
    const activeTask = {
      id: "task-1",
      type: "discovery" as const,
      query: "biryani",
      maxPriceRupees: 300,
      maxEtaMinutes: 30,
      vegOnly: true,
      cuisine: null,
      updatedAt: "2026-12-27T00:00:00.000Z",
    };

    const { effectiveArgs, nextTask } = mergeSearchConstraints(
      activeTask,
      { query: "biryani" },
      "Find biryani under ₹300."
    );

    expect(effectiveArgs.maxPriceRupees).toBe(300);
    expect(effectiveArgs.maxEtaMinutes).toBe(30);
    expect(effectiveArgs.vegOnly).toBe(true);
    expect(nextTask.id).toBe("task-1");
    expect(nextTask.maxPriceRupees).toBe(300);
  });

  it("clears maxPriceRupees only on explicit user relaxation", () => {
    const activeTask = {
      id: "task-1",
      type: "discovery" as const,
      query: "biryani",
      maxPriceRupees: 300,
      maxEtaMinutes: null,
      vegOnly: null,
      cuisine: null,
      updatedAt: "2026-12-27T00:00:00.000Z",
    };

    const { effectiveArgs, nextTask } = mergeSearchConstraints(
      activeTask,
      { query: "biryani" },
      "show me biryani without the ₹300 limit"
    );

    expect(effectiveArgs.maxPriceRupees).toBeUndefined();
    expect(nextTask.maxPriceRupees).toBeNull();
  });

  it("does not leak temporary filters into a new unrelated task", () => {
    const activeTask = {
      id: "task-1",
      type: "discovery" as const,
      query: "biryani",
      maxPriceRupees: 300,
      maxEtaMinutes: 30,
      vegOnly: true,
      cuisine: "Biryani",
      updatedAt: "2026-12-27T00:00:00.000Z",
    };

    const { effectiveArgs, nextTask } = mergeSearchConstraints(
      activeTask,
      { query: "pizza" },
      "now find pizza"
    );

    expect(effectiveArgs.query).toBe("pizza");
    expect(effectiveArgs.maxPriceRupees).toBeUndefined();
    expect(effectiveArgs.maxEtaMinutes).toBeUndefined();
    expect(effectiveArgs.vegOnly).toBeUndefined();
    expect(nextTask.id).not.toBe("task-1");
    expect(nextTask.query).toBe("pizza");
    expect(nextTask.maxPriceRupees).toBeNull();
  });
});
