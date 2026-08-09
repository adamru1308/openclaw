// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readDraftCloudProfiles, readDraftEnvironments } from "./discovery.ts";

describe("readDraftCloudProfiles", () => {
  it("keeps closed profile summaries in stable order", () => {
    expect(
      readDraftCloudProfiles([
        null,
        42,
        {
          id: " zeta ",
          providerId: " static-ssh ",
          trust: "disposable",
          sessionHost: true,
          settings: { token: "hidden" },
        },
        { id: "aws", providerId: "crabbox", trust: "disposable", sessionHost: true },
        { id: "", providerId: "crabbox", trust: "disposable", sessionHost: true },
        { id: "missing-provider" },
      ]),
    ).toEqual([
      { id: "aws", providerId: "crabbox", trust: "disposable", sessionHost: true },
      { id: "zeta", providerId: "static-ssh", trust: "disposable", sessionHost: true },
    ]);
  });
});

describe("readDraftEnvironments", () => {
  it("keeps only environments with server-owned placement facts", () => {
    expect(
      readDraftEnvironments([
        { id: "gateway", type: "local", trust: "persistent", sessionHost: true },
        {
          id: "node:macbook",
          type: "node",
          trust: "persistent",
          sessionHost: false,
          platform: " darwin ",
        },
        { id: "node:legacy", type: "node" },
      ]),
    ).toEqual([
      { id: "gateway", type: "local", trust: "persistent", sessionHost: true },
      {
        id: "node:macbook",
        type: "node",
        trust: "persistent",
        sessionHost: false,
        platform: "darwin",
      },
    ]);
  });
});
